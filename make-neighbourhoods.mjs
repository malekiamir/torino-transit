// Makes web/core/neighbourhoods.js, the outlines of Turin's 23 quartieri. They hardly ever change, so this is only needed
// when the city draws them anew. Source: Città di Torino, CC BY 4.0, https://aperto.comune.torino.it/dataset/quartieri
// Download and unpack the shapefile, then: node make-neighbourhoods.mjs <folder with the .shp and .dbf>

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { distance, flat } from './web/core/place.js';

const TOLERANCE = 25; // metres that a border may move to need fewer corners
const SPELLING = { 'Le Valette': 'Le Vallette', 'Nizza millefonti': 'Nizza Millefonti', 'Mercati generali': 'Mercati Generali' };

const folder = process.argv[2];
const names = await readdir(folder);
const file = async (end) => readFile(join(folder, names.find((name) => name.endsWith(end))));
const areas = readNames(await file('.dbf')).map((name, n, all) => ({ name: SPELLING[name] ?? name, n, count: all.length }));
const rings = readRings(await file('.shp'));

/** The column DENOM of the table that belongs to the shapes. */
function readNames(table) {
  const [count, header, row] = [table.readUInt32LE(4), table.readUInt16LE(8), table.readUInt16LE(10)];
  let [at, before] = [32, 1];
  while (table.toString('latin1', at, at + 5) !== 'DENOM') [at, before] = [at + 32, before + table[at + 16]];
  const place = (n) => header + n * row + before;
  return Array.from({ length: count }, (_, n) => table.toString('latin1', place(n), place(n) + table[at + 16]).trim());
}

/** The largest ring of every shape as corners 'lon lat'. The others are crumbs, such as islands in the river. */
function readRings(shapes) {
  const found = [];
  for (let at = 100; at < shapes.length; at += 8 + 2 * shapes.readInt32BE(at + 4)) {
    const [parts, points] = [shapes.readInt32LE(at + 44), shapes.readInt32LE(at + 48)];
    const starts = [...Array.from({ length: parts }, (_, n) => shapes.readInt32LE(at + 52 + 4 * n)), points];
    const corner = (n) => { const p = at + 52 + 4 * parts + 16 * n; return `${shapes.readDoubleLE(p)} ${shapes.readDoubleLE(p + 8)}`; };
    const all = starts.slice(1).map((end, n) => Array.from({ length: end - starts[n] - 1 }, (_, i) => corner(starts[n] + i)));
    found.push(all.reduce((largest, ring) => (extent(ring) > extent(largest) ? ring : largest)));
  }
  return found;
}

function extent(ring) {
  const points = ring.map(place);
  return Math.abs(points.reduce((sum, { x, y }, n) => sum + x * points.at(n - 1).y - points.at(n - 1).x * y, 0));
}

function place(corner) {
  const [lon, lat] = corner.split(' ').map(Number);
  return flat({ lat, lon });
}

// Which areas meet at a corner. Where that changes, one border ends and the next begins.
const owners = new Map();
rings.forEach((ring, n) => ring.forEach((corner) => owners.set(corner, [...(owners.get(corner) ?? []), n])));
const sides = (corner) => [...new Set(owners.get(corner))].sort((a, b) => a - b).join();

/** Fewer corners, none of the others more than TOLERANCE away (Douglas and Peucker's rule). */
function thin(line) {
  const [from, to] = [place(line[0]), place(line.at(-1))];
  const length = distance(from, to);
  let [far, most] = [0, TOLERANCE];
  line.forEach((corner, n) => {
    const { x, y } = place(corner);
    const share = length && Math.min(1, Math.max(0, ((x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y)) / length ** 2));
    const off = Math.hypot(x - from.x - share * (to.x - from.x), y - from.y - share * (to.y - from.y));
    if (off > most) [far, most] = [n, off];
  });
  return far ? [...thin(line.slice(0, far + 1)), ...thin(line.slice(far)).slice(1)] : [line[0], line.at(-1)];
}

function outline(ring) {
  const isEnd = (n) => sides(ring.at(n)).split(',').length > 2 || (sides(ring.at(n)) !== sides(ring.at(n - 1)) && sides(ring.at(n)).includes(','));
  const first = Math.max(0, ring.findIndex((_, n) => isEnd(n)));
  const loop = [...ring.slice(first), ...ring.slice(0, first + 1)];
  const kept = [];
  for (let from = 0; from + 1 < loop.length; ) {
    let to = from + 1;
    while (to + 1 < loop.length && !isEnd((first + to) % ring.length)) to++;
    const border = loop.slice(from, to + 1);
    const turned = border[0] > border.at(-1); // thinned in the same direction for both neighbours, so that they still meet
    kept.push(...(turned ? thin(border.toReversed()).toReversed() : thin(border)).slice(1));
    from = to;
  }
  return kept.map((corner) => corner.split(' ').map((value) => Number(Number(value).toFixed(4))).reverse());
}

const made = areas.map(({ name, n }) => ({ name, outline: outline(rings[n]) })).sort((a, b) => a.name.localeCompare(b.name, 'it'));
const lines = made.map((area) => `  { name: '${area.name}', outline: ${JSON.stringify(area.outline)} },`);
await writeFile(join(import.meta.dirname, 'web', 'core', 'neighbourhoods.js'), `// Turin's 23 quartieri, outlines as [lat, lon]. Made by make-neighbourhoods.mjs from open data of the Città di Torino
// (www.comune.torino.it), licensed CC BY 4.0; simplified.

export const NEIGHBOURHOODS = [
${lines.join('\n')}
];
`);
console.log(`${made.length} areas, ${made.reduce((sum, area) => sum + area.outline.length, 0)} corners`);
