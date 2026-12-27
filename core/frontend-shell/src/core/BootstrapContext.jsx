import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CoreAuth, CoreBridge } from '@modular-os/bridge';
import { api } from '../api/apiClient';

const DEFAULT_SITE = {
  site_name: 'ModularOS',
  site_tagline: 'Microkernel Website Engine',
  maintenance_mode: false,
  public_nav: [],
};

const BootstrapContext = createContext({
  modules: [],
  defaultHomeModule: null,
  extensions: [],
  activeExtensions: new Set(),
  site: DEFAULT_SITE,
  isLoading: true,
  refresh: () => {},
});

const REFRESH_EVENTS = [
  'MODULE_STATUS_CHANGED',
  'MODULE_HOME_CHANGED',
  'MODULE_REGISTERED',
  'MODULE_UPDATED',
  'MODULE_DELETED',
  'EXTENSION_REGISTERED',
  'EXTENSION_STATUS_CHANGED',
  'EXTENSION_DELETED',
  'SITE_SETTINGS_UPDATED',
];

export function BootstrapProvider({ children }) {
  const [modules, setModules] = useState([]);
  const [defaultHomeModule, setDefaultHomeModule] = useState(null);
  const [extensions, setExtensions] = useState([]);
  const [activeExtensions, setActiveExtensions] = useState(() => new Set());
  const [site, setSite] = useState(DEFAULT_SITE);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/bootstrap');
      const activeMods = data.modules || [];
      const activeExts = data.extensions || [];
      const nextSite = { ...DEFAULT_SITE, ...(data.site || {}) };
      setModules(activeMods);
      setDefaultHomeModule(data.default_home || activeMods.find((m) => Boolean(m.is_default_home)) || null);
      setExtensions(activeExts);
      setActiveExtensions(new Set(activeExts.map((ext) => ext.identifier)));
      setSite(nextSite);
      if (typeof document !== 'undefined' && nextSite.site_name) {
        document.title = nextSite.site_name;
      }
    } catch (error) {
      console.error('[BootstrapProvider] Failed to fetch /bootstrap:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let ready = false;

    const init = async () => {
      await CoreAuth.syncSession('/api/core');
      if (!active) return;
      await refresh();
      ready = true;
    };

    const onAuthChanged = () => {
      if (ready) refresh();
    };

    init();
    window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuthChanged);
    const unsubs = REFRESH_EVENTS.map((name) => CoreBridge.on(name, refresh));
    return () => {
      active = false;
      window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuthChanged);
      unsubs.forEach((fn) => fn());
    };
  }, [refresh]);

  return (
    <BootstrapContext.Provider value={{ modules, defaultHomeModule, extensions, activeExtensions, site, isLoading, refresh }}>
      {children}
    </BootstrapContext.Provider>
  );
}

export function useBootstrap() {
  return useContext(BootstrapContext);
}
