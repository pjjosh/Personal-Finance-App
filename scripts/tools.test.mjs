import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { link, openHosted } from './link.mjs';
import { buildArgs } from './install-iphone.mjs';

test('only Plaid URLs reach the browser via stdin', () => {
  const valid = 'https://secure.plaid.com/hl/token-test';
  let count = 0;
  function launch(cmd, args, options) {
    assert.equal(cmd, '/usr/bin/osascript');
    assert.deepEqual(args, ['-']);
    assert.equal(options.input, 'open location "' + valid + '"\n');
    count++;
    return { status: 0 };
  }
  openHosted(valid, launch);
  for (const bad of ['http://secure.plaid.com/hl/x', 'https://secure.plaid.com.evil/hl/test', valid + '"\n', valid + '/../..']) {
    assert.throws(() => openHosted(bad, launch));
  }
  assert.equal(count, 1);
});

test('reauth uses an existing Item, sends no privileged keys, and signs out only the Mac', async () => {
  const calls = [], shown = [], opened = [];
  const config = { url: 'https://project.supabase.co', key: 'sb_publishable_example' };
  const answers = ['owner@example.test', 'REAUTH CHASE'];
  const code = 'mock-authorization-code';
  let challenge, callback;
  const result = await link({
    config, action: 'reauth', ask: () => answers.shift(), show: s => shown.push(s),
    open: url => opened.push(url), pause: () => {},
    request: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(options.headers.apikey, config.key);
      calls.push(body);
      if (url.includes('/otp?')) {
        assert.equal(body.code_challenge_method, 's256');
        challenge = body.code_challenge;
        callback = new URL(url).searchParams.get('redirect_to');
        assert.equal(callback, 'http://127.0.0.1:54287/auth/callback');
        assert.equal((await fetch(callback + '?code=short')).status, 400);
        assert.equal((await fetch(callback + '?code=' + code)).status, 200);
        assert.equal(body.create_user, false);
        return Response.json({});
      }
      if (url.endsWith('/token?grant_type=pkce')) {
        assert.equal(body.auth_code, code);
        assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), challenge);
        return Response.json({ access_token: 'private-jwt' });
      }
      assert.equal(options.headers.Authorization, 'Bearer private-jwt');
      if (url.endsWith('/logout?scope=local')) return new Response(null, { status: 204 });
      assert.ok(url.endsWith('/create-link-token'));
      if (body.action === 'status') return Response.json(opened.length
        ? { latest: { id: 'attempt', state: 'ready' } }
        : { configured: true, mode: 'production', enabled: false, items: [{ id: 'existing', name: 'Chase' }] });
      return Response.json({ id: 'attempt', url: 'private-url' });
    },
  });
  assert.equal(result, true);
  assert.deepEqual(calls[3], { action: 'reauth', itemId: 'existing', confirm: 'production' });
  assert.equal(calls.length, 6);
  assert.deepEqual(opened, ['private-url']);
  assert.doesNotMatch(shown.join(' '), /private-|mock-authorization-code/);
  assert.equal(shown.join(' ').includes(calls[1].code_verifier), false);
  await assert.rejects(fetch(callback));
});

test('hosted sign-in explains rate limits without leaking errors or starting Plaid', async () => {
  for (const [payload, expected] of [
    [{ code: 429, error_code: 'over_email_send_rate_limit' }, /email limit.*hour/],
    [{ code: 'over_email_send_rate_limit' }, /email limit.*hour/],
    [{ code: 'over_request_rate_limit' }, /temporarily limited sign-in requests/],
  ]) {
    const shown = [];
    let requests = 0;
    const ok = await link({
      config: { url: 'https://project.supabase.co', key: 'sb_publishable_example' },
      action: 'reauth', ask: () => 'owner@example.test', show: s => shown.push(s),
      open: () => assert.fail('Plaid should stay closed'),
      request: async url => {
        requests++;
        assert.ok(url.includes('/auth/v1/otp?'));
        return Response.json({ ...payload, msg: 'private-error' }, { status: 429 });
      },
    });
    assert.equal(ok, false);
    assert.equal(requests, 1);
    assert.match(shown.at(-1), expected);
    assert.match(shown.at(-1), /Skip status/);
    assert.doesNotMatch(shown.join(' '), /private-error|owner@example|Open the newest/);
    await assert.rejects(fetch('http://127.0.0.1:54287/auth/callback'));
  }
});

