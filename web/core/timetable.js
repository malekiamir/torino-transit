// GTT's published timetable. The download is a 29 MB zip that unpacks to 190 MB, but most of it repeats: 89,000 trips
// share about 1,500 stop patterns and 9,000 sets of running times. Stored that way it takes 6 MB, and the paths along the
// streets less than one more.

import { dayNumber, dayOf } from './clock.js';
import { pack, Path, STEPS, unpack } from './path.js';
import { flat } from './place.js';

const FORM = 2; // of what is stored; goes up when the app needs to keep more, so that phones fetch the timetable again
const PLANNED = 0.1; // share of the busiest day's trips; Christmas Day has 26%, and the days after the timetable's end 2%
const MODES = { 0: 'tram', 1: 'metro', 2: 'train', 3: 'bus', 7: 'funicular' };

/** Looks trips up in a stored timetable. */
export class Timetable {
  constructor(stored) {
    if (stored.form !== FORM) throw new Error('this timetable was stored by another version of the app');
    this.stored = stored;
    this.version = stored.version;
    this.routes = new Map(stored.routes.map(([id, line, mode, ends]) => [id, { id, line, mode, ends, suburban: id.endsWith('E') }]));
    this.stops = stored.stops.map(([name, lat, lon, code, town, about], id) => (
      { id, name, about, code, town: stored.towns[town], lat, lon, ...flat({ lat, lon }) }));
    this.patterns = [];
    this.paths = [];
    this.from = dayNumber(stored.from);
  }

  has(id) {
    return id in this.stored.trips;
  }

  /** A trip with its stops and planned times, in seconds from the start of the service day; null if GTT dropped it. */
  trip(id) {
    const row = this.stored.trips[id];
    if (!row) return null;
    const [route, direction, heading, pattern, times, start] = row;
    return {
      id,
      route: this.stored.routes[route][0],
      direction,
      heading: this.stored.headings[heading],
      pattern,
      stops: this.pattern(pattern),
      times: this.stored.times[times].map((seconds) => start + seconds),
    };
  }

  /** The stops of the n-th pattern, in order. */
  pattern(n) {
    return (this.patterns[n] ??= this.stored.patterns[n].map((stop) => this.stops[stop]));
  }

  /** The way along the streets that goes with the n-th pattern: straight from stop to stop if GTT did not draw one. */
  path(n) {
    return (this.paths[n] ??= new Path(this.stored.paths[n] ? unpack(this.stored.paths[n]) : this.pattern(n), this.pattern(n)));
  }

  /** The numbers of the calendar's entries that include a day such as '2026-12-24'. Trips refer to them. */
  entriesOn(day) {
    const n = dayNumber(day) - this.from;
    return new Set(this.stored.calendar.flatMap((days, entry) => (days[n] === '1' ? [entry] : [])));
  }

  /** Whether GTT has planned the city's lines for a day. A handful of trips have dates long after its timetable ends. */
  covers(day) {
    this.busy ??= this.#tripsADay();
    return this.busy[dayNumber(day) - this.from] >= PLANNED * Math.max(...this.busy);
  }

  /** How many trips the city's lines make on every day of the calendar. */
  #tripsADay() {
    const { calendar, routes, trips } = this.stored;
    const inCity = routes.map(([id, , mode]) => mode !== 'metro' && !this.routes.get(id).suburban);
    const each = calendar.map(() => 0);
    for (const [route, , , , , , entry] of Object.values(trips)) if (inCity[route]) each[entry]++;
    return Array.from(calendar[0], (_, n) => each.reduce((sum, count, entry) => (calendar[entry][n] === '1' ? sum + count : sum), 0));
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

