import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CoreBridge } from '@modular-os/bridge';
import { api } from '../api/apiClient';

const BootstrapContext = createContext({
  modules: [],
  defaultHomeModule: null,
  activeExtensions: new Set(),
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
];

export function BootstrapProvider({ children }) {
  const [modules, setModules] = useState([]);
  const [defaultHomeModule, setDefaultHomeModule] = useState(null);
  const [activeExtensions, setActiveExtensions] = useState(() => new Set());
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/bootstrap');
      const activeMods = data.modules || [];
      setModules(activeMods);
      setDefaultHomeModule(data.default_home || activeMods.find((m) => Boolean(m.is_default_home)) || null);
      setActiveExtensions(new Set((data.extensions || []).map((ext) => ext.identifier)));
    } catch (error) {
      console.error('[BootstrapProvider] Failed to fetch /bootstrap:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubs = REFRESH_EVENTS.map((name) => CoreBridge.on(name, refresh));
    return () => unsubs.forEach((fn) => fn());
  }, [refresh]);

  return (
    <BootstrapContext.Provider value={{ modules, defaultHomeModule, activeExtensions, isLoading, refresh }}>
      {children}
    </BootstrapContext.Provider>
  );
}

export function useBootstrap() {
  return useContext(BootstrapContext);
}
