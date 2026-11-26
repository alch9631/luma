import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Check, Plus, Sparkles, Sunset } from 'lucide-react';
import type { Light, LightChange } from '../lib/types';
import { colorPresets, colorTone, kelvinToHex, sameColorTone, temperatureGradient, whitePresets } from '../lib/light-color';
import { Slider } from './Controls';

export function LightColorControls({ light, disabled, onChange, immediate = false }: { light: Light; disabled: boolean; onChange: (change: LightChange) => void; immediate?: boolean }) {
  const temperature = Math.max(light.minKelvin, Math.min(light.maxKelvin, light.temperature));
  const [draftTemperature, setDraftTemperature] = useState(temperature);
  const [draftColor, setDraftColor] = useState<string | null>(null);
  const pickerColor = useRef<string | null>(null);
  const selectedColor = colorTone(light.color);
  function setWhite(kelvin: number) { setDraftColor(null); onChange({ on: true, temperature: kelvin, mode: 'temperature' }); }
  function setColor(color: string) {
    setDraftColor(null);
    const tone = colorTone(color);
    onChange({ on: tone !== '#000000', color: tone, mode: 'color' });
  }
  function pickColor(color: string) {
    if (!immediate) { setDraftColor(color); return; }
    if (pickerColor.current === color) return;
    pickerColor.current = color;
    setColor(color);
  }
  const whiteControls = light.supportsTemperature && <section className="detail-section white-controls" aria-label={`${light.name} white controls`}>
      <div className="detail-label"><span><Sunset size={16} />White temperature</span><strong>{draftTemperature} K</strong></div>
      <Slider className="temperature-slider" label={`${light.name} temperature`} value={temperature} min={light.minKelvin} max={light.maxKelvin} disabled={disabled || !light.available}
        style={{ '--temperature-color': kelvinToHex(draftTemperature), backgroundImage: `${temperatureGradient(light.minKelvin, light.maxKelvin)}, linear-gradient(var(--line), var(--line))` } as CSSProperties} onDraftChange={setDraftTemperature} onCommit={setWhite} />
      <div className="white-presets">{whitePresets(light.minKelvin, light.maxKelvin).map(preset => <button type="button" key={preset.kelvin} aria-label={`Set ${light.name} to ${preset.name.toLowerCase()} white (${preset.kelvin} K)`} aria-pressed={light.mode === 'temperature' && Math.abs(light.temperature - preset.kelvin) <= 10} disabled={disabled || !light.available} onClick={() => setWhite(preset.kelvin)}>
        <span className="white-preset-color" aria-hidden="true" style={{ backgroundColor: kelvinToHex(preset.kelvin) }} /><span>{preset.name}<small>{preset.kelvin} K</small></span>
      </button>)}</div>
    </section>;
  const colorControls = light.supportsColor && <section className="detail-section rgb-controls" aria-label={`${light.name} RGB controls`}>
      <div className="detail-label"><span><Sparkles size={16} />RGB color</span><span>{light.mode === 'color' ? 'Active' : 'White is active'}</span></div>
      <div className="color-swatches">{colorPresets.map(preset => {
        const selected = light.mode === 'color' && sameColorTone(selectedColor, preset.color);
        return <button type="button" key={preset.color} className="color-swatch" title={preset.name} style={{ '--swatch-color': preset.color } as CSSProperties} aria-label={`Set ${light.name} color ${preset.name.toLowerCase()}`} aria-pressed={selected} disabled={disabled || !light.available} onClick={() => setColor(preset.color)}><span className="color-swatch-fill" />{selected && <Check size={16} />}</button>;
      })}<label className="custom-color" title="Choose a custom color">{draftColor ? <span className="color-swatch-fill" style={{ backgroundColor: draftColor }} /> : <Plus size={19} />}<input type="color" aria-label={`Custom color for ${light.name}`} value={draftColor ?? selectedColor} disabled={disabled || !light.available} onClick={() => { pickerColor.current = null; }} onInput={event => pickColor(event.currentTarget.value)} onChange={event => pickColor(event.currentTarget.value)} /></label></div>
      {!immediate && draftColor && <button type="button" className="button secondary save-color" disabled={disabled || !light.available} onClick={() => setColor(draftColor)}><Check size={16} />Save color</button>}
    </section>;
  return <>
    {immediate ? colorControls : whiteControls}
    {immediate ? whiteControls : colorControls}
    {(light.supportsTemperature || light.supportsColor) && <p className="color-preview-note">Screen colors are approximate.</p>}
  </>;
}
