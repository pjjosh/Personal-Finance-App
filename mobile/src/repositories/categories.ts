import { z } from 'zod';

import { supabase } from '../lib/supabase';
import type { ConnectionMode } from './connected-accounts';

export type Category = {
  id: string; name: string; category_key: string; archived_at: string | null; updated_at: string;
};
export type CategoryAction = 'create_category' | 'rename_category' | 'archive_category' | 'restore_category';
export type CategoryOption = { value: string; label: string; key?: string; archived?: boolean };

export async function getCategories(_mode: ConnectionMode, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase unavailable');
  const rows: Category[] = [];
  for (;;) {
    const { data, error } = await supabase.from('categories').select('id,name,category_key,archived_at,updated_at')
      .order('name').order('id').range(rows.length, rows.length + 199)
      .abortSignal(signal).overrideTypes<Category[], { merge: false }>();
    if (error) throw error;
    rows.push(...data);
    if (data.length < 200) return rows;
  }
}

export class DuplicateCategory extends Error {}

export async function changeCategory(mode: ConnectionMode, action: CategoryAction, item: Category | null, name?: string) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.functions.invoke('ledger-actions', {
    body: { mode, action, id: item?.id ?? null, version: item?.updated_at ?? null, data: name ? { name } : {} },
  });
  if (error) {
    const body = await error.context?.json?.().catch(() => null);
    if (body?.code === 'duplicate_category') throw new DuplicateCategory();
    throw new Error('Category unavailable');
  }
  return z.object({ id: z.uuid(), name: z.string().min(1) }).parse(data?.category);
}
