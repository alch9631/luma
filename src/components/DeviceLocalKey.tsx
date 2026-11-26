import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyDeviceKey, getDirectDeviceKey } from '../lib/direct-lights';
import { localRequest } from '../lib/local-bridge';

export function DeviceLocalKey({ id, direct = true }: { id: string; direct?: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setKey(null); setError(''); setCopied(false);
    const request = direct ? getDirectDeviceKey(id) : localRequest<{ localKey: string }>(`devices/${encodeURIComponent(id)}/local-key`).then(value => value.localKey);
    request.then(value => { if (!cancelled) setKey(value); }, error => {
      if (!cancelled) setError(error instanceof Error ? error.message : 'Could not read the saved device key. Close this dialog and try again.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, direct]);
  async function copy() {
    if (!key) return;
    try { await copyDeviceKey(key); setCopied(true); }
    catch { setError('Select and copy the key from the field above.'); }
  }
  if (loading) return <span>Reading saved key…</span>;
  if (!key) return <span>{error || 'No key saved on this iPhone. If this light already works in your Luma home panel, copy its key from Device information there. Wi-Fi discovery does not provide the key.'}</span>;
  return <div className="saved-device-key"><input aria-label="Saved local device key" type="text" value={key} readOnly autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} /><button className="text-button" onClick={() => void copy()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy key'}</button>{error && <p className="form-error" role="alert">{error}</p>}</div>;
}
