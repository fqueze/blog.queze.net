// Forwards the factory's URLs to its server, run by the orchestrator
// (factory/server.js), from the dev server (`npm run serve`). The factory's
// code isn't loaded here: the orchestrator restarts when it changes.
import { request } from 'node:http';

export const FACTORY_PORT = Number(process.env.FACTORY_PORT ?? 8081);

export function factoryProxy(req, res, next) {
  if (!/^\/(api\/factory|factory\/)/.test(req.url)) return next();
  const forward = request({ host: 'localhost', port: FACTORY_PORT, path: req.url, method: req.method, headers: req.headers }, r => {
    if (r.headers['content-type']?.startsWith('text/event-stream')) {
      res.writeHead(r.statusCode, r.headers);
      return r.pipe(res);
    }
    // The dev server rewrites HTML pages (adding its reload script) only
    // when they come in one piece: a streamed one never ends.
    const chunks = [];
    r.on('data', chunk => chunks.push(chunk));
    r.on('end', () => {
      const body = Buffer.concat(chunks);
      res.writeHead(r.statusCode, { 'Content-Type': r.headers['content-type'], 'Content-Length': body.length,
        'Access-Control-Allow-Origin': '*' });
      res.end(body);
    });
  });
  forward.on('error', () => {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "The factory isn't running: `npm start` runs it." }));
  });
  req.pipe(forward);
}
