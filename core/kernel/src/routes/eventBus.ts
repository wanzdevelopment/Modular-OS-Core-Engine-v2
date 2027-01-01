import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { KernelConfig } from '../config.js';
import { matchesEventPattern, parseJson } from '../db/knex.js';
import type { GatekeeperRequest } from '../middleware/gatekeeper.js';
import type { EventBusService } from '../services/eventBus.js';
import type { EventScope } from '../types.js';

const publishSchema = z.object({
  event: z.string().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9_:\-.]*$/),
  payload: z.record(z.string(), z.unknown()),
  scope: z.enum(['public', 'user', 'admin']).optional(),
  target_user_id: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().int().positive().nullable().optional()
  ),
});

export function registerEventBusRoutes(
  app: FastifyInstance,
  deps: {
    eventBus: EventBusService;
    config: KernelConfig;
    gatekeeper: (req: GatekeeperRequest, reply: import('fastify').FastifyReply) => Promise<void>;
  }
) {
  const { eventBus, config, gatekeeper } = deps;

  app.post('/api/event-bus/publish', { preHandler: [gatekeeper] }, async (req, reply) => {
    const parsed = publishSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const currentModule = (req as GatekeeperRequest).currentModule;
    const sourceModuleId = currentModule?.module_id || 'unknown';
    const eventName = parsed.data.event;
    const scope: EventScope = parsed.data.scope ?? 'public';

    const upperEvent = eventName.toUpperCase();
    for (const prefix of config.eventBus.reservedPrefixes) {
      if (upperEvent.startsWith(prefix.toUpperCase())) {
        return reply.code(403).send({
          success: false,
          error_code: 'RESERVED_CORE_EVENT',
          message: `Event [${eventName}] belongs to a reserved core namespace.`,
        });
      }
    }

    const allowedEvents = currentModule ? parseJson<string[] | null>(currentModule.allowed_events, null) : null;
    if (allowedEvents !== null && !matchesEventPattern(allowedEvents, eventName)) {
      return reply.code(403).send({
        success: false,
        error_code: 'EVENT_NOT_ALLOWED',
        message: `Module [${sourceModuleId}] is not permitted to publish [${eventName}].`,
      });
    }

    const allowedScopes =
      (currentModule ? parseJson<string[] | null>(currentModule.allowed_scopes, null) : null) ??
      config.eventBus.defaultAllowedScopes;

    if (!allowedScopes.includes(scope)) {
      return reply.code(403).send({
        success: false,
        error_code: 'SCOPE_NOT_ALLOWED',
        message: `Module [${sourceModuleId}] is not permitted to publish with scope [${scope}].`,
      });
    }

    const event = await eventBus.publish(
      eventName,
      parsed.data.payload,
      sourceModuleId,
      scope,
      parsed.data.target_user_id ?? null
    );

    return reply.code(201).send({
      success: true,
      message: `Event [${eventName}] published via the Redis Event Bus.`,
      event,
    });
  });
}
