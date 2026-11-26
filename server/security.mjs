import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isPrivateIp } from './wiz.mjs';
export function normalizeIp(ip) { return ip?.replace(/^::ffff:/, '') || ''; }
export function isLoopback(ip) { return ['127.0.0.1', '::1'].includes(normalizeIp(ip)); }
export function validateTailscaleOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Configure an HTTPS Tailscale origin without a path or credentials.');
  return url.origin;
}
export function requestContext(request, allowedHosts, tailscaleOrigin = null, tailscaleOwnerLogin = null) {
  let url;
  try { url = new URL(`http://${request.headers.host}`); } catch { return null; }
  const remote = normalizeIp(request.socket.remoteAddress);
  const loopback = isLoopback(remote);
  const headers = request.headers;
  const hasProxyHeaders = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'tailscale-user-login', 'tailscale-funnel-request'].some(key => headers[key] !== undefined);
  let proxied = false;
  let origin = url.origin;
  let clientAddress = remote;
  if (hasProxyHeaders) {
    // Trust Serve metadata only on its loopback hop and for the configured HTTPS authority.
    if (!loopback || !tailscaleOrigin || headers['tailscale-funnel-request'] !== undefined) return null;
    const configured = new URL(tailscaleOrigin);
    if (headers['x-forwarded-host'] !== configured.host || headers['x-forwarded-proto'] !== 'https' || typeof headers['x-forwarded-for'] !== 'string' || !headers['x-forwarded-for']) return null;
    if (url.host !== configured.host && !allowedHosts.has(url.hostname)) return null;
    proxied = true; origin = configured.origin;
    clientAddress = headers['x-forwarded-for'].split(',')[0].trim();
  } else {
    if (!allowedHosts.has(url.hostname) || (!loopback && !isPrivateIp(remote))) return null;
  }
  if (headers.origin && headers.origin !== origin) return null;
  if (headers['sec-fetch-site'] === 'cross-site') return null;
  const ownerLogin = typeof tailscaleOwnerLogin === 'string' ? tailscaleOwnerLogin.trim().toLowerCase() : '';
  const servedLogin = typeof headers['tailscale-user-login'] === 'string' ? headers['tailscale-user-login'].trim().toLowerCase() : '';
  const ownerAuthenticated = Boolean(proxied && ownerLogin && servedLogin && ownerLogin === servedLogin);
  return { proxied, localMac: loopback && !proxied, secure: proxied, origin, clientAddress, ownerAuthenticated };
}
export function allowedRequest(request, allowedHosts, tailscaleOrigin = null) {
  return requestContext(request, allowedHosts, tailscaleOrigin) !== null;
}
const hash = value => createHash('sha256').update(value).digest('hex');
export class Pairing {
  sessions = [];
  code;
  expires = 0;
  failures = new Map();
  constructor(file, now = () => Date.now()) { this.file = file; this.now = now; }
  async load() {
    try { this.sessions = JSON.parse(await readFile(this.file, 'utf8')).filter(row => /^[a-f0-9]{64}$/.test(row.hash) && row.expires > this.now()); } catch { this.sessions = []; }
  }
  paired(request, { localMac = isLoopback(request.socket.remoteAddress), ownerAuthenticated = false } = {}) {
    if (localMac || ownerAuthenticated) return true;
    const token = /(?:^|;\s*)luma_session=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie || '')?.[1];
    if (!token) return false;
    const digest = hash(token);
    return this.sessions.some(session => session.expires > this.now() && session.hash === digest);
  }
  createCode() { this.code = String(randomInt(10000000, 100000000)); this.expires = this.now() + 5 * 60 * 1000; this.failures.clear(); return { code: this.code, expiresAt: this.expires }; }
  async pair(code, remote, { secure = false } = {}) {
    const key = normalizeIp(remote);
    const failures = this.failures.get(key) || { count: 0, until: this.now() + 5 * 60 * 1000 };
    if (failures.until > this.now() && failures.count >= 5) throw new Error('Too many attempts. Generate a new code on your home server.');
    if (failures.until <= this.now()) { failures.count = 0; failures.until = this.now() + 5 * 60 * 1000; }
    const valid = this.code && this.expires > this.now() && typeof code === 'string' && /^\d{8}$/.test(code) && timingSafeEqual(Buffer.from(code), Buffer.from(this.code));
    if (!valid) { failures.count++; this.failures.set(key, failures); throw new Error('Code is incorrect or expired. Generate a new code on your home server.'); }
    const token = randomBytes(32).toString('base64url');
    this.code = undefined; this.expires = 0;
    this.sessions = this.sessions.filter(session => session.expires > this.now());
    this.sessions.push({ hash: hash(token), expires: this.now() + 30 * 24 * 60 * 60 * 1000 });
    await writeFile(this.file, JSON.stringify(this.sessions), { mode: 0o600 });
    return `luma_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure ? '; Secure' : ''}`;
  }
}
