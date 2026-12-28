import NetInfo from '@react-native-community/netinfo';
import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { FinanceSession } from '../../lib/cache/session';

const noSubscription = () => () => {};
const Context = createContext<{ store?: FinanceSession; email?: string; online: boolean; refresh: number; linkRevision: number }>({ online: true, refresh: 0, linkRevision: 0 });
export const useFinance = () => useContext(Context);

export function FinanceProvider({ store, email, children }: { store?: FinanceSession; email?: string; children: ReactNode }) {
  const linkRevision = useSyncExternalStore(store?.subscribe ?? noSubscription, () => store?.revision('link') ?? 0);
  const [online, setOnline] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!store) return;
    const unsubscribe = NetInfo.addEventListener(info => {
      setOnline(info.isConnected !== false && info.isInternetReachable !== false);
    });
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void NetInfo.refresh().catch(() => undefined);
        setRefresh(n => n + 1);
      }
    });
    return () => {
      listener.remove();
      unsubscribe();
      store.client.clear();
    };
  }, [store]);

  useEffect(() => {
    if (!store) return;
    if (online) void store.warm(true).catch(() => undefined);
    else void store.client.cancelQueries();
  }, [online, refresh, store]);

  return <Context.Provider value={{ online, store, email, refresh, linkRevision }}>{children}</Context.Provider>;
}
