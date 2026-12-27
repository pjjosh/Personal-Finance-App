import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readConfig } from './config.mjs';

export function buildArgs({ team, device }, derived) {
  if (!/^[A-Z0-9]{10}$/.test(team) || !/^(?:[0-9A-F]{8}-[0-9A-F]{16}|[0-9A-F]{40})$/i.test(device)) {
    throw Error('Set IOS_TEAM_ID and IOS_DEVICE_UDID in mobile/.env.release.local');
  }
  return ['-workspace', 'ios/PersonalFinance.xcworkspace', '-scheme', 'PersonalFinance',
    '-configuration', 'Release', '-destination', 'platform=iOS,id=' + device,
    '-derivedDataPath', derived, '-allowProvisioningUpdates', '-allowProvisioningDeviceRegistration',
    'CODE_SIGN_STYLE=Automatic', 'CODE_SIGN_IDENTITY=Apple Development',
    'DEVELOPMENT_TEAM=' + team, 'build'];
}

function install() {
  const config = readConfig(true);
  const cwd = fileURLToPath(new URL('../mobile/', import.meta.url));
  const derived = join(homedir(), 'Library/Developer/Xcode/DerivedData/PersonalFinance-Private');
  const args = buildArgs(config, derived);
  const env = { ...process.env, EXPO_NO_DOTENV: '1', EXPO_PUBLIC_SUPABASE_URL: config.url,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.key };
  delete env.SKIP_BUNDLING;
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (!existsSync(join(cwd, 'node_modules/.bin/expo'))) run('npm', ['ci']);
  if (!existsSync(join(cwd, 'ios/PersonalFinance.xcodeproj'))) {
    run('node_modules/.bin/expo', ['prebuild', '--platform', 'ios', '--no-install']);
  }
  run('pod', ['install', '--project-directory=ios']);
  run('xcodebuild', args);
  const app = join(derived, 'Build/Products/Release-iphoneos/PersonalFinance.app');
  const faceID = execFileSync('plutil', ['-extract', 'NSFaceIDUsageDescription', 'raw', '-o', '-', join(app, 'Info.plist')]);
  if (!faceID.toString().trim()) throw Error('Missing Face ID permission description');
  const bundle = readFileSync(join(app, 'main.jsbundle'));
  if (!bundle.includes(config.url) || !bundle.includes(config.key)) {
    throw Error('Missing hosted settings in the embedded Release bundle');
  }
  const entitlements = execFileSync('codesign', ['-d', '--entitlements', ':-', app], { stdio: ['ignore', 'pipe', 'ignore'] });
  if (entitlements.includes('com.apple.developer.associated-domains')) {
    throw Error('Remove Associated Domains from the generated Xcode target');
  }
  const profile = execFileSync('security', ['cms', '-D', '-i', join(app, 'embedded.mobileprovision')]);
  const expiry = execFileSync('plutil', ['-extract', 'ExpirationDate', 'raw', '-o', '-', '-'],
    { input: profile, encoding: 'utf8' }).trim();
  const remaining = Date.parse(expiry) - Date.now();
  if (!(remaining > 0)) throw Error('Cannot confirm a valid provisioning profile');
  console.log('Provisioning expires', expiry);
  if (remaining < 48 * 3600000) console.warn('Xcode reused a nearly expired profile. Check Signing & Capabilities.');
  run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', config.device, app]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    install();
  } catch (error) {
    console.error('Install stopped. Check mobile/.env.release.local, Xcode signing and the paired device.');
    if (/^(Cannot confirm|Set IOS_|Remove Associated|Missing hosted)/.test(error.message)) console.error(error.message);
    process.exitCode = 1;
  }
}
