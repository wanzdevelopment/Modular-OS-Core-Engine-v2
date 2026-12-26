import React from 'react';
import { useBootstrap } from './BootstrapContext';
import { GlobalLoginModal } from '../../../extensions/cams/frontend/GlobalLoginModal.jsx';
import { NotificationBell } from '../../../extensions/notification-center/frontend/NotificationBell.jsx';

const SLOT_REGISTRY = {
  'global-overlay': [
    { id: 'cams', Component: GlobalLoginModal },
  ],
  'header-right': [
    { id: 'notification-center', Component: NotificationBell },
  ],
};

/**
 * Renders only extensions currently enabled in Core Registry (/api/core/bootstrap).
 */
export function ExtensionSlot({ slot }) {
  const { activeExtensions } = useBootstrap();
  const entries = SLOT_REGISTRY[slot] || [];

  return (
    <>
      {entries
        .filter(({ id }) => activeExtensions.has(id))
        .map(({ id, Component }) => (
          <Component key={id} />
        ))}
    </>
  );
}
