// Finds ways from one place to another with at most one change, straight from the timetable. How likely they are to work out
// is worked out in advice.js.

import { firstFrom } from './plan.js';

const CHANGE_WALK = 300; // metres between two stops at a change
const LONGEST_WAIT = 2400; // seconds at a change

/**
 * `from` and `to` are stops with the walk to them: [{ stop, walk }]. Looks at first rides that leave between `after` and
 * `before`, in seconds from the start of the day. Gives [{ rides: [{ course, trip, on, off }], walks: [first, between, last] }],
 * where on and off are places in the course's list of stops, and `between` is only there when there is a change.
 * GTT's suburban lines need another ticket, so they only come in when the city's own lines do not get there.
 */
export function findWays(plan, stops, from, to, times) {
  const inTown = search(plan, stops, from, to, times, (course) => !course.suburban);
  return inTown.length ? inTown : search(plan, stops, from, to, times, () => true);
}

function search(plan, stops, from, to, { after, before }, allowed) {
  const goals = reaching(plan, to, allowed);
  const onward = new Map(); // stop -> where one can board a ride to the destination
  for (const [course, ends] of goals) {
    const last = Math.max(...ends.map((end) => end.n));
    course.stops.forEach((stop, n) => {
      if (n >= last) return;
      if (!onward.has(stop)) onward.set(stop, []);
      onward.get(stop).push({ course, n });
    });
  }
  const ways = [];
  for (const [course, starts] of reaching(plan, from, allowed)) {
    const changes = changesOf(course, onward, stops);
    const last = Math.max(...starts.map((start) => start.n)); // a trip that has left the nearest stop may still be caught further on
    for (let t = firstFrom(course, last, after); t < course.trips.length; t++) {
      const trip = course.trips[t];
      const open = starts.filter(({ n, walk }) => trip.start + trip.times[n] - walk >= after && trip.start + trip.times[n] <= before);
      if (open.length) ways.push(...direct(course, trip, open, goals.get(course) ?? []), ...withChange(course, trip, open, changes, goals));
      else if (trip.start > before) break;
    }
  }
  return ways;
}

/** When to set out, and when one is there, by the timetable. */
export const leaves = ({ rides: [{ trip, on }], walks }) => trip.start + trip.times[on] - walks[0];
export const arrives = ({ rides, walks }) => rides.at(-1).trip.start + rides.at(-1).trip.times[rides.at(-1).off] + walks.at(-1);

/** The courses that serve some of these stops, and where: course -> [{ n, walk }] */
function reaching(plan, places, allowed) {
  const found = new Map();
  for (const { stop, walk } of places) {
    for (const { course, n } of plan.calls(stop)) {
      if (!allowed(course)) continue;
      if (!found.has(course)) found.set(course, []);
      found.get(course).push({ n, walk });
    }
  }
  return found;
}

/** Boards where one can set out last. */
function boarding(trip, starts, before) {
  let best = null;
  for (const start of starts) {
    if (start.n < before && !(best && trip.times[best.n] - best.walk >= trip.times[start.n] - start.walk)) best = start;
  }
  return best;
}

/** Gets off where one is there first. */
function leaving(trip, ends, after) {
  let best = null;
  for (const end of ends) {
    if (end.n > after && !(best && trip.times[best.n] + best.walk <= trip.times[end.n] + end.walk)) best = end;
  }
  return best;
}

function direct(course, trip, starts, ends) {
  const end = leaving(trip, ends, Math.min(...starts.map((start) => start.n)));
  const start = end && boarding(trip, starts, end.n);
  return start ? [{ rides: [{ course, trip, on: start.n, off: end.n }], walks: [start.walk, end.walk] }] : [];
}

/** Where one can change from a course to one that goes to the destination: [{ off, walk, course, on }] */
function changesOf(course, onward, stops) {
  const found = [];
  course.stops.forEach((stop, off) => {
    for (const { stop: other, walk } of stops.near(stop, CHANGE_WALK)) {
      for (const next of onward.get(other) ?? []) {
        if (next.course.route !== course.route) found.push({ off, walk, course: next.course, on: next.n });
      }
    }
  });
  return found;
}

/** The best way for every line one can change to: there first, and then with the most time for the change. */
function withChange(course, trip, starts, changes, goals) {
  const best = new Map();
  const first = Math.min(...starts.map((start) => start.n));
  for (const change of changes) {
    if (change.off <= first) continue;
    const ready = trip.start + trip.times[change.off] + change.walk;
    const next = change.course.trips[firstFrom(change.course, change.on, ready)];
    const end = next && leaving(next, goals.get(change.course), change.on);
    if (!end) continue;
    const there = next.start + next.times[end.n] + end.walk;
    const spare = next.start + next.times[change.on] - ready;
    if (spare > LONGEST_WAIT) continue;
    const line = `${change.course.route} ${change.course.direction}`;
    const rival = best.get(line);
    if (rival && (rival.there < there || (rival.there === there && rival.spare >= spare))) continue;
    const start = boarding(trip, starts, change.off);
    best.set(line, { there, spare, start, change, next, end });
  }
  return [...best.values()].map(({ start, change, next, end }) => ({
    rides: [{ course, trip, on: start.n, off: change.off }, { course: change.course, trip: next, on: change.on, off: end.n }],
    walks: [start.walk, change.walk, end.walk],
  }));
}
