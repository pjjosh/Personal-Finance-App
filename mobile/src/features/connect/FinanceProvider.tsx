import NetInfo from '@react-native-community/netinfo';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { FinanceSession } from '../../lib/cache/session';

const Context = createContext<{ store?: FinanceSession; online: boolean; refresh: number }>({ online: true, refresh: 0 });
export const useFinance = () => useContext(Context);

export function FinanceProvider({ store, children }: { store?: FinanceSession; children: ReactNode }) {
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

  return <Context.Provider value={{ online, store, refresh }}>{children}</Context.Provider>;
}