  const towns = new Numbered();
  const stops = [];
  const stopAt = new Map();
  await table('stops.txt', ['stop_id', 'stop_name', 'stop_lat', 'stop_lon', 'stop_code', 'stop_desc'], (cell) => {
    stopAt.set(cell(0), stops.length);
    const code = cell(4); // the number on the sign, which stays the same from one timetable to the next
    const place = [Number(cell(2)), Number(cell(3)), /^[1-9]\d*$/.test(code) ? Number(code) : code, towns.number('')];
    stops.push([stopLabel(cell(1)), ...place, tidy(cell(5))]);
  });
  if (files.has('stop_attributes.txt')) {
    await table('stop_attributes.txt', ['stop_id', 'stop_city'], (cell) => {
      if (stopAt.has(cell(0))) stops[stopAt.get(cell(0))][4] = towns.number(cell(1).trim());
    });
  }

  const { from, calendar, entryOf } = await readCalendar(files, table);
  const headings = new Numbered();
  const trips = {};
  const entries = [];
  const tripAt = new Map();
  const shapeOf = [];
  const nowhere = new Set(); // trips to 'NULL, NULL', which two lines have
  await table('trips.txt', ['trip_id', 'route_id', 'direction_id', 'trip_headsign', 'service_id', 'shape_id?'], (cell) => {
    tripAt.set(cell(0), tripAt.size);
    trips[cell(0)] = [routeAt.get(cell(1)), Number(cell(2)), headings.number(tidy(cell(3)))];
    entries.push(entryOf(cell(4)));
    shapeOf.push(cell(5));
    if (/^(null|\s*$)/i.test(cell(3))) nowhere.add(cell(0));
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
  const shapes = []; // of each pattern, the first that one of its trips has: only 36 of them have another
  const grouped = groupBy(tripOf, tripAt.size);
  for (const [id, n] of tripAt) {
    const rows = grouped(n).sort((a, b) => orderOf[a] - orderOf[b]);
    if (rows.length < 2) {
      delete trips[id];
      continue;
    }
    if (nowhere.has(id)) trips[id][2] = headings.number(stops[stopOf[rows.at(-1)]][0]);
    const start = timeOf[rows[0]];
    trips[id].push(
      patterns.number(Array.from(rows, (row) => stopOf[row]).join()),
      times.number(Array.from(rows, (row) => timeOf[row] - start).join()),
      start,
      entries[n],
    );
    shapes[trips[id][3]] ??= shapeOf[n];
  }
  const drawn = files.has('shapes.txt') ? await readShapes(table) : new Map();
  const lists = (numbered) => numbered.values().map((joined) => joined.split(',').map(Number));
  return {
    form: FORM, version, routes, stops, towns: towns.values(), headings: headings.values(), patterns: lists(patterns),
    paths: shapes.map((shape) => drawn.get(shape) ?? ''), times: lists(times), from, calendar, trips,
  };
}

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * The days on which trips run. `calendar` has a text for every distinct set of days, with a 1 or 0 for each day since `from`.
 * entryOf(service) tells which of them belongs to one of GTT's services.
 */
async function readCalendar(files, table) {
  const services = new Map(); // id -> the numbers of its days
  const daysOf = (service) => services.get(service) ?? services.set(service, new Set()).get(service);
  if (files.has('calendar.txt')) {
    await table('calendar.txt', ['service_id', 'start_date', 'end_date', ...WEEK], (cell) => {
      const days = daysOf(cell(0));
      const last = dayNumber(cell(2));
      for (let day = dayNumber(cell(1)); day <= last; day++) if (cell(3 + ((day + 4) % 7)) === '1') days.add(day); // 1970 began on a Thursday
    });
  }
  if (files.has('calendar_dates.txt')) {
    await table('calendar_dates.txt', ['service_id', 'date', 'exception_type'], (cell) => {
      if (cell(2) === '1') daysOf(cell(0)).add(dayNumber(cell(1)));
      else daysOf(cell(0)).delete(dayNumber(cell(1)));
    });
  }
  let [first, last] = [Infinity, -Infinity];
  for (const days of services.values()) for (const day of days) [first, last] = [Math.min(first, day), Math.max(last, day)];
  if (first === Infinity) throw new Error('the timetable has no calendar');
  const calendar = new Numbered();
  const write = (days) => Array.from({ length: last - first + 1 }, (_, n) => (days.has(first + n) ? 1 : 0)).join('');
  const entries = new Map([...services].map(([service, days]) => [service, calendar.number(write(days))]));
  const never = calendar.number(write(new Set()));
  return { from: dayOf(first), calendar: calendar.values(), entryOf: (service) => entries.get(service) ?? never };
}

/** GTT's paths, packed: id -> text. */
async function readShapes(table) {
  const shapeAt = new Numbered();
  const points = { shape: new WholeNumbers(), order: new WholeNumbers(), north: new WholeNumbers(), east: new WholeNumbers() };
  await table('shapes.txt', ['shape_id', 'shape_pt_sequence', 'shape_pt_lat', 'shape_pt_lon'], (cell, number) => {
    points.shape.push(shapeAt.number(cell(0)));
    points.order.push(number(1));
    points.north.push(Math.round(cell(2) * STEPS));
    points.east.push(Math.round(cell(3) * STEPS));
  });
  const [shapeOf, orderOf, northOf, eastOf] = Object.values(points).map((list) => list.all());
  const ids = shapeAt.values();
  const grouped = groupBy(shapeOf, ids.length);
  return new Map(ids.map((id, n) => {
    const rows = [...grouped(n)].sort((a, b) => orderOf[a] - orderOf[b]);
    return [id, rows.length < 2 ? '' : pack(rows.map((row) => [northOf[row], eastOf[row]]))];
  }));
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
 * number there without making a text first, or a time as seconds; NaN if there is nothing. Columns with a question mark may
 * be missing, and are empty then.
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
    if (column < 0) return '';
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
        wanted = columns.map((name) => names.indexOf(name.replace('?', '')));
        const missing = columns.find((name, n) => wanted[n] < 0 && !name.endsWith('?'));
        if (missing) throw new Error(`the timetable has no ${missing}`);
      }
    }
    bytes = bytes.subarray(at);
  }
}

