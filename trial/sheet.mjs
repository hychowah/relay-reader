import pw from 'playwright-core'; import { readFileSync } from 'node:fs';
const [,, out, w, ...f] = process.argv; const b = await pw.chromium.launch(); const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
await p.setContent(`<body style="margin:0;display:flex;flex-wrap:wrap;gap:6px;background:#888">` + f.map((x) => `<figure style="margin:0;color:#fff;font:12px sans-serif">${x.split('/').pop()}<br><img width=${w} src="data:image/png;base64,${readFileSync(x, 'base64')}"></figure>`).join('')); await p.screenshot({ path: out, fullPage: true }); await b.close();
