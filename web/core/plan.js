// The planned trips of one day, arranged so that ways through the city can be found quickly.

import { dayNumber, dayOf, dayStart, kindOfDay, kindOfTraffic } from './clock.js';

const NIGHT_ENDS = 4 * 3600; // the app's day ends at four

/**
 * All trips of a line that serve the same stops in the same order: a course. Its trips are sorted by departure. The time of
 * trip t at stop n is t.start + t.times[n], in seconds from the start of the service day.
 */
export class DayPlan {
  courses = [];
  #calls = new Map(); // stop -> [{ course, n }]

  /** Trips of the next day belong to the night as well if they start before `until`, in seconds from that midnight. */
  constructor(timetable, day, until = NIGHT_ENDS) {
    this.day = day;
    this.kind = kindOfTraffic(day);
    const { stored } = timetable;
    // M1S is the bus that follows the metro's last train.
    const underground = new Set(stored.routes.flatMap(([, line, mode], n) => (mode === 'metro' || line === 'M1S' ? [n] : [])));
    const today = timetable.entriesOn(day);
    this.metroDay = metroDay(timetable, day); // the day itself, unless GTT forgot the metro on it
    const metro = this.metroDay && timetable.entriesOn(this.metroDay);
    const next = dayOf(dayNumber(day) + 1);
    const tomorrow = timetable.entriesOn(next);
    const untilNext = dayStart(next) - dayStart(day); // a day, but an hour more or less when the clocks change
    const courses = new Map();
    const add = (id, [route, direction, heading, pattern, times], start) => {
      const key = `${route} ${direction} ${pattern}`;
      if (!courses.has(key)) {
        const { id: routeId, line, mode, suburban } = timetable.routes.get(stored.routes[route][0]);
        courses.set(key, { route: routeId, line, mode, suburban, direction, stops: timetable.pattern(pattern), trips: [] });
      }
      courses.get(key).trips.push({ id, heading: stored.headings[heading], start, times: stored.times[times] });
    };
    for (const [id, trip] of Object.entries(stored.trips)) {
      const [route, , , , , start, entry] = trip;
      if ((underground.has(route) ? metro : today)?.has(entry)) add(id, trip, start);
      // GTT counts the last buses of the night, at half past three, to the day after.
      if (start < until && !underground.has(route) && tomorrow.has(entry)) add(id, trip, start + untilNext);
    }
    for (const course of courses.values()) {
      course.trips.sort((a, b) => a.start - b.start);
      this.courses.push(course);
      course.stops.forEach((stop, n) => {
        if (!this.#calls.has(stop)) this.#calls.set(stop, []);
        this.#calls.get(stop).push({ course, n });
      });
    }
  }

  /** Where in which courses a stop comes: [{ course, n }] */
  calls(stop) {
    return this.#calls.get(stop) ?? [];
  }
}

/**
 * GTT's timetable of 24 December 2026 had no metro from Tuesday to Thursday once the holidays were over, though it runs every
 * day. Ways that ignore it would be useless, so the nearest day of the same kind that has one takes its place. A Friday is the
 * last choice for other days, because then the metro runs until one and not until half past nine.
 */
function metroDay(timetable, day) {
  const { routes, trips, calendar } = timetable.stored;
  const entries = new Set(Object.values(trips).flatMap(([route, , , , , , entry]) => (routes[route][2] === 'metro' ? [entry] : [])));
  const runs = (date) => [...timetable.entriesOn(date)].some((entry) => entries.has(entry));
  if (runs(day)) return day;
  const isFriday = (date) => dayNumber(date) % 7 === 1; // 1970 began on a Thursday
  const unlike = (date) => (isFriday(date) === isFriday(day) ? 0 : 1000) + Math.abs(dayNumber(date) - dayNumber(day));
  const days = Array.from(calendar[0], (_, n) => dayOf(timetable.from + n)).filter((date) => kindOfDay(date) === kindOfDay(day) && runs(date));
  return days.sort((a, b) => unlike(a) - unlike(b))[0] ?? null;
}

/** The first trip of a course that leaves its n-th stop at this time or later; its place in the list. */
export function firstFrom(course, n, time) {
  let [low, high] = [0, course.trips.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    const trip = course.trips[middle];
    if (trip.start + trip.times[n] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}
