import dgram from 'node:dgram';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { isPrivateIp, onLanSubnet } from './wiz.mjs';

// Tuya's public announcement key identifies devices; it cannot authorize control.
// Wire formats: TinyTuya 1.20.0 core/{header,message_helper,udp_helper}.py.
const announcementKey = createHash('md5').update('yGAdlopoPVldABfn').digest();
const discoveryCommands = new Set([0, 0x13, 0x23, 0x25]);
const discoveryPorts = [6666, 6667, 7000];
const networkError = 'Could not listen for Tuya devices. Check local-network permission and whether another light app is using discovery.';

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decryptLegacy(payload) {
  const cipher = createDecipheriv('aes-128-ecb', announcementKey, null);
  return Buffer.concat([cipher.update(payload), cipher.final()]);
}

export function decodeTuyaAnnouncement(packet) {
  try {
    if (!Buffer.isBuffer(packet) || packet.length < 16 || packet.length > 8192) return null;
    const prefix = packet.readUInt32BE(0);
    let payload;
    if (prefix === 0x6699) {
      if (packet.length < 50 || packet.readUInt16BE(4) !== 0 || !discoveryCommands.has(packet.readUInt32BE(10))) return null;
      if (packet.readUInt32BE(14) + 22 !== packet.length || packet.readUInt32BE(packet.length - 4) !== 0x9966) return null;
      const cipher = createDecipheriv('aes-128-gcm', announcementKey, packet.subarray(18, 30));
      cipher.setAAD(packet.subarray(4, 18));
      cipher.setAuthTag(packet.subarray(-20, -4));
      payload = Buffer.concat([cipher.update(packet.subarray(30, -20)), cipher.final()]);
    } else if (prefix === 0x55aa) {
      if (packet.length < 28 || !discoveryCommands.has(packet.readUInt32BE(8))) return null;
      if (packet.readUInt32BE(12) + 16 !== packet.length || packet.readUInt32BE(packet.length - 4) !== 0xaa55) return null;
      if (packet.readUInt32BE(packet.length - 8) !== crc32(packet.subarray(0, -8))) return null;
      if (packet.readUInt32BE(16) !== 0) return null;
      payload = packet.subarray(20, -8);
      if (payload[0] !== 0x7b) payload = decryptLegacy(payload);
    } else {
      payload = packet[0] === 0x7b ? packet : decryptLegacy(packet);
    }
    // GCM announcements can include a four-byte success code and trailing NULs.
    if (payload.length > 4 && payload.readUInt32BE(0) === 0) payload = payload.subarray(4);
    const row = JSON.parse(payload.toString('utf8').replace(/\0+$/, ''));
    return row && typeof row === 'object' && !Array.isArray(row) ? row : null;
  } catch { return null; }
}

export function tuyaDiscoveryRequest(address) {
  if (!isPrivateIp(address)) throw new Error('Discovery requires a home-network address.');
  const payload = Buffer.from(JSON.stringify({ from: 'app', ip: address }));
  const header = Buffer.alloc(18);
  header.writeUInt32BE(0x6699, 0);
  header.writeUInt32BE(0x25, 10);
  header.writeUInt32BE(payload.length + 28, 14);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-128-gcm', announcementKey, iv);
  cipher.setAAD(header.subarray(4));
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const suffix = Buffer.alloc(4); suffix.writeUInt32BE(0x9966);
  return Buffer.concat([header, iv, encrypted, cipher.getAuthTag(), suffix]);
}

export async function discoverTuyaLan({ interfaces, duration = 4000, createSocket = options => dgram.createSocket(options) }) {
  if (!Number.isFinite(duration) || duration < 1000 || duration > 10000) throw new Error('Invalid discovery duration.');
  if (!interfaces.length) return [];
  return new Promise((resolve, reject) => {
    const sockets = [], intervals = [], devices = new Map();
    let ended = false;
    const finish = error => {
      if (ended) return;
      ended = true; clearTimeout(timer); intervals.forEach(clearInterval);
      for (const socket of sockets) { try { socket.close(); } catch {} }
      error ? reject(new Error(networkError)) : resolve([...devices.values()]);
    };
    const timer = setTimeout(() => finish(), duration);
    const receive = (packet, source) => {
      // These sockets receive on the discovery destination ports (or the
      // request socket). Fitop/Tuya firmware may send from an ephemeral port.
      if (ended || !onLanSubnet(source.address, interfaces)) return;
      const row = decodeTuyaAnnouncement(packet);
      // Never follow an address advertised by a different sender.
      if (!row || row.ip && row.ip !== source.address) return;
      const deviceId = row.gwId || row.devId || row.id;
      if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) return;
      if (!devices.has(deviceId) && devices.size >= 200) return;
      devices.set(deviceId, { ...row, gwId: deviceId, ip: source.address });
    };
    const open = () => {
      const socket = createSocket({ type: 'udp4', reuseAddr: true });
      sockets.push(socket); socket.on('error', finish); socket.on('message', receive);
      return socket;
    };
    try {
      for (const port of discoveryPorts) open().bind(port, '0.0.0.0');
      for (const info of interfaces) {
        const socket = open();
        socket.bind(0, info.address, () => {
          if (ended) return;
          try {
            socket.setBroadcast(true);
            const send = () => {
              if (ended) return;
              try { socket.send(tuyaDiscoveryRequest(info.address), 7000, info.broadcast, error => { if (error) finish(error); }); }
              catch (error) { finish(error); }
            };
            send();
            if (!ended) intervals.push(setInterval(send, 1000));
          } catch (error) { finish(error); }
        });
      }
    } catch (error) { finish(error); }
  });
}
