// GTT's published timetable. The download is a 29 MB zip that unpacks to 190 MB, but most of it repeats: 89,000 trips
// share about 1,500 stop patterns and 9,000 sets of running times. Stored that way it takes 5 MB.

import { flat } from './place.js';

const MODES = { 0: 'tram', 1: 'metro', 2: 'train', 3: 'bus', 7: 'funicular' };

/** Looks trips up in a stored timetable. */
export class Timetable {
  constructor(stored) {
    this.stored = stored;
    this.version = stored.version;
    this.routes = new Map(stored.routes.map(([id, line, mode, ends]) => [id, { id, line, mode, ends }]));
    this.stops = stored.stops.map(([name, lat, lon], id) => ({ id, name, ...flat({ lat, lon }) }));
    this.patterns = [];
  }

  has(id) {
    return id in this.stored.trips;
  }

  /** A trip with its stops and planned times, in seconds from the start of the service day; null if GTT dropped it. */
  trip(id) {
    const row = this.stored.trips[id];
    if (!row) return null;
    const [route, direction, heading, pattern, times, start] = row;
    this.patterns[pattern] ??= this.stored.patterns[pattern].map((stop) => this.stops[stop]);
    return {
      id,
      route: this.stored.routes[route][0],
      direction,
      heading: this.stored.headings[heading],
      stops: this.patterns[pattern],
      times: this.stored.times[times].map((seconds) => start + seconds),
    };
  }
}

/**
 * Boils GTT's zip down to the form that is stored. It goes through the files bit by bit and keeps little, because iOS ends
 * a page that takes too much memory.
 */
export async function convert(zip, version) {
  const files = listFiles(zip);
  const table = (name, columns, visit) => eachRow(unzip(zip, files, name), columns, visit);

  const routes = [];
  await table('routes.txt', ['route_id', 'route_short_name', 'route_type', 'route_long_name'], (cell) =>
    routes.push([cell(0), cell(1), MODES[cell(2)] ?? 'other', cell(3)]));
  const routeAt = new Map(routes.map(([id], n) => [id, n]));

  const stops = [];
  const stopAt = new Map();
  await table('stops.txt', ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'], (cell) => {
    stopAt.set(cell(0), stops.length);
    stops.push([stopLabel(cell(1)), Number(cell(2)), Number(cell(3))]);
  });

  const headings = new Numbered();
  const trips = {};
  const tripAt = new Map();
  await table('trips.txt', ['trip_id', 'route_id', 'direction_id', 'trip_headsign'], (cell) => {
    tripAt.set(cell(0), tripAt.size);
    trips[cell(0)] = [routeAt.get(cell(1)), Number(cell(2)), headings.number(tidy(cell(3)))];
  });

  // The 2.7 million calls are not grouped by trip, so collect them all first.
  const calls = { trip: new WholeNumbers(), stop: new WholeNumbers(), order: new WholeNumbers(), time: new WholeNumbers() };
  await table('stop_times.txt', ['trip_id', 'stop_id', 'stop_sequence', 'arrival_time'], (cell, number) => {
    const trip = tripAt.get(cell(0));
    const stop = stopAt.get(cell(1));
    const time = number(3);
    if (trip === undefined || stop === undefined || Number.isNaN(time)) return; // of no use
    calls.trip.push(trip);
    calls.stop.push(stop);
    calls.order.push(number(2));
    calls.time.push(time);
  });
  const [tripOf, stopOf, orderOf, timeOf] = Object.values(calls).map((list) => list.all());
  const patterns = new Numbered();
  const times = new Numbered();
  const grouped = groupBy(tripOf, tripAt.size);
  for (const [id, n] of tripAt) {
    const rows = grouped(n).sort((a, b) => orderOf[a] - orderOf[b]);
    if (rows.length < 2) {
      delete trips[id];
      continue;
    }
    const start = timeOf[rows[0]];
    trips[id].push(
      patterns.number(Array.from(rows, (row) => stopOf[row]).join()),
      times.number(Array.from(rows, (row) => timeOf[row] - start).join()),
      start,
    );
  }
  const lists = (numbered) => numbered.values().map((joined) => joined.split(',').map(Number));
  return { version, routes, stops, headings: headings.values(), patterns: lists(patterns), times: lists(times), trips };
}

