// Puts GTT's current timetable into the app, so it works from the first start: node make-timetable.mjs
// Later versions the phone gets by itself.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { convert } from './web/core/timetable.js';

const reply = await fetch('https://www.gtt.to.it/open_data/gtt_gtfs.zip');
if (!reply.ok) throw new Error(`GTT answered ${reply.status}`);
const stored = await convert(new Uint8Array(await reply.arrayBuffer()), reply.headers.get('ETag'));
await writeFile(join(import.meta.dirname, 'web', 'timetable.json'), JSON.stringify(stored));
console.log(`${Object.keys(stored.trips).length} trips, version ${stored.version}`);
