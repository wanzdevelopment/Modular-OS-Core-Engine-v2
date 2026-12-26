import React, { useEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { CoreBridge } from '@modular-os/bridge';
import { AppRouter } from './router/AppRouter';
import { BootstrapProvider } from './core/BootstrapContext';
import { ExtensionSlot } from './core/ExtensionSlot';

export function App() {
  useEffect(() => {
    CoreBridge.connectEventStream('/api/core');
    return () => CoreBridge.disconnectEventStream();
  }, []);

  return (
    <BrowserRouter>
      <BootstrapProvider>
        <div style={{ minHeight: '100vh', background: '#030712', color: '#f8fafc' }}>
          <AppRouter />
          <ExtensionSlot slot="global-overlay" />
        </div>
      </BootstrapProvider>
    </BrowserRouter>
  );
}

export default App;
