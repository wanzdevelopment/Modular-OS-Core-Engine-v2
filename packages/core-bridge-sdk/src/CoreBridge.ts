import { CoreAuth } from './CoreAuth.js';

export type EventCallback = (payload: any) => void;

const MAX_SEEN_EVENTS = 200;

/**
 * CoreBridge (browser-only): SSE consumer and deduplicated local/iframe event relay.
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
                        this.openStream();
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
        this.openStream();
    }

    private static openStream(): void {
        const token = CoreAuth.getToken();
        if (!token) return;

        this.activeToken = token;
        const streamEndpoint = `${this.activeGatewayUrl}/events/stream?token=${encodeURIComponent(token)}`;

        try {
            const source = new EventSource(streamEndpoint);
            this.eventSource = source;

            source.addEventListener('MODULAR_OS_EVENT', (e: MessageEvent) => {
                try {
                    const data = JSON.parse(e.data);
                    const id: string | undefined = data.id;
                    const eventName: string | undefined = data.event || data.eventName;
                    const payload = data.payload ?? {};

                    if (!eventName || !this.rememberEvent(id)) return;

                    this.dispatchLocal(eventName, payload);

                    if (typeof document !== 'undefined') {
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
        } catch (err) {
            console.warn('[CoreBridge] Failed to open SSE EventSource:', err);
        }
    }

    public static disconnectEventStream(): void {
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
