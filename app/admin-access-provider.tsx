'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { hasAdminAccess, isAdminEmail } from '@/lib/supabase/admin-access';

const AdminAccessContext = createContext(false);

function isAuthSessionMissingError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return name === 'AuthSessionMissingError' ||
    (typeof message === 'string' && /auth session missing/i.test(message));
}

export function useAdminAccess() {
  return useContext(AdminAccessContext);
}

export default function AdminAccessProvider({
  initialCanAccessAdmin,
  children,
}: {
  initialCanAccessAdmin: boolean;
  children: ReactNode;
}) {
  const [canAccessAdmin, setCanAccessAdmin] = useState(initialCanAccessAdmin);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const client = supabase;

    let active = true;
    let requestId = 0;
    let refreshTimer: number | undefined;
    let currentUserId: string | null | undefined;
    let lastProfileKey = '';
    let verifiedProfileKey = '';

    async function refreshAdminAccess() {
      const currentRequestId = ++requestId;
      try {
        // getSession() reads local storage, so a signed-out visitor never triggers a failing network call.
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (!active || currentRequestId !== requestId) return;
        if (sessionError || !sessionData.session) {
          setCanAccessAdmin(false);
          return;
        }

        const { data: authData, error: authError } = await client.auth.getUser();
        if (!active || currentRequestId !== requestId) return;
        if (authError) {
          // An expired or revoked session is a signed-out state, not a failure.
          if (!isAuthSessionMissingError(authError)) {
            console.error('Could not verify the current user for admin access.', authError);
          }
          setCanAccessAdmin(false);
          return;
        }
        if (!authData.user) {
          setCanAccessAdmin(false);
          return;
        }

        if (isAdminEmail(authData.user.email)) {
          verifiedProfileKey = `${authData.user.id}:admin-email`;
          setCanAccessAdmin(true);
          return;
        }

        const { data: profile, error: profileError } = await client
          .from('profiles')
          .select('role')
          .eq('id', authData.user.id)
          .maybeSingle();
        if (!active || currentRequestId !== requestId) return;
        if (profileError) {
          console.error('Could not verify the current user role for admin access.', profileError);
          setCanAccessAdmin(false);
          return;
        }

        verifiedProfileKey = `${authData.user.id}:${profile?.role ?? ''}`;
        setCanAccessAdmin(hasAdminAccess(authData.user.email, profile?.role));
      } catch (error) {
        if (!active || currentRequestId !== requestId) return;
        if (!isAuthSessionMissingError(error)) {
          console.error('Could not refresh admin access.', error);
        }
        setCanAccessAdmin(false);
      }
    }

    function scheduleAdminAccessRefresh(clearCurrentAccess = false) {
      requestId += 1;
      if (clearCurrentAccess) setCanAccessAdmin(false);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refreshAdminAccess(), 0);
    }

    function handleProfileChange(event: Event) {
      const detail = event instanceof CustomEvent
        ? event.detail as { userId?: string | null; profile?: { role?: string } | null } | undefined
        : undefined;
      if (!detail?.userId || detail.userId !== currentUserId) return;
      const key = `${detail.userId}:${detail.profile?.role ?? ''}`;
      if (key === lastProfileKey || key === verifiedProfileKey ||
          verifiedProfileKey === `${detail.userId}:admin-email`) return;
      lastProfileKey = key;
      scheduleAdminAccessRefresh();
    }

    const { data: authData } = client.auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null;
      if (userId === currentUserId && event !== 'USER_UPDATED') return;
      const changed = currentUserId !== undefined && currentUserId !== userId;
      currentUserId = userId;
      lastProfileKey = '';
      verifiedProfileKey = '';
      scheduleAdminAccessRefresh(changed);
    });
    window.addEventListener('life-market:profile-change', handleProfileChange);

    return () => {
      active = false;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      authData.subscription.unsubscribe();
      window.removeEventListener('life-market:profile-change', handleProfileChange);
    };
  }, []);

  return (
    <AdminAccessContext.Provider value={canAccessAdmin}>
      {children}
    </AdminAccessContext.Provider>
  );
}
