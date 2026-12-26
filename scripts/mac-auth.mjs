import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

// Supabase Auth only. Plaid authorization stays entirely in Hosted Link.
const callback = new URL('http://127.0.0.1:54287/auth/callback');

export async function signInOnMac(email, post, show) {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const completed = Promise.withResolvers();
  let exchanging = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    const [path, query] = (req.url ?? '').split('?');
    const codes = new URLSearchParams(query).getAll('code');
    if (req.method !== 'GET' || req.headers.host !== callback.host || path !== callback.pathname ||
        codes.length !== 1 || !/^[a-zA-Z0-9_-]{16,512}$/.test(codes[0]) || exchanging) {
      res.writeHead(400).end('Invalid or expired sign-in request.');
      return;
    }
    exchanging = true;
    try {
      const session = await post('/auth/v1/token?grant_type=pkce', { auth_code: codes[0], code_verifier: verifier });
      if (!session.access_token) throw Error('Sign-in failed');
      res.end('Signed in. Close this tab and return to Terminal.');
      completed.resolve(session);
    } catch {
      exchanging = false;
      res.writeHead(400).end('Sign-in failed. Open the latest email on the Mac that requested it.');
    }
  });
  let timer;
  try {
    server.listen(Number(callback.port), callback.hostname);
    await once(server, 'listening');
    await post('/auth/v1/otp?redirect_to=' + encodeURIComponent(callback.href), {
      email, create_user: false, code_challenge: challenge, code_challenge_method: 's256',
    });
    show('Open the newest sign-in email on this Mac and click its link within 5 minutes. Keep Terminal open.');
    timer = setTimeout(() => completed.reject(Error('Sign-in timed out')), 300000);
    return await completed.promise;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeIdleConnections();
  }
}
