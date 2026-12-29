// Finds stops: by name, and by how far they are to walk.
//
// GTT gives every pole its own number, and names poles after the nearest street. So 'Porta Nuova' is five poles around the
// station, while the eleven called 'Unione Sovietica' are spread over almost five kilometres of that avenue. People think
// in places, so poles count as one place when they share a name and stand close together.

import { distance } from './place.js';

const CELL = 400; // metres; the squares that make looking around quick
const ONE_PLACE = 250; // metres between poles of the same name
const STRETCH = 1; // seconds to walk a metre as the crow flies: 4.5 km/h along streets that are a quarter longer

export class Stops {
  #cells = new Map();
  #placeOf = new Map(); // stop -> its place

  constructor(timetable) {
    const served = linesAt(timetable);
    for (const stop of timetable.stops) {
      if (!served.has(stop)) continue; // no line stops there
      const cell = cellOf(stop);
      if (!this.#cells.has(cell)) this.#cells.set(cell, []);
      this.#cells.get(cell).push(stop);
    }
    this.places = [];
    for (const [stop, lines] of served) {
      if (this.#placeOf.has(stop)) continue;
      const stops = [stop];
      this.#placeOf.set(stop, null);
      for (const one of stops) { // grows while it runs, so that a chain of poles becomes one place
        for (const { stop: other } of this.near(one, ONE_PLACE)) {
          if (this.#placeOf.has(other) || other.name !== stop.name || other.town !== stop.town) continue;
          this.#placeOf.set(other, null);
          stops.push(other);
        }
      }
      const middle = (what) => stops.reduce((sum, one) => sum + one[what], 0) / stops.length;
      const place = {
        name: stop.name, town: stop.town, about: stops.map((one) => one.about).find((about) => about && about !== stop.name) ?? '',
        stops, x: middle('x'), y: middle('y'), lat: middle('lat'), lon: middle('lon'),
        lines: new Set(stops.flatMap((one) => [...served.get(one)])), words: wordsOf(`${stop.name} ${stop.town}`),
      };
      for (const one of stops) this.#placeOf.set(one, place);
      this.places.push(place);
    }
  }

  /** The stops within so many metres of a point, nearest first: [{ stop, walk }], with the walk in seconds. */
  near(point, metres) {
    const found = [];
    const reach = Math.ceil(metres / CELL);
    const [column, row] = [Math.floor(point.x / CELL), Math.floor(point.y / CELL)];
    for (let i = column - reach; i <= column + reach; i++) {
      for (let j = row - reach; j <= row + reach; j++) {
        for (const stop of this.#cells.get(`${i} ${j}`) ?? []) {
          const away = distance(point, stop);
          if (away <= metres) found.push({ stop, walk: Math.round(away * STRETCH) });
        }
      }
    }
    return found.sort((a, b) => a.walk - b.walk);
  }

  placeOf(stop) {
    return this.#placeOf.get(stop);
  }

  /** The place that has most of these stop numbers, to find one again in a later timetable. */
  withCodes(codes) {
    const wanted = new Set(codes);
    const score = (place) => place.stops.filter((stop) => wanted.has(stop.code)).length;
    return this.places.reduce((best, place) => (score(place) > score(best ?? { stops: [] }) ? place : best), null);
  }

  /** Places by the beginnings of their words, in any order, or by the number on the sign. The busiest come first. */
  search(text, most = 30) {
    const words = wordsOf(text);
    if (!words.length) return [];
    const number = words.length === 1 && /^\d+$/.test(words[0]) ? words[0] : null;
    const hits = this.places.filter((place) => words.every((word) => place.words.some((own) => own.startsWith(word)))
      || (number && place.stops.some((stop) => String(stop.code) === number)));
    const rank = (place) => (place.words[0].startsWith(words[0]) ? 0 : 1);
    return hits.sort((a, b) => rank(a) - rank(b) || b.lines.size - a.lines.size || a.name.localeCompare(b.name, 'it')).slice(0, most);
  }
}

const cellOf = ({ x, y }) => `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`;

/** 'Città di Asti' and 'citta' find each other. */
const wordsOf = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\d]+/gu) ?? [];

/** Which lines serve each stop, whatever the day. */
function linesAt({ stored, stops }) {
  const linesOf = new Map(); // pattern -> lines
  for (const [route, , , pattern] of Object.values(stored.trips)) {
    if (!linesOf.has(pattern)) linesOf.set(pattern, new Set());
    linesOf.get(pattern).add(stored.routes[route][1]);
  }
  const served = new Map();
  for (const [pattern, lines] of linesOf) {
    for (const n of stored.patterns[pattern]) {
      if (!served.has(stops[n])) served.set(stops[n], new Set());
      for (const line of lines) served.get(stops[n]).add(line);
    }
  }
  return served;
}
