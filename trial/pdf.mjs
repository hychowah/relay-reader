import pw from 'playwright-core'; import { mkdirSync } from 'node:fs'; import { serve } from './serve.mjs';
const name = process.argv[2], max = +(process.argv[3] ?? 12); mkdirSync('tmp/shots', { recursive: true }); const s = await serve(); const b = await pw.chromium.launch(); const page = await b.newPage({ viewport: { width: 640, height: 860 } }); page.on('pageerror', (e) => console.log('page error', e.message.slice(0, 200)));
await page.goto(`${s.url}/trial/pdf.html`); await page.waitForFunction('window.ready', null, { timeout: 5000 }); const T = (f, ...a) => page.evaluate(([f, a]) => window.trial[f](...a), [f, a]);
const info = await T('open', `/tmp/books/${name}/paper.pdf`); console.log(name, JSON.stringify(info));
for (let n = 1; n <= Math.min(info.pages, max); n++) { const o = await T('order', n); console.log(`  p${n} ${o.kinds.padEnd(12)} items ${o.items} outside ${o.outside} jumps ${o.jumps} back ${o.back} ${o.ms}ms`); if (n <= 8) { await T('show', n); await page.locator('#p').screenshot({ path: `tmp/shots/pdf-${name}-${n}.png` }); } }
console.log('  highlight at two zooms:', JSON.stringify(await T('marks', 2, 20))); await b.close(); s.close();
