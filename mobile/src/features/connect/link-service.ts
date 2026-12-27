import { supabase } from '../../lib/supabase';
import type { ConnectionMode } from '../../repositories/connected-accounts';

export type LinkState = {
  mode: ConnectionMode;
  enabled: boolean;
  linked: boolean;
  needsAttention: boolean;
  busy: boolean;
  review: boolean;
};

export async function getLinkState(signal?: AbortSignal): Promise<LinkState> {
  if (!supabase) throw new Error('Connection service unavailable');
  const { data, error } = await supabase.functions.invoke('create-link-token', { body: { action: 'status' }, signal });
  if (error || (data?.mode !== 'sandbox' && data?.mode !== 'production') ||
    typeof data.enabled !== 'boolean' || typeof data.linked !== 'boolean' ||
    typeof data.busy !== 'boolean' || !Array.isArray(data.items)) {
    throw new Error('Connection service unavailable');
  }
  return {
    mode: data.mode, enabled: data.enabled, linked: data.linked, busy: data.busy,
    needsAttention: data.items.some((item: { attention: unknown }) => Boolean(item.attention)),
    review: data.latest?.state === 'review',
  };
}
