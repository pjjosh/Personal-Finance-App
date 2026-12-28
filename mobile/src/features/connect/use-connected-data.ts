import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { Key } from '../../lib/cache/storage';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { useFinance } from './FinanceProvider';
import type { LinkState } from './link-service';

const noSubscription = () => () => {};

type Result<T> = { state: LinkState; data: T; fetchedAt: number; cached: boolean; id: string; viewedAt: number };

export function useConnectedData<T>(key: Key, read: (mode: ConnectionMode, signal: AbortSignal) => Promise<T>) {
  const { store, online, refresh, linkRevision } = useFinance();
  const name = JSON.stringify(key);
  const stableKey = useMemo<Key>(() => JSON.parse(name), [name]);
  // Discard pre-edit results immediately, even on another mounted tab.
  const revision = useSyncExternalStore(store?.subscribe ?? noSubscription,
    () => store?.revision(stableKey[0]) ?? 0);
  // An online history page can extend beyond the saved window.
  const id = JSON.stringify([name, revision, linkRevision, key[0] === 'activity' && !online]);
  const [result, setResult] = useState<Result<T>>();
  const [failure, setFailure] = useState<string>();
  const request = useRef(0);
  const foreground = useRef(refresh);
  const load = useCallback((force: boolean) => {
    if (!store) return;
    const current = ++request.current;
    setFailure(undefined);
    let live = false;
    const cached = store.cached<T>(stableKey).then(value => {
      if (current !== request.current || live) return;
      if (value) {
        const saved = { ...value, cached: true, id, viewedAt: Date.now() };
        setResult(old => online && old?.id === id && old.state.mode === value.state.mode &&
          old.fetchedAt >= value.fetchedAt ? old : saved);
      } else if (!online) setFailure(id);
    }).catch(() => {
      if (!online && current === request.current) setFailure(id);
    });
    if (!online) return;
    void store.status(force).then(async state => {
      if (current !== request.current || store.revision('link') !== linkRevision) return;
      setResult(old => old?.state.mode === state.mode ? old : undefined);
      if (['activity', 'detail', 'category'].includes(stableKey[0])) {
        void store.refreshRecent(state.mode, force).catch(() => undefined);
      }
      const snapshot = await store.fetch(state.mode, stableKey, read);
      if (current !== request.current) return;
      live = true;
      setResult({ state, ...snapshot, cached: false, id, viewedAt: Date.now() });
    }).catch(async () => {
      await cached;
      if (current === request.current) setFailure(id);
    });
  }, [id, linkRevision, online, read, stableKey, store]);

  useFocusEffect(useCallback(() => {
    load(foreground.current !== refresh);
    foreground.current = refresh;
    return () => { request.current++; };
  }, [load, refresh]));

  const value = result?.id === id ? result : undefined;
  const failed = failure === id;
  return { ...value, failed, reload: () => load(true), online,
    readOnly: !online || failed || !value || value.cached, changed: store?.changed.bind(store) };
}
