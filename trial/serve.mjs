// Static server for the trial pages: repository root only, 127.0.0.1.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, resolve, sep } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.pdf': 'application/pdf', '.wasm': 'application/wasm' };
export const serve = () => new Promise((ok) => {
  const s = createServer(async (q, r) => {
    const f = resolve(root, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (!f.startsWith(root + sep)) return r.writeHead(403).end();
    try { let b = await readFile(f); if (f.endsWith('.ts')) b = stripTypeScriptTypes(b.toString()); r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(b); }
    catch { r.writeHead(404).end(); }
  });
  s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }));
});
