import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { AppState } from 'react-native';

import type { ConnectionMode } from '../../repositories/connected-accounts';
import { type ExportRow, type Format, readPage, releaseExport, startExport } from '../../repositories/data-actions';

const columns = ['id', 'date', 'account', 'merchant', 'amount', 'currency', 'category', 'flow', 'pending', 'excluded_from_budget',
  'payment_channel', 'offset_minor', 'recovered_minor', 'unresolved_minor', 'note'];
const folder = () => new Directory(Paths.cache, 'financial-exports');

export function clearTemporaryExports() {
  try {
    const directory = folder();
    if (directory.exists) directory.delete();
  } catch {
    // A later launch retries cleanup. Never read or share an old file.
  }
}

export function csvRow(data: ExportRow['data']) {
  return columns.map(key => {
    let text = String(data[key] ?? '');
    if (key === 'amount') {
      if (!/^-?\d+$/.test(text)) throw new Error('Invalid amount');
      return text;
    }
    // Neutralize spreadsheet formulas in untrusted text without changing signed amounts.
    if (/^[\s\uFEFF]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',') + '\r\n';
}

export async function exportData(mode: ConnectionMode, format: Format, signal: AbortSignal) {
  if (!await Sharing.isAvailableAsync()) throw new Error('Sharing unavailable');
  const directory = folder();
  directory.create({ idempotent: true });
  const job = await startExport(mode, format, signal);
  const file = new File(directory, 'finly-' + mode + '-' + job.id + '.' + format);
  try {
    file.create();
    const handle = file.open(FileMode.WriteOnly);
    try {
      const encoder = new TextEncoder();
      const write = (text: string) => handle.writeBytes(encoder.encode(text));
      const metadata = { version: 2, environment: mode, exportedAt: job.created, count: job.count };
      await write(format === 'csv' ? columns.join(',').replace(',amount,', ',amount_minor,') + '\r\n'
        : JSON.stringify(metadata).slice(0, -1) + ',"records":[\n');
      let after = '0';
      let count = 0;
      while (count < job.count) {
        const rows = await readPage(mode, job.id, after, signal);
        if (!rows.length || count + rows.length > job.count) throw new Error('Incomplete export');
        await write(rows.map(({ ordinal, dataset, data }) => {
          if (BigInt(ordinal) <= BigInt(after)) throw new Error('Invalid cursor');
          after = ordinal;
          count++;
          return format === 'csv' ? csvRow(data)
            : (count === 1 ? '' : ',\n') + JSON.stringify({ dataset, data });
        }).join(''));
      }
      if (format === 'json') await write('\n]}\n');
    } finally {
      handle.close();
    }
    if (signal.aborted || AppState.currentState !== 'active') throw new Error('Cancelled');
    await Sharing.shareAsync(file.uri, { mimeType: format === 'csv' ? 'text/csv' : 'application/json' });
  } finally {
    void releaseExport(mode, job.id).catch(() => undefined);
    if (file.exists) file.delete();
  }
}
