import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { KernelConfig } from '../config.js';
import { insertReturningId } from '../db/knex.js';
import { extractBearerToken, passesCsrfCheck, type AuthedRequest } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../services/crypto.js';
import type { EventBusService } from '../services/eventBus.js';
import type { JwtService } from '../services/jwt.js';
import type { UserRow } from '../types.js';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileSchema = z.object({
  displayName: z.string().min(1).max(100).nullable().optional(),
  avatar: z
    .string()
    .max(500)
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'Avatar must be an http or https URL.')
    .nullable()
    .optional(),
});

const passwordSchema = z
  .object({
    current_password: z.string().min(1),
    new_password: z.string().min(10).max(128),
    new_password_confirmation: z.string().min(10).max(128),
  })
  .refine((d) => d.new_password === d.new_password_confirmation, {
    message: 'Password confirmation does not match.',
    path: ['new_password_confirmation'],
  });

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

function formatUser(user: UserRow, includeStatus = false): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: Number(user.id),
    uuid: String(user.id),
    email: user.email,
    displayName: user.display_name,
    avatar: user.avatar ?? null,
    globalRole: user.global_role,
  };
  if (includeStatus) out.status = user.status;
  return out;
}

export function registerCamsExtension(
  app: FastifyInstance,
  deps: {
    db: Knex;
    jwt: JwtService;
    eventBus: EventBusService;
    config: KernelConfig;
    camsAuth: (req: AuthedRequest, reply: FastifyReply) => Promise<void>;
  }
) {
  const { db, jwt, eventBus, config, camsAuth } = deps;

  function isCookieSecure(req: FastifyRequest): boolean {
    if (typeof config.cookies.secure === 'boolean') return config.cookies.secure;
    return req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
  }

  function attachAuthCookies(
    reply: FastifyReply,
    req: FastifyRequest,
    accessToken: string,
    accessTtl: number,
    refreshToken: string,
    refreshTtl: number
  ) {
    const secure = isCookieSecure(req);
    reply.setCookie(config.cookies.accessName, accessToken, {
      path: '/',
      httpOnly: true,
      secure,
      sameSite: 'lax',
      maxAge: accessTtl,
    });
    reply.setCookie(config.cookies.refreshName, refreshToken, {
      path: '/api',
      httpOnly: true,
      secure,
      sameSite: 'strict',
      maxAge: refreshTtl,
    });
  }

  function clearAuthCookies(reply: FastifyReply, req: FastifyRequest) {
    const secure = isCookieSecure(req);
    reply.clearCookie(config.cookies.accessName, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
    reply.clearCookie(config.cookies.refreshName, { path: '/api', httpOnly: true, secure, sameSite: 'strict' });
  }

  app.post(
    '/api/extensions/cams/login',
    { config: { rateLimit: { max: config.cams.loginRateLimitPerMinute, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          success: false,
          message: 'Validation failed.',
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const email = parsed.data.email.trim().toLowerCase();
      const password = parsed.data.password;

      let user = await db<UserRow>('users').where('email', email).first();

      const canBootstrap =
        config.cams.superadminEnabled &&
        config.cams.superadminPassword !== '' &&
        email === config.cams.superadminEmail &&
        safeEqualStr(config.cams.superadminPassword, password);

      if (!user && canBootstrap) {
        console.warn('[core-kernel] CAMS Security Warning: Super Admin auto-bootstrap triggered. Disable CAMS_SUPERADMIN_ENABLED in production.', {
          email,
          ip: req.ip,
        });
        const now = new Date();
        const id = await insertReturningId(db, 'users', {
          email: config.cams.superadminEmail,
          password: await hashPassword(password),
          display_name: 'System Administrator',
          avatar: null,
          global_role: 'super_admin',
          status: 'active',
          created_at: now,
          updated_at: now,
        });
        user = await db<UserRow>('users').where('id', id).first();
      }

      if (!user || !(await verifyPassword(password, user.password))) {
        return reply.code(401).send({ success: false, message: 'Invalid email or password.' });
      }

      if (user.status !== 'active') {
        return reply.code(403).send({ success: false, message: 'Your account is inactive or banned.' });
      }

      await db('users').where('id', user.id).update({ last_login_at: new Date(), updated_at: new Date() });

      const access = await jwt.issue(user);
      const refresh = await jwt.issueRefreshToken(user, null, req.ip);
      attachAuthCookies(reply, req, access.token, access.expires_in, refresh.token, refresh.expires_in);

      return {
        success: true,
        message: 'Signed in successfully via CAMS.',
        token: access.token,
        expires_in: access.expires_in,
        user: formatUser(user),
      };
    }
  );

  app.post(
    '/api/extensions/cams/refresh',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!passesCsrfCheck(req, config)) {
        return reply.code(403).send({
          success: false,
          error_code: 'CSRF_CHECK_FAILED',
          message: 'CSRF validation failed.',
        });
      }

      const refreshCookie = req.cookies?.[config.cookies.refreshName] || '';
      const rotated = refreshCookie ? await jwt.rotateRefreshToken(refreshCookie, req.ip) : null;
      if (!rotated) {
        clearAuthCookies(reply, req);
        return reply.code(401).send({
          success: false,
          error_code: 'INVALID_REFRESH_TOKEN',
          message: 'Refresh token is missing, expired, or revoked.',
        });
      }

      attachAuthCookies(
        reply,
        req,
        rotated.access.token,
        rotated.access.expires_in,
        rotated.refresh.token,
        rotated.refresh.expires_in
      );

      return {
        success: true,
        expires_in: rotated.access.expires_in,
        user: formatUser(rotated.user),
      };
    }
  );

  // Logout lives outside camsAuth so expired access cookies still revoke refresh token families.
  app.post('/api/extensions/cams/logout', async (req, reply) => {
    const bearer = extractBearerToken(req);
    const accessCookie = req.cookies?.[config.cookies.accessName] || '';
    const refreshCookie = req.cookies?.[config.cookies.refreshName] || '';

    if (!bearer && (accessCookie || refreshCookie) && !passesCsrfCheck(req, config)) {
      return reply.code(403).send({
        success: false,
        error_code: 'CSRF_CHECK_FAILED',
        message: 'CSRF validation failed.',
      });
    }

    const tokenToRevoke = bearer || accessCookie;
    if (tokenToRevoke) {
      await jwt.revoke(tokenToRevoke);
    }
    if (refreshCookie) {
      await jwt.revokeRefreshToken(refreshCookie);
    }

    clearAuthCookies(reply, req);
    return {
      success: true,
      message: 'Signed out successfully. Session token revoked.',
    };
  });

  app.get('/api/extensions/cams/me', { preHandler: [camsAuth] }, async (req) => {
    return {
      success: true,
      user: formatUser((req as AuthedRequest).authUser!, true),
    };
  });

  app.post('/api/extensions/cams/profile/update', { preHandler: [camsAuth] }, async (req, reply) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const user = (req as AuthedRequest).authUser!;
    const updates: Record<string, unknown> = { updated_at: new Date() };
    if (parsed.data.displayName) updates.display_name = parsed.data.displayName;
    if ('avatar' in parsed.data) updates.avatar = parsed.data.avatar || null;

    await db('users').where('id', user.id).update(updates);
    const fresh = (await db<UserRow>('users').where('id', user.id).first())!;

    await eventBus.publish(
      'USER_PROFILE_UPDATED',
      {
        user_id: Number(fresh.id),
        uuid: String(fresh.id),
        email: fresh.email,
        display_name: fresh.display_name,
        avatar: fresh.avatar ?? null,
        global_role: fresh.global_role,
      },
      'cams',
      'user',
      Number(fresh.id)
    );

    return {
      success: true,
      message: 'Profile updated and synchronized across the ecosystem.',
      user: formatUser(fresh),
    };
  });

  app.post(
    '/api/extensions/cams/password',
    {
      preHandler: [camsAuth],
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const parsed = passwordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          success: false,
          message: 'Validation failed.',
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const user = (req as AuthedRequest).authUser!;
      if (!(await verifyPassword(parsed.data.current_password, user.password))) {
        return reply.code(422).send({
          success: false,
          message: 'Current password is incorrect.',
        });
      }

      await db('users').where('id', user.id).update({
        password: await hashPassword(parsed.data.new_password),
        updated_at: new Date(),
      });

      await jwt.revokeAllForUser(user.id);
      const access = await jwt.issue(user);
      const refresh = await jwt.issueRefreshToken(user, null, req.ip);
      attachAuthCookies(reply, req, access.token, access.expires_in, refresh.token, refresh.expires_in);

      return {
        success: true,
        message: 'Password updated and all other sessions signed out.',
        expires_in: access.expires_in,
        user: formatUser(user),
      };
    }
  );
}
