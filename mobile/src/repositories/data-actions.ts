import { z } from 'zod';

import { supabase } from '../lib/supabase';
import type { ConnectionMode } from './connected-accounts';

export type Format = 'json' | 'csv';
const snapshot = z.object({ id: z.uuid(), created: z.string(), count: z.number().int().nonnegative() });
const rows = z.array(z.object({
  ordinal: z.string().regex(/^\d+$/), dataset: z.string(), data: z.record(z.string(), z.json()),
})).max(200);
export type ExportRow = z.infer<typeof rows>[number];
const ready = z.object({
  state: z.literal('ready'), request: z.uuid(), resuming: z.boolean(), items: z.number().int(),
  institutions: z.array(z.string()), accounts: z.number().int(), transactions: z.number().int(),
});
export type Preview = z.infer<typeof ready>;
const stopped = z.object({ state: z.enum(['reauth', 'link', 'review', 'busy']) });

async function invoke(mode: ConnectionMode, body: Record<string, string>, signal?: AbortSignal) {
  if (!supabase || signal?.aborted) throw new Error('Unavailable');
  const { data, error } = await supabase.functions.invoke('data-actions', { body: { mode, ...body }, signal });
  if (error || !data) throw new Error('Request failed');
  return data;
}

export async function startExport(mode: ConnectionMode, action: Format, signal: AbortSignal) {
  return snapshot.parse((await invoke(mode, { action }, signal)).data);
}

export async function readPage(mode: ConnectionMode, id: string, after: string, signal: AbortSignal) {
  return rows.parse((await invoke(mode, { action: 'page', id, after }, signal)).data);
}

export async function releaseExport(mode: ConnectionMode, id: string) {
  await invoke(mode, { action: 'release', id });
}

export async function previewDeletion(mode: ConnectionMode) {
  return z.union([ready, stopped]).parse(await invoke(mode, { action: 'preview' }));
}

export async function deleteData(mode: ConnectionMode, preview: Preview, phrase: string) {
  if (phrase !== 'DELETE ' + mode.toUpperCase()) throw new Error('Confirmation required');
  for (let i = 0; i <= preview.items; i++) {
    const result = await invoke(mode, { action: 'confirm', id: preview.request, phrase });
    if (result.state === 'deleted') return 'deleted';
    if (result.state !== 'next') return stopped.parse(result).state;
  }
  throw new Error('Unexpected deletion state');
}
