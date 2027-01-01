import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import { recordAuditLog } from '../services/audit.js';
import type { EventBusService } from '../services/eventBus.js';
import { getSiteConfig, setSiteConfig } from '../services/siteSettings.js';

const siteSettingsSchema = z.object({
  site_name: z.string().min(1).max(80),
  site_tagline: z.string().max(160).nullable().optional(),
  maintenance_mode: z.boolean(),
  public_nav: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        module_id: z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9\-_]*$/),
      })
    )
    .max(12)
    .nullable()
    .optional(),
});

export function registerAdminSiteRoutes(
  app: FastifyInstance,
  deps: {
    db: Knex;
    eventBus: EventBusService;
    adminOnly: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
  }
) {
  const { db, eventBus, adminOnly } = deps;

  app.get('/api/admin/site-settings', { preHandler: adminOnly }, async () => {
    const site = await getSiteConfig(db);
    return { success: true, site };
  });

  app.put('/api/admin/site-settings', { preHandler: adminOnly }, async (req, reply) => {
    const parsed = siteSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const nav = (data.public_nav ?? []).map((item) => ({
      label: item.label.trim(),
      module_id: item.module_id,
    }));

    const site = await setSiteConfig(db, {
      site_name: data.site_name.trim(),
      site_tagline: (data.site_tagline ?? '').trim(),
      maintenance_mode: data.maintenance_mode,
      public_nav: nav,
    });

    await recordAuditLog(db, req, 'site.updated', 'site', 'settings', {
      maintenance_mode: site.maintenance_mode,
      nav_count: nav.length,
    });

    await eventBus.publish('SITE_SETTINGS_UPDATED', site as unknown as Record<string, unknown>, 'core-admin');

    return {
      success: true,
      message: 'Site settings saved.',
      site,
    };
  });
}
