// Apply Expo's generated branding to an already signed project without
// prebuilding over the user's workspace, entitlements or build settings.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../mobile/', import.meta.url));
const target = join(root, 'ios/PersonalFinance');
if (!existsSync(join(target, 'Info.plist'))) {
  throw Error('No existing PersonalFinance project. Use the regular iPhone installer for a new project.');
}
const stage = mkdtempSync(join(tmpdir(), 'finly-brand-'));
try {
  for (const file of ['package.json', 'app.json', 'assets']) {
    cpSync(join(root, file), join(stage, file), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(stage, 'node_modules'), 'dir');
  execFileSync(join(root, 'node_modules/.bin/expo'), ['prebuild', '--platform', 'ios', '--no-install'], {
    cwd: stage, env: { ...process.env, EXPO_NO_DOTENV: '1', EXPO_OFFLINE: '1', CI: '1' }, stdio: 'inherit',
  });
  const source = join(stage, 'ios/PersonalFinance');
  for (const key of ['CFBundleDisplayName', 'NSFaceIDUsageDescription', 'UIUserInterfaceStyle']) {
    const value = execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', join(source, 'Info.plist')], { encoding: 'utf8' });
    execFileSync('plutil', ['-replace', key, '-string', value.trim(), join(target, 'Info.plist')]);
  }
  for (const name of ['AppIcon.appiconset', 'SplashScreenLogo.imageset', 'SplashScreenBackground.colorset']) {
    cpSync(join(source, 'Images.xcassets', name), join(target, 'Images.xcassets', name), { recursive: true });
  }
  copyFileSync(join(source, 'SplashScreen.storyboard'), join(target, 'SplashScreen.storyboard'));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
