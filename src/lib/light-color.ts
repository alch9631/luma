const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const toHex = (channels: number[]) => `#${channels.map(value => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0')).join('')}`;

// Hue and saturation describe the color; the lamp has a separate brightness control.
export function colorTone(color: string) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return '#ffffff';
  const channels = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));
  const maximum = Math.max(...channels);
  return maximum ? toHex(channels.map(channel => channel / maximum * 255)) : '#000000';
}

export function sameColorTone(first: string, second: string) {
  const a = colorTone(first), b = colorTone(second);
  return [1, 3, 5].every(start => Math.abs(parseInt(a.slice(start, start + 2), 16) - parseInt(b.slice(start, start + 2), 16)) <= 3);
}

// Approximate black-body sRGB (Tanner Helland); this is a screen preview, not calibration.
// https://tannerhelland.com/2012/09/18/convert-temperature-rgb-algorithm-code.html
export function kelvinToHex(kelvin: number) {
  const temperature = clamp(Number.isFinite(kelvin) ? kelvin : 2700, 1000, 40000) / 100;
  return toHex([
    temperature <= 66 ? 255 : 329.698727446 * (temperature - 60) ** -0.1332047592,
    temperature <= 66 ? 99.4708025861 * Math.log(temperature) - 161.1195681661 : 288.1221695283 * (temperature - 60) ** -0.0755148492,
    temperature >= 66 ? 255 : temperature <= 19 ? 0 : 138.5177312231 * Math.log(temperature - 10) - 305.0447927307,
  ]);
}

export function temperatureGradient(minKelvin: number, maxKelvin: number) {
  return `linear-gradient(to right, ${Array.from({ length: 9 }, (_, index) => `${kelvinToHex(minKelvin + (maxKelvin - minKelvin) * index / 8)} ${index / 8 * 100}%`).join(', ')})`;
}

export function whitePresets(minKelvin: number, maxKelvin: number) {
  return [{ name: 'Warm', kelvin: minKelvin }, { name: 'Neutral', kelvin: clamp(4000, minKelvin, maxKelvin) }, { name: 'Cool', kelvin: maxKelvin }]
    .filter((preset, index, presets) => presets.findIndex(item => item.kelvin === preset.kelvin) === index);
}

export const colorPresets = [
  { name: 'Red', color: '#ff0000' }, { name: 'Orange', color: '#ff8000' },
  { name: 'Yellow', color: '#ffff00' }, { name: 'Green', color: '#00ff00' },
  { name: 'Cyan', color: '#00ffff' }, { name: 'Blue', color: '#0000ff' },
  { name: 'Purple', color: '#8000ff' }, { name: 'Pink', color: '#ff0080' },
];
