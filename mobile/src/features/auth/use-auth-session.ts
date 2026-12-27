import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { FinanceSession } from '../../lib/cache/session';
import { supabase } from '../../lib/supabase';

export function useAuthSession() {
  const [current, setCurrent] = useState<{ session: Session | null | undefined; store?: FinanceSession }>({
    session: supabase ? undefined : null,
  });

  useEffect(() => {
    if (!supabase) return;
    const { auth } = supabase;
    let store: FinanceSession | undefined;
    const { data: { subscription } } = auth.onAuthStateChange((_event, nextSession) => {
      const owner = nextSession?.user.id;
      if (store?.owner !== owner) {
        void store?.close().catch(() => undefined);
        store = owner ? new FinanceSession(owner) : undefined;
      }
      setCurrent({ session: nextSession, store });
    });

    function updateAutoRefresh(state: string | null | undefined) {
      if (state === 'active') {
        void auth.startAutoRefresh();
      } else {
        void auth.stopAutoRefresh();
      }
    }

    updateAutoRefresh(AppState.currentState);
    const appStateListener = AppState.addEventListener('change', updateAutoRefresh);

    return () => {
      subscription.unsubscribe();
      appStateListener.remove();
      void auth.stopAutoRefresh();
    };
  }, []);

  return current;
}
