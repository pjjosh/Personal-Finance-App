import { syncSummary } from '../src/features/sync/model';
import type { Diagnostic } from '../src/repositories/sync';

const live = { online: true, failed: false };
const stream: Diagnostic = {
  institution: 'Test', institution_id: '1', account_ids: ['1'], stream: 'transactions', health: 'healthy',
  state: 'idle', attention: null, last_success: '2026-12-27T16:00:00Z', last_attempt: null, last_finished: null,
  last_webhook: null, next_attempt: null, error_code: null, pages: null, added: null, modified: null, removed: null,
};

test('sync badge requires current, complete evidence across streams', () => {
  expect(syncSummary(undefined, live).title).toBe('Checking…');
  expect(syncSummary([], live).healthy).toBeFalsy();
  expect(syncSummary([stream, { ...stream, last_success: null }], live).healthy).toBeFalsy();
  expect(syncSummary([stream], { ...live, cached: true }).title).toBe('Saved status');
  expect(syncSummary([stream], { ...live, online: false }).title).toBe('Offline');
  expect(syncSummary([stream], { ...live, failed: true }).title).toBe('Status unavailable');
  expect(syncSummary([stream], { ...live, attention: true }).title).toBe('Needs attention');
  const other = { ...stream, last_success: '2026-12-26T01:00:00Z' };
  expect(syncSummary([stream, other], live)).toEqual({
    title: 'Synced', healthy: true, detail: 'Oldest sync · ' + new Date(other.last_success).toLocaleString(),
  });
});

test('sync status highlights the most urgent issue across institutions', () => {
  const error = { ...stream, health: 'error' as const };
  expect(syncSummary([stream], { ...live, busy: true }).title).toBe('Connecting');
  expect(syncSummary([stream, { ...stream, state: 'running' }], live).title).toBe('Syncing');
  expect(syncSummary([stream, { ...stream, health: 'stale' }], live).title).toBe('Sync overdue');
  expect(syncSummary([stream, error], live).title).toBe('Sync failed');
  expect(syncSummary([error, { ...stream, health: 'needs_attention' }], live).title).toBe('Renew access on Mac');
});
