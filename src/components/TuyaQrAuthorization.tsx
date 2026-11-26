import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, LoaderCircle, QrCode, RotateCw, ShieldCheck } from 'lucide-react';
import { localRequest } from '../lib/local-bridge';
import type { PendingDevice, TuyaQrResult, TuyaQrSession } from '../lib/types';

export function TuyaQrAuthorization({ device, onCheck }: { device: PendingDevice; onCheck: (id: string, sessionId: string) => Promise<TuyaQrResult> }) {
  const [userCode, setUserCode] = useState('');
  const [name, setName] = useState(device.name === 'Tuya device' ? 'Tuya bulb' : device.name);
  const [session, setSession] = useState<TuyaQrSession | null>(null);
  const [busy, setBusy] = useState(false), [checking, setChecking] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const active = useRef<TuyaQrSession | null>(null), generation = useRef(0), inFlight = useRef(false);
  const onCheckRef = useRef(onCheck); onCheckRef.current = onCheck;
  const base = `devices/${encodeURIComponent(device.id)}/qr`;
  function cancel(value: TuyaQrSession | null) { if (value) void localRequest(`${base}/${value.sessionId}`, 'DELETE').catch(() => {}); }
  useEffect(() => () => { generation.current++; cancel(active.current); active.current = null; }, [device.id]);
  async function start(event: FormEvent) {
    event.preventDefault(); const attempt = ++generation.current;
    cancel(active.current); active.current = null; setSession(null); setError(''); setMessage(''); setBusy(true);
    try {
      const result = await localRequest<TuyaQrSession>(base, 'POST', { userCode: userCode.trim(), name: name.trim() || 'Tuya bulb' });
      if (attempt !== generation.current) { cancel(result); return; }
      active.current = result; setSession(result); setUserCode('');
    } catch (e) { if (attempt === generation.current) setError(e instanceof Error ? e.message : 'Could not create the authorization code.'); }
    finally { if (attempt === generation.current) setBusy(false); }
  }
  async function check(manual = false) {
    const value = active.current;
    if (!value || inFlight.current) return;
    if (Date.now() >= value.expiresAt) { expire(); return; }
    inFlight.current = true; setChecking(true);
    const attempt = generation.current;
    try {
      const result = await onCheckRef.current(device.id, value.sessionId);
      if (attempt !== generation.current) return;
      setError('');
      if (result.status === 'expired') expire();
      else if (result.status === 'pending' && manual) setMessage('Still waiting. Scan the QR code and confirm access in the same supported app.');
    } catch (e) {
      if (attempt === generation.current) { setError(e instanceof Error ? e.message : 'Could not check authorization.'); setMessage(''); }
    } finally { inFlight.current = false; if (attempt === generation.current) setChecking(false); }
  }
  function expire() {
    cancel(active.current); active.current = null; setSession(null); setMessage('');
    setError('The QR code expired. Enter your User Code to create a new one.');
  }
  useEffect(() => {
    if (!session || error) return;
    const timer = setInterval(() => void check(), 3500);
    return () => clearInterval(timer);
  }, [session, error]);
  function restart() { generation.current++; cancel(active.current); active.current = null; setSession(null); setMessage(''); setError(''); setChecking(false); }
  return <section className="tuya-qr-authorization"><h3>Connect with QR code</h3><p className="auth-intro">Authorize an account that already contains this device. This QR flow supports Smart Life and Tuya Smart; Fitop may reject it.</p>
    {!session ? <form className="connection-form qr-start-form" onSubmit={event => void start(event)}>
      <details className="connection-details"><summary>Name this bulb (optional)</summary><label htmlFor="tuya-qr-name">Bulb name<input id="tuya-qr-name" value={name} onChange={event => setName(event.target.value)} maxLength={45} disabled={busy} /></label></details>
      <label htmlFor="tuya-user-code">User Code<input id="tuya-user-code" value={userCode} onChange={event => setUserCode(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} minLength={4} maxLength={100} required disabled={busy} placeholder="From your supported app’s Account and Security screen" /></label>
      <p className="field-help">In Smart Life or Tuya Smart, open <strong>Me → Settings → Account and Security → User Code</strong>. Copy the code exactly, including capital letters.</p>
      <button className="button dark full-width" type="submit" disabled={busy || userCode.trim().length < 4}>{busy ? <LoaderCircle size={17} className="spin" /> : <QrCode size={17} />}{busy ? 'Creating QR code…' : 'Create authorization QR code'}</button>
    </form> : <div className="qr-approval-step">
      <img className="authorization-qr" src={session.image} alt="Authorization QR code — scan with your supported app and approve access" width={256} height={256} />
      <ol><li>On your iPhone, open the same app’s QR scanner.</li><li>Scan this code with the same app you copied the User Code from, then confirm access.</li><li>Keep the bulb powered on. Luma checks approval automatically.</li></ol>
      <p className="field-help">Use a computer or tablet to display the code. If your app supports scanning from Photos, save this image and select it in its scanner.</p>
      <a className="button secondary full-width" href={session.image} download="luma-authorization.png"><Download size={16} />Save QR image</a>
      <div className="qr-actions"><button className="button dark" type="button" onClick={() => void check(true)} disabled={checking}>{checking ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />}{checking ? 'Checking approval…' : 'I’ve approved — check connection'}</button><button className="text-button" type="button" onClick={restart}><RotateCw size={14} />New code</button></div>
      <p className="field-help" role="status">{message || 'Waiting for you to scan and approve in your supported app…'}</p>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <details className="connection-details"><summary>About this connection</summary><p className="field-help qr-service-note">Tuya may call this integration <strong>Home Assistant</strong> on its approval screen. Luma uses its Tuya sharing flow to retrieve this bulb’s local connection details. If Fitop shows “Please use the designated APP”, this route is blocked for that account. A new QR code cannot grant device access; keeping Fitop requires a supported provider connection or its local device key.</p>
    <div className="auth-storage-note"><ShieldCheck size={16} /><span>Luma keeps cloud tokens on this home server during setup, then discards them. After a read-only bulb check, only its device key is saved, encrypted, for future control.</span></div></details>
  </section>;
}
