import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { signInOnMac } from './mac-auth.mjs';
import { readConfig } from './config.mjs';

class SignInLimitError extends Error {}

const messages = {
  creating: 'Preparing a session.',
  waiting: 'Waiting for Plaid. Finish the open browser session or let it expire.',
  exchanging: 'Saving the connection.',
  discovering: 'Loading accounts. The server will retry automatically.',
  ready: 'Complete. Reopen Accounts on your phone.',
  exited: 'Link closed without completion.',
  duplicate: 'Already connected. Use reauth for the existing connection.',
  wrong_bank: 'The selected institution did not match the requested one. Check the Plaid Dashboard before trying again.',
  expired: 'Link expired. Check the Dashboard before retrying a live connection.',
  review: 'Stopped for review. Check the Plaid Dashboard and server state before any retry.',
};

export function openHosted(url, run = spawnSync) {
  // Keep the bearer URL out of terminal output, shell history and process arguments.
  if (typeof url !== 'string' || !/^https:\/\/secure\.plaid\.com\/hl\/[a-zA-Z0-9._~%/?=&+-]+$/.test(url)
    || !new URL(url).pathname.startsWith('/hl/')) throw Error('Invalid Hosted Link');
  const result = run('/usr/bin/osascript', ['-'], {
    input: 'open location "' + url + '"\n', stdio: ['pipe', 'ignore', 'ignore'],
  });
  if (result.status !== 0) throw Error('Browser unavailable');
}

const names = { chase: 'Chase', fidelity: 'Fidelity', schwab: 'Charles Schwab', venmo: 'Venmo - Personal' };

export async function link({ config, action, investments = false, bank, ask, show, open = openHosted, pause = sleep, request = fetch }) {
  const { url, key } = config;
  let jwt;
  async function post(path, data) {
    const response = await request(url + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { apikey: key, 'Content-Type': 'application/json', ...(jwt && { Authorization: 'Bearer ' + jwt }) },
      body: JSON.stringify(data),
    });
    if (response.status === 429 && path.startsWith('/auth/v1/otp?')) {
      // Only show local guidance. Auth response bodies can contain sensitive details.
      const error = await response.json().catch(() => null);
      const code = error?.error_code ?? error?.code;
      throw new SignInLimitError(code === 'over_email_send_rate_limit'
        ? 'Supabase reached its email limit. Wait up to an hour, then retry this command once. Skip status because it also requests an email.'
        : 'Supabase temporarily limited sign-in requests. Wait before retrying. Skip status because it also requests an email.');
    }
    if (!response.ok) throw Error('Request failed');
    return response.status === 204 ? null : response.json();
  }
  const invoke = body => post('/functions/v1/create-link-token', body);
  const status = () => invoke({ action: 'status' });
  show('Signing in to ' + url);
  const email = (await ask('Owner email')).trim();
  let auth;
  if (url === 'http://127.0.0.1:54321') {
    await post('/auth/v1/otp', { email, create_user: false });
    const token = (await ask('Mailpit code (hidden)', true)).trim();
    auth = await post('/auth/v1/verify', { type: 'email', email, token });
  } else {
    try {
      auth = await signInOnMac(email, post, show);
    } catch (error) {
      if (!(error instanceof SignInLimitError)) throw error;
      show(error.message);
      return false;
    }
  }
  if (!auth.access_token) throw Error('Sign-in failed');
  jwt = auth.access_token;
  try {
    const wallet = bank === 'venmo';
    if (action === 'verify' || wallet) {
      if (!wallet || investments || !['verify', 'connect'].includes(action)) return false;
      const info = await invoke({ action: 'verify', bank });
      if (info.institution !== 'ins_132083' || info.name !== names.venmo || info.product !== 'transactions') return false;
      show('Plaid Production lists Venmo - Personal (ins_132083) with Transactions. Verify project access and remaining Items in the Dashboard.');
      if (action === 'verify') return true;
      const remaining = (await ask('Remaining Production Items confirmed on Dashboard (positive count or UNLIMITED)')).trim();
      if (remaining !== 'UNLIMITED' && !/^[1-9]\d*$/.test(remaining)) {
        show('Stop. Verify remaining cumulative Item capacity before connecting.');
        return false;
      }
    }
    const available = state => wallet ? state.venmoAvailable === true
      : ['fidelity', 'schwab'].includes(bank) && state.investmentBanks?.includes(bank);
    const authorized = state => wallet ? state.venmoLinking : state.investmentLinking;
    let state = await status();
    if (bank && (action !== 'connect' || state.mode !== 'production' ||
        !available(state))) {
      show('Connection unavailable or already reserved. Check status before trying again.');
      return false;
    }
    if (investments && (action !== 'connect' || state.mode !== 'sandbox')) {
      show('Investment linking is available in Sandbox only.');
      return false;
    }
    // Sign in before the Production window opens. Only the server can enable linking.
    const firstChase = !bank && state.enabled === false && !state.latest && state.items?.length === 0;
    if (action === 'connect' && state.mode === 'production' && state.configured && !state.busy &&
        (firstChase || (bank && authorized(state) === false))) {
      const previous = state.latest?.id;
      show('Signed in. ' + names[bank ?? 'chase'] + ' linking is disabled. Keep this terminal open for up to 10 minutes.');
      const timeout = AbortSignal.timeout(10 * 60 * 1000);
      try {
        await ask('Press Enter after linking is enabled', false, timeout);
      } catch (error) {
        if (!timeout.aborted) throw error;
        show('Wait expired. No connection was started.');
        return false;
      }
      state = await status();
      if (state.mode !== 'production' || (bank ? state.latest?.id !== previous || !available(state)
        : state.items?.length !== 0 || state.latest)) {
        show('Connection status changed. Check the existing session before proceeding.');
        return false;
      }
    }
    const { mode, configured, items, latest, busy, enabled } = state;
    if (!['sandbox', 'production'].includes(mode)) throw Error('Invalid environment');
    show('Plaid ' + mode);
    items.forEach((item, i) => show((i + 1) + '. ' + item.name.replace(/[\p{C}]/gu, '') +
      (item.attention ? ' (reauthentication needed)' : '')));
    if (!configured) { show('Configure the Supabase worker for this project first.'); return false; }
    // A past bank's ready state must not look like a successful new connection.
    if (latest && (!wallet || busy)) show(messages[latest.state]);
    if (action === 'status') return true;
    if (busy) return false;
    let itemId;
    let selected = bank ?? 'chase';
    if (action === 'reauth') {
      if (!items.length) { show('No existing Item in this environment.'); return false; }
      const index = items.length === 1 ? 1 : Number(await ask('Connection number'));
      itemId = items[index - 1]?.id;
      if (!itemId) throw Error('Invalid selection');
      selected = items[index - 1].bank ?? (items[index - 1].name === 'Chase' ? 'chase' : undefined);
    } else if (!(bank ? authorized(state) : enabled)) {
      show('New connections disabled. For an existing bank use reauth.');
      return false;
    }
    if (mode === 'production') {
      if (!Object.hasOwn(names, selected)) return false;
      const phrase = (itemId ? 'REAUTH ' : 'CONNECT ') + selected.toUpperCase();
      if (await ask('Real ' + names[selected] + ' accounts. Type ' + phrase + ' to proceed') !== phrase) return false;
    } else show('Use Sandbox test credentials only.');
    const session = await invoke({ action, itemId, confirm: mode, ...((investments || bank) && { product: wallet ? 'transactions' : 'investments', bank }) });
    open(session.url);
    show(wallet ? 'Select only Venmo - Personal. Keep Terminal open and have the operator ready to disable linking.'
      : 'Finish in the browser. The server can finish even if you close this terminal.');
    for (let i = 0; i < 100; i++) {
      await pause(10000);
      const result = (await status()).latest;
      if (result?.id !== session.id) break;
      if (wallet && result.state === 'discovering') {
        show('Encrypted Item saved. Disable Production linking now. Account discovery will continue. Check status before using the account.');
        return true;
      }
      if (!['creating', 'waiting', 'exchanging', 'discovering'].includes(result.state)) {
        show(messages[result.state]);
        return result.state === 'ready';
      }
    }
    show('Run status later to check the result.');
    return false;
  } finally {
    if (bank === 'venmo' && action === 'connect') show('Set Production linking to false immediately and verify it before any further action.');
    // The default Supabase logout scope would also revoke the phone session.
    await post('/auth/v1/logout?scope=local', {}).catch(() => {});
    jwt = undefined;
  }
}

