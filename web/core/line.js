// What a line looks like on the map: the ways its trips take, and the stops along them.

import { dayNumber, dayOf, kindOfDay } from './clock.js';
import { distance, flat } from './place.js';

const RARE = 0.05; // share of the trips in one direction; ways that fewer take are left out
const AHEAD = 14; // days to look for one on which the line runs
const ONE_NAME = 250; // metres between poles that share a name, which is then written once

/**
 * The ways of a line on a day, or on the next one that it runs: [{ direction, heading, pattern, trips }], with the number of
 * trips that take each. The most used comes first in either direction.
 */
export function waysOf(timetable, line, day) {
  const { stored } = timetable;
  const routes = new Set(stored.routes.flatMap(([, name], n) => (name === line ? [n] : [])));
  const all = Object.values(stored.trips).filter(([route]) => routes.has(route));
  for (let n = 0; n <= AHEAD; n++) {
    const entries = timetable.entriesOn(dayOf(dayNumber(day) + n));
    const trips = all.filter((trip) => entries.has(trip[6]));
    if (!trips.length) continue;
    return [...Map.groupBy(trips, ([, direction]) => direction).values()].flatMap((same) => (
      [...Map.groupBy(same, ([, , , pattern]) => pattern)]
        .filter(([, taking]) => taking.length >= RARE * same.length)
        .map(([pattern, taking]) => ({ direction: taking[0][1], heading: stored.headings[mostCommon(taking.map((trip) => trip[2]))], pattern, trips: taking.length }))
        .sort((a, b) => b.trips - a.trips)
    )).sort((a, b) => a.direction - b.direction);
  }
  return [];
}

/** The kinds of day on which a line has any trip in the next two weeks. */
export function kindsOf(timetable, line, day) {
  const { stored } = timetable;
  const routes = new Set(stored.routes.flatMap(([, name], n) => (name === line ? [n] : [])));
  const entries = new Set(Object.values(stored.trips).filter(([route]) => routes.has(route)).map((trip) => trip[6]));
  const days = Array.from({ length: AHEAD + 1 }, (_, n) => dayOf(dayNumber(day) + n));
  return new Set(days.filter((one) => !entries.isDisjointFrom(timetable.entriesOn(one))).map(kindOfDay));
}

function mostCommon(values) {
  const groups = [...Map.groupBy(values, (value) => value).values()];
  return groups.reduce((most, group) => (group.length > most.length ? group : most))[0];
}

/** The stops along some ways, each once: [{ stop, end, named }]. Ends are those of the most used way in each direction. */
export function stopsOf(timetable, ways) {
  const ends = new Set();
  const directions = new Set();
  const stops = new Set();
  for (const { direction, pattern } of ways) {
    const list = timetable.pattern(pattern);
    if (!directions.has(direction)) for (const stop of [list[0], list.at(-1)]) ends.add(stop);
    directions.add(direction);
    for (const stop of list) stops.add(stop);
  }
  const named = [];
  return [...ends, ...stops.difference(ends)].map((stop) => {
    const again = named.some((other) => other.name === stop.name && distance(other, stop) <= ONE_NAME);
    if (!again) named.push(stop);
    return { stop, end: ends.has(stop), named: !again };
  });
}

/** What the map draws for the ways of a line: { parts: [{ points }], stops } */
export const lineDrawing = (timetable, ways) => (
  { parts: ways.map(({ pattern }) => ({ points: timetable.path(pattern).part() })), stops: stopsOf(timetable, ways) });

/**
 * The same for the trip GTT has given a vehicle, with `passed` on what lies behind it. Null if there is none. `along` tells how
 * many metres of the path that is, if anyone knows better than GTT's latest position.
 */
export function tripDrawing(timetable, { given, leg = -1, ...vehicle }, along = null) {
  if (!given) return null;
  const path = timetable.path(given.pattern);
  const at = leg < 0 ? 0 : along ?? path.near(flat(vehicle), leg).at;
  return {
    parts: [{ points: path.part(0, at), passed: true }, { points: path.part(at) }],
    stops: stopsOf(timetable, [given]).map((one) => ({ ...one, passed: given.stops.lastIndexOf(one.stop) <= leg })),
  };
}
