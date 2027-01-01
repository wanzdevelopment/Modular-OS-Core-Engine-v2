import type { Knex } from 'knex';
import { parseJson, toJsonParam } from '../db/knex.js';
import type { SiteConfig } from '../types.js';

export const DEFAULT_SITE: SiteConfig = {
  site_name: 'ModularOS',
  site_tagline: 'Microkernel Website Engine',
  maintenance_mode: false,
  public_nav: [],
};

const ALLOWED_KEYS: Array<keyof SiteConfig> = [
  'site_name',
  'site_tagline',
  'maintenance_mode',
  'public_nav',
];

export async function getSiteConfig(db: Knex): Promise<SiteConfig> {
  const config: SiteConfig = { ...DEFAULT_SITE, public_nav: [] };
  try {
    const rows = await db('site_settings').whereIn('key', ALLOWED_KEYS).select('key', 'value');
    for (const row of rows) {
      const key = row.key as keyof SiteConfig;
      const val = parseJson(row.value, config[key]);
      (config as unknown as Record<string, unknown>)[key] = val;
    }
  } catch (err) {
    console.warn('[core-kernel] SiteSetting read failed:', (err as Error).message);
  }
  return config;
}

export async function setSiteConfig(db: Knex, pairs: Partial<SiteConfig>): Promise<SiteConfig> {
  const now = new Date();
  await db.transaction(async (trx) => {
    for (const key of ALLOWED_KEYS) {
      if (!(key in pairs)) continue;
      const existing = await trx('site_settings').where('key', key).first();
      const serialized = toJsonParam(pairs[key]);
      if (existing) {
        await trx('site_settings').where('key', key).update({ value: serialized, updated_at: now });
      } else {
        await trx('site_settings').insert({ key, value: serialized, updated_at: now });
      }
    }
  });
  return getSiteConfig(db);
}
