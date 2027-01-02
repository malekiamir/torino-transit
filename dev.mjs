// Runs the app in a browser on a computer: node dev.mjs, then open http://localhost:8010
// It does what scriptable/ and ios/ do on the phone: serve web/, pass GTT's feeds through, and keep files. Notifications are
// only printed.

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const port = Number(process.env.PORT ?? 8010);
const saved = process.env.SAVED ?? join(import.meta.dirname, 'build', 'saved');
const web = join(import.meta.dirname, 'web');
const FEEDS = 'https://percorsieorari.gtt.to.it/das_gtfsrt';
const GTT = {
  vehicle_position: `${FEEDS}/vehicle_position.aspx`,
  trip_update: `${FEEDS}/trip_update.aspx`,
  alerts: `${FEEDS}/alerts.aspx`,
  timetable: 'https://www.gtt.to.it/open_data/gtt_gtfs.zip',
};
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml',
};

let tapped = null; // the name of a notification, once somebody opens the address that is printed with it

async function answer(method, path, body) {
  if (path.startsWith('/gtt/')) {
    const reply = await fetch(GTT[path.slice(5)], { method });
    return [reply.status, Buffer.from(await reply.arrayBuffer()), { ETag: reply.headers.get('ETag') ?? '' }];
  }
  if (path === '/notification/tapped') {
    const name = JSON.stringify(tapped);
    tapped = null;
    return [200, name];
  }
  if (path.startsWith('/notification/')) {
    const name = path.slice(14);
    if (method === 'DELETE') {
      console.log(`\n${name} was removed`);
    } else {
      const { at, title, body: text } = JSON.parse(body);
      const lines = [new Date(at * 1000).toLocaleString('en-GB'), title, ...text.split('\n'), `a tap: http://localhost:${port}/?tapped=${name}`];
      console.log(`\n${lines.join('\n  ')}`);
    }
    return [200, ''];
  }
  if (path === '/saved/') return [200, JSON.stringify(await readdir(saved))];
  const file = path.startsWith('/saved/') ? join(saved, path.slice(7)) : join(web, path === '/' ? 'index.html' : path);
  if (method === 'PUT') await writeFile(file, body);
  if (method === 'DELETE') await rm(file);
  return [200, method === 'GET' ? await readFile(file) : '', { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }];
}

await mkdir(saved, { recursive: true });
createServer(async (request, response) => {
  const body = Buffer.concat(await request.toArray());
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  const path = decodeURIComponent(pathname);
  tapped = searchParams.get('tapped') ?? tapped;
  const [status, content, headers] = await answer(request.method, path, body).catch((error) => [error.code === 'ENOENT' ? 404 : 502, '']);
  response.writeHead(status, headers).end(request.method === 'HEAD' ? '' : content);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
