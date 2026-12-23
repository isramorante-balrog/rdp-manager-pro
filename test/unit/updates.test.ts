import { expect, test } from 'vitest';
import { assetName, kindOf, newer, sumOf } from '../../src/main/updates.ts';

test('versions compare as numbers', () => {
  expect(newer('1.10.0', '1.9.9')).toBe(true);
  expect(newer('1.2.0', '1.2.0')).toBe(false);
  expect(newer('1.1.9', '1.2.0')).toBe(false);
  expect(newer('2.0.0', '1.99.99')).toBe(true);
});
test('each kind of install asks for its own file', () => {
  const yes = () => true, no = () => false;
  expect(kindOf('win32', 'C:/x/RDP Manager Pro.exe', {}, yes)).toBe('nsis');
  expect(kindOf('win32', 'C:/x/RDP Manager Pro.exe', {}, no)).toBe('manual');
  expect(kindOf('darwin', '/Applications/RDP Manager Pro.app/Contents/MacOS/RDP Manager Pro', {}, no)).toBe('mac');
  expect(kindOf('linux', '/tmp/.mount_x/rdp-manager-pro', { APPIMAGE: '/home/u/a.AppImage' }, no)).toBe('appimage');
  expect(kindOf('linux', '/opt/RDP Manager Pro/rdp-manager-pro', {}, yes)).toBe('deb');
  expect(assetName('nsis', 'arm64', '1.2.0')).toBe('RDP-Manager-Pro-1.2.0-win-arm64.exe');
  expect(assetName('deb', 'arm64', '1.2.0')).toBeNull();
});
test('the fingerprint is taken only from the exact file name', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  expect(sumOf(`${a}  x.exe.bak\n${b}  x.exe\n`, 'x.exe')).toBe(b);
  expect(sumOf(`${a}  x.exe.bak\n`, 'x.exe')).toBeUndefined();
});
