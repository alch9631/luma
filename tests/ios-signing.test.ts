import { describe, expect, it } from 'vitest';
// @ts-expect-error Node release tooling is intentionally JavaScript.
import { decodeSigningPlist, decodeSigningProfile, validateSigningEntitlements } from '../scripts/check-ios-signing.mjs';

const team = 'YOURTEAMID', shared = `${team}.com.almohab.luma.widgets`, multicast = 'com.apple.developer.networking.multicast';
function fixture() {
  const app = { 'application-identifier': `${team}.com.almohab.luma`, 'com.apple.developer.team-identifier': team,
    'keychain-access-groups': [`${team}.com.almohab.luma`, shared], [multicast]: true, 'get-task-allow': false };
  const widget = { 'application-identifier': `${team}.com.almohab.luma.widgets`, 'com.apple.developer.team-identifier': team,
    'keychain-access-groups': [shared], 'get-task-allow': false };
  const profile = { Entitlements: { 'application-identifier': `${team}.*`, 'com.apple.developer.team-identifier': team,
    'keychain-access-groups': [`${team}.*`], [multicast]: true, 'get-task-allow': false }, ExpirationDate: '2099-01-01T00:00:00Z' };
  return { app, widget, appProfile: structuredClone(profile), widgetProfile: structuredClone(profile), distribution: true };
}
describe('signed iPhone release gate', () => {
  it.skipIf(process.platform !== 'darwin')('decodes Apple property lists passed through stdin', () => {
    expect(decodeSigningPlist(Buffer.from('<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>capability</key><true/></dict></plist>'))).toEqual({ capability: true });
  });
  it.skipIf(process.platform !== 'darwin')('reads profile fields without trying to JSON-encode certificate bytes', () => {
    const profile = decodeSigningProfile(Buffer.from('<?xml version="1.0"?><plist version="1.0"><dict><key>Entitlements</key><dict><key>capability</key><true/></dict><key>ExpirationDate</key><date>2099-01-01T00:00:00Z</date><key>DeveloperCertificates</key><array><data>dGVzdA==</data></array></dict></plist>'));
    expect(profile.Entitlements).toEqual({ capability: true });
    expect(Date.parse(profile.ExpirationDate)).toBeGreaterThan(Date.now());
  });
  it('accepts signed capabilities backed by the correct profiles', () => { expect(() => validateSigningEntitlements(fixture())).not.toThrow(); });
  it('rejects the dropped shared Keychain group even if App Store upload accepted the package', () => {
    const value = fixture(); value.app['keychain-access-groups'] = [];
    expect(() => validateSigningEntitlements(value)).toThrow('missing signed Keychain group');
  });
  it('checks the widget signature separately', () => {
    const value = fixture(); value.widget['keychain-access-groups'] = [];
    expect(() => validateSigningEntitlements(value)).toThrow('com.almohab.luma.widgets: missing signed Keychain group');
  });
  it('requires multicast in the actual app signature', () => {
    const value = fixture(); value.app[multicast] = false;
    expect(() => validateSigningEntitlements(value)).toThrow('App signature is missing Multicast Networking');
  });
  it('requires Apple to allow multicast in the provisioning profile', () => {
    const value = fixture(); value.appProfile.Entitlements[multicast] = false;
    expect(() => validateSigningEntitlements(value)).toThrow('Apple-approved Multicast Networking');
  });
  it('rejects another signing team', () => {
    const value = fixture(); value.app['com.apple.developer.team-identifier'] = 'ANOTHERTEAM';
    expect(() => validateSigningEntitlements(value)).toThrow('incorrect signing identity/team');
  });
  it('rejects expired profiles and development-only signatures for TestFlight', () => {
    const expired = fixture(); expired.appProfile.ExpirationDate = '2020-01-01T00:00:00Z';
    expect(() => validateSigningEntitlements(expired)).toThrow('expired');
    const development = fixture(); development.app['get-task-allow'] = true;
    expect(() => validateSigningEntitlements(development)).toThrow('distribution signature');
  });
  it('rejects a profile that grants other Keychain groups', () => {
    const value = fixture(); value.widgetProfile.Entitlements['keychain-access-groups'] = [`${team}.unrelated`];
    expect(() => validateSigningEntitlements(value)).toThrow('provisioning profile does not allow Keychain group');
  });
});
