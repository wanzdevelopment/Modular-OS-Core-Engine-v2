import React from 'react';
import { Link } from 'react-router-dom';

export function BrandMark({ to = '/admin/hub' }) {
  return (
    <Link to={to} className="mos-brand" title="ModularOS v2">
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="2" width="9" height="9" rx="1.5" fill="#eceef2" />
        <rect x="13" y="2" width="9" height="9" rx="1.5" fill="#d97736" />
        <rect x="2" y="13" width="9" height="9" rx="1.5" fill="#68707d" />
        <rect x="13" y="13" width="9" height="9" rx="1.5" fill="#eceef2" />
      </svg>
      <span className="mos-brand-word">ModularOS</span>
      <span className="mos-brand-ver">v2.0</span>
    </Link>
  );
}
