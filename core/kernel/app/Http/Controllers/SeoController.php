<?php

namespace App\Http\Controllers;

use App\Models\ModuleRegistry;
use App\Models\SiteSetting;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class SeoController extends Controller
{
    private const FALLBACK_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>ModularOS</title></head><body><div id="root"></div></body></html>';

    public function robots(Request $request): Response
    {
        $site = SiteSetting::getConfig();
        $maintenance = (bool) ($site['maintenance_mode'] ?? false);

        if ($maintenance) {
            $body = "User-agent: *\nDisallow: /\n";
        } else {
            $sitemapUrl = $this->baseUrl($request) . '/sitemap.xml';
            $body = implode("\n", [
                'User-agent: *',
                'Allow: /',
                'Disallow: /admin',
                'Disallow: /api/',
                'Disallow: /modules/',
                "Sitemap: {$sitemapUrl}",
                '',
            ]);
        }

        return response($body, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'no-cache',
        ]);
    }

    public function sitemap(Request $request): Response
    {
        $site = SiteSetting::getConfig();
        $maintenance = (bool) ($site['maintenance_mode'] ?? false);
        $baseUrl = $this->baseUrl($request);

        $urls = [];
        if (!$maintenance) {
            $modules = ModuleRegistry::query()
                ->where('is_active', true)
                ->where('requires_auth', false)
                ->orderBy('module_id')
                ->get(['module_id', 'is_default_home', 'updated_at']);

            $home = $modules->firstWhere('is_default_home', true);
            if ($home) {
                $urls[] = [
                    'loc' => $baseUrl . '/',
                    'lastmod' => $this->formatDate($home->updated_at),
                ];
            }

            foreach ($modules as $module) {
                $urls[] = [
                    'loc' => $baseUrl . '/m/' . rawurlencode((string) $module->module_id),
                    'lastmod' => $this->formatDate($module->updated_at),
                ];
            }
        }

        $lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ];
        foreach ($urls as $entry) {
            $loc = htmlspecialchars($entry['loc'], ENT_XML1 | ENT_QUOTES, 'UTF-8');
            $lines[] = "  <url><loc>{$loc}</loc><lastmod>{$entry['lastmod']}</lastmod></url>";
        }
        $lines[] = '</urlset>';

        return response(implode("\n", $lines) . "\n", 200, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'Cache-Control' => 'no-cache',
        ]);
    }

    public function renderShell(Request $request, ?string $moduleId = null): Response
    {
        $shellPath = public_path('shell/index.html');
        $html = is_file($shellPath) ? (string) file_get_contents($shellPath) : self::FALLBACK_HTML;

        $site = SiteSetting::getConfig();
        $siteName = (string) ($site['site_name'] ?? 'ModularOS');
        $siteTagline = (string) ($site['site_tagline'] ?? 'Microkernel Website Engine');
        $maintenance = (bool) ($site['maintenance_mode'] ?? false);
        $baseUrl = $this->baseUrl($request);

        $canonical = null;
        $noscript = '';

        if ($moduleId === null) {
            $home = ModuleRegistry::query()
                ->where('is_active', true)
                ->where('is_default_home', true)
                ->first(['module_id', 'name', 'requires_auth']);

            if (!$maintenance && $home && !$home->requires_auth) {
                $title = $siteTagline !== '' ? "{$siteName} — {$siteTagline}" : $siteName;
                $description = $siteTagline !== '' ? $siteTagline : $siteName;
                $robots = 'index, follow';
                $canonical = $baseUrl . '/';
                $noscript = '<noscript><main><h1>' . e($siteName) . '</h1><p>' . e($description) . '</p></main></noscript>';
            } else {
                $title = "{$siteName} — Maintenance";
                $description = 'This site is currently undergoing scheduled maintenance.';
                $robots = 'noindex, nofollow';
                $noscript = '<noscript><main><h1>System Under Maintenance</h1><p>This site is currently undergoing scheduled maintenance.</p></main></noscript>';
            }
        } else {
            $module = ModuleRegistry::query()
                ->where('module_id', $moduleId)
                ->where('is_active', true)
                ->where('requires_auth', false)
                ->first(['module_id', 'name']);

            if (!$maintenance && $module) {
                $title = "{$module->name} — {$siteName}";
                $description = $siteTagline !== '' ? "{$module->name} — {$siteTagline}" : (string) $module->name;
                $robots = 'index, follow';
                $canonical = $baseUrl . '/m/' . rawurlencode((string) $module->module_id);
                $noscript = '<noscript><main><h1>' . e((string) $module->name) . '</h1><p>' . e($description) . '</p></main></noscript>';
            } else {
                // Never leak private, inactive, or unknown module names.
                $title = $siteName;
                $description = $siteTagline !== '' ? $siteTagline : $siteName;
                $robots = 'noindex, nofollow';
                $noscript = $maintenance ? '<noscript><main><h1>System Under Maintenance</h1></main></noscript>' : '';
            }
        }

        $headTags = [
            '<meta name="description" content="' . e($description) . '" />',
            '<meta name="robots" content="' . e($robots) . '" />',
        ];
        if ($canonical !== null) {
            $headTags[] = '<link rel="canonical" href="' . e($canonical) . '" />';
        }
        $headTags[] = '<meta property="og:title" content="' . e($title) . '" />';
        $headTags[] = '<meta property="og:description" content="' . e($description) . '" />';
        $headTags[] = '<meta property="og:type" content="website" />';
        if ($canonical !== null) {
            $headTags[] = '<meta property="og:url" content="' . e($canonical) . '" />';
        }
        $headTags[] = '<meta name="twitter:card" content="summary" />';

        $escapedTitle = e($title);
        $metaBlock = "\n    " . implode("\n    ", $headTags) . "\n  ";

        // Use callbacks so '$' or '\' in site/module names are never treated as regex backreferences.
        $html = preg_replace_callback(
            '/<title>.*?<\/title>/is',
            static fn (): string => "<title>{$escapedTitle}</title>",
            $html,
            1
        ) ?? $html;

        $html = preg_replace_callback(
            '/<\/head>/i',
            static fn (): string => $metaBlock . '</head>',
            $html,
            1
        ) ?? $html;

        if ($noscript !== '') {
            $html = preg_replace_callback(
                '/<div\s+id=["\']root["\']\s*><\/div>/i',
                static fn (): string => '<div id="root">' . $noscript . '</div>',
                $html,
                1
            ) ?? $html;
        }

        return response($html, 200, [
            'Content-Type' => 'text/html; charset=UTF-8',
            'Cache-Control' => 'no-cache',
        ]);
    }

    private function baseUrl(Request $request): string
    {
        $configured = rtrim((string) config('app.url', ''), '/');
        if (str_starts_with($configured, 'http://') || str_starts_with($configured, 'https://')) {
            return $configured;
        }

        return rtrim($request->getSchemeAndHttpHost(), '/');
    }

    private function formatDate($timestamp): string
    {
        return $timestamp ? $timestamp->format('Y-m-d') : gmdate('Y-m-d');
    }
}
