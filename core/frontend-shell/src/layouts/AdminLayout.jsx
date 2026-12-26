import React from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from '../components/Header';

export function AdminLayout({ children }) {
  return (
    <div className="mos-shell">
      <Header />
      <main className="mos-main">
        {children || <Outlet />}
      </main>
      <footer className="mos-footer">
        Modular-OS Core Engine v2.0 • Plug-and-Play Microkernel • Anti-Mesh & Zero-Trust Architecture
      </footer>
    </div>
  );
}

export default AdminLayout;
