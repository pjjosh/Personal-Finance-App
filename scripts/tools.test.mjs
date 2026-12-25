import assert from 'node:assert/strict';
import test from 'node:test';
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
  const answers = ['owner@example.test', '123456', 'REAUTH CHASE'];
  const result = await link({
    config, action: 'reauth', ask: () => answers.shift(), show: s => shown.push(s),
    open: url => opened.push(url), pause: () => {},
    request: async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(options.headers.apikey, config.key);
      calls.push(body);
      if (url.endsWith('/otp')) {
        assert.equal(body.create_user, false);
        return Response.json({});
      }
      if (url.endsWith('/verify')) return Response.json({ access_token: 'private-jwt' });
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
  assert.doesNotMatch(shown.join(' '), /private-|123456/);
});

test('installer requires an explicit team and physical device and always signs Release', () => {
  assert.throws(() => buildArgs({}, 'unused'));
  const args = buildArgs({ team: 'ABCDEFGHIJ', device: '00008110-ABCDEF0123456789' }, '/tmp/test');
  assert.equal(args[args.indexOf('-configuration') + 1], 'Release');
  assert.ok(args.includes('CODE_SIGN_IDENTITY=Apple Development'));
  assert.ok(args.includes('-allowProvisioningUpdates'));
});
