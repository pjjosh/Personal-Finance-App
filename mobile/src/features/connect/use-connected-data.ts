import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { ConnectionMode } from '../../repositories/connected-accounts';
import { getLinkState, type LinkState } from './link-service';

export function useConnectedData<T>(read: (mode: ConnectionMode, signal: AbortSignal) => Promise<T>) {
  const [result, setResult] = useState<{ state: LinkState; data: T; fetchedAt: number }>();
  const [failed, setFailed] = useState(false);
  const current = useRef<AbortController>(null);
  const reload = useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setFailed(false);
    void getLinkState().then(async (state) => {
      if (signal.aborted) return;
      const data = await read(state.mode, signal);
      if (!signal.aborted) setResult({ state, data, fetchedAt: Date.now() });
    }).catch(() => {
      if (!signal.aborted) setFailed(true);
    });
  }, [read]);

  useFocusEffect(useCallback(() => {
    reload();
    return () => current.current?.abort();
  }, [reload]));

  return { ...result, failed, reload };
}
