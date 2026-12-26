/**
 * CoreAuth: Client-side CAMS identity helper (never holds HMAC secrets).
 */

export interface UserProfile {
    id: number | string;
    email: string;
    displayName: string;
    avatar?: string;
    globalRole: 'super_admin' | 'admin' | 'user';
}

export class CoreAuth {
    private static TOKEN_KEY = 'modular_os_cams_token';
    private static USER_KEY = 'modular_os_cams_user';

    public static getToken(): string | null {
        if (typeof window !== 'undefined' && window.localStorage) {
            return localStorage.getItem(this.TOKEN_KEY);
        }
        return null;
    }

    public static setToken(token: string): void {
        if (typeof window !== 'undefined' && window.localStorage) {
            localStorage.setItem(this.TOKEN_KEY, token);
            window.dispatchEvent(new CustomEvent('MODULAR_OS_AUTH_CHANGED', { detail: { token } }));
        }
    }

    public static clearToken(): void {
        if (typeof window !== 'undefined' && window.localStorage) {
            localStorage.removeItem(this.TOKEN_KEY);
            localStorage.removeItem(this.USER_KEY);
            window.dispatchEvent(new CustomEvent('MODULAR_OS_AUTH_CHANGED', { detail: { token: null } }));
        }
    }

    public static getUser(): UserProfile | null {
        const token = this.getToken();
        if (!token) return null;

        try {
            const parts = token.split('.');
            if (parts.length !== 3) {
                this.clearToken();
                return null;
            }
            const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
            const jsonPayload = decodeURIComponent(
                atob(padded)
                    .split('')
                    .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                    .join('')
            );
            const decoded = JSON.parse(jsonPayload);
            if (decoded.exp && decoded.exp * 1000 <= Date.now()) {
                this.clearToken();
                return null;
            }
            return {
                id: decoded.sub ?? decoded.user_id,
                email: decoded.email,
                displayName: decoded.display_name,
                avatar: decoded.avatar,
                globalRole: decoded.global_role || decoded.role || 'user',
            };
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
            // Opaque sandboxed iframes have origin "null" and must post with '*'; parent validates event.source.
            const targetOrigin = window.location.origin !== 'null' ? window.location.origin : '*';
            window.parent.postMessage({ type: 'MODULAR_OS_REQUIRE_LOGIN', payload: eventDetail }, targetOrigin);
        }

        window.dispatchEvent(new CustomEvent('MODULAR_OS_REQUIRE_LOGIN', { detail: eventDetail }));
    }

    public static async updateProfile(
        data: { displayName?: string; avatar?: string },
        gatewayUrl: string = '/api/core'
    ): Promise<boolean> {
        const token = this.getToken();
        if (!token) {
            this.requireLogin();
            return false;
        }

        const response = await fetch(`${gatewayUrl.replace(/\/+$/, '')}/extensions/cams/profile/update`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(data),
        });

        if (!response.ok) {
            throw new Error(`Cập nhật hồ sơ thất bại: HTTP ${response.status}`);
        }

        return true;
    }
}
