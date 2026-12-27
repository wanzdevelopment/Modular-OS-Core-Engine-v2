<?php

namespace App\Providers;

use App\Models\ExtensionRegistry;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;

/**
 * ExtensionServiceProvider: Auto-discovers core extensions and attaches live ext.active middleware.
 */
class ExtensionServiceProvider extends ServiceProvider
{
    protected string $extensionsBasePath;

    public function register(): void
    {
        $dockerPath = base_path('core/extensions');
        $monorepoPath = dirname(base_path()) . DIRECTORY_SEPARATOR . 'extensions';
        $this->extensionsBasePath = File::isDirectory($dockerPath) ? $dockerPath : $monorepoPath;
        $this->registerDynamicAutoloader();
    }

    /**
     * Dynamically register PSR-4 namespaces for core/extensions/* without editing composer.json.
     */
    protected function registerDynamicAutoloader(): void
    {
        if (!File::isDirectory($this->extensionsBasePath)) {
            return;
        }

        $mappings = [];
        foreach (File::directories($this->extensionsBasePath) as $dir) {
            $srcDir = $dir . DIRECTORY_SEPARATOR . 'src';
            if (!File::isDirectory($srcDir)) {
                continue;
            }

            $namespace = 'Extensions\\' . Str::studly(basename($dir)) . '\\';
            $manifestPath = $dir . DIRECTORY_SEPARATOR . 'extension.json';
            if (File::exists($manifestPath)) {
                $manifest = json_decode(File::get($manifestPath), true);
                if (!empty($manifest['namespace']) && is_string($manifest['namespace'])) {
                    $namespace = trim($manifest['namespace'], '\\') . '\\';
                }
            }

            $mappings[$namespace] = $srcDir . DIRECTORY_SEPARATOR;
        }

        if (empty($mappings)) {
            return;
        }

        spl_autoload_register(static function (string $class) use ($mappings): void {
            foreach ($mappings as $prefix => $baseDir) {
                if (!str_starts_with($class, $prefix)) {
                    continue;
                }
                $relative = substr($class, strlen($prefix));
                $file = $baseDir . str_replace('\\', DIRECTORY_SEPARATOR, $relative) . '.php';
                if (is_file($file)) {
                    require $file;
                }
                return;
            }
        });
    }

    public function boot(): void
    {
        if (!File::isDirectory($this->extensionsBasePath)) {
            return;
        }

        foreach (File::directories($this->extensionsBasePath) as $dir) {
            $this->loadExtensionFromDirectory($dir);
        }
    }

    protected function loadExtensionFromDirectory(string $directory): void
    {
        $manifestPath = $directory . DIRECTORY_SEPARATOR . 'extension.json';
        if (!File::exists($manifestPath)) {
            return;
        }

        $manifest = json_decode(File::get($manifestPath), true);
        if (!$manifest || empty($manifest['identifier'])) {
            Log::warning("Invalid extension manifest: {$manifestPath}");
            return;
        }

        $identifier = $manifest['identifier'];
        $name = $manifest['name'] ?? $identifier;

        try {
            ExtensionRegistry::firstOrCreate(
                ['identifier' => $identifier],
                ['name' => $name, 'is_active' => true]
            );
        } catch (\Throwable) {
            // Skip DB sync before initial migrations run.
        }

        $migrationsPath = $directory . DIRECTORY_SEPARATOR . 'database' . DIRECTORY_SEPARATOR . 'migrations';
        if (File::isDirectory($migrationsPath)) {
            $this->loadMigrationsFrom($migrationsPath);
        }

        $apiRoutesPath = $directory . DIRECTORY_SEPARATOR . 'routes' . DIRECTORY_SEPARATOR . 'api.php';
        if (File::exists($apiRoutesPath)) {
            $prefix = $manifest['routes_prefix'] ?? "api/extensions/{$identifier}";
            Route::prefix($prefix)
                ->middleware(['api', "ext.active:{$identifier}"])
                ->group($apiRoutesPath);
        }

        $webRoutesPath = $directory . DIRECTORY_SEPARATOR . 'routes' . DIRECTORY_SEPARATOR . 'web.php';
        if (File::exists($webRoutesPath)) {
            Route::middleware(['web', "ext.active:{$identifier}"])->group($webRoutesPath);
        }

        if (!empty($manifest['listeners']) && is_array($manifest['listeners'])) {
            foreach ($manifest['listeners'] as $eventName => $listenerClass) {
                if (class_exists($listenerClass)) {
                    Event::listen($eventName, $listenerClass);
                }
            }
        }
    }
}