/** Gives every distinct text a number, in order of appearance. */
class Numbered {
  #numbers = new Map();
  number(value) {
    if (!this.#numbers.has(value)) this.#numbers.set(value, this.#numbers.size);
    return this.#numbers.get(value);
  }
  values() {
    return [...this.#numbers.keys()];
  }
}

/** A growing list of whole numbers that takes 4 bytes for each. In an ordinary list millions of them take several times that. */
class WholeNumbers {
  #kept = new Int32Array(2 ** 16);
  #count = 0;
  push(value) {
    if (this.#count === this.#kept.length) {
      const larger = new Int32Array(2 * this.#count);
      larger.set(this.#kept);
      this.#kept = larger;
    }
    this.#kept[this.#count++] = value;
  }
  all() {
    return this.#kept.subarray(0, this.#count);
  }
}

/** Returns a function giving the positions at which each group number occurs. */
function groupBy(groups, count) {
  const starts = new Uint32Array(count + 1);
  for (const group of groups) starts[group + 1]++;
  for (let n = 0; n < count; n++) starts[n + 1] += starts[n];
  const next = starts.slice();
  const rows = new Uint32Array(groups.length);
  groups.forEach((group, row) => (rows[next[group]++] = row));
  return (group) => rows.subarray(starts[group], starts[group + 1]);
}

// --- zip and csv ---

const PIECE = 2 ** 15; // packed bytes to unpack at a time; they become about 200 KB

/** The zip's table of contents: name -> { start, size } of the packed bytes. */
function listFiles(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('the timetable is not a zip file');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + view.getUint16(at + 28, true)));
    const header = view.getUint32(at + 42, true);
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    files.set(name, { start, size: view.getUint32(at + 20, true), packed: view.getUint16(at + 10, true) === 8 });
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

function unzip(zip, files, name) {
  const file = files.get(name);
  if (!file) throw new Error(`the timetable has no ${name}`);
  let at = file.start;
  const end = file.start + file.size;
  const pieces = new ReadableStream({
    pull(line) {
      if (at >= end) return line.close();
      line.enqueue(zip.subarray(at, Math.min(at + PIECE, end)));
      at += PIECE;
    },
  }, { highWaterMark: 0 }); // unpacks only what is about to be read
  return file.packed ? pieces.pipeThrough(new DecompressionStream('deflate-raw')) : pieces;
}

/**
 * Calls visit(cell, number) for every row. cell(n) is the text in the n-th of the wanted columns. number(n) reads a whole
 * number there without making a text first, or a time as seconds; NaN if there is nothing.
 */
async function eachRow(stream, columns, visit) {
  const decoder = new TextDecoder();
  const from = [];
  const to = [];
  let bytes = new Uint8Array(0);
  let wanted = null;

  /** Finds the cells of the row at `start`. Returns where the next row starts, or -1 if this one is not complete. */
  const scan = (start) => {
    let at = start;
    for (let n = 0; ; n++) {
      if (bytes[at] === 34) {
        from[n] = ++at;
        while (at < bytes.length && (bytes[at] !== 34 || bytes[at + 1] === 34)) at += bytes[at] === 34 ? 2 : 1;
        to[n] = at++;
      } else {
        from[n] = at;
        while (at < bytes.length && bytes[at] !== 44 && bytes[at] !== 10 && bytes[at] !== 13) at++;
        to[n] = at;
      }
      if (at >= bytes.length) return -1;
      if (bytes[at] === 10) { // a carriage return before it only adds an empty cell
        from.length = to.length = n + 1;
        return at + 1;
      }
      at++;
    }
  };
  const cell = (n) => {
    const column = wanted[n];
    const value = decoder.decode(bytes.subarray(from[column], to[column]));
    return value.includes('""') ? value.replaceAll('""', '"') : value;
  };
  const number = (n) => {
    let before = 0; // what came ahead of the last colon
    let value = NaN;
    for (let at = from[wanted[n]]; at < to[wanted[n]]; at++) {
      const digit = bytes[at] - 48;
      if (digit >= 0 && digit <= 9) {
        value = (value || 0) * 10 + digit;
      } else if (bytes[at] === 58) {
        before = (before + value) * 60;
        value = 0;
      }
    }
    return before + value;
  };

  const reader = stream.getReader();
  for (let done = false; !done; ) {
    const piece = await reader.read();
    done = piece.done;
    const more = piece.value ?? Uint8Array.of(10); // the last row may lack its line end
    const joined = new Uint8Array(bytes.length + more.length);
    joined.set(bytes);
    joined.set(more, bytes.length);
    bytes = joined;
    let at = 0;
    for (let next; at < bytes.length && (next = scan(at)) >= 0; at = next) {
      if (wanted) {
        if (from.length > 1) visit(cell, number);
      } else {
        const names = from.map((start, n) => decoder.decode(bytes.subarray(start, to[n])));
        wanted = columns.map((name) => names.indexOf(name));
        if (wanted.includes(-1)) throw new Error(`the timetable has no ${columns[wanted.indexOf(-1)]}`);
      }
    }
    bytes = bytes.subarray(at);
  }
}

// --- names ---

const SMALL_WORDS = new Set(['di', 'del', 'della', 'delle', 'dei', 'degli', 'dell', 'dello', 'd', 'e', 'a', 'al', 'alla', 'da', 'in']);

/** GTT shouts its names; 'PORTA NUOVA, C. VITTORIO EMANUELE II' becomes readable. */
export function tidy(name) {
  const text = name.trim().replace(/\s+/g, ' ');
  return text.replace(/\p{L}+/gu, (word, at) => {
    const small = word.toLowerCase();
    if (/^[IVX]{2,}$/.test(word)) return word;
    if ((at > 0 && SMALL_WORDS.has(small)) || (text[at - 1] === '.' && word.length <= 3)) return small;
    return word[0].toUpperCase() + small.slice(1);
  });
}

/** 'Fermata 10 - RUBIANA' becomes 'Rubiana'. */
export const stopLabel = (name) => tidy(name.replace(/^Fermata \S+ - /, ''));
