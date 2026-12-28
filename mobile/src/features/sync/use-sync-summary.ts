import { getDiagnostics } from '../../repositories/sync';
import { useConnectedData } from '../connect/use-connected-data';
import { syncSummary } from './model';

export function useSyncSummary() {
  const result = useConnectedData(['diagnostics'], getDiagnostics);
  const summary = syncSummary(result.data, {
    online: result.online, cached: result.cached, failed: result.failed,
    busy: result.state?.busy, attention: result.state?.needsAttention || result.state?.review,
  });
  return { ...summary, diagnostics: result.data };
}
