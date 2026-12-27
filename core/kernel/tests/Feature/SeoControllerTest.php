<?php

namespace Tests\Feature;

use App\Models\ModuleRegistry;
use App\Models\SiteSetting;
use Tests\TestCase;

class SeoControllerTest extends TestCase
{
    private array $originalSite = [];
    private array $originalDefaultHomeIds = [];
    private array $createdModuleIds = [];

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('app.url', 'https://seo.modular-os.test');
        $this->originalSite = SiteSetting::getConfig();
        $this->originalDefaultHomeIds = ModuleRegistry::query()
            ->where('is_default_home', true)
            ->pluck('module_id')
            ->all();

        ModuleRegistry::query()->update(['is_default_home' => false]);
        SiteSetting::setMany([
            'site_name' => 'ModularOS',
            'site_tagline' => 'Microkernel Website Engine',
            'maintenance_mode' => false,
        ]);
    }

    protected function tearDown(): void
    {
        if (!empty($this->createdModuleIds)) {
            ModuleRegistry::query()->whereIn('module_id', $this->createdModuleIds)->delete();
        }
        ModuleRegistry::query()->update(['is_default_home' => false]);
        if (!empty($this->originalDefaultHomeIds)) {
            ModuleRegistry::query()->whereIn('module_id', $this->originalDefaultHomeIds)->update(['is_default_home' => true]);
        }
        SiteSetting::setMany($this->originalSite);
        parent::tearDown();
    }

    private function createModule(array $overrides): ModuleRegistry
    {
        $id = $overrides['module_id'];
        ModuleRegistry::query()->where('module_id', $id)->delete();
        $this->createdModuleIds[] = $id;

        return ModuleRegistry::create(array_merge([
            'name' => 'Test Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$id}/index.html",
            'is_active' => true,
            'is_default_home' => false,
            'requires_auth' => false,
        ], $overrides));
    }

    public function test_root_without_default_home_returns_noindex_maintenance_and_no_cookies(): void
    {
        $this->createModule([
            'module_id' => 'seo-secret-mod',
            'name' => 'TopSecretInternalModule',
            'requires_auth' => true,
        ]);

        $response = $this->get('/');
        $response->assertStatus(200);
        $this->assertStringContainsString('text/html', (string) $response->headers->get('Content-Type'));
        $this->assertEmpty($response->headers->getCookies());
        $body = $response->getContent();
        $this->assertStringContainsString('<meta name="robots" content="noindex, nofollow" />', $body);
        $this->assertStringContainsString('System Under Maintenance', $body);
        $this->assertStringNotContainsString('TopSecretInternalModule', $body);
        $this->assertStringNotContainsString('rel="canonical"', $body);
    }

    public function test_root_with_public_default_home_injects_seo_meta_and_preserves_dollar_sign(): void
    {
        SiteSetting::setMany([
            'site_name' => 'Acme $1 Ops',
            'site_tagline' => 'Fast modular sites',
            'maintenance_mode' => false,
        ]);
        $this->createModule([
            'module_id' => 'seo-public-home',
            'name' => 'Public Home',
            'is_default_home' => true,
            'requires_auth' => false,
        ]);

        $response = $this->get('/');
        $response->assertStatus(200);
        $body = $response->getContent();
        $this->assertStringContainsString('<title>Acme $1 Ops — Fast modular sites</title>', $body);
        $this->assertStringContainsString('<meta name="robots" content="index, follow" />', $body);
        $this->assertStringContainsString('<meta property="og:title" content="Acme $1 Ops — Fast modular sites" />', $body);
        $this->assertStringContainsString('<link rel="canonical" href="https://seo.modular-os.test/" />', $body);
        $this->assertStringContainsString('<noscript><main><h1>Acme $1 Ops</h1>', $body);
    }

    public function test_root_with_private_default_home_or_maintenance_hides_module_name(): void
    {
        $this->createModule([
            'module_id' => 'seo-priv-home',
            'name' => 'PrivateVaultHome',
            'is_default_home' => true,
            'requires_auth' => true,
        ]);

        $body = $this->get('/')->assertStatus(200)->getContent();
        $this->assertStringContainsString('noindex, nofollow', $body);
        $this->assertStringNotContainsString('PrivateVaultHome', $body);

        ModuleRegistry::query()->where('module_id', 'seo-priv-home')->update(['requires_auth' => false]);
        SiteSetting::setMany(['maintenance_mode' => true]);

        $maintBody = $this->get('/')->assertStatus(200)->getContent();
        $this->assertStringContainsString('noindex, nofollow', $maintBody);
        $this->assertStringContainsString('System Under Maintenance', $maintBody);
        $this->assertStringNotContainsString('PrivateVaultHome', $maintBody);
    }

    public function test_module_route_injects_public_meta_and_hides_private_or_inactive(): void
    {
        $this->createModule([
            'module_id' => 'seo-pub-page',
            'name' => 'Docs Portal',
            'requires_auth' => false,
            'is_active' => true,
        ]);
        $this->createModule([
            'module_id' => 'seo-priv-page',
            'name' => 'SecretBillingPanel',
            'requires_auth' => true,
            'is_active' => true,
        ]);
        $this->createModule([
            'module_id' => 'seo-off-page',
            'name' => 'DisabledDraftPage',
            'requires_auth' => false,
            'is_active' => false,
        ]);

        $pub = $this->get('/m/seo-pub-page')->assertStatus(200)->getContent();
        $this->assertStringContainsString('<title>Docs Portal — ModularOS</title>', $pub);
        $this->assertStringContainsString('<meta name="robots" content="index, follow" />', $pub);
        $this->assertStringContainsString('<meta property="og:title" content="Docs Portal — ModularOS" />', $pub);
        $this->assertStringContainsString('<link rel="canonical" href="https://seo.modular-os.test/m/seo-pub-page" />', $pub);

        $priv = $this->get('/m/seo-priv-page')->assertStatus(200)->getContent();
        $this->assertStringContainsString('noindex, nofollow', $priv);
        $this->assertStringNotContainsString('SecretBillingPanel', $priv);

        $off = $this->get('/m/seo-off-page')->assertStatus(200)->getContent();
        $this->assertStringContainsString('noindex, nofollow', $off);
        $this->assertStringNotContainsString('DisabledDraftPage', $off);

        $unknown = $this->get('/m/unknown-page')->assertStatus(200)->getContent();
        $this->assertStringContainsString('noindex, nofollow', $unknown);
    }

    public function test_robots_and_sitemap_respect_visibility_and_maintenance(): void
    {
        $this->createModule([
            'module_id' => 'seo-map-home',
            'name' => 'Map Home',
            'is_default_home' => true,
            'requires_auth' => false,
            'is_active' => true,
        ]);
        $this->createModule([
            'module_id' => 'seo-map-priv',
            'name' => 'Map Private',
            'requires_auth' => true,
            'is_active' => true,
        ]);
        $this->createModule([
            'module_id' => 'seo-map-off',
            'name' => 'Map Off',
            'requires_auth' => false,
            'is_active' => false,
        ]);

        $robots = $this->get('/robots.txt');
        $robots->assertStatus(200);
        $this->assertStringContainsString('text/plain', (string) $robots->headers->get('Content-Type'));
        $this->assertStringContainsString('Disallow: /admin', $robots->getContent());
        $this->assertStringContainsString('Disallow: /api/', $robots->getContent());
        $this->assertStringContainsString('Disallow: /modules/', $robots->getContent());
        $this->assertStringContainsString('Sitemap: https://seo.modular-os.test/sitemap.xml', $robots->getContent());

        $sitemap = $this->get('/sitemap.xml');
        $sitemap->assertStatus(200);
        $this->assertStringContainsString('application/xml', (string) $sitemap->headers->get('Content-Type'));
        $xml = $sitemap->getContent();
        $this->assertStringContainsString('<loc>https://seo.modular-os.test/</loc>', $xml);
        $this->assertStringContainsString('<loc>https://seo.modular-os.test/m/seo-map-home</loc>', $xml);
        $this->assertStringNotContainsString('seo-map-priv', $xml);
        $this->assertStringNotContainsString('seo-map-off', $xml);

        SiteSetting::setMany(['maintenance_mode' => true]);

        $maintRobots = $this->get('/robots.txt')->assertStatus(200)->getContent();
        $this->assertSame("User-agent: *\nDisallow: /\n", $maintRobots);
        $this->assertStringNotContainsString('Sitemap:', $maintRobots);

        $maintSitemap = $this->get('/sitemap.xml')->assertStatus(200)->getContent();
        $this->assertStringNotContainsString('<url>', $maintSitemap);
    }
}
