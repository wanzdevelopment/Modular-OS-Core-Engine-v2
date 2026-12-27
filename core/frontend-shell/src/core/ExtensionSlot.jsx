import React, { useEffect, useRef } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { useBootstrap } from './BootstrapContext';
import { isSafeModuleUrl } from './moduleUrl';
import { GlobalLoginModal } from '../../../extensions/cams/frontend/GlobalLoginModal.jsx';
import { ProfileModal } from '../../../extensions/cams/frontend/ProfileModal.jsx';
import { NotificationBell } from '../../../extensions/notification-center/frontend/NotificationBell.jsx';

const SLOT_REGISTRY = {
  'global-overlay': [
    { id: 'cams', key: 'cams-login', Component: GlobalLoginModal },
    { id: 'cams', key: 'cams-profile', Component: ProfileModal },
  ],
  'header-right': [
    { id: 'notification-center', Component: NotificationBell },
  ],
  'workspace-banner': [],
};

const BUILT_IN_IDS = new Set(['cams', 'notification-center']);
const ESM_EXT_RE = /\.(?:m?js)(?:[?#].*)?$/i;
const ALLOWED_EXTERNAL_ORIGINS = (import.meta.env.VITE_ALLOWED_MODULE_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function RuntimeExtensionMount({ extension, slot }) {
  const hostRef = useRef(null);
  const entryUrl = extension.entry_url;
  const isEsm = ESM_EXT_RE.test(entryUrl);

  useEffect(() => {
    if (!isEsm || !hostRef.current) return;
    let cancelled = false;
    let cleanup = null;
    const container = hostRef.current;

    import(/* @vite-ignore */ entryUrl)
      .then((mod) => {
        if (cancelled) return;
        if (typeof mod?.mount === 'function') {
          const maybeCleanup = mod.mount(container, { extension, CoreBridge, CoreAuth });
          if (typeof maybeCleanup === 'function') cleanup = maybeCleanup;
        }
      })
      .catch((err) => {
        console.warn(`[ExtensionSlot] Failed to load [${extension.identifier}]:`, err?.message || err);
      });

    return () => {
      cancelled = true;
      try {
        if (typeof cleanup === 'function') cleanup();
      } catch {
        // Ignore cleanup errors from third-party extensions
      }
      container.replaceChildren();
    };
  }, [entryUrl, extension, isEsm]);

  if (isEsm) {
    return <div ref={hostRef} data-extension-id={extension.identifier} data-extension-slot={slot} />;
  }

  const frameStyle = slot === 'workspace-banner'
    ? { width: '100%', height: '48px', border: 0, display: 'block', borderBottom: '1px solid var(--border)' }
    : { width: '120px', height: '30px', border: 0, display: 'block' };

  return (
    <iframe
      src={entryUrl}
      title={extension.name || extension.identifier}
      sandbox="allow-scripts allow-forms allow-popups"
      style={frameStyle}
    />
  );
}

/**
 * Renders built-in and hot-pluggable runtime extensions enabled in /api/core/bootstrap.
 */
export function ExtensionSlot({ slot }) {
  const { activeExtensions, extensions } = useBootstrap();
  const builtIns = (SLOT_REGISTRY[slot] || []).filter(({ id }) => activeExtensions.has(id));
  const runtimeExts = (extensions || []).filter(
    (ext) =>
      ext.slot === slot &&
      !BUILT_IN_IDS.has(ext.identifier) &&
      typeof ext.entry_url === 'string' &&
      isSafeModuleUrl(ext.entry_url, window.location.origin, ALLOWED_EXTERNAL_ORIGINS)
  );

  return (
    <>
      {builtIns.map(({ id, key, Component }) => (
        <Component key={key || id} />
      ))}
      {runtimeExts.map((ext) => (
        <RuntimeExtensionMount key={ext.identifier} extension={ext} slot={slot} />
      ))}
    </>
  );
}
