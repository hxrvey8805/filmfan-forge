import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useViewerSession } from '@/hooks/use-viewer-session';
import { needsOnboarding } from '@/lib/onboarding';

export function NewAccountGate({ children }: { children: ReactNode }) {
  const viewer = useViewerSession(), location = useLocation();
  // Guests may return to the welcome screen to choose existing-account sign-in.
  // Protected app routes still require the tour; no session or draft is cleared.
  const guestWelcome = viewer?.is_anonymous && location.pathname === '/';
  if (!guestWelcome && needsOnboarding(viewer) && ['/', '/dashboard', '/companion'].includes(location.pathname)) {
    return <Navigate to="/onboarding" replace />;
  }
  return children;
}
