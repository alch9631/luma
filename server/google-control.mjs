import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PrivateVault } from './private-vault.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/assistant-sdk-prototype';
const safeMessages = {
  runtime_unavailable: 'Google command support is unavailable on the home server. Run Luma’s Google setup and restart.',
  authorization_required: 'Sign in to Google on the home server before sending a command.',
  google_failed: 'Google did not complete this request. Check the enabled Assistant API, your account authorization, and the bulb name.',
  invalid_command: 'Choose a supported light command.',
};
export function validateGoogleName(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || name.length > 80 || !/^[\p{L}\p{M}\p{N} _'’().-]+$/u.test(name)) throw new Error('Enter the bulb’s exact Google Home name, using letters, numbers, spaces, or ordinary punctuation.');
  return name;
}
export function validateGoogleAction(input) {
  if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['action', 'value'].includes(key))) throw new Error(safeMessages.invalid_command);
  const { action, value } = input;
  if (['on', 'off'].includes(action) && value === undefined) return { action };
  if (action === 'brightness' && Number.isInteger(value) && value >= 1 && value <= 100) return { action, value };
  if (action === 'color' && ['warm', 'cool', 'red', 'blue', 'green', 'purple', 'white'].includes(value)) return { action, value };
  throw new Error(safeMessages.invalid_command);
}
export function parseGoogleClient(document) {
  const client = document?.installed;
  if (!client || typeof client.client_id !== 'string' || !/^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(client.client_id) || typeof client.client_secret !== 'string' || !/^[\x21-\x7e]{8,256}$/.test(client.client_secret)) throw new Error('Upload the OAuth client JSON for a Google Cloud Desktop app. Web clients and service accounts are not supported by this setup.');
  return { client_id: client.client_id, client_secret: client.client_secret, project_id: typeof client.project_id === 'string' ? client.project_id.slice(0, 100) : '' };
}
export function runGoogleCommand(input) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(project, '.luma', 'google-env', 'bin', 'python'), [join(project, 'server', 'google-worker.py')], { stdio: ['pipe', 'pipe', 'ignore'] });
    let ended = false, output = '';
    const finish = (error, value) => { if (ended) return; ended = true; clearTimeout(timer); if (error) { child.kill(); reject(error); } else resolve(value); };
    const timer = setTimeout(() => finish(new Error(safeMessages.google_failed)), 24000);
    child.on('error', () => finish(new Error(safeMessages.runtime_unavailable)));
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 2 * 1024 * 1024) finish(new Error(safeMessages.google_failed)); });
    child.on('close', () => {
      if (ended) return;
      try { const result = JSON.parse(output); if (!result.ok) { const error = new Error(safeMessages[result.code] || safeMessages.google_failed); error.code = result.code; finish(error); } else finish(null, { message: result.message || '', audio: result.audio || null }); }
      catch { finish(new Error(safeMessages.google_failed)); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

// A desktop OAuth flow uses a temporary listener bound exclusively to loopback.
// The high-entropy state and PKCE verifier are created by an authenticated POST.
export async function openGoogleCallback(finish, { returnUrl = 'http://localhost:5174/' } = {}) {
  const server = http.createServer(async (request, response) => {
    const authority = `127.0.0.1:${server.address().port}`;
    let url;
    try { url = new URL(request.url, `http://${authority}`); } catch { response.writeHead(400); response.end('Invalid authorization callback.'); return; }
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    if (request.method !== 'GET' || url.origin !== `http://${authority}` || url.pathname !== '/' || request.headers.host !== authority || request.socket.remoteAddress !== '127.0.0.1' || (request.headers.origin && request.headers.origin !== 'https://accounts.google.com')) { response.writeHead(403); response.end('Invalid authorization callback.'); return; }
    let success = false;
    try { await finish(url.searchParams); success = true; } catch { /* Never echo OAuth codes, tokens, or provider messages. */ }
    response.writeHead(success ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    const message = success ? 'Google account authorized. Return to Luma to add your bulb’s command controls.' : 'Authorization did not complete. Return to Luma and start Google sign-in again.';
    response.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Luma Google connection</title><body style="font:17px system-ui;max-width:560px;margin:70px auto;padding:24px"><h1>Luma</h1><p>${message}</p><a href="${returnUrl}">Return to Luma</a></body></html>`);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { redirectUri: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

export class GoogleControl {
  client;
  tokens;
  targets = new Map();
  pending;
  authError = '';
  reauthRequired = false;
  queue = Promise.resolve();
  constructor(directory, { request = fetch, command = runGoogleCommand, listen = openGoogleCallback, now = Date.now, returnUrl } = {}) {
    this.vault = new PrivateVault(directory, 'google-assistant'); this.request = request; this.runCommand = command; this.listen = listen; this.now = now; this.returnUrl = returnUrl;
  }
  async serialize(task) { const next = this.queue.catch(() => {}).then(task); this.queue = next; return next; }
  async load() {
    try {
      const saved = await this.vault.read(); if (!saved) return;
      this.client = saved.client ? parseGoogleClient({ installed: saved.client }) : undefined;
      const token = saved.tokens;
      this.tokens = this.client && typeof token?.access_token === 'string' && typeof token?.refresh_token === 'string' && Number.isFinite(token?.expiresAt) ? token : undefined;
      for (const target of saved.targets || []) if (/^tuya\.[A-Za-z0-9_-]{8,64}$/.test(target.id) && ['en-US', 'de-DE'].includes(target.language)) this.targets.set(target.id, { ...target, name: validateGoogleName(target.name) });
    } catch { this.authError = 'The saved Google connection could not be opened. Configure it again on this home server.'; this.client = undefined; this.tokens = undefined; this.targets.clear(); }
  }
  async save() { await this.vault.write({ client: this.client, tokens: this.tokens, targets: [...this.targets.values()] }); }
  status() {
    return { configured: Boolean(this.client), authorized: Boolean(this.tokens?.refresh_token && !this.reauthRequired), signInPending: Boolean(this.pending), error: this.authError || null, targets: [...this.targets.values()] };
  }
  hasTarget(id) { return this.targets.has(id); }
  close() { if (this.pending) { clearTimeout(this.pending.timer); this.pending.listener?.close(); this.pending = undefined; } }
  async configure(document) {
    const client = parseGoogleClient(document);
    return this.serialize(async () => {
      this.close(); const previous = { client: this.client, tokens: this.tokens };
      this.client = client; this.tokens = undefined;
      try { await this.save(); } catch { Object.assign(this, previous); throw new Error('The Google client configuration could not be saved on this home server.'); }
      this.authError = ''; this.reauthRequired = false; return this.status();
    });
  }
  async begin() {
    return this.serialize(async () => {
      if (!this.client) throw new Error('Configure Luma’s Google Cloud Desktop client first.');
      this.close(); this.authError = '';
      const flow = { state: randomBytes(32).toString('base64url'), verifier: randomBytes(32).toString('base64url'), expires: this.now() + 10 * 60000 };
      this.pending = flow;
      try { flow.listener = await this.listen(params => this.finish(params), { returnUrl: this.returnUrl }); }
      catch { this.pending = undefined; throw new Error('Could not open the home server’s temporary Google sign-in callback. Try again.'); }
      flow.timer = setTimeout(() => { if (this.pending === flow) this.close(); }, 10 * 60000); flow.timer.unref?.();
      const query = new URLSearchParams({ client_id: this.client.client_id, redirect_uri: flow.listener.redirectUri, response_type: 'code', scope: GOOGLE_SCOPE, state: flow.state, code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' });
      return { url: `https://accounts.google.com/o/oauth2/v2/auth?${query}`, expiresAt: flow.expires };
    });
  }
  async tokenRequest(parameters) {
    let response, data;
    try {
      response = await this.request('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(parameters), signal: AbortSignal.timeout(14000) });
      data = await response.json();
    } catch { throw new Error('Could not contact Google’s authorization service. Check the home server’s internet connection.'); }
    if (!response.ok || typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      if (parameters.grant_type === 'refresh_token' && data.error === 'invalid_grant') { this.reauthRequired = true; this.authError = 'Google access expired or was revoked. Sign in again on the home server.'; }
      throw new Error('Google did not accept this authorization. Check the Desktop client, enabled Assistant API, and allowed test account, then sign in again.');
    }
    if (data.scope && !data.scope.split(' ').includes(GOOGLE_SCOPE)) throw new Error('Google Assistant permission was not granted. Sign in again and review the requested permission.');
    return { access_token: data.access_token, refresh_token: data.refresh_token || (parameters.grant_type === 'refresh_token' ? parameters.refresh_token : undefined), expiresAt: this.now() + data.expires_in * 1000 };
  }
  async finish(parameters) {
    return this.serialize(async () => {
      const flow = this.pending, state = parameters.get('state') || '';
      if (!flow || flow.expires <= this.now() || state.length !== flow.state.length || !timingSafeEqual(Buffer.from(state), Buffer.from(flow.state))) throw new Error('Invalid or expired authorization session.');
      const client = this.client; this.close();
      if (parameters.has('error') || !parameters.get('code')) { this.authError = 'Google authorization was cancelled. Start sign-in again when ready.'; throw new Error(this.authError); }
      let next;
      try { next = await this.tokenRequest({ client_id: client.client_id, client_secret: client.client_secret, grant_type: 'authorization_code', code: parameters.get('code'), code_verifier: flow.verifier, redirect_uri: flow.listener.redirectUri }); }
      catch (error) { this.authError = error.message; throw error; }
      if (!next.refresh_token) { this.authError = 'Google did not provide background access. Start sign-in again and grant the requested permission.'; throw new Error(this.authError); }
      const previous = this.tokens; this.tokens = next;
      try { await this.save(); } catch { this.tokens = previous; this.authError = 'Google authorized access, but it could not be saved on this home server.'; throw new Error(this.authError); }
      this.authError = ''; this.reauthRequired = false;
    });
  }
  async setTarget(candidate, input) {
    const name = validateGoogleName(input?.name), language = input?.language || 'en-US';
    if (!['en-US', 'de-DE'].includes(language)) throw new Error('Choose English or German for Google commands.');
    return this.serialize(async () => {
      const previous = this.targets.get(candidate.id);
      this.targets.set(candidate.id, { id: candidate.id, name, language, displayName: name });
      try { await this.save(); } catch { if (previous) this.targets.set(candidate.id, previous); else this.targets.delete(candidate.id); throw new Error('The Google light mapping could not be saved.'); }
      return this.status();
    });
  }
  async removeTarget(id) {
    return this.serialize(async () => { const previous = this.targets.get(id); this.targets.delete(id); try { await this.save(); } catch { if (previous) this.targets.set(id, previous); throw new Error('The Google mapping could not be removed.'); } return this.status(); });
  }
  async send(id, input) {
    const action = validateGoogleAction(input);
    return this.serialize(async () => {
      const target = this.targets.get(id);
      if (!target) throw new Error('Add this bulb’s exact Google Home name before sending commands.');
      if (!this.client || !this.tokens?.refresh_token || this.reauthRequired) throw new Error(safeMessages.authorization_required);
      if (this.tokens.expiresAt < this.now() + 30000) { this.tokens = await this.tokenRequest({ client_id: this.client.client_id, client_secret: this.client.client_secret, grant_type: 'refresh_token', refresh_token: this.tokens.refresh_token }); await this.save(); }
      let response;
      try { response = await this.runCommand({ ...action, name: target.name, language: target.language, accessToken: this.tokens.access_token }); }
      catch (error) { if (error.code === 'authorization_required') { this.reauthRequired = true; this.authError = safeMessages.authorization_required; } throw error; }
      return { submitted: true, stateKnown: false, message: response.message, audio: response.audio };
    });
  }
  async disconnect() {
    return this.serialize(async () => {
      this.close(); const token = this.tokens?.refresh_token; this.tokens = undefined; this.authError = ''; this.reauthRequired = false;
      await this.save();
      let revoked = !token;
      if (token) try { const response = await this.request('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10000) }); revoked = response.ok; } catch { /* Local tokens are removed even if Google cannot be reached. */ }
      return { ...this.status(), warning: revoked ? null : 'Local Google access was removed. Remove Luma’s permission in your Google Account too, because Google could not be reached.' };
    });
  }
}
