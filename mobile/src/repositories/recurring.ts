import type { Forecast, Frequency, Status, Stream } from '../features/recurring/model';
import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';
import { type Entry, pageSize } from './ledger';

function client() {
  if (!supabase) throw new Error('Supabase unavailable');
  return supabase;
}

export async function getUpcoming(mode: ConnectionMode, signal: AbortSignal, page = 0, size = 5) {
  const { data, error } = await client().rpc('get_recurring_overview', {
    p_provider: provider(mode), p_page: page, p_size: size,
  }).abortSignal(signal);
  if (error || !Array.isArray(data?.items)) throw new Error('Forecast unavailable');
  return { items: data.items.slice(0, size) as Forecast[], more: data.items.length > size, candidates: Number(data.candidates) };
}

function streams(mode: ConnectionMode) {
  return client().from('connected_recurring').select('*').eq('provider', provider(mode));
}

export async function getStreams(mode: ConnectionMode, signal: AbortSignal, status: Status, page: number) {
  const query = streams(mode).eq('status', status);
  if (status === 'candidate') query.eq('supported', true);
  const { data, error } = await query
    .order('next_expected_date').order('id').range(page * pageSize, (page + 1) * pageSize)
    .abortSignal(signal).overrideTypes<Stream[], { merge: false }>();
  if (error) throw error;
  return { items: data.slice(0, pageSize), more: data.length > pageSize };
}

export async function getStream(mode: ConnectionMode, signal: AbortSignal, id: string, page: number) {
  const [stream, entries] = await Promise.all([
    streams(mode).eq('id', id).abortSignal(signal).maybeSingle<Stream>(),
    client().from('recurring_occurrences').select('*').eq('provider', provider(mode)).eq('stream_id', id)
      .order('date', { ascending: false }).order('id').range(page * pageSize, (page + 1) * pageSize)
      .abortSignal(signal).overrideTypes<(Entry & { is_excluded: boolean })[], { merge: false }>(),
  ]);
  if (stream.error || entries.error) throw new Error('Stream unavailable');
  return { stream: stream.data, entries: entries.data.slice(0, pageSize), more: entries.data.length > pageSize };
}

export async function getTransactionStream(mode: ConnectionMode, signal: AbortSignal, id: string) {
  const { data, error } = await client().from('recurring_options').select('stream_id,status,is_excluded')
    .eq('provider', provider(mode)).eq('id', id).abortSignal(signal)
    .maybeSingle<{ stream_id: string | null; status: Status | null; is_excluded: boolean | null }>();
  if (error) throw error;
  return data;
}

type Decision = { action: 'confirm' | 'dismiss' | 'restore' }
  | { action: 'edit'; data: { name: string; frequency: Frequency | null } }
  | { action: 'create_from_transaction'; data: { frequency: Frequency } }
  | { action: 'exclude_transaction' | 'restore_transaction'; data: { transaction: string } };

export async function changeRecurring(mode: ConnectionMode, target: Pick<Stream, 'id' | 'updated_at'>, decision: Decision) {
  const { data, error } = await client().functions.invoke('recurring-actions', {
    body: { mode, id: target.id, version: target.updated_at, data: {}, ...decision },
  });
  if (error || data?.saved !== true) throw new Error('Recurring change failed');
}