test('first Chase connection waits for activation, rechecks status and requires explicit consent with one email', async () => {
  for (const scenario of ['disabled', 'changed', 'declined', 'approved']) {
    let emails = 0, checks = 0, waited = false, confirmed = false, opened = false, logout = false;
    const result = await link({
      config: { url: 'https://project.supabase.co', key: 'sb_publishable_example' },
      action: 'connect', show: () => {}, pause: () => {},
      ask: (label, mask, signal) => {
        if (label === 'Owner email') return 'owner@example.test';
        if (label.startsWith('Press Enter')) {
          assert.equal(checks, 1);
          assert.equal(signal.aborted, false);
          waited = true;
          return '';
        }
        assert.match(label, /CONNECT CHASE/);
        assert.equal(checks, 2);
        confirmed = scenario === 'approved';
        return confirmed ? 'CONNECT CHASE' : 'no';
      },
      open: () => { opened = true; },
      request: async (url, options) => {
        if (url.includes('/otp?')) {
          emails++;
          const callback = new URL(url).searchParams.get('redirect_to');
          assert.equal((await fetch(callback + '?code=mock-authorization-code')).status, 200);
          return Response.json({});
        }
        if (url.endsWith('/token?grant_type=pkce')) return Response.json({ access_token: 'mock-jwt' });
        if (url.endsWith('/logout?scope=local')) {
          logout = true;
          return new Response(null, { status: 204 });
        }
        const body = JSON.parse(options.body);
        if (body.action === 'status') {
          checks++;
          if (opened) return Response.json({ latest: { id: 'attempt', state: 'ready' } });
          return Response.json({ mode: 'production', configured: true, items: [],
            enabled: waited && scenario !== 'disabled',
            latest: waited && scenario === 'changed' ? { state: 'waiting' } : null });
        }
        assert.equal(confirmed, true);
        assert.deepEqual(body, { action: 'connect', confirm: 'production' });
        return Response.json({ id: 'attempt', url: 'mock-url' });
      },
    });
    assert.equal(emails, 1);
    assert.equal(waited, true);
    assert.equal(logout, true);
    assert.equal(opened, scenario === 'approved');
    assert.equal(result, opened);
  }
});

test('local Mailpit still accepts a code without opening a browser callback', async () => {
  const answers = ['owner@example.test', '123456'];
  const ok = await link({
    config: { url: 'http://127.0.0.1:54321', key: 'sb_publishable_test' }, action: 'status',
    ask: () => answers.shift(), show: () => {},
    request: async (url, options) => {
      if (url.endsWith('/otp')) return Response.json({});
      if (url.endsWith('/verify')) {
        assert.equal(JSON.parse(options.body).token, '123456');
        return Response.json({ access_token: 'mock-jwt' });
      }
      if (url.endsWith('?scope=local')) return new Response(null, { status: 204 });
      return Response.json({ mode: 'sandbox', items: [], configured: true });
    },
  });
  assert.equal(ok, true);
});

test('installer requires an explicit team and physical device and always signs Release', () => {
  assert.throws(() => buildArgs({}, 'unused'));
  const args = buildArgs({ team: 'ABCDEFGHIJ', device: '00008110-ABCDEF0123456789' }, '/tmp/test');
  assert.equal(args[args.indexOf('-configuration') + 1], 'Release');
  assert.ok(args.includes('CODE_SIGN_IDENTITY=Apple Development'));
  assert.ok(args.includes('-allowProvisioningUpdates'));
});

test('investment connections request Sandbox Investments and reject Production before Link', async () => {
  for (const mode of ['sandbox', 'production']) {
    let opened = false;
    const connected = await link({
      config: { url: 'http://127.0.0.1:54321', key: 'example' }, action: 'connect', investments: true,
      ask: () => 'test', show: () => {}, pause: () => {}, open: () => { opened = true; },
      request: async (url, options) => {
        if (url.includes('/auth/v1/')) return Response.json({ access_token: 'test' });
        const body = JSON.parse(options.body);
        if (body.action === 'status') return Response.json(opened
          ? { latest: { id: 'test', state: 'ready' } }
          : { mode, configured: true, enabled: true, items: [] });
        assert.deepEqual(body, { action: 'connect', product: 'investments', confirm: 'sandbox' });
        return Response.json({ id: 'test', url: 'test' });
      },
    });
    assert.equal(connected, mode === 'sandbox');
    assert.equal(opened, connected);
  }
});

