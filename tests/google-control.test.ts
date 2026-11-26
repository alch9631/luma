import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrivateVault } from '../server/private-vault.mjs';
import { GOOGLE_SCOPE, GoogleControl, parseGoogleClient, validateGoogleAction, validateGoogleName } from '../server/google-control.mjs';
import { createBridge } from '../server/bridge.mjs';

const client = { installed: { client_id: '123-lumaexample.apps.googleusercontent.com', client_secret: 'GOCSPX-private-test-secret', project_id: 'luma-test', token_uri: 'https://attacker.invalid/token' } };
const candidate = { id: 'tuya.testdevice12345', name: 'Tuya device' };
const name = 'A60 Smart Bulb RGBCW WiFi';
const token = { access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600, scope: GOOGLE_SCOPE };
const directories: string[] = [], instances: GoogleControl[] = [];
async function directory() { const value = await mkdtemp(join(tmpdir(), 'luma-google-')); directories.push(value); return value; }
afterEach(async () => { instances.splice(0).forEach(instance => instance.close()); await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
  let now = 100000;
  const request = vi.fn(async () => ({ ok: true, json: async () => token }));
  const command = vi.fn(async () => ({ message: '', audio: null }));
  const listener = { redirectUri: 'http://127.0.0.1:12345/', close: vi.fn() };
  const listen = vi.fn(async () => listener);
  const path = await directory();
  const google = new GoogleControl(path, { request, command, listen, now: () => now }); instances.push(google);
  return { google, request, command, listen, listener, path, advance: (value: number) => { now += value; } };
}
async function authorize(google) {
  await google.configure(client);
  const result = await google.begin(); const url = new URL(result.url);
  await google.finish(new URLSearchParams({ state: url.searchParams.get('state')!, code: 'private-auth-code' }));
  return url;
}
describe('Google bridge authorization and credential handling', () => {
  it('accepts only Desktop clients and ignores user-supplied service URLs', () => {
    expect(parseGoogleClient(client)).toEqual({ client_id: client.installed.client_id, client_secret: client.installed.client_secret, project_id: 'luma-test' });
    for (const document of [{ web: client.installed }, { type: 'service_account' }, { installed: { ...client.installed, client_id: 'bad' } }]) expect(() => parseGoogleClient(document)).toThrow('Desktop app');
    expect(validateGoogleName(name)).toBe(name);
    for (const value of ['lamp\nother', 'lamp; other', '']) expect(() => validateGoogleName(value)).toThrow();
    for (const action of [{ action: 'unlock' }, { action: 'on', query: 'other command' }, { action: 'brightness', value: '50' }, { action: 'brightness', value: 101 }, { action: 'color', value: 'rainbow' }]) expect(() => validateGoogleAction(action)).toThrow();
  });
  it('uses Google authorization, PKCE, one-time state, and encrypted token storage', async () => {
    const { google, request, listener, path } = await fixture();
    const url = await authorize(google);
    expect(url.origin).toBe('https://accounts.google.com'); expect(url.searchParams.get('scope')).toBe(GOOGLE_SCOPE); expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const parameters = request.mock.calls[0][1].body as URLSearchParams;
    expect(request.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(parameters.get('redirect_uri')).toBe(listener.redirectUri);
    expect(createHash('sha256').update(parameters.get('code_verifier')!).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(google.status().authorized).toBe(true);
    const vault = await readFile(join(path, 'google-assistant.json'), 'utf8');
    for (const secret of [token.access_token, token.refresh_token, client.installed.client_secret, 'private-auth-code']) { expect(vault).not.toContain(secret); expect(JSON.stringify(google.status())).not.toContain(secret); }
    expect((await stat(join(path, 'google-assistant.json'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, 'google-assistant.key'))).mode & 0o777).toBe(0o600);
    await expect(google.finish(new URLSearchParams({ state: url.searchParams.get('state')!, code: 'replayed' }))).rejects.toThrow('Invalid');
    const restored = new GoogleControl(path); await restored.load(); expect(restored.status().authorized).toBe(true);
  });
  it('rejects wrong or expired state before contacting Google and handles declined consent', async () => {
    const { google, request, advance } = await fixture(); await google.configure(client);
    const first = new URL((await google.begin()).url);
    await expect(google.finish(new URLSearchParams({ state: 'wrong', code: 'code' }))).rejects.toThrow('Invalid'); expect(request).not.toHaveBeenCalled();
    advance(600001);
    await expect(google.finish(new URLSearchParams({ state: first.searchParams.get('state')!, code: 'code' }))).rejects.toThrow('expired');
    const second = new URL((await google.begin()).url);
    await expect(google.finish(new URLSearchParams({ state: second.searchParams.get('state')!, error: 'access_denied' }))).rejects.toThrow('cancelled');
    expect(request).not.toHaveBeenCalled(); expect(google.status().authorized).toBe(false);
  });
  it('does not combine a new account access token with a previous account refresh token', async () => {
    const { google, request } = await fixture(); await authorize(google);
    const url = new URL((await google.begin()).url);
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...token, access_token: 'new-account-access', refresh_token: undefined }) });
    await expect(google.finish(new URLSearchParams({ state: url.searchParams.get('state')!, code: 'new-code' }))).rejects.toThrow('background access');
    expect(google.tokens.access_token).toBe(token.access_token);
  });
  it('refreshes expired tokens, serializes commands, and never fabricates device state', async () => {
    const { google, request, command, advance } = await fixture(); await authorize(google);
    await google.setTarget(candidate, { name, language: 'de-DE' }); advance(3600000);
    await Promise.all([google.send(candidate.id, { action: 'on' }), google.send(candidate.id, { action: 'brightness', value: 50 })]);
    expect(request).toHaveBeenCalledTimes(2); expect(request.mock.calls[1][1].body.get('grant_type')).toBe('refresh_token');
    expect(command.mock.calls[0][0]).toEqual({ action: 'on', name, language: 'de-DE', accessToken: token.access_token });
    expect(await google.send(candidate.id, { action: 'off' })).toEqual({ submitted: true, stateKnown: false, message: '', audio: null });
    await expect(google.send('tuya.unknown', { action: 'on' })).rejects.toThrow('exact Google Home name');
    await expect(google.send(candidate.id, { action: 'query', value: 'anything' })).rejects.toThrow('supported light command');
  });
  it('saves a target before sign-in without treating it as authorized or requesting Google', async () => {
    const { google, path, command, request } = await fixture();
    await google.setTarget(candidate, { name });
    await expect(google.send(candidate.id, { action: 'on' })).rejects.toThrow('Sign in');
    expect(command).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
    const restored = new GoogleControl(path); await restored.load(); expect(restored.status()).toMatchObject({ configured: false, authorized: false, targets: [expect.objectContaining({ name })] });
  });
  it('handles revoked permission and removes local tokens on disconnect', async () => {
    const { google, request, advance } = await fixture(); await authorize(google); await google.setTarget(candidate, { name });
    advance(3600000); request.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'invalid_grant' }) });
    await expect(google.send(candidate.id, { action: 'on' })).rejects.toThrow('did not accept'); expect(google.status().authorized).toBe(false);
    request.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    await google.disconnect(); expect(google.status().authorized).toBe(false);
    expect(request.mock.calls.at(-1)?.[0]).toBe('https://oauth2.googleapis.com/revoke');
    expect(google.tokens).toBeUndefined();
  });
  it('rejects a tampered vault without returning any saved secret', async () => {
    const path = await directory(), vault = new PrivateVault(path, 'google-assistant');
    await vault.write({ token: 'private-token' }); const saved = JSON.parse(await readFile(vault.file, 'utf8')); saved.tag = '00'.repeat(16); await writeFile(vault.file, JSON.stringify(saved));
    await expect(vault.read()).rejects.toThrow('could not be opened');
    const google = new GoogleControl(path); await google.load(); expect(google.status().authorized).toBe(false); expect(JSON.stringify(google.status())).not.toContain('private-token');
  });
});

