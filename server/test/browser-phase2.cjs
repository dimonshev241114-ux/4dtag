const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__4dtag && window.__4dtag.state, null, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('overlay').classList.add('hidden'));
  const snap = (label) => page.evaluate((label) => { const g = window.__4dtag, s = g.state; return { label, wallRun: s.wallRunning, side: s.wallSide, crouched: s.crouched, slide: s.slideTime > 0, hook: s.hook.phase, grounded: s.grounded, speed: +Math.hypot(s.vel.x, s.vel.z).toFixed(1), y: +(s.pos.y - s.halfCyl - 0.35).toFixed(2), z: +s.pos.z.toFixed(1), fov: +g.renderer.camera.fov.toFixed(1), roll: +g.renderer.camera.rotation.z.toFixed(3), eventLog: g.eventLog }; }, label);

  // 1) wall run: between the tall walls, hugging the west one
  await page.evaluate(() => { const g = window.__4dtag; g.input.yaw = 0; g.input.pitch = 0.05; g.teleport(31.0, 6, -8, 0, 0, -9); g.input.override = { moveZ: 1 }; });
  await page.waitForTimeout(900);
  console.log(JSON.stringify(await snap('wallrun')));
  await page.screenshot({ path: 'shots/10-wallrun.png' });

  // 2) wall jump
  await page.evaluate(() => { window.__4dtag.input.override = { moveZ: 1, buttons: 1 }; });
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.__4dtag.input.override = { moveZ: 1 }; });
  await page.waitForTimeout(400);
  console.log(JSON.stringify(await snap('after walljump')));

  // 3) grapple at the pillar (west face x=20.75)
  await page.evaluate(() => { const g = window.__4dtag; g.input.override = null; g.teleport(6, 0, 0); g.input.yaw = -Math.PI / 2; g.input.pitch = Math.atan2(4 - 1.62, 14.75); });
  await page.waitForTimeout(700);
  await page.evaluate(() => { window.__4dtag.input.override = { buttons: 8 }; });
  await page.waitForTimeout(600);
  console.log(JSON.stringify(await snap('hook mid-pull')));
  await page.screenshot({ path: 'shots/11-grapple.png' });
  await page.waitForTimeout(1800);
  console.log(JSON.stringify(await snap('hook later')));
  await page.evaluate(() => { window.__4dtag.input.override = null; });

  // 4) slide
  await page.evaluate(() => { const g = window.__4dtag; g.teleport(40, 0, 40, 0, 0, 0); g.input.yaw = Math.PI / 2; g.input.pitch = -0.1; g.input.override = { moveZ: 1, buttons: 2 }; });
  await page.waitForTimeout(2600);
  await page.evaluate(() => { window.__4dtag.input.override = { moveZ: 1, buttons: 2 | 4 }; });
  await page.waitForTimeout(450);
  console.log(JSON.stringify(await snap('slide')));
  await page.screenshot({ path: 'shots/12-slide.png' });
  console.log('console errors:', errors.length ? errors : 'none');
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
