import http from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DeviceStore } from './device-store.mjs';
import { TuyaStore } from './tuya-store.mjs';
import { TuyaQr } from './tuya-qr.mjs';
import { HomeDiscovery } from './discovery.mjs';
import { GoogleControl } from './google-control.mjs';
import { lanInterfaces, lanListenAddress } from './wiz.mjs';
import { Pairing, requestContext, validateTailscaleOrigin } from './security.mjs';
const project = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
async function body(request, limit = 4096) {
  let bytes = 0; const chunks = [];
  for await (const chunk of request) { bytes += chunk.length; if (bytes > limit) throw new Error('Request is too large.'); chunks.push(chunk); }
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('JSON is required.');
  return JSON.parse(Buffer.concat(chunks).toString());
}
export function createBridge({ store, pairing, tuya = null, qr = tuya ? new TuyaQr(tuya) : null, discovery = null, google = null, root = resolve(project, 'dist'), interfaces = lanInterfaces(), port = 5174, tailscaleOrigin = null, tailscaleOwnerLogin = null, lanAccess = true }) {
  const hosts = new Set(['localhost', '127.0.0.1', '[::1]', ...interfaces.map(info => info.address)]);
  const phoneUrls = [...(tailscaleOrigin ? [tailscaleOrigin] : []), ...(lanAccess ? interfaces.map(info => `http://${info.address}:${port}`) : [])];
  const pendingDevices = () => store.listPending().filter(device => !tuya?.has(device.id) && !google?.hasTarget(device.id));
  const cachedLights = () => [...store.list(), ...(tuya?.list() || [])];
  const liveLights = async () => { const [wiz, others] = await Promise.all([store.refresh(), tuya ? tuya.refresh() : []]); return [...wiz, ...others]; };
  const answer = (response, status, value, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); response.end(JSON.stringify(value)); };
  return http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Referrer-Policy', 'no-referrer'); response.setHeader('X-Frame-Options', 'DENY');
    const context = requestContext(request, hosts, tailscaleOrigin, tailscaleOwnerLogin);
    if (!context) { answer(response, 403, { error: 'This panel only accepts requests from its configured home-network or Tailscale address.' }); return; }
    let path;
    try { path = decodeURIComponent(new URL(request.url, `http://${request.headers.host}`).pathname); } catch { answer(response, 400, { error: 'Invalid URL.' }); return; }
    try {
      const paired = pairing.paired(request, context);
      if (path === '/api/local/status' && request.method === 'GET') { answer(response, 200, { provider: 'wiz-local', paired, localMac: context.localMac, authMethod: context.ownerAuthenticated ? 'tailscale-account' : context.localMac ? 'local' : paired ? 'pairing-code' : 'required', access: context.proxied ? 'tailscale' : context.localMac ? 'local' : 'lan', phoneUrls: paired ? phoneUrls : [], canAuthorize: context.localMac || context.ownerAuthenticated, lights: paired ? cachedLights().length : 0 }); return; }
      if (path === '/api/local/pair' && request.method === 'POST') {
        const input = await body(request);
        try { const cookie = await pairing.pair(input.code, context.clientAddress, context); answer(response, 200, { paired: true }, { 'Set-Cookie': cookie }); }
        catch (error) { answer(response, 401, { error: error.message }); }
        return;
      }
      if (path.startsWith('/api/')) {
        if (!paired) { answer(response, 401, { error: 'Pair this device using the code displayed in Luma on your home server.' }); return; }
        if (path === '/api/local/pairing-code' && request.method === 'POST') {
          if (!context.localMac) { answer(response, 403, { error: 'Generate pairing codes from Luma opened at localhost on the home server.' }); return; }
          answer(response, 200, { ...pairing.createCode(), phoneUrls }); return;
        }
        if (path === '/api/local/lights' && request.method === 'GET') {
          void liveLights().catch(() => {});
          answer(response, 200, { lights: cachedLights(), pendingDevices: pendingDevices(), discovery: discovery?.status(), google: google?.status() }); return;
        }
        if (path === '/api/local/discover' && request.method === 'POST') {
          if (discovery) await discovery.scan(); else await store.scan();
          answer(response, 200, { lights: cachedLights(), pendingDevices: pendingDevices(), discovery: discovery?.status(), google: google?.status() }); return;
        }
        if (path === '/api/local/inventory' && request.method === 'POST') {
          if (!context.localMac) { answer(response, 403, { error: 'Import bulb files through the direct home server panel only.' }); return; }
          const result = await store.importInventory(await body(request, 256 * 1024));
          answer(response, 200, { ...result, lights: await liveLights(), pendingDevices: pendingDevices() }); return;
        }
        if (path.startsWith('/api/local/google/')) {
          if (!google) { answer(response, 503, { error: 'Google command support is unavailable on this bridge.' }); return; }
          if (path === '/api/local/google/status' && request.method === 'GET') { answer(response, 200, google.status()); return; }
          const commandRoute = /^\/api\/local\/google\/lights\/([^/]+)\/command$/.exec(path);
          if (commandRoute && request.method === 'POST') { answer(response, 200, await google.send(commandRoute[1], await body(request))); return; }
          if (!context.localMac && !context.ownerAuthenticated) { answer(response, 403, { error: 'Only the home owner can configure Google access.' }); return; }
          if (path === '/api/local/google/client' && request.method === 'POST') { answer(response, 200, await google.configure(await body(request, 32 * 1024))); return; }
          if (path === '/api/local/google/authorize' && request.method === 'POST') {
            if (!context.localMac) { answer(response, 403, { error: 'Start Google sign-in from http://localhost:5174 on this home server. Google redirects back to this home server’s local browser.' }); return; }
            answer(response, 200, await google.begin()); return;
          }
          if (path === '/api/local/google/connection' && request.method === 'DELETE') { answer(response, 200, await google.disconnect()); return; }
          answer(response, 404, { error: 'Unknown Google connection endpoint.' }); return;
        }
        const googleTarget = /^\/api\/local\/devices\/([^/]+)\/google$/.exec(path);
        if (googleTarget && ['POST', 'DELETE'].includes(request.method)) {
          if (!context.localMac && !context.ownerAuthenticated) { answer(response, 403, { error: 'Only the home owner can change Google light mappings.' }); return; }
          if (!google) { answer(response, 503, { error: 'Google command support is unavailable on this bridge.' }); return; }
          const candidate = store.listPending().find(device => device.id === googleTarget[1]);
          if (!candidate) { answer(response, 404, { error: 'This device is not in the local inventory.' }); return; }
          const result = request.method === 'DELETE' ? await google.removeTarget(candidate.id) : await google.setTarget(candidate, await body(request));
          answer(response, 200, { google: result, pendingDevices: pendingDevices() }); return;
        }
        const keyRoute = /^\/api\/local\/devices\/([^/]+)\/local-key$/.exec(path);
        if (keyRoute && request.method === 'GET') {
          if (!context.localMac && !context.ownerAuthenticated) { answer(response, 403, { error: 'Only the home owner can view a saved device key. Open the home panel with the owner’s Tailscale account or on the home server.' }); return; }
          const localKey = tuya?.deviceKey(keyRoute[1]);
          if (!localKey) { answer(response, 404, { error: 'No local device key is saved for this light on the home server.' }); return; }
          answer(response, 200, { localKey }); return;
        }
        const qrRoute = /^\/api\/local\/devices\/([^/]+)\/qr(?:\/([a-f0-9]{48}))?$/.exec(path);
        if (qrRoute && ['POST', 'DELETE'].includes(request.method)) {
          if (!context.localMac && !context.ownerAuthenticated) { answer(response, 403, { error: 'Only the home owner can authorize a bulb.' }); return; }
          const candidate = store.listPending().find(device => device.id === qrRoute[1]);
          if (!candidate || !qr) { answer(response, 404, { error: 'This Tuya device is not available for authorization.' }); return; }
          const principal = context.ownerAuthenticated ? 'tailscale-owner' : 'local-mac';
          if (request.method === 'DELETE') {
            if (!qrRoute[2]) { answer(response, 400, { error: 'Choose an authorization session to cancel.' }); return; }
            qr.cancel(qrRoute[2], candidate, principal); answer(response, 200, { cancelled: true }); return;
          }
          const result = qrRoute[2] ? await qr.check(qrRoute[2], candidate, principal) : await qr.start(candidate, await body(request), principal);
          answer(response, 200, { ...result, ...(result.status === 'connected' ? { lights: cachedLights(), pendingDevices: pendingDevices() } : {}) }); return;
        }
        const authorization = /^\/api\/local\/devices\/([^/]+)\/authorize$/.exec(path);
        if (authorization && request.method === 'POST') {
          if (!context.localMac && !context.ownerAuthenticated) { answer(response, 403, { error: 'Only the home owner can authorize a new bulb. Open Luma with the owner’s Tailscale account or on the home server.' }); return; }
          const candidate = store.listPending().find(device => device.id === authorization[1]);
          if (!candidate || !tuya) { answer(response, 404, { error: 'This Tuya device is not available for authorization.' }); return; }
          const light = await tuya.authorize(candidate, await body(request));
          answer(response, 200, { light, lights: cachedLights(), pendingDevices: pendingDevices() }); return;
        }
        if (path.startsWith('/api/local/lights/') && request.method === 'PATCH') {
          const change = await body(request);
          const id = path.slice('/api/local/lights/'.length);
          const light = id.startsWith('tuya.') && tuya ? await tuya.update(id, change) : await store.update(id, change);
          answer(response, 200, { light }); return;
        }
        answer(response, 404, { error: 'Unknown local bridge endpoint.' }); return;
      }
      if (!['GET', 'HEAD'].includes(request.method)) { answer(response, 405, { error: 'Method not allowed.' }); return; }
      let file = resolve(root, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(`${root}${sep}`)) { answer(response, 403, { error: 'Invalid path.' }); return; }
      try { if (!(await stat(file)).isFile()) throw new Error(); } catch { file = resolve(root, 'index.html'); }
      const data = await readFile(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (error) { answer(response, 400, { error: error.message || 'The local bridge could not complete this request.' }); }
  });
}
export async function startBridge() {
  const directory = resolve(project, '.luma');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const store = new DeviceStore(resolve(directory, 'wiz-devices.json')); await store.load();
  const tuya = new TuyaStore(directory); await tuya.load();
  const discovery = new HomeDiscovery({ store, tuya });
  const pairing = new Pairing(resolve(directory, 'sessions.json')); await pairing.load();
  const port = Number(process.env.LUMA_PORT || 5174);
  const bindAddress = process.env.LUMA_BIND_ADDRESS || '0.0.0.0';
  if (!['0.0.0.0', '127.0.0.1'].includes(bindAddress)) throw new Error('LUMA_BIND_ADDRESS must be 0.0.0.0 or 127.0.0.1.');
  const google = new GoogleControl(directory, { returnUrl: `http://localhost:${port}/` }); await google.load();
  const interfaces = lanInterfaces();
  const lanAddress = lanListenAddress(process.env.LUMA_LAN_LISTEN_INTERFACE, interfaces);
  if (lanAddress && bindAddress !== '127.0.0.1') throw new Error('An additional LAN listener requires LUMA_BIND_ADDRESS=127.0.0.1.');
  let network = {};
  try { network = JSON.parse(await readFile(resolve(directory, 'network.json'), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const tailscaleOrigin = validateTailscaleOrigin(process.env.LUMA_TAILSCALE_ORIGIN || network.tailscaleOrigin);
  const tailscaleOwnerLogin = typeof network.tailscaleOwnerLogin === 'string' ? network.tailscaleOwnerLogin : null;
  const lanAccess = bindAddress === '0.0.0.0' || Boolean(lanAddress);
  const panelInterfaces = lanAddress ? interfaces.filter(info => info.address === lanAddress) : interfaces;
  const server = createBridge({ store, pairing, tuya, discovery, google, port, interfaces: panelInterfaces, tailscaleOrigin, tailscaleOwnerLogin, lanAccess });
  let lanServer;
  if (lanAddress) {
    // Share the exact handler, device queues, and pairing checks with the loopback server.
    lanServer = http.createServer();
    for (const handler of server.listeners('request')) lanServer.on('request', handler);
    lanServer.on('error', error => { console.error(error.message); process.exitCode = 1; server.close(); });
    lanServer.listen(port, lanAddress);
  }
  server.listen(port, bindAddress, () => {
    tuya.start();
    console.log(`Luma local panel: http://localhost:${port}`);
    if (tailscaleOrigin) console.log(`Private Tailscale panel: ${tailscaleOrigin} (pair this browser using a code from the home server panel)`);
    if (lanAccess) for (const info of panelInterfaces) console.log(`iPhone on your Wi-Fi: http://${info.address}:${port} (pair using a code from the home server panel)`);
    console.log('Automatic home-network discovery is enabled for WiZ and Tuya devices.');
  });
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.on('close', () => { if (lanServer?.listening) lanServer.close(); discovery.stop(); tuya.close(); google.close(); });
  discovery.start();
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) void startBridge();
