import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export interface SignRequestParams {
    method: string;
    path: string;
    body: string;
    secret: string;
    timestamp?: string;
    nonce?: string;
}

export interface SignedHeaders {
    timestamp: string;
    nonce: string;
    signature: string;
}

export interface PublishEventParams {
    gatewayUrl: string;
    moduleId: string;
    moduleSecret: string;
    event: string;
    payload: Record<string, unknown>;
    bearerToken?: string;
    scope?: 'public' | 'user' | 'admin';
    targetUserId?: number | null;
    fetchImpl?: typeof fetch;
}

/**
 * Compute canonical v2 HMAC-SHA256 signature for Core GatekeeperMiddleware.
 */
export function signGatewayRequest(params: SignRequestParams): SignedHeaders {
    const timestamp = params.timestamp ?? Date.now().toString();
    const nonce = params.nonce ?? randomUUID();
    const normalizedPath = '/' + params.path.replace(/^\/+/, '');
    const canonical = [
        params.method.toUpperCase(),
        normalizedPath,
        timestamp,
        nonce,
        params.body,
    ].join('\n');

    const signature = createHmac('sha256', params.secret).update(canonical).digest('hex');
    return { timestamp, nonce, signature };
}

export interface VerifyWebhookParams {
    method?: string;
    path: string;
    timestamp: string;
    nonce: string;
    signature: string;
    body: string;
    secret: string;
    maxSkewSeconds?: number;
}

/**
 * Verify an inbound signed webhook dispatched by Core Kernel EventBusService.
 */
export function verifyKernelWebhook(params: VerifyWebhookParams): boolean {
    if (!params.secret || !params.timestamp || !params.nonce || !params.signature) {
        return false;
    }
    if (!/^\d+$/.test(params.timestamp)) {
        return false;
    }
    const rawTs = Number(params.timestamp);
    const tsSec = rawTs > 1_000_000_000_000 ? Math.floor(rawTs / 1000) : rawTs;
    const maxSkew = params.maxSkewSeconds ?? 60;
    if (Math.abs(Math.floor(Date.now() / 1000) - tsSec) > maxSkew) {
        return false;
    }

    const expected = signGatewayRequest({
        method: params.method ?? 'POST',
        path: params.path,
        body: params.body,
        secret: params.secret,
        timestamp: params.timestamp,
        nonce: params.nonce,
    }).signature;

    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(params.signature, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Publish an event from a trusted module backend to the Core Gateway via Zero-Trust HMAC.
 */
export async function publishEvent(params: PublishEventParams): Promise<unknown> {
    if (!params.moduleSecret) {
        throw new Error('MODULE_SECRET is required to publish signed events.');
    }

    const baseUrl = params.gatewayUrl.replace(/\/+$/, '');
    const bodyObj: Record<string, unknown> = {
        event: params.event,
        payload: params.payload,
        scope: params.scope ?? 'public',
    };
    if (params.targetUserId !== undefined && params.targetUserId !== null) {
        bodyObj.target_user_id = params.targetUserId;
    }

    const rawBody = JSON.stringify(bodyObj);
    const { timestamp, nonce, signature } = signGatewayRequest({
        method: 'POST',
        path: '/api/event-bus/publish',
        body: rawBody,
        secret: params.moduleSecret,
    });

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Module-ID': params.moduleId,
        'X-Timestamp': timestamp,
        'X-Nonce': nonce,
        'X-HMAC-Signature': signature,
    };
    if (params.bearerToken) {
        headers.Authorization = `Bearer ${params.bearerToken}`;
    }

    const doFetch = params.fetchImpl ?? fetch;
    const response = await doFetch(`${baseUrl}/event-bus/publish`, {
        method: 'POST',
        headers,
        body: rawBody,
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`Gateway rejected event (${response.status}): ${text}`);
    }

    return response.json();
}
