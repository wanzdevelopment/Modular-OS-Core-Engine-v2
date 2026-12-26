/**
 * CoreAuth: Memory-only CAMS user session helper.
 * Access & refresh JWTs live strictly inside HttpOnly cookies (never localStorage).
 */

export interface UserProfile {
    id: number | string;
    email: string;
    displayName: string;
    avatar?: string | null;
    globalRole: 'super_admin' | 'admin' | 'user';
}

const LEGACY_TOKEN_KEY = 'modular_os_cams_token';
const LEGACY_USER_KEY = 'modular_os_cams_user';

export class CoreAuth {
    private static currentUser: UserProfile | null = null;
    private static refreshPromise: Promise<UserProfile | null> | null = null;

    private static purgeLegacyStorage(): void {
        if (typeof window !== 'undefined' && window.localStorage) {
            try {
                window.localStorage.removeItem(LEGACY_TOKEN_KEY);
                window.localStorage.removeItem(LEGACY_USER_KEY);
            } catch {
                // Ignore inaccessible storage
            }
        }
    }

    private static emitAuthChange(): void {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(
                new CustomEvent('MODULAR_OS_AUTH_CHANGED', { detail: { user: this.currentUser } })
            );
        }
    }

    /**
     * Kept for backward signature compatibility; tokens are never exposed to JavaScript.
     */
    public static getToken(): string | null {
        return null;
    }

    public static getUser(): UserProfile | null {
        return this.currentUser;
    }

    public static setUser(user: UserProfile | null): void {
        this.purgeLegacyStorage();
        this.currentUser = user;
        this.emitAuthChange();
    }

    public static clearSession(): void {
        this.purgeLegacyStorage();
        this.currentUser = null;
        this.emitAuthChange();
    }

    /**
     * Alias for clearSession().
     */
    public static clearToken(): void {
        this.clearSession();
    }

    /**
     * Refresh the HttpOnly access cookie once across concurrent callers to avoid false reuse alerts.
     */
    public static async refreshSession(gatewayUrl: string = '/api/core'): Promise<UserProfile | null> {
        if (this.refreshPromise) {
            return this.refreshPromise;
        }

        const base = gatewayUrl.replace(/\/+$/, '');
        this.refreshPromise = (async () => {
            try {
                const response = await fetch(`${base}/extensions/cams/refresh`, {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                        Accept: 'application/json',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                });
                if (!response.ok) {
                    this.clearSession();
                    return null;
                }
                const data = await response.json().catch(() => null);
                if (data?.user) {
                    this.setUser(data.user);
                    return data.user as UserProfile;
                }
                this.clearSession();
                return null;
            } catch {
                return null;
            } finally {
                this.refreshPromise = null;
            }
        })();

        return this.refreshPromise;
    }

    /**
     * Hydrate in-memory user state from the HttpOnly session cookie (falling back to one refresh).
     */
    public static async syncSession(gatewayUrl: string = '/api/core'): Promise<UserProfile | null> {
        this.purgeLegacyStorage();
        const base = gatewayUrl.replace(/\/+$/, '');

        try {
            const response = await fetch(`${base}/extensions/cams/me`, {
                method: 'GET',
                credentials: 'include',
                headers: { Accept: 'application/json' },
            });

            if (response.ok) {
                const data = await response.json().catch(() => null);
                if (data?.user) {
                    this.setUser(data.user);
                    return data.user as UserProfile;
                }
            }

            if (response.status === 401) {
                return this.refreshSession(base);
            }

            this.clearSession();
            return null;
        } catch {
            return null;
        }
    }

    public static requireLogin(redirectUrl?: string): void {
        if (typeof window === 'undefined') return;

        const eventDetail = {
            action: 'OPEN_LOGIN_MODAL',
            redirectUrl: redirectUrl || window.location.href,
            timestamp: Date.now(),
        };

        if (window.parent && window.parent !== window) {
            const targetOrigin = window.location.origin !== 'null' ? window.location.origin : '*';
            window.parent.postMessage({ type: 'MODULAR_OS_REQUIRE_LOGIN', payload: eventDetail }, targetOrigin);
        }

        window.dispatchEvent(new CustomEvent('MODULAR_OS_REQUIRE_LOGIN', { detail: eventDetail }));
    }

    public static async updateProfile(
        data: { displayName?: string; avatar?: string },
        gatewayUrl: string = '/api/core'
    ): Promise<boolean> {
        if (!this.currentUser) {
            this.requireLogin();
            return false;
        }

        const response = await fetch(`${gatewayUrl.replace(/\/+$/, '')}/extensions/cams/profile/update`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify(data),
        });

        if (!response.ok) {
            throw new Error(`Cập nhật hồ sơ thất bại: HTTP ${response.status}`);
        }

        const body = await response.json().catch(() => null);
        if (body?.user) {
            this.setUser(body.user);
        }
        return true;
    }
}
