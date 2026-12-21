import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '../../lib/supabase';

export class SandboxUnavailableError extends Error {
  constructor(message = 'Plaid Sandbox is unavailable. Check the server setup and try again.') {
    super(message);
  }
}

export async function createLinkToken() {
  if (!supabase) throw new SandboxUnavailableError();
  const { data, error } = await supabase.functions.invoke<{ attemptId?: unknown; linkToken?: unknown }>(
    'create-link-token', { body: {} },
  );
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => undefined);
    if (body?.code === 'sandbox_unavailable') throw new SandboxUnavailableError();
    if (body?.code === 'sandbox_credentials_rejected') {
      throw new SandboxUnavailableError('Plaid rejected the server credentials. Check the Sandbox client ID and secret.');
    }
  }
  if (error || typeof data?.attemptId !== 'string' || typeof data.linkToken !== 'string') {
    throw new Error('Could not create a Link session');
  }
  return { attemptId: data.attemptId, linkToken: data.linkToken };
}

export async function completeLink(input: { attemptId: string; publicToken?: string }) {
  if (!supabase) throw new SandboxUnavailableError();
  const { data, error } = await supabase.functions.invoke('exchange-public-token', { body: input });
  if (error) throw error;
  const status: unknown = data?.status;
  if (status === 'ready' || status === 'busy' || status === 'restart') return status;
  throw new Error('Unexpected link status');
}

export async function openSandboxLink(token: string, signal: AbortSignal) {
  const { createPlaidLinkSession } = await import('react-native-plaid-link-sdk');
  if (signal.aborted) return null;

  return new Promise<string | null>((resolve, reject) => {
    const abort = () => resolve(null);
    signal.addEventListener('abort', abort, { once: true });

    void createPlaidLinkSession({
      token,
      onSuccess: ({ publicToken }) => {
        signal.removeEventListener('abort', abort);
        if (publicToken) resolve(publicToken);
        else reject(new Error('Link did not return a public token'));
      },
      onExit: ({ error }) => {
        signal.removeEventListener('abort', abort);
        if (error) reject(new Error('Link exited with an error'));
        else resolve(null);
      },
      onEvent: () => {},
    }).then(async (session) => {
      if (!signal.aborted) await session.open();
    }).catch((error: unknown) => {
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}
