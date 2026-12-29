// Where vehicles ran early or late, by area. A single stop is seen too seldom to say anything, so the city is divided into
// hexagons of about 450 metres, or twice as wide as long as most of those are seen too seldom as well.

import { punctuality } from './board.js';
import { round } from './place.js';

const SIDES = [260, 520]; // metres
const MOST = 0.8; // of all sightings have to lie in areas with enough of them
const wide = (side) => Math.sqrt(3) * side; // from one hexagon to the next in a row
const high = (side) => 1.5 * side; // and from row to row

/** The areas with at least `enough` sightings, as small as the record allows. */
export function areasSeen(days, timetable, routes, enough) {
  const seen = (cells) => cells.reduce((sum, cell) => sum + cell.seen, 0);
  for (const side of SIDES) {
    const cells = heat(days, timetable, routes, side);
    const good = cells.filter((cell) => cell.seen >= enough);
    if (side === SIDES.at(-1) || seen(good) >= MOST * seen(cells)) return good;
  }
}

/**
 * Shares by hexagon: [{ id, name, seen, early, late, corners: [[lon, lat], ...] }], named after the stop where most was seen.
 * `routes` limits them to a line.
 */
export function heat(days, timetable, routes, side = SIDES[0]) {
  const stops = new Map(timetable.stops.map((stop) => [stop.code, stop]));
  const cells = new Map();
  for (const { lines } of days) {
    for (const [line, sightings] of Object.entries(lines)) {
      if (routes && !routes.has(line.split(' ')[0])) continue;
      for (let n = 0; n < sightings.length; n += 4) {
        const stop = stops.get(sightings[n + 2]);
        if (!stop) continue; // GTT has given it up since
        const [column, row] = hexagon(stop, side);
        const key = `${column} ${row}`;
        if (!cells.has(key)) cells.set(key, { id: key, seen: 0, early: 0, late: 0, corners: corners(column, row, side), names: new Map() });
        const cell = cells.get(key);
        cell.seen++;
        cell.names.set(stop.name, (cell.names.get(stop.name) ?? 0) + 1);
        const status = punctuality(sightings[n + 3]);
        if (status !== 'ontime') cell[status]++;
      }
    }
  }
  return [...cells.values()].map(({ names, ...cell }) => ({
    ...cell, name: [...names].reduce((most, one) => (one[1] > most[1] ? one : most))[0], early: cell.early / cell.seen, late: cell.late / cell.seen,
  }));
}

/** The hexagon a point lies in. Its middle is the nearest one of all, and only two rows come into question. */
function hexagon({ x, y }, side) {
  const below = Math.floor(y / high(side));
  let best = null;
  for (const row of [below, below + 1]) {
    const column = Math.round(x / wide(side) - (row & 1) / 2);
    const middle = middleOf(column, row, side);
    const away = Math.hypot(x - middle.x, y - middle.y);
    if (!best || away < best.away) best = { away, at: [column, row] };
  }
  return best.at;
}

const middleOf = (column, row, side) => ({ x: (column + (row & 1) / 2) * wide(side), y: row * high(side) });

function corners(column, row, side) {
  const { x, y } = middleOf(column, row, side);
  return Array.from({ length: 7 }, (_, n) => {
    const angle = ((n % 6) * Math.PI) / 3;
    const { lat, lon } = round({ x: x + side * Math.sin(angle), y: y + side * Math.cos(angle) });
    return [Number(lon.toFixed(5)), Number(lat.toFixed(5))];
  });
}
