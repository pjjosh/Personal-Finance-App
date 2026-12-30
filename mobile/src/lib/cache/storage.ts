import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { openDatabaseAsync, deleteDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { z } from 'zod';

import type { ActivityKey } from '../../repositories/activity';
import type { ConnectionMode } from '../../repositories/connected-accounts';

export type Dataset = 'accounts' | 'account' | 'budget' | 'balance' | 'recent' | 'diagnostics' | 'insights'
  | 'upcoming' | 'streams' | 'stream' | 'activity' | 'detail' | 'category' | 'rules' | 'catalog' | 'option' | 'link';
export type Key = ActivityKey | readonly [Exclude<Dataset, 'activity'>, ...(string | boolean | number | null)[]];
export type Snapshot<T> = { data: T; fetchedAt: number };
const version = 1;
const file = 'finance-cache.db';
const keyOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const hash = (value: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value);
const encoder = new TextEncoder();
const envelope = z.object({ version: z.literal(version), fetchedAt: z.number().int().positive(), data: z.json() });

let database: SQLiteDatabase | undefined;
// One serialized connection also orders sign-out against pending key creation and writes.
let pending = Promise.resolve();
function serial<T>(action: () => Promise<T>) {
  const result = pending.then(action);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

async function open() {
  if (database) return database;
  const db = await openDatabaseAsync(file);
  try {
    const info = await db.getFirstAsync<{ user_version: number }>('pragma user_version');
    if (info?.user_version !== version) {
      await db.withTransactionAsync(async () => {
        await db.execAsync(`drop table if exists snapshots;
          create table snapshots(owner text, key text, kind text, saved integer, payload text,
            primary key(owner,key));
          pragma user_version = ${version}`);
      });
    }
    database = db;
    return db;
  } catch (error) {
    await db.closeAsync();
    if (/malformed|not a database/i.test(String(error))) await deleteDatabaseAsync(file);
    throw error;
  }
}

export class DiskCache {
  private readonly scope: string;
  private material?: AESEncryptionKey;
  private closed = false;
  constructor(user: string, project = process.env.EXPO_PUBLIC_SUPABASE_URL) {
    this.scope = JSON.stringify([project, user]);
  }

  private async key(owner: string) {
    if (this.material) return this.material;
    const name = 'read-cache.' + owner;
    const encoded = await SecureStore.getItemAsync(name, keyOptions);
    const key = encoded ? await AESEncryptionKey.import(encoded, 'base64') : await AESEncryptionKey.generate();
    if (!encoded) await SecureStore.setItemAsync(name, await key.encoded('base64'), keyOptions);
    this.material = key;
    return key;
  }

  read<T>(mode: ConnectionMode | null, key: Key): Promise<Snapshot<T> | undefined> {
    return serial(async () => {
      if (this.closed) return;
      const owner = await hash(this.scope);
      const id = await hash(JSON.stringify([owner, mode, key]));
      const db = await open();
      const row = await db.getFirstAsync<{ payload: string }>(
        'select payload from snapshots where owner=? and key=?', owner, id);
      if (!row) return;
      const secret = await this.key(owner);
      try {
        const bytes = await aesDecryptAsync(AESSealedData.fromCombined(row.payload), secret,
          { additionalData: encoder.encode(id) });
        const parsed = envelope.parse(JSON.parse(new TextDecoder().decode(bytes)));
        return { data: parsed.data as T, fetchedAt: parsed.fetchedAt };
      } catch {
        await db.runAsync('delete from snapshots where owner=? and key=?', owner, id);
      }
    }).catch(() => undefined);
  }

  write<T>(mode: ConnectionMode | null, key: Key, snapshot: Snapshot<T>) {
    return serial(async () => {
      if (this.closed) return;
      const owner = await hash(this.scope);
      const id = await hash(JSON.stringify([owner, mode, key]));
      const bytes = encoder.encode(JSON.stringify({ ...snapshot, version }));
      const sealed = await aesEncryptAsync(bytes, await this.key(owner), { additionalData: encoder.encode(id) });
      const payload = await sealed.combined('base64');
      const db = await open();
      await db.withTransactionAsync(async () => {
        await db.runAsync('insert or replace into snapshots values (?,?,?,?,?)',
          owner, id, key[0], snapshot.fetchedAt, payload);
        // Keep the newest variants of each query, independent of how often other screens are visited.
        await db.runAsync(`delete from snapshots where rowid in (
          select rowid from snapshots where owner=? and kind=? order by saved desc,rowid desc limit -1 offset ?)`,
        owner, key[0], key[0] === 'budget' ? 6 : 32);
      });
    }).catch(() => undefined);
  }

  invalidate(kinds: Dataset[]) {
    return serial(async () => {
      const owner = await hash(this.scope);
      const db = await open();
      await db.runAsync('delete from snapshots where owner=? and kind in (' + kinds.map(() => '?').join(',') + ')',
        owner, ...kinds);
    }).catch(() => undefined);
  }

  destroy() {
    this.closed = true;
    return serial(async () => {
      const owner = await hash(this.scope);
      this.material = undefined;
      try {
        await SecureStore.deleteItemAsync('read-cache.' + owner, keyOptions);
      } finally {
        await (await open()).runAsync('delete from snapshots where owner=?', owner);
      }
    });
  }
}
