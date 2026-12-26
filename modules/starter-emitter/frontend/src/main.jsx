import React from 'react';
import { createRoot } from 'react-dom/client';
import { EmitterApp } from './EmitterApp';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <EmitterApp />
  </React.StrictMode>
);