function invoke(server, path, { owner = true, local = false, paired = true, method = 'POST', data = {} } = {}) {
  return new Promise<{ status: number; body: any }>(resolve => {
    const origin = local ? 'http://localhost:5174' : 'https://test.tail-example.ts.net:8443';
    const request = Readable.from([Buffer.from(JSON.stringify(data))]);
    Object.assign(request, { method, url: `/api/local/${path}`, socket: { remoteAddress: '127.0.0.1' }, headers: { host: local ? 'localhost:5174' : 'test.tail-example.ts.net:8443', origin, 'content-type': 'application/json', ...(local ? {} : { 'x-forwarded-host': 'test.tail-example.ts.net:8443', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.1.20', 'tailscale-user-login': owner ? 'owner@example.test' : 'guest@example.test' }), paired } });
    let status = 200;
    server.emit('request', request, { setHeader() {}, writeHead(code) { status = code; }, end(value) { resolve({ status, body: JSON.parse(value) }); } });
  });
}
describe('Google bridge permissions', () => {
  it('restricts configuration to the owner and starts desktop OAuth only on the Mac', async () => {
    const google = { status: () => ({ authorized: false, targets: [] }), hasTarget: () => false, configure: vi.fn(async () => ({})), begin: vi.fn(async () => ({ url: 'https://accounts.google.com/' })), setTarget: vi.fn(async () => ({})), send: vi.fn(async () => ({ submitted: true, stateKnown: false })), disconnect: vi.fn() };
    const server = createBridge({ store: { list: () => [], listPending: () => [candidate] }, google, pairing: { paired: request => request.headers.paired }, interfaces: [], tailscaleOrigin: 'https://test.tail-example.ts.net:8443', tailscaleOwnerLogin: 'owner@example.test' });
    expect((await invoke(server, 'google/client', { owner: false, data: client })).status).toBe(403);
    expect((await invoke(server, 'google/authorize')).status).toBe(403); expect(google.begin).not.toHaveBeenCalled();
    expect((await invoke(server, 'google/authorize', { local: true })).status).toBe(200);
    expect((await invoke(server, 'google/client', { data: client })).status).toBe(200);
    expect((await invoke(server, `devices/${candidate.id}/google`, { owner: false, data: { name } })).status).toBe(403);
    expect((await invoke(server, 'devices/tuya.unknown/google', { data: { name } })).status).toBe(404);
    expect((await invoke(server, `google/lights/${candidate.id}/command`, { owner: false, data: { action: 'on' } })).body).toEqual({ submitted: true, stateKnown: false });
    expect((await invoke(server, `google/lights/${candidate.id}/command`, { paired: false, data: { action: 'on' } })).status).toBe(401);
  });
});
