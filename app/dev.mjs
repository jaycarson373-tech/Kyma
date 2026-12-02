// Local dev server: static files plus /api/* routed to the Vercel-style handlers in ./api.
// Usage: node dev.mjs [port]
import {createServer} from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import {extname, join, normalize} from 'node:path';
const root = new URL('.', import.meta.url).pathname, port = +(process.argv[2] || 3000);
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json'};
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5).replace(/[^a-z0-9-]/gi, '');
    try {
      const mod = await import(join(root, 'api', name + '.js'));
      const shim = {statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(o) { res.writeHead(this.statusCode, {...this.headers, 'content-type': 'application/json'}); res.end(JSON.stringify(o)); }};
      req.query = Object.fromEntries(url.searchParams);
      await mod.default(req, shim);
    } catch (e) { res.writeHead(404); res.end(JSON.stringify({error: 'Not found'})); }
    return;
  }
  let p = normalize(decodeURIComponent(url.pathname)); if (p.endsWith('/')) p += 'index.html';
  const f = join(root, p);
  try { if (!f.startsWith(root) || !(await stat(f)).isFile()) throw 0; res.writeHead(200, {'content-type': types[extname(f)] || 'application/octet-stream'}); res.end(await readFile(f)); }
  catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, () => console.log(`http://localhost:${port}`));