async function main() {
  const [action, ...flags] = process.argv.slice(2);
  const investments = flags.includes('--investments');
  const banks = flags.filter(f => ['--fidelity', '--schwab', '--venmo'].includes(f));
  const bank = banks[0]?.slice(2);
  if (!['status', 'connect', 'reauth', 'verify'].includes(action) || flags.some(f => !['--hosted','--investments','--fidelity','--schwab','--venmo'].includes(f)) ||
      new Set(flags).size !== flags.length || (action === 'verify' ? bank !== 'venmo' : (investments || bank) && action !== 'connect') ||
      (bank && (investments || banks.length !== 1 || !flags.includes('--hosted'))) ||
      !process.stdin.isTTY) {
    console.error('Use node scripts/link.mjs status|connect|reauth [--hosted]. For connect, choose --investments in Sandbox or --hosted with --fidelity, --schwab or --venmo. Read-only discovery uses verify --hosted --venmo.');
    process.exitCode = 1;
    return;
  }
  let hidden = false;
  const output = new Writable({ write(chunk, _, done) { if (!hidden) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const ask = async (label, mask = false, signal) => {
    process.stdout.write(label + ' > ');
    hidden = mask;
    const answer = await rl.question('', { signal });
    hidden = false;
    if (mask) console.log();
    return answer;
  };
  try {
    if (!await link({ config: readConfig(flags.includes('--hosted')), action, investments, bank, ask, show: console.log })) process.exitCode = 1;
  } catch {
    console.error('Check the selected environment file, email sign-in and backend. If Plaid opened, check the session before starting another link.');
    process.exitCode = 1;
  } finally { rl.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
