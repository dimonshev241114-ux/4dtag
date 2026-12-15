const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__4dtag && window.__4dtag.state, null, { timeout: 20000 });
  await page.screenshot({ path: 'shots/01-overlay.png' });
  await page.evaluate(() => document.getElementById('overlay').classList.add('hidden'));
  await page.waitForTimeout(1500);
  const st = () => page.evaluate(() => { const s = window.__4dtag.state; return { x: +s.pos.x.toFixed(2), y: +(s.pos.y - 0.9).toFixed(2), z: +s.pos.z.toFixed(2), grounded: s.grounded, fps: window.__4dtag.fps }; });
  console.log('spawned/settled:', await st());
  await page.screenshot({ path: 'shots/02-spawn.png' });
  // walk forward + look slightly down-left, sprint
  await page.evaluate(() => { const g = window.__4dtag; g.input.override = { moveZ: 1, buttons: 2 }; g.input.yaw = 0.9; g.input.pitch = -0.12; });
  await page.waitForTimeout(2500);
  console.log('after sprint:', await st());
  await page.screenshot({ path: 'shots/03-moving.png' });
  // jump
  await page.evaluate(() => { const g = window.__4dtag; g.input.override = { moveZ: 0, buttons: 1 }; });
  await page.waitForTimeout(250);
  console.log('mid-jump:', await st());
  await page.evaluate(() => { window.__4dtag.input.override = null; });
  await page.waitForTimeout(1200);
  console.log('landed:', await st());
  console.log('console problems:', errors.length ? errors : 'none');
  await browser.close();
})().catch((e) => { console.error('SMOKE FAILED', e); process.exit(1); });
