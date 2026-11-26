import { discoverTuya } from './tuya-discovery.mjs';
import { lanInterfaces } from './wiz.mjs';

export class HomeDiscovery {
  running;
  timer;
  state = { scanning: false, automatic: true, intervalSeconds: 60, lastScanAt: null, found: { wiz: 0, tuya: 0 }, warnings: [] };
  constructor({ store, tuya, findTuya = discoverTuya, interfaces = lanInterfaces, interval = 60000, now = Date.now }) {
    this.store = store; this.tuya = tuya; this.findTuya = findTuya; this.interfaces = interfaces; this.interval = interval; this.now = now;
    this.state.intervalSeconds = interval / 1000;
  }
  status() { return structuredClone(this.state); }
  start() {
    if (this.timer) return;
    const scan = () => void this.scan().catch(() => {});
    scan(); this.timer = setInterval(scan, this.interval); this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }
  async scan() {
    if (this.running) { await this.running; return this.status(); }
    this.state = { ...this.state, scanning: true };
    this.running = (async () => {
      const interfaces = this.interfaces();
      this.state = { ...this.state, networkConnected: interfaces.length > 0 };
      if (!interfaces.length) {
        this.state = { ...this.state, lastScanAt: new Date(this.now()).toISOString(), found: { wiz: 0, tuya: 0 }, warnings: ['Connect the home server to your home Wi-Fi. Luma will find lights automatically when the connection returns.'] };
        return;
      }
      const results = await Promise.allSettled([this.store.scan({ interfaces }), this.findTuya({ interfaces })]);
      const warnings = [];
      let tuyaCount = 0;
      if (results[0].status === 'rejected') warnings.push('WiZ discovery could not finish. Check home Wi-Fi and local-network permission. Existing lights are still available.');
      if (results[1].status === 'fulfilled') {
        const devices = results[1].value; tuyaCount = devices.length;
        try {
          await this.store.mergeDiscoveredTuya(devices);
          if (this.tuya) await this.tuya.reconnectDiscovered(devices);
        } catch { warnings.push('Tuya devices were found, but their connection details could not be saved. Try scanning again.'); }
      } else warnings.push('Tuya discovery could not finish. Check local-network permission and close other light apps, then scan again.');
      this.state = { ...this.state, lastScanAt: new Date(this.now()).toISOString(), found: { wiz: this.store.list().filter(light => light.available).length, tuya: tuyaCount }, warnings };
      return this.status();
    })().catch(error => {
      this.state = { ...this.state, warnings: ['Home-network discovery could not finish. Try Scan for lights again.'] };
      throw error;
    }).finally(() => { this.state = { ...this.state, scanning: false }; this.running = undefined; });
    await this.running;
    return this.status();
  }
}
