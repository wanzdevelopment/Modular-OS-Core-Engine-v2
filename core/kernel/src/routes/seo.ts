import fs from 'node:fs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import type { KernelConfig } from '../config.js';
import { toBool } from '../db/knex.js';
import { escapeHtml, escapeXml } from '../services/crypto.js';
import { getSiteConfig } from '../services/siteSettings.js';
import type { ModuleRow } from '../types.js';

const FALLBACK_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>ModularOS</title></head><body><div id="root"></div></body></html>';

function resolveBaseUrl(req: FastifyRequest, config: KernelConfig): string {
  if (config.appUrl.startsWith('http://') || config.appUrl.startsWith('https://')) {
    return config.appUrl;
  }
  const proto = req.protocol || 'http';
  const host = req.headers.host || 'localhost';
  return `${proto}://${host}`;
}

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString().slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}

export function registerSeoRoutes(
  app: FastifyInstance,
  deps: { db: Knex; config: KernelConfig }
) {
  const { db, config } = deps;

  app.get('/robots.txt', async (req, reply) => {
    const site = await getSiteConfig(db);
    const body = site.maintenance_mode
      ? 'User-agent: *\nDisallow: /\n'
      : [
          'User-agent: *',
          'Allow: /',
          'Disallow: /admin',
          'Disallow: /api/',
          'Disallow: /modules/',
          `Sitemap: ${resolveBaseUrl(req, config)}/sitemap.xml`,
          '',
        ].join('\n');

    return reply
      .header('Content-Type', 'text/plain; charset=UTF-8')
      .header('Cache-Control', 'no-cache')
      .code(200)
      .send(body);
  });

  app.get('/sitemap.xml', async (req, reply) => {
    const site = await getSiteConfig(db);
    const baseUrl = resolveBaseUrl(req, config);
    const urls: Array<{ loc: string; lastmod: string }> = [];

    if (!site.maintenance_mode) {
      const modules = await db<ModuleRow>('modules_registry')
        .where('is_active', true)
        .where('requires_auth', false)
        .orderBy('module_id', 'asc')
        .select('module_id', 'is_default_home', 'updated_at');

      const home = modules.find((m) => toBool(m.is_default_home));
      if (home) {
        urls.push({ loc: `${baseUrl}/`, lastmod: formatDate(home.updated_at) });
      }
      for (const m of modules) {
        urls.push({ loc: `${baseUrl}/m/${encodeURIComponent(m.module_id)}`, lastmod: formatDate(m.updated_at) });
      }
    }

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls.map((u) => `  <url><loc>${escapeXml(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`),
      '</urlset>',
    ];

    return reply
      .header('Content-Type', 'application/xml; charset=UTF-8')
      .header('Cache-Control', 'no-cache')
      .code(200)
      .send(lines.join('\n') + '\n');
  });

  async function renderShell(req: FastifyRequest, reply: import('fastify').FastifyReply, moduleId: string | null) {
    let html = FALLBACK_HTML;
    try {
      if (fs.existsSync(config.shellIndexPath)) {
        html = fs.readFileSync(config.shellIndexPath, 'utf8');
      }
    } catch {
      html = FALLBACK_HTML;
    }

    const site = await getSiteConfig(db);
    const siteName = site.site_name || 'ModularOS';
    const siteTagline = site.site_tagline || '';
    const maintenance = Boolean(site.maintenance_mode);
    const baseUrl = resolveBaseUrl(req, config);

    let title = siteName;
    let description = siteTagline || siteName;
    let robots = 'noindex, nofollow';
    let canonical: string | null = null;
    let noscript = '';

    if (moduleId === null) {
      const home = await db<ModuleRow>('modules_registry')
        .where('is_active', true)
        .where('is_default_home', true)
        .first('module_id', 'name', 'requires_auth');

      if (!maintenance && home && !toBool(home.requires_auth)) {
        title = siteTagline ? `${siteName} — ${siteTagline}` : siteName;
        description = siteTagline || siteName;
        robots = 'index, follow';
        canonical = `${baseUrl}/`;
        noscript = `<noscript><main><h1>${escapeHtml(siteName)}</h1><p>${escapeHtml(description)}</p></main></noscript>`;
      } else {
        title = `${siteName} — Maintenance`;
        description = 'This site is currently undergoing scheduled maintenance.';
        robots = 'noindex, nofollow';
        noscript = '<noscript><main><h1>System Under Maintenance</h1><p>This site is currently undergoing scheduled maintenance.</p></main></noscript>';
      }
    } else {
      const mod = await db<ModuleRow>('modules_registry')
        .where('module_id', moduleId)
        .where('is_active', true)
        .where('requires_auth', false)
        .first('module_id', 'name');

      if (!maintenance && mod) {
        title = `${mod.name} — ${siteName}`;
        description = siteTagline ? `${mod.name} — ${siteTagline}` : mod.name;
        robots = 'index, follow';
        canonical = `${baseUrl}/m/${encodeURIComponent(mod.module_id)}`;
        noscript = `<noscript><main><h1>${escapeHtml(mod.name)}</h1><p>${escapeHtml(description)}</p></main></noscript>`;
      } else {
        title = siteName;
        description = siteTagline || siteName;
        robots = 'noindex, nofollow';
        noscript = maintenance ? '<noscript><main><h1>System Under Maintenance</h1></main></noscript>' : '';
      }
    }

    const headTags = [
      `<meta name="description" content="${escapeHtml(description)}" />`,
      `<meta name="robots" content="${escapeHtml(robots)}" />`,
      ...(canonical ? [`<link rel="canonical" href="${escapeHtml(canonical)}" />`] : []),
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:type" content="website" />`,
      ...(canonical ? [`<meta property="og:url" content="${escapeHtml(canonical)}" />`] : []),
      '<meta name="twitter:card" content="summary" />',
    ];

    const escapedTitle = escapeHtml(title);
    const metaBlock = `\n    ${headTags.join('\n    ')}\n  `;

    // Function replacers guarantee '$' in site/module names is preserved verbatim.
    html = html.replace(/<title>.*?<\/title>/is, () => `<title>${escapedTitle}</title>`);
    html = html.replace(/<\/head>/i, () => `${metaBlock}</head>`);
    if (noscript) {
      html = html.replace(/<div\s+id=["']root["']\s*><\/div>/i, () => `<div id="root">${noscript}</div>`);
    }

    return reply
      .header('Content-Type', 'text/html; charset=UTF-8')
      .header('Cache-Control', 'no-cache')
      .code(200)
      .send(html);
  }

  app.get('/', async (req, reply) => renderShell(req, reply, null));
  app.get('/m/:moduleId', async (req, reply) => {
    const { moduleId } = req.params as { moduleId: string };
    if (!/^[a-z0-9][a-z0-9\-_]*$/.test(moduleId)) {
      return renderShell(req, reply, '__invalid__');
    }
    return renderShell(req, reply, moduleId);
  });
}
