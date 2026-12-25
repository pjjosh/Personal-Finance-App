import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export function readConfig(release) {
  const path = release ? 'mobile/.env.release.local' : 'mobile/.env.local';
  const env = parseEnv(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
  const url = env.EXPO_PUBLIC_SUPABASE_URL;
  const key = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const hosted = /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url);
  if ((release ? !hosted : url !== 'http://127.0.0.1:54321') ||
      !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) throw Error('Invalid Supabase configuration');
  return { url, key, team: env.IOS_TEAM_ID, device: env.IOS_DEVICE_UDID };
}