// --- names ---

const SMALL_WORDS = new Set(['di', 'del', 'della', 'delle', 'dei', 'degli', 'dell', 'dello', 'd', 'e', 'a', 'al', 'alla', 'da', 'in']);

/** GTT shouts its names; 'PORTA NUOVA, C. VITTORIO EMANUELE II' becomes readable, and 'CITTA' GIARDINO' gets its accent. */
export function tidy(name) {
  const text = name.trim().replace(/\s+/g, ' ');
  const readable = text.replace(/\p{L}+/gu, (word, at) => {
    const small = word.toLowerCase();
    if (/^[IVX]{2,}$/.test(word)) return word;
    if ((at > 0 && SMALL_WORDS.has(small)) || (text[at - 1] === '.' && word.length <= 3)) return small;
    return word[0].toUpperCase() + small.slice(1);
  });
  return readable.replace(/(?<=\p{L}{2})[aeiou]'(?!\p{L})/gu, ([vowel]) => `${vowel}\u0300`.normalize('NFC')); // but not "Ca'"
}

/** 'Fermata 10 - RUBIANA' becomes 'Rubiana'. */
export const stopLabel = (name) => tidy(name.replace(/^Fermata \S+ - /, ''));

/**
 * 'Porta Susa, Corso Bolzano' is long for a list. GTT also puts what kind of trip it is before the place: 'Limitato, Piazza
 * Zara' ends early, at Piazza Zara.
 */
export const shortHeading = (heading) =>
  heading.match(/^(?:(?:limitato|diretto|navetta|prolun?gato|scolastico|circolare|linea|\d+|\w+ express)\b[^,]*, )?(?:destinazione; )?([^,]+)/i)?.[1] ?? heading;
