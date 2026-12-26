import { CoreAuth } from './CoreAuth.js';

export type EventCallback = (payload: any) => void;

const MAX_SEEN_EVENTS = 200;
const BASE_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 30000;

/**
 * CoreBridge (browser-only): SSE consumer using single-use tickets and deduplicated local/iframe relay.
 * Server-to-Core HMAC publishing lives in '@modular-os/bridge/server'.
 */
export class CoreBridge {
    private static listeners: Map<string, Set<EventCallback>> = new Map();
    private static seenEventIds: Set<string> = new Set();
    private static isInitialized = false;
    private static eventSource: EventSource | null = null;
    private static activeGatewayUrl = '/api/core';
    private static activeToken: string | null = null;
    private static authChangeHandler: (() => void) | null = null;
    private static reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private static retryDelayMs = BASE_RETRY_DELAY_MS;
    private static connectSeq = 0;

    private static rememberEvent(id?: string): boolean {
        if (!id) return true;
        if (this.seenEventIds.has(id)) return false;
        this.seenEventIds.add(id);
        if (this.seenEventIds.size > MAX_SEEN_EVENTS) {
            const oldest = this.seenEventIds.values().next().value;
            if (oldest !== undefined) this.seenEventIds.delete(oldest);
        }
        return true;
    }

    public static connectEventStream(gatewayUrl: string = '/api/core'): void {
        if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;

        this.initBrowserListener();
        this.activeGatewayUrl = gatewayUrl.replace(/\/+$/, '');

        if (!this.authChangeHandler) {
            this.authChangeHandler = () => {
                const nextToken = CoreAuth.getToken();
                if (nextToken !== this.activeToken) {
                    this.disconnectEventStream();
                    if (nextToken) {
                        void this.openStream();
                    }
                }
            };
            window.addEventListener('MODULAR_OS_AUTH_CHANGED', this.authChangeHandler);
        }

        const token = CoreAuth.getToken();
        if (!token) {
            this.disconnectEventStream();
            return;
        }

        if (this.eventSource && this.eventSource.readyState !== EventSource.CLOSED && this.activeToken === token) {
            return;
        }

        this.disconnectEventStream();
        void this.openStream();
    }

    private static scheduleReconnect(seq: number): void {
        if (this.reconnectTimer || seq !== this.connectSeq || !CoreAuth.getToken()) return;
        const delay = this.retryDelayMs;
        this.retryDelayMs = Math.min(this.retryDelayMs * 2, MAX_RETRY_DELAY_MS);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (seq === this.connectSeq && CoreAuth.getToken()) {
                void this.openStream();
            }
        }, delay);
    }

    private static async openStream(): Promise<void> {
        const token = CoreAuth.getToken();
        if (!token) return;

        const seq = ++this.connectSeq;
        this.activeToken = token;

        let ticket: string;
        try {
            const res = await fetch(`${this.activeGatewayUrl}/events/ticket`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/json',
                },
            });

            if (seq !== this.connectSeq || CoreAuth.getToken() !== token) return;

            if (res.status === 401) {
                this.disconnectEventStream();
                CoreAuth.clearToken();
                return;
            }

            if (!res.ok) {
                this.scheduleReconnect(seq);
                return;
            }

            const data = await res.json();
            if (!data?.ticket || typeof data.ticket !== 'string') {
                this.scheduleReconnect(seq);
                return;
            }
            ticket = data.ticket;
        } catch {
            if (seq === this.connectSeq && CoreAuth.getToken() === token) {
                this.scheduleReconnect(seq);
            }
            return;
        }

        if (seq !== this.connectSeq || CoreAuth.getToken() !== token) return;

        const streamEndpoint = `${this.activeGatewayUrl}/events/stream?ticket=${encodeURIComponent(ticket)}`;

        try {
            const source = new EventSource(streamEndpoint);
            this.eventSource = source;

            source.addEventListener('endpoint_connected', () => {
                this.retryDelayMs = BASE_RETRY_DELAY_MS;
            });

            source.addEventListener('session_revoked', () => {
                this.disconnectEventStream();
                CoreAuth.clearToken();
            });

            source.addEventListener('MODULAR_OS_EVENT', (e: MessageEvent) => {
                try {
                    const data = JSON.parse(e.data);
                    const id: string | undefined = data.id;
                    const eventName: string | undefined = data.event || data.eventName;
                    const scope: string = data.scope || 'public';
                    const payload = data.payload ?? {};

                    if (!eventName || !this.rememberEvent(id)) return;

                    this.dispatchLocal(eventName, payload);

                    // Never leak private user/admin events to sandboxed iframes.
                    if (scope === 'public' && typeof document !== 'undefined') {
                        document.querySelectorAll('iframe').forEach((iframe: HTMLIFrameElement) => {
                            try {
                                // Opaque sandboxed iframes require '*' targetOrigin; listeners verify event.source === window.parent.
                                iframe.contentWindow?.postMessage(
                                    { type: 'MODULAR_OS_EVENT', id, eventName, payload },
                                    '*'
                                );
                            } catch {
                                // Ignore inaccessible cross-origin frames
                            }
                        });
                    }
                } catch (err) {
                    console.warn('[CoreBridge SSE] Invalid event payload:', err);
                }
            });

            source.onerror = () => {
                // Single-use tickets cannot be replayed by EventSource auto-retry; close and request a fresh ticket.
                source.close();
                if (this.eventSource === source) {
                    this.eventSource = null;
                }
                if (seq === this.connectSeq && CoreAuth.getToken()) {
                    this.scheduleReconnect(seq);
                }
            };
        } catch (err) {
            console.warn('[CoreBridge] Failed to open SSE EventSource:', err);
            this.scheduleReconnect(seq);
        }
    }

    public static disconnectEventStream(): void {
        this.connectSeq++;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.eventSource) {
            this.eventSource.close();
            this.eventSource = null;
        }
        this.activeToken = null;
    }

    private static initBrowserListener(): void {
        if (this.isInitialized || typeof window === 'undefined') return;

        window.addEventListener('message', (event) => {
            const trustedOrigin = event.origin === window.location.origin;
            const trustedParent = window.parent !== window && event.source === window.parent;
            if (!trustedOrigin && !trustedParent) return;

            if (event.data && event.data.type === 'MODULAR_OS_EVENT') {
                const { id, eventName, payload } = event.data;
                if (!eventName || !this.rememberEvent(id)) return;
                this.dispatchLocal(eventName, payload ?? {});
            }
        });

        this.isInitialized = true;
    }

    private static dispatchLocal(eventName: string, payload: any): void {
        const callbacks = this.listeners.get(eventName);
        if (!callbacks) return;

        callbacks.forEach((cb) => {
            try {
                cb(payload);
            } catch (e) {
                console.error(`[CoreBridge] Callback error for [${eventName}]:`, e);
            }
        });
    }

    public static emitLocal(eventName: string, payload: any): void {
        this.initBrowserListener();
        this.dispatchLocal(eventName, payload);
    }

    public static on(eventName: string, callback: EventCallback): () => void {
        this.initBrowserListener();

        if (!this.listeners.has(eventName)) {
            this.listeners.set(eventName, new Set());
        }
        this.listeners.get(eventName)!.add(callback);

        return () => this.off(eventName, callback);
    }

    public static off(eventName: string, callback: EventCallback): void {
        const callbacks = this.listeners.get(eventName);
        if (!callbacks) return;
        callbacks.delete(callback);
        if (callbacks.size === 0) {
            this.listeners.delete(eventName);
        }
    }
}
