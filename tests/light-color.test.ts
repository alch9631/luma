import { describe, expect, it } from 'vitest';
import { colorTone, kelvinToHex, sameColorTone, temperatureGradient, whitePresets } from '../src/lib/light-color';

const rgb = (hex: string) => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
describe('lamp color presentation', () => {
  it('renders daylight white as nearly neutral instead of decorative blue', () => {
    const daylight = rgb(kelvinToHex(6500));
    expect(Math.min(...daylight)).toBeGreaterThan(245);
    const warm = rgb(kelvinToHex(2700));
    expect(warm[0]).toBeGreaterThan(warm[1]);
    expect(warm[1]).toBeGreaterThan(warm[2]);
    expect(daylight[2]).toBeGreaterThan(warm[2]);
  });
  it('uses each bulb’s own warm endpoint while sharing its daylight endpoint', () => {
    const wiz = temperatureGradient(2200, 6500), fitop = temperatureGradient(2700, 6500);
    expect(wiz).not.toBe(fitop);
    expect(wiz).toContain(`${kelvinToHex(2200)} 0%`);
    expect(fitop).toContain(`${kelvinToHex(2700)} 0%`);
    expect(wiz).toContain(`${kelvinToHex(6500)} 100%`);
    expect(fitop).toContain(`${kelvinToHex(6500)} 100%`);
    expect(whitePresets(2700, 6500).map(preset => preset.kelvin)).toEqual([2700, 4000, 6500]);
  });
  it('recognizes the same color independently of a dimmed device report', () => {
    expect(colorTone('#080000')).toBe('#ff0000');
    expect(sameColorTone('#080000', '#ff0000')).toBe(true);
    expect(sameColorTone('#080000', '#00ff00')).toBe(false);
    expect(sameColorTone('#ff8000', '#ff7f00')).toBe(true);
  });
  it('keeps previews valid for corrupt temperatures and fixed white ranges', () => {
    for (const temperature of [0, NaN, Infinity, 100000]) expect(kelvinToHex(temperature)).toMatch(/^#[0-9a-f]{6}$/);
    expect(whitePresets(4000, 4000)).toHaveLength(1);
  });
});