test('live linking waits for the server and requires the matching institution and product', async () => {
  for (const bank of ['fidelity', 'schwab', 'venmo']) {
    let waited = false, opened = false;
    const ok = await link({
      config: { url: 'https://project.supabase.co', key: 'sb_publishable_example' },
      action: 'connect', bank, show: () => {}, pause: () => {},
      ask: label => {
        if (label === 'Owner email') return 'owner@example.test';
        if (label.startsWith('Remaining Production Items')) return '1';
        if (label.startsWith('Press Enter')) { waited = true; return ''; }
        assert.equal(waited, true);
        const phrase = 'CONNECT ' + bank.toUpperCase();
        assert.ok(label.includes(phrase));
        return phrase;
      },
      open: () => { opened = true; },
      request: async (url, options) => {
        if (url.includes('/otp?')) {
          const callback = new URL(url).searchParams.get('redirect_to');
          await fetch(callback + '?code=mock-authorization-code');
          return Response.json({});
        }
        if (url.endsWith('/token?grant_type=pkce')) return Response.json({ access_token: 'mock-jwt' });
        if (url.endsWith('/logout?scope=local')) return new Response(null, { status: 204 });
        const body = JSON.parse(options.body);
        if (body.action === 'verify') {
          assert.equal(bank, 'venmo');
          return Response.json({ institution: 'ins_132083', name: 'Venmo - Personal', product: 'transactions' });
        }
        if (body.action === 'status') return Response.json(opened
          ? { latest: { id: 'new', state: 'ready' } }
          : { mode: 'production', configured: true, items: [{ name: 'Chase' }], enabled: false,
            venmoAvailable: true, venmoLinking: bank === 'venmo' && waited,
            investmentBanks: ['fidelity', 'schwab'], investmentLinking: bank !== 'venmo' && waited,
            latest: { id: 'old', state: 'ready' } });
        assert.deepEqual(body, { action: 'connect', product: bank === 'venmo' ? 'transactions' : 'investments', confirm: 'production', bank });
        return Response.json({ id: 'new', url: 'mock-url' });
      },
    });
    assert.equal(ok, true);
    assert.equal(opened, true);
  }
});

function readProjectFile(path) {
  return readFileSync(new URL('../' + path, import.meta.url));
}

test('Finly uses approved iOS assets and preserves installer and callback identity', () => {
  const { expo } = JSON.parse(readProjectFile('mobile/app.json'));
  assert.equal(expo.name.replaceAll(' ', ''), 'PersonalFinance');
  assert.equal(expo.slug, 'personal-finance');
  assert.equal(expo.scheme, 'personalfinance');
  assert.equal(expo.ios.bundleIdentifier, 'com.pranav-j4.personal-finance');
  assert.equal(expo.ios.infoPlist.CFBundleDisplayName, 'Finly');
  assert.equal(expo.userInterfaceStyle, 'automatic');
  const [, splash] = expo.plugins.find(plugin => plugin[0] === 'expo-splash-screen');
  assert.equal(splash.backgroundColor, '#142E27');
  assert.deepEqual(readProjectFile('mobile/' + expo.icon), readProjectFile('docs/finly-design/assets/finly-icon.png'));
  assert.deepEqual(readProjectFile('mobile/' + splash.image), readProjectFile('docs/finly-design/assets/finly-splash-mark.png'));
  const template = readProjectFile('supabase/templates/magic_link.html').toString();
  assert.ok(template.includes('href="{{ .ConfirmationURL }}"'));
  assert.ok(template.includes('{{ .Token }}'));
});

test('Finly tokens match the design kit and text meets 4.5:1 contrast in both modes', () => {
  const tokens = JSON.parse(readProjectFile('mobile/src/theme/tokens.json'));
  assert.deepEqual(tokens, JSON.parse(readProjectFile('docs/finly-design/theme-tokens.json')));
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(byte => {
      const channel = parseInt(byte, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  for (const colors of [tokens.light, tokens.dark]) {
    function check(foreground, background) {
      const a = luminance(colors[foreground]);
      const b = luminance(colors[background]);
      assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, foreground + ' on ' + background);
    }
    for (const background of ['background', 'surface', 'navigation']) {
      for (const color of ['text', 'textMuted', 'primary', 'negative']) check(color, background);
    }
    check('onPrimary', 'primary');
    check('text', 'primarySoft');
    check('onHero', 'hero');
    check('onHeroMuted', 'hero');
    check('warning', 'warningBackground');
  }
});

test('Venmo verification and exhausted or unknown allowance cannot open Hosted Link', async () => {
  for (const remaining of [null, '0', '', 'unknown']) {
    const requests = [];
    const ok = await link({
      config: { url: 'https://project.supabase.co', key: 'sb_publishable_example' },
      action: remaining === null ? 'verify' : 'connect', bank: 'venmo', show: () => {},
      ask: label => label === 'Owner email' ? 'owner@example.test' : remaining,
      open: () => assert.fail('No browser session allowed'),
      request: async (url, options) => {
        if (url.includes('/otp?')) {
          await fetch(new URL(url).searchParams.get('redirect_to') + '?code=mock-authorization-code');
          return Response.json({});
        }
        if (url.endsWith('/token?grant_type=pkce')) return Response.json({ access_token: 'mock-jwt' });
        if (url.endsWith('/logout?scope=local')) return new Response(null, { status: 204 });
        requests.push(JSON.parse(options.body));
        return Response.json({ institution: 'ins_132083', name: 'Venmo - Personal', product: 'transactions' });
      },
    });
    assert.equal(ok, remaining === null);
    assert.deepEqual(requests, [{ action: 'verify', bank: 'venmo' }]);
  }
});
