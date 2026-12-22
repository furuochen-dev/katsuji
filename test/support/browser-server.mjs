import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };

// Keep the fixture server in the runner. Even an interrupted run releases
// its listener, and a stale server cannot supply a different checkout.
export default async function serve({ projects }) {
  const origin = new URL(projects[0].use.baseURL);
  const server = createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, origin);
      const type = types[extname(pathname)];
      if (!type || !/^\/(?:test|src|examples)\/[\w./-]+$/.test(pathname)) {
        res.writeHead(404).end();
        return;
      }
      const body = await readFile(new URL('../..' + pathname, import.meta.url));
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject).listen(origin.port, origin.hostname, resolve);
  });
  return () => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
}
