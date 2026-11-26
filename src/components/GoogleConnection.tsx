import { useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Check, Cloud, ExternalLink, FileUp, Link2, LoaderCircle, ShieldCheck, Unplug } from 'lucide-react';
import { localRequest } from '../lib/local-bridge';
import type { GoogleStatus } from '../lib/types';

export function GoogleConnection({ google, localMac, canConfigure, deviceId, initialName = '', onChanged }: { google?: GoogleStatus; localMac: boolean; canConfigure: boolean; deviceId?: string; initialName?: string; onChanged: () => Promise<void> }) {
  const [name, setName] = useState(initialName), [language, setLanguage] = useState('en-US');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [signInUrl, setSignInUrl] = useState('');
  const savedTarget = google?.targets.find(target => target.id === deviceId);
  useEffect(() => { if (savedTarget) { setName(savedTarget.name); setLanguage(savedTarget.language); } }, [deviceId, savedTarget?.name, savedTarget?.language]);
  useEffect(() => { if (google?.authorized) setSignInUrl(''); }, [google?.authorized]);
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    setError(''); setMessage(''); setBusy(true);
    try {
      if (file.size > 32 * 1024) throw new Error('Choose the small JSON file downloaded for a Google Cloud Desktop OAuth client.');
      let document;
      try { document = JSON.parse(await file.text()); } catch { throw new Error('Could not read that file. Choose the JSON downloaded for a Google Cloud Desktop OAuth client.'); }
      await localRequest('google/client', 'POST', document); await onChanged(); setMessage('Google client saved securely on this home server. Continue with Google sign-in.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the Google client.'); }
    finally { event.target.value = ''; setBusy(false); }
  }
  async function start() {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await localRequest<{ url: string }>('google/authorize', 'POST', {});
      const url = new URL(result.url); if (url.origin !== 'https://accounts.google.com') throw new Error('The bridge returned an invalid Google sign-in link.');
      setSignInUrl(result.url); await onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start Google sign-in.'); }
    finally { setBusy(false); }
  }
  async function saveTarget(event: FormEvent) {
    event.preventDefault(); if (!deviceId) return;
    setBusy(true); setError(''); setMessage('');
    try { await localRequest(`devices/${encodeURIComponent(deviceId)}/google`, 'POST', { name, language }); await onChanged(); setMessage('Google command controls added. Use On or Off to check the bulb’s response.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not add the Google light.'); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError('');
    try { const result = await localRequest<{ warning: string | null }>('google/connection', 'DELETE'); await onChanged(); setMessage(result.warning || 'Luma’s Google account access was removed.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not remove Google access.'); }
    finally { setBusy(false); }
  }
  async function removeTarget() {
    if (!deviceId) return;
    setBusy(true); setError('');
    try { await localRequest(`devices/${encodeURIComponent(deviceId)}/google`, 'DELETE'); await onChanged(); setMessage('Google command controls removed. The device is available in local setup again.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not remove this Google mapping.'); }
    finally { setBusy(false); }
  }
  return <section className="google-connection"><div className="google-connection-title"><Cloud size={22} /><div><h3>Control through Google Home</h3><p>Use the account that already controls this bulb.</p></div>{google?.authorized && <Check size={18} />}</div>
    <p className="field-help google-limitation">The web panel sends Google Assistant commands. Live power, brightness, and color readings are unavailable through this route. Google’s spoken reply can be played after a command.</p>
    {!canConfigure ? <p className="field-help">The home owner can configure Google access on this home server or through their approved Tailscale account.</p> : <>
      {!google?.configured && <div className="google-setup-guide"><h4>One-time Google setup</h4><p className="field-help">Google requires your own OAuth client before Luma can request account access.</p><ol><li>Open the <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud console<ExternalLink size={11} /></a> and create or choose a personal project.</li><li>Enable the <a href="https://console.cloud.google.com/apis/library/embeddedassistant.googleapis.com" target="_blank" rel="noreferrer">Google Assistant API<ExternalLink size={11} /></a>.</li><li>In <strong>Google Auth Platform</strong>, configure the app name as Luma. Keep the audience in Testing and add your Google account as a test user.</li><li>Under <strong>Clients</strong>, create an OAuth client of type <strong>Desktop app</strong> and download its JSON.</li><li>Upload that JSON below. Complete sign-in in Safari or Chrome on this home server.</li></ol><label className={`button secondary google-client-upload ${busy ? 'disabled' : ''}`}><FileUp size={16} />Upload Desktop client JSON<input type="file" accept=".json,application/json" aria-label="Upload Google Desktop client JSON" disabled={busy} onChange={event => void upload(event)} /></label></div>}
      {google?.configured && !google.authorized && <div className="google-sign-in"><p className="field-help"><ShieldCheck size={14} />Google Assistant requests broad account permission. Review Google’s consent screen before approving. Luma exposes only the light commands shown here.</p>{localMac ? <>{signInUrl ? <a className="button dark full-width" href={signInUrl} target="_blank" rel="noreferrer">Continue to Google<ExternalLink size={15} /></a> : <button className="button dark full-width" onClick={() => void start()} disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Link2 size={16} />}Start Google sign-in</button>}<p className="field-help">Use Safari or Chrome on this home server. After approval, return here; Luma refreshes account status automatically. Testing credentials may need authorization again after seven days.</p></> : <p className="info-box">Open <a href="http://localhost:5174/" target="_blank" rel="noreferrer">Luma at localhost:5174</a> in Safari or Chrome on the home server to sign in. The completed connection then works through Tailscale on your iPhone.</p>}</div>}
      {google?.authorized && <div className="google-account-ready"><span><ShieldCheck size={16} />Google account authorized on this home server</span><button className="text-button" disabled={busy} onClick={() => void disconnect()}><Unplug size={13} />Disconnect Google</button></div>}
      {deviceId && <form className="connection-form google-target-form" onSubmit={event => void saveTarget(event)}><label htmlFor="google-light-name">Exact bulb name in Google Home<input id="google-light-name" value={name} onChange={event => setName(event.target.value)} maxLength={80} required disabled={busy} /></label><label htmlFor="google-language">Command language<select id="google-language" value={language} onChange={event => setLanguage(event.target.value)} disabled={busy}><option value="en-US">English</option><option value="de-DE">Deutsch</option></select></label><button className="button dark full-width" type="submit" disabled={busy || !name.trim()}>{busy ? <LoaderCircle size={16} className="spin" /> : <Cloud size={16} />}Save Google command controls</button></form>}
      {deviceId && google?.targets.some(target => target.id === deviceId) && <button className="text-button google-remove-target" disabled={busy} onClick={() => void removeTarget()}>Remove Google controls for this bulb</button>}
      <p className="field-help">The client configuration and tokens are encrypted on this home server. Google sign-in is completed on Google’s own page. Existing Fitop pairing is retained.</p>
    </>}
    {(error || google?.error) && <p className="form-error" role="alert">{error || google?.error}</p>}{message && <p className="field-help" role="status">{message}</p>}
  </section>;
}
