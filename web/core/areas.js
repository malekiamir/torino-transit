// Neighbourhoods of Turin and towns around it, by how long it takes from there to a place.

import { NEIGHBOURHOODS } from './neighbourhoods.js';
import { flat } from './place.js';
import { timesTo } from './reach.js';

const BORDER = 100; // metres; lines run along the avenues between neighbourhoods, so a stop there serves both sides
const CITY = 'Torino';
const ENOUGH = 15; // stops for a town to be more than the end of a line
const HALF_HOUR = 1800;

/** Every area with its stops: [{ name, inTown, stops }] */
export function areasOf(stops, neighbourhoods = NEIGHBOURHOODS) {
  const all = stops.places.flatMap((place) => place.stops);
  const areas = neighbourhoods.map(({ name, outline }) => {
    const corners = outline.map(([lat, lon]) => flat({ lat, lon }));
    return { name, inTown: true, stops: all.filter((stop) => away(stop, corners) <= BORDER) };
  });
  const towns = Map.groupBy(all.filter((stop) => stop.town && stop.town !== CITY), (stop) => stop.town);
  return [...areas, ...[...towns].map(([name, list]) => ({ name, inTown: false, stops: list }))];
}

/**
 * The areas by how long it usually takes from there to `place`, wait included, to be there around `time`:
 * [{ name, inTown, seconds, stop }], nearest first. An area is as far as the stop in the middle of its list. Towns that the
 * city's own lines hardly serve are left out.
 */
export function rank(areas, plan, stops, place, time, expect) {
  const moments = Array.from({ length: 12 }, (_, n) => time - HALF_HOUR + n * 300); // so that no single timetable decides
  const times = timesTo(plan, stops, place, moments, expect);
  const served = new Set(plan.courses.filter((course) => !course.suburban).flatMap((course) => course.stops));
  const ranked = areas.flatMap(({ name, inTown, stops: own }) => {
    const all = own.filter((stop) => served.has(stop)).map((stop) => ({ stop, seconds: times.get(stop) ?? Infinity })).sort((a, b) => a.seconds - b.seconds);
    if (!all.length || (!inTown && all.length < ENOUGH)) return [];
    return [{ name, inTown, ...all[all.length >> 1] }];
  });
  return ranked.sort((a, b) => a.seconds - b.seconds || a.name.localeCompare(b.name, 'it'));
}

/** Metres from a point to an area; 0 inside. */
function away(point, corners) {
  let inside = false;
  let nearest = Infinity;
  corners.forEach((to, n) => {
    const from = corners.at(n - 1);
    if (from.y > point.y !== to.y > point.y && point.x < ((to.x - from.x) * (point.y - from.y)) / (to.y - from.y) + from.x) inside = !inside;
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const share = Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(point.x - from.x - share * dx, point.y - from.y - share * dy));
  });
  return inside ? 0 : nearest;
}
