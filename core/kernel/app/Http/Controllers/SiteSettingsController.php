<?php

namespace App\Http\Controllers;

use App\Models\AuditLog;
use App\Models\SiteSetting;
use App\Services\EventBusService;
use Illuminate\Http\Request;

/**
 * SiteSettingsController: Public website identity, maintenance mode, and navigation builder.
 */
class SiteSettingsController extends Controller
{
    public function __construct(protected EventBusService $eventBus)
    {
    }

    public function show()
    {
        return response()->json([
            'success' => true,
            'site' => SiteSetting::getConfig(),
        ]);
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            'site_name' => ['required', 'string', 'max:80'],
            'site_tagline' => ['nullable', 'string', 'max:160'],
            'maintenance_mode' => ['required', 'boolean'],
            'public_nav' => ['nullable', 'array', 'max:12'],
            'public_nav.*.label' => ['required', 'string', 'max:40'],
            'public_nav.*.module_id' => ['required', 'string', 'max:100', 'regex:/^[a-z0-9][a-z0-9\-_]*$/'],
        ]);

        $nav = array_values(array_map(static fn(array $item): array => [
            'label' => trim($item['label']),
            'module_id' => $item['module_id'],
        ], $validated['public_nav'] ?? []));

        $site = SiteSetting::setMany([
            'site_name' => trim($validated['site_name']),
            'site_tagline' => trim((string) ($validated['site_tagline'] ?? '')),
            'maintenance_mode' => (bool) $validated['maintenance_mode'],
            'public_nav' => $nav,
        ]);

        AuditLog::record($request, 'site.updated', 'site', 'settings', [
            'maintenance_mode' => $site['maintenance_mode'],
            'nav_count' => count($nav),
        ]);

        $this->eventBus->publish('SITE_SETTINGS_UPDATED', $site, 'core-admin');

        return response()->json([
            'success' => true,
            'message' => 'Site settings saved.',
            'site' => $site,
        ]);
    }
}
