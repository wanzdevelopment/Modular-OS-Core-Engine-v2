import React, { useEffect, useState, useRef } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { Loader2 } from 'lucide-react';
import { ErrorBoundary } from './ErrorBoundary';
import { isSafeModuleUrl } from '../core/moduleUrl';

const ALLOWED_EXTERNAL_ORIGINS = (import.meta.env.VITE_ALLOWED_MODULE_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

/**
 * UniversalModuleLoader: Supports sandboxed iframe, web-component, and federation mounts.
 */
function UniversalModuleLoaderContent({ moduleConfig, fullscreen = false }) {
  const { module_id, name, frontend_type, remote_entry_url, requires_auth } = moduleConfig;
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(!!CoreAuth.getUser());
  const [federationComponent, setFederationComponent] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const containerRef = useRef(null);
  const iframeRef = useRef(null);

  const isUrlSafe = isSafeModuleUrl(remote_entry_url, window.location.origin, ALLOWED_EXTERNAL_ORIGINS);

  if (loadError) {
    throw loadError;
  }

  useEffect(() => {
    const handleAuthChange = () => setIsAuthenticated(!!CoreAuth.getUser());
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
    return () => window.removeEventListener('MODULAR_OS_AUTH_CHANGED', handleAuthChange);
  }, []);

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setLoadError(null);

    if (!isUrlSafe || (requires_auth && !isAuthenticated)) {
      setIsLoading(false);
      return;
    }

    const loadModule = async () => {
      try {
        if (frontend_type === 'iframe') {
          if (isMounted) setIsLoading(false);
        } else if (frontend_type === 'web-component') {
          if (!document.querySelector(`script[data-module="${module_id}"]`)) {
            const script = document.createElement('script');
            script.src = remote_entry_url;
            script.async = true;
            script.dataset.module = module_id;

            await new Promise((resolve, reject) => {
              script.onload = resolve;
              script.onerror = () => reject(new Error(`Failed to load web component: ${remote_entry_url}`));
              document.head.appendChild(script);
            });
          }
          if (isMounted) setIsLoading(false);
        } else if (frontend_type === 'federation') {
          const remoteModule = await import(/* @vite-ignore */ remote_entry_url);
          const Component = remoteModule.default || remoteModule;
          if (isMounted) {
            setFederationComponent(() => Component);
            setIsLoading(false);
          }
        }
      } catch (err) {
        if (isMounted) {
          setIsLoading(false);
          setLoadError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };

    loadModule();
    return () => { isMounted = false; };
  }, [module_id, frontend_type, remote_entry_url, requires_auth, isAuthenticated, isUrlSafe]);

  useEffect(() => {
    if (frontend_type !== 'iframe') return;
    const handleIframeBridge = (event) => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) return;
      if (event.data?.type === 'MODULAR_OS_REQUIRE_LOGIN') {
        CoreAuth.requireLogin();
      }
    };
    window.addEventListener('message', handleIframeBridge);
    return () => window.removeEventListener('message', handleIframeBridge);
  }, [frontend_type]);

  if (requires_auth && !isAuthenticated) {
    return (
      <div style={{ maxWidth: '520px', margin: '32px auto' }}>
        <div className="mos-callout is-accent">
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>Authentication required</strong>
            <span style={{ color: 'var(--text-1)', fontSize: '12.5px' }}>
              Module <code>{module_id}</code> requires a valid CAMS JWT session.
            </span>
          </div>
          <button type="button" onClick={() => CoreAuth.requireLogin()} className="mos-btn mos-btn-primary mos-btn-sm">
            Sign In
          </button>
        </div>
      </div>
    );
  }

  if (!isUrlSafe) {
    return (
      <div style={{ maxWidth: '600px', margin: '32px auto' }}>
        <div className="mos-callout is-err">
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>Blocked module entry URL</strong>
            <span style={{ color: 'var(--text-1)', fontSize: '12.5px' }}>
              Entry URL for <code>{module_id}</code> failed origin allowlist validation.
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      width: '100%',
      height: fullscreen ? '100vh' : 'auto',
      minHeight: fullscreen ? '100vh' : 'calc(100vh - 180px)',
      position: 'relative',
    }}>
      {isLoading && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          background: 'var(--bg-0)',
          color: 'var(--text-1)',
          fontFamily: 'var(--font-mono)',
          fontSize: '12px',
          zIndex: 10,
        }}>
          <Loader2 size={15} className="animate-spin" style={{ color: 'var(--accent)' }} />
          <span>Mounting {module_id} ({frontend_type})...</span>
        </div>
      )}

      {frontend_type === 'iframe' && (
        <iframe
          ref={iframeRef}
          src={remote_entry_url}
          title={name}
          sandbox="allow-scripts allow-forms allow-popups"
          referrerPolicy="no-referrer"
          style={{
            width: '100%',
            height: fullscreen ? '100vh' : 'calc(100vh - 180px)',
            border: fullscreen ? 'none' : '1px solid var(--border)',
            borderRadius: fullscreen ? '0px' : '4px',
            display: 'block',
            background: 'var(--bg-0)',
          }}
          onLoad={() => setIsLoading(false)}
        />
      )}

      {frontend_type === 'web-component' && (
        <div ref={containerRef} style={{ width: '100%', minHeight: fullscreen ? '100vh' : 'calc(100vh - 180px)' }}>
          {React.createElement(`modular-${module_id}`, { 'data-module-id': module_id })}
        </div>
      )}

      {frontend_type === 'federation' && federationComponent && (
        <div style={{ width: '100%', minHeight: fullscreen ? '100vh' : 'calc(100vh - 180px)' }}>
          {React.createElement(federationComponent, { bridge: CoreBridge, auth: CoreAuth })}
        </div>
      )}
    </div>
  );
}

export function UniversalModuleLoader({ moduleConfig, fullscreen = false }) {
  if (!moduleConfig) return null;

  return (
    <ErrorBoundary moduleId={moduleConfig.module_id} moduleName={moduleConfig.name}>
      <UniversalModuleLoaderContent moduleConfig={moduleConfig} fullscreen={fullscreen} />
    </ErrorBoundary>
  );
}
