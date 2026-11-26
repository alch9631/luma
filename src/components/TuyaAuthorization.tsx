import { useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, ExternalLink, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react';
import type { PendingDevice, TuyaAuthorizationInput } from '../lib/types';
import { getDirectDeviceKey } from '../lib/direct-lights';
import { getNativeBridgeOrigin } from '../lib/native-bridge';

export function TuyaAuthorization({ device, canAuthorize, onAuthorize, direct = false, keyReplacement }: {
  device: Pick<PendingDevice, 'id' | 'name' | 'ip' | 'protocol' | 'productId'>;
  canAuthorize: boolean;
  onAuthorize: (id: string, input: TuyaAuthorizationInput) => Promise<void>;
  direct?: boolean;
  keyReplacement?: { minKelvin: number; maxKelvin: number };
}) {
  const [localKey, setLocalKey] = useState('');
  const [name, setName] = useState(device.name === 'Tuya device' ? 'Tuya bulb' : device.name);
  const [ip, setIp] = useState(device.ip);
  const [protocol, setProtocol] = useState(device.protocol);
  const [minKelvin, setMinKelvin] = useState(keyReplacement?.minKelvin ?? 2700), [maxKelvin, setMaxKelvin] = useState(keyReplacement?.maxKelvin ?? 6500);
  const [visible, setVisible] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function useSavedKey() {
    setError(''); setBusy(true);
    try {
      const key = await getDirectDeviceKey(device.id);
      if (!key) throw new Error('No saved key was found. Open this light’s Device information in your authorized home panel.');
      setLocalKey(key); setVisible(true);
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not read the saved key.'); }
    finally { setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (localKey === device.productId) { setError('That is the product ID. You need the device’s local key.'); return; }
    setBusy(true);
    try { await onAuthorize(device.id, { name, localKey, ip, protocol, minKelvin, maxKelvin }); setLocalKey(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not authorize this connection.'); }
    finally { setBusy(false); }
  }
  if (!canAuthorize) return <div className="info-box"><ShieldCheck size={18} /><p>The home owner can authorize this bulb from their Tailscale account or the panel opened on the home server.</p></div>;
  return <section className="tuya-authorization"><h3>{keyReplacement ? 'Enter the new device key' : 'Authorize this connection'}</h3><p className="auth-intro">Use the bulb’s Tuya local device key. Luma will verify it by reading the bulb, then add its controls. Device IDs and product IDs cannot be used as the key.</p>{direct && !keyReplacement && getNativeBridgeOrigin() && <button className="button secondary full-width saved-key-import" type="button" disabled={busy} onClick={() => void useSavedKey()}><ShieldCheck size={16} />Use saved home-server key</button>}<form className="connection-form" onSubmit={event => void submit(event)}>
    <label htmlFor="tuya-name">Bulb name<input id="tuya-name" value={name} onChange={event => setName(event.target.value)} maxLength={45} required disabled={busy} /></label>
    <label htmlFor="tuya-local-key">Local device key<div className="secret-input"><input id="tuya-local-key" type={visible ? 'text' : 'password'} value={localKey} onChange={event => setLocalKey(event.target.value)} placeholder="16-character device key" minLength={16} maxLength={16} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required disabled={busy} /><button type="button" className="icon-button" aria-label={visible ? 'Hide device key' : 'Show device key'} onClick={() => setVisible(!visible)} disabled={busy}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
    <p className="field-help">This is a device key, not your Fitop password, Wi-Fi password, device ID, or product ID.</p>
    <details className="auth-advanced"><summary>Connection details<ChevronDown size={15} /></summary><div className="connection-form"><label htmlFor="tuya-ip">Bulb IP address<input id="tuya-ip" value={ip} onChange={event => setIp(event.target.value)} required disabled={busy} /></label><label htmlFor="tuya-protocol">Tuya protocol<select id="tuya-protocol" value={protocol} onChange={event => setProtocol(event.target.value)} disabled={busy}>{['3.1', '3.2', '3.3', '3.4', '3.5'].map(version => <option key={version} value={version}>{version}</option>)}</select></label><div className="temperature-inputs"><label htmlFor="tuya-min-kelvin">Warmest white (K)<input id="tuya-min-kelvin" type="number" min={1000} max={9999} value={minKelvin} onChange={event => setMinKelvin(+event.target.value)} disabled={busy} required /></label><label htmlFor="tuya-max-kelvin">Coolest white (K)<input id="tuya-max-kelvin" type="number" min={1001} max={10000} value={maxKelvin} onChange={event => setMaxKelvin(+event.target.value)} disabled={busy} required /></label></div><p className="field-help">Use the white-temperature range in your bulb’s specification.</p></div></details>
    <div className="auth-storage-note"><ShieldCheck size={16} /><span>{direct ? 'After verification, the key is saved securely in this iPhone’s Keychain for future connections.' : 'After verification, an encrypted copy of the key is saved on this home server so the connection survives a restart.'}</span></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button dark full-width" type="submit" disabled={busy || localKey.length !== 16}>{busy ? <LoaderCircle size={17} className="spin" /> : <ShieldCheck size={17} />}{busy ? 'Verifying connection…' : keyReplacement ? 'Verify & replace key' : 'Verify & connect'}</button>
  </form><details className="setup-guide"><summary>Where do I find the device key?<ChevronDown size={15} /></summary><ol><li>Use a Tuya developer project that is authorized to access this device. <a href="https://iot.tuya.com/" target="_blank" rel="noreferrer">Open Tuya IoT<ExternalLink size={11} /></a></li><li>Obtain this device’s Local Key through the authorized project or TinyTuya’s setup wizard. Match the device ID shown below.</li><li>Paste the key here, then choose <strong>Verify & connect</strong>. The test only reads state; it does not reset or re-pair the bulb.</li></ol><p className="field-help auth-oem-help">Fitop-branded accounts may not support Tuya’s standard account-linking flow. If the device is not available in your authorized project, you’ll need a supported authorization route from the provider. Luma cannot derive the key from discovery information.</p><a className="text-button" href="https://github.com/jasonacox/tinytuya#setup-wizard---getting-local-keys" target="_blank" rel="noreferrer">Device-key setup guide<ExternalLink size={13} /></a></details></section>;
}
