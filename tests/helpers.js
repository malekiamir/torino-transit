// A tiny made-up city: line 4 runs east along one straight street with a stop every 300 metres, 60 seconds apart.

import { deflateRawSync } from 'node:zlib';
import { dayStart } from '../web/core/clock.js';
import { Timetable } from '../web/core/timetable.js';

export const DAY = '20261215';
export const TEN = dayStart(DAY) + 10 * 3600;
export const LAST = 10; // number of the last stop

const LON_PER_STOP = 300 / (111_195 * Math.cos((45.07 * Math.PI) / 180));
/** The place `n` stops along the street; 2.5 is halfway between stops 2 and 3. */
export const along = (n, metresAside = 0) => ({ lat: 45.07 + metresAside / 111_195, lon: 7.6 + n * LON_PER_STOP });

const east = Array.from({ length: LAST + 1 }, (_, n) => n);
const minutes = east.map((n) => n * 60);
const ten = 10 * 3600;
export const stored = (more = {}) => ({
  form: 2,
  version: 'v1',
  routes: [['4U', '4', 'tram', 'Ovest - Est'], ['9U', '9', 'bus', 'Giro']],
  stops: [...east.map((n) => [`Stop ${n}`, along(n).lat, along(n).lon, 100 + n, 0, '']), ['Corner', 45.08, along(5).lon, 111, 0, 'Up north']],
  towns: ['Torino'],
  headings: ['Est', 'Ovest', 'Giro'],
  patterns: [east, east.toReversed(), [0, 5, 11, 0]],
  paths: ['', '', ''], // straight from stop to stop
  times: [minutes, [0, 300, 700, 1200]],
  from: '2026-12-14', // a Monday
  calendar: ['1111100'.repeat(3), '0000011'.repeat(3)], // Monday to Friday, and weekends
  trips: {
    A: [0, 0, 0, 0, 0, ten, 0], // east at 10:00
    B: [0, 0, 0, 0, 0, ten + 600, 0], // east at 10:10
    C: [0, 0, 0, 0, 0, ten + 780, 0], // east at 10:13, planned close behind B
    W: [0, 1, 1, 1, 0, ten + 1200, 0], // back west at 10:20
    L: [1, 0, 2, 2, 1, ten, 0], // line 9, a loop
  },
  ...more,
});
export const timetable = () => new Timetable(stored());

export const fix = (vehicle, at, place, { bearing = 90, route = '4U' } = {}) => ({ vehicle, at, route, bearing, ...place });
export const report = (vehicle, trip) => ({ vehicle, trip, day: DAY });

/** Files kept in memory instead of on the phone. */
export function memory(content = {}) {
  const kept = new Map(Object.entries(content));
  return {
    kept,
    list: async () => [...kept.keys()],
    read: async (name) => kept.get(name) ?? null,
    bytes: async (name) => kept.get(name) ?? new Uint8Array(0),
    write: async (name, text) => void kept.set(name, text),
    remove: async (name) => void kept.delete(name),
  };
}

// --- feeds as GTT sends them ---

function varint(value) {
  const bytes = [];
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return [...bytes, value];
}
/** Encodes [field number, value] pairs: text, nested bytes, whole numbers, or { float }. */
export function message(...fields) {
  return Uint8Array.from(fields.flatMap(([number, value]) => {
    if (typeof value === 'number') return [...varint(number * 8), ...varint(value)];
    if (value.float != null) return [...varint(number * 8 + 5), ...new Uint8Array(Float32Array.of(value.float).buffer)];
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    return [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes];
  }));
}
const feed = (at, entities) => message([1, message([1, '2.0'], [3, at])], ...entities.map((e) => [2, e]));

export const positionsFeed = (at, fixes) =>
  feed(at, fixes.map((f) => message([1, f.vehicle], [4, message(
    [1, message([5, f.route])], [2, message([1, { float: f.lat }], [2, { float: f.lon }], [3, { float: f.bearing }])],
    [5, f.at], [8, message([1, f.vehicle], [2, 'label'])])])));

export const tripsFeed = (at, reports) =>
  feed(at, reports.map((r) => message([1, r.trip], [3, message(
    [1, message([1, r.trip], [2, '10:00:00'], [3, r.day])],
    [2, message([1, 5], [2, message([1, 2 ** 40])])], [3, message([1, r.vehicle])], [4, at])])));

export const alertsFeed = (at, alerts) => {
  const words = (text) => message([1, message([1, text], [2, 'it'])]);
  return feed(at, alerts.map(({ from, to, routes = [], stops = [], headline, text = '' }, n) => message([1, `alert ${n}`], [5, message(
    ...(from ? [[1, message([1, from], [2, to])]] : []),
    ...routes.map((route) => [5, message([1, 'GTT'], [2, route])]), ...stops.map((stop) => [5, message([5, stop])]),
    [6, 1], [7, 4], [10, words(headline)], [11, words(text)])])));
};

// --- zip files ---

/** Packs { name: text } into a zip, compressed or not. */
export function zip(files, { packed = true } = {}) {
  const u16 = (n) => [n & 255, n >> 8];
  const u32 = (n) => [...u16(n & 65535), ...u16(n >>> 16)];
  const body = [];
  const contents = [];
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const data = packed ? deflateRawSync(raw) : raw;
    const about = [...u16(20), ...u16(0), ...u16(packed ? 8 : 0), ...u32(0), ...u32(0), ...u32(data.length), ...u32(raw.length), ...u16(name.length)];
    contents.push(...u32(0x02014b50), ...u16(20), ...about, ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(body.length), ...Buffer.from(name));
    body.push(...u32(0x04034b50), ...about, ...u16(0), ...Buffer.from(name));
    for (const byte of data) body.push(byte); // too many to pass at once
  }
  const count = Object.keys(files).length;
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(count), ...u16(count), ...u32(contents.length), ...u32(body.length), ...u16(0)];
  return Uint8Array.from([...body, ...contents, ...end]);
}
