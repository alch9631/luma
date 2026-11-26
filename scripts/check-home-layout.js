// Playwright CLI run-code input. All devices and credentials below are fixtures.
async page => {
  const assert = (value, message) => { if (!value) throw new Error(message); };
  await page.route('**/@capacitor_core.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export const Capacitor = { isNativePlatform: () => true, isPluginAvailable: name => name === 'LumaLAN' };
      export const CapacitorHttp = { request: async () => { throw Error('Unexpected HTTP request'); } };
      const sample = { id: 'tuya.fixturelamp12345', name: 'Fitop living room', room: 'Home', brand: 'Tuya', on: true, brightness: 70, color: '#ffb96a', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2700, maxKelvin: 6500, mode: 'temperature', deviceInfo: { ip: '192.168.1.30', protocol: 'Tuya 3.4 TCP' } };
      const pending = { id: 'tuya.pendinglamp12345', deviceId: 'pendinglamp12345', name: 'New Fitop light', ecosystem: 'Tuya', ip: '192.168.1.31', mac: '', protocol: '3.4', port: 6668, productId: 'fixture-product', status: 'needs_key', reachable: true };
      const value = { lights: Array.from({ length: 8 }, (_, i) => ({ ...sample, id: i ? 'wiz.fixture' + i : sample.id, brand: i ? 'WiZ' : 'Tuya', name: i ? 'Room light ' + i : sample.name })), pendingDevices: [pending], discovery: { networkConnected: true, scanning: false, automatic: true, intervalSeconds: 60, lastScanAt: null, found: { wiz: 7, tuya: 2 }, warnings: [] } };
      export const registerPlugin = () => ({ inventory: async () => value, deviceKey: async ({ id }) => ({ localKey: id === sample.id ? '0123456789abcdef' : null }), copyKey: async ({ localKey }) => { if (localKey !== '0123456789abcdef') throw Error('Incorrect fixture key copied'); }, update: async ({ id, change }) => ({ light: { ...value.lights.find(light => light.id === id), ...change } }), authorize: async () => { throw Error('The bulb could not verify its device key. Check the key and protocol.'); } });
    `,
  }));
  await page.goto('http://127.0.0.1:5184/');
  for (const [width, height] of [[390, 844], [320, 568], [430, 932], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.locator('.found-lights-link').waitFor();
    await page.waitForFunction(() => {
      const frame = document.querySelector('.app-shell');
      return frame && Math.abs(frame.getBoundingClientRect().height - window.innerHeight) < 2;
    });
    assert(await page.locator('.home-screen .device-setup').count() === 0, 'Setup crowded the home controls');
    const layout = await page.locator('.home-screen').evaluate(el => {
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        cards: [...el.querySelectorAll('.light-card')].map(card => {
          const box = card.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        }),
      };
    });
    assert(!layout.overflow, `Horizontal overflow at ${width}×${height}`);
    assert(layout.cards.length === 8, `The list lost lights at ${width}×${height}`);
    for (const card of layout.cards) {
      assert(card.right <= width && card.left >= 0 && card.bottom - card.top >= 44, `Clipped light controls at ${width}×${height}`);
    }
    assert(await page.locator('.light-tile-track').count() === 8, 'A tile is missing its brightness bar');
    assert(await page.locator('.light-card [role=switch]').count() === 0, 'A tile has a separate power control');
    await page.locator('.home-screen main').evaluate(el => { el.scrollTop = el.scrollHeight; });
    const [last, dock] = await Promise.all([page.locator('.light-card').last().boundingBox(), page.locator('.mobile-nav').boundingBox()]);
    assert(last && dock && last.y + last.height <= dock.y && last.y >= 0, 'The last light could not scroll clear of the dock');
    await page.locator('.home-screen main').evaluate(el => { el.scrollTop = 0; });
    if (width === 390) await page.screenshot({ path: 'output/playwright/iphone-home.png' });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const fillSlider = page.getByRole('slider', { name: 'Fitop living room brightness' });
  const pill = page.locator('button.light-tile-track').first();
  const track = await pill.boundingBox();
  assert(track && Math.abs(track.width / track.height - 2.2) < 0.12, 'The lamp button is missing its capsule proportions');
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.70, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.86, y, { steps: 6 });
  await page.mouse.up();
  const level = Number(await fillSlider.inputValue());
  assert(level > 70 && level <= 100, 'Dragging the fill slider did not brighten the lamp');
  assert((await pill.evaluate(el => el.style.getPropertyValue('--level'))) === level + '%', 'The lamp capsule did not fill to the selected value');
  assert(await page.getByRole('dialog').count() === 0, 'Dimming the light opened its options');
  assert(await pill.getAttribute('aria-pressed') === 'true', 'Dragging affected lamp power');
  await pill.tap();
  await page.waitForFunction(() => document.querySelector('button.light-tile-track')?.getAttribute('aria-pressed') === 'false');
  await pill.tap();
  await page.waitForFunction(() => document.querySelector('button.light-tile-track')?.getAttribute('aria-pressed') === 'true');
  await page.getByRole('button', { name: 'Home controls' }).click();
  assert(await page.getByRole('slider', { name: 'Home brightness' }).count() === 0, 'Whole-home dimming appeared in the iPhone controls');
  assert(await page.getByRole('button', { name: 'All off' }).isVisible(), 'Whole-home power was missing from Controls');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.locator('.found-lights-link').click();
  await page.locator('.pending-device-card').click();
  await page.locator('dialog .connection-details summary').click();
  assert((await page.locator('dialog .device-information').textContent()).includes('No key saved on this iPhone'), 'Missing key was not explained');
  await page.locator('dialog .device-information').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'output/playwright/iphone-device-info.png' });
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Home', exact: true }).click();
  const tile = await page.locator('.light-details').first().boundingBox();
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.getByRole('dialog').waitFor();
  await page.mouse.up();
  assert(await page.locator('dialog .color-swatch').first().isVisible(), 'Color swatches were hidden in lamp options');
  await page.getByRole('button', { name: 'Device details' }).click();
  assert(await page.getByRole('textbox', { name: 'Saved local device key' }).inputValue() === '0123456789abcdef', 'Saved Tuya key was unavailable in Device information');
  await page.locator('.saved-device-key').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Copy key', exact: true }).click();
  assert(await page.getByRole('button', { name: 'Copied', exact: true }).count() === 1, 'Native Copy key action failed');
  await page.screenshot({ path: 'output/playwright/iphone-saved-key.png' });
  await page.setViewportSize({ width: 320, height: 568 });
  const keyFits = await page.getByRole('textbox', { name: 'Saved local device key' }).evaluate(input => {
    const style = getComputedStyle(input), canvas = document.createElement('canvas');
    const context = canvas.getContext('2d'); context.font = `${style.fontSize} ${style.fontFamily}`;
    return context.measureText(input.value).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
  assert(keyFits, 'The saved key was clipped on a small phone');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  assert(await page.getByRole('textbox', { name: 'Saved local device key' }).count() === 0, 'Closed device information retained the key');
  console.log('Native iPhone UI passed at four viewport sizes, with scrolling, whole-home controls, pending-device setup, and saved-key details.');
}
