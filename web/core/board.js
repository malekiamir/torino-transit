// The live picture: where every vehicle is, how late it runs, and which ones are bunched up.

import { dayStart } from './clock.js';
import { AT_TERMINUS, direction, distance, flat, place } from './place.js';

const EARLY = 60; // seconds before the planned time
const LATE = 300;
const STALE = 300; // seconds without a new position before a vehicle is left out
const REMEMBER = 3600; // seconds after a trip's planned end
const TURNED = 180; // seconds; a vehicle this late that heads the other way is on its way back
const OVERDUE = 300; // seconds after a trip should have ended, going by the delay it had when last seen
const ON_PATH = 60; // metres from the path that a trip takes along the streets; 99% of vehicles are nearer
const MOVED = 25; // metres; less may only be the GPS wavering
const ALONG = 60; // degrees at most between the way a vehicle moves and its path, to be sure that it follows it
const AGAINST = 120; // the same at least, to be sure that it goes the other way
const RECENT = 120; // seconds between two looks that still tell how a vehicle moved
const BEFORE = [720, 2400]; // seconds since a look that knew the trips which are now ending

export function punctuality(delay) {
  if (delay < -EARLY) return 'early';
  return delay > LATE ? 'late' : 'ontime';
}

export class Board {
  /** Trips each vehicle was given, by vehicle. GTT drops late trips from its feed while they are still being driven. */
  #given = new Map();
  /** How each vehicle last moved: { spot, course, seen }. */
  #moves = new Map();
  #looks = []; // when the latest ones were
  #picture = null; // what the latest one showed

  constructor(timetable) {
    this.timetable = timetable;
  }

  /**
   * Describes the city at one moment, from both live feeds: { at, vehicles, bunches, knowsEnds }. GTT drops a trip from its feed
   * a minute before its planned end, however late it is. So near the ends of the lines, late vehicles are only known when there
   * was a look some time before, and `knowsEnds` tells whether there was.
   */
  look({ at, fixes }, reports) {
    const listed = Map.groupBy(reports, (report) => report.vehicle);
    const vehicles = fixes
      .filter((fix) => this.timetable.routes.has(fix.route) && at - fix.at <= STALE)
      .map((fix) => this.#describe(fix, listed.get(fix.vehicle) ?? []));
    const knowsEnds = this.#looks.some((then) => at - then >= BEFORE[0] && at - then <= BEFORE[1]);
    this.#looks = [...this.#looks.filter((then) => at - then < BEFORE[1]), at];
    this.#picture = { at, vehicles, bunches: findBunches(vehicles), knowsEnds };
    return this.#picture;
  }

  /**
   * The latest picture with the vehicles where they are by now, from the positions alone. Which trips they are on, and how late,
   * waits for the next look. Null if there was no look yet.
   */
  follow({ at, fixes }) {
    if (!this.#picture) return null;
    const latest = new Map(fixes.map((fix) => [idOf(fix), fix]));
    const vehicles = this.#picture.vehicles.map((v) => {
      const fix = latest.get(v.id);
      return fix?.at > v.fix ? this.#moved(v, fix) : v;
    });
    this.#picture = { ...this.#picture, at: Math.max(at, this.#picture.at), vehicles };
    return this.#picture;
  }

  /** The trip a vehicle is on: the running one that fits best, or else the first one it is still to start. `way` is how it moves. */
  #find(fix, reports, way) {
    const given = this.#given.get(fix.vehicle) ?? new Map();
    this.#given.set(fix.vehicle, given);
    for (const { trip: id, day } of reports) {
      const trip = this.timetable.trip(id);
      if (trip && !given.has(id)) given.set(id, { trip, zero: dayStart(day), leg: 0, delay: 0 });
    }
    const listed = new Set(reports.map((report) => report.trip));
    const options = [];
    for (const [id, known] of given) {
      const option = { ...known, listed: listed.has(id), ...place(known.trip, known.zero, fix) };
      if (option.state === 'running' && this.#isReturning(known, option.leg, fix, way)) option.state = fix.at < known.zero + known.trip.times[0] ? 'waiting' : 'unknown';
      const again = !option.listed && option.leg < known.leg - 1; // already on its next round
      const pastEnd = fix.at - known.zero - known.trip.times.at(-1);
      if (option.state === 'done' || again || pastEnd > REMEMBER) {
        given.delete(id);
      } else if (isOver(option, known, pastEnd)) {
        known.leg = option.leg;
      } else {
        options.push(option);
        if (option.state === 'running') Object.assign(known, { leg: option.leg, delay: option.delay });
      }
    }
    const running = options.filter((o) => o.state === 'running').sort((a, b) => a.cost - b.cost);
    const toStart = options.filter((o) => o.listed).sort((a, b) => a.zero + a.trip.times[0] - b.zero - b.trip.times[0]);
    return running[0] ?? toStart.find((o) => o.state === 'waiting') ?? toStart[0];
  }

  /**
   * Whether a vehicle still has to come back from the trip before, along the same streets. GTT drops a late trip before it ends,
   * and then lists only the next one. That is not the case any more once the vehicle was seen to go along the path of this one.
   */
  #isReturning(known, leg, fix, way) {
    if (known.begun || way === undefined) return false;
    const path = this.timetable.path(known.trip.pattern);
    const { off, at } = path.near(flat(fix), leg);
    if (off > ON_PATH) return false;
    const turned = Math.abs(((way - path.course(at) + 540) % 360) - 180);
    known.begun = turned <= ALONG;
    return turned >= AGAINST;
  }

  #describe(fix, reports) {
    const way = this.#wayOf(fix);
    const on = this.#find(fix, reports, way);
    const { id: route, line, mode } = this.timetable.routes.get(on?.trip.route ?? fix.route); // GTT gives line 72/ as line 72
    const vehicle = { id: idOf(fix), route, line, mode, ...this.#spot(fix, on, way) };
    if (!on) return vehicle;
    const { trip, zero, state } = on;
    Object.assign(vehicle, { to: trip.heading, given: trip, zero });
    if (state === 'waiting') {
      vehicle.leaves = zero + trip.times[0];
      const delay = fix.at - vehicle.leaves; // so far
      if (delay > 0) vehicle.delay = delay;
      if (delay > LATE) vehicle.status = 'late';
    } else if (state === 'running') {
      const delay = Math.round(on.delay);
      Object.assign(vehicle, { trip, delay, status: punctuality(delay) }, ahead(trip, zero, on.leg, delay));
    }
    return vehicle;
  }

  /** A vehicle of the latest picture at a newer position. */
  #moved(v, fix) {
    const way = this.#wayOf(fix);
    if (!v.trip) return { ...v, ...this.#spot(fix, v.leaves ? { trip: v.given, state: 'waiting' } : null, way) };
    const { state, leg } = place(v.trip, v.zero, fix);
    const on = { trip: v.trip, state: 'running', leg: state === 'running' ? leg : v.leg };
    return { ...v, ...this.#spot(fix, on, way), ...ahead(v.trip, v.zero, on.leg, v.delay) };
  }

  /** The way a vehicle last moved, in degrees clockwise from north; undefined if nothing tells. */
  #wayOf(fix) {
    const here = flat(fix);
    const before = this.#moves.get(fix.vehicle);
    const move = before && fix.at - before.seen <= RECENT ? { ...before, seen: fix.at } : { spot: here, seen: fix.at };
    if (distance(move.spot, here) >= MOVED) Object.assign(move, { spot: here, course: direction(move.spot, here) });
    this.#moves.set(fix.vehicle, move);
    return move.course;
  }

  /**
   * Where a vehicle is, and which way it goes in degrees clockwise from north; undefined if nothing tells. On recordings, the
   * path of its trip was right more often than the heading GTT sends, and without a trip so was the way it had moved since the
   * last look. For a vehicle on that path also the path itself, and how many metres `along` it.
   */
  #spot(fix, on, way) {
    const here = flat(fix);
    const spot = { lat: fix.lat, lon: fix.lon, fix: fix.at, course: way ?? fix.bearing, path: null, along: null };
    const path = on && this.timetable.path(on.trip.pattern);
    if (on?.state === 'running') {
      const { off, at } = path.near(here, on.leg);
      if (off <= ON_PATH) Object.assign(spot, { course: path.course(at), path, along: at });
    } else if (on?.state === 'waiting' && distance(here, on.trip.stops[0]) <= AT_TERMINUS) {
      spot.course = path.course(path.stops[0]); // the way it will leave
    }
    return spot;
  }
}

const idOf = ({ vehicle }) => vehicle.replace(/[A-Z]+$/, '');

/** What comes next for a vehicle between stop `leg` and the one after it. */
const ahead = (trip, zero, leg, delay) => ({ leg, next: trip.stops[leg + 1].name, eta: zero + trip.times[leg + 1] + delay });

/**
 * Whether a vehicle has finished a trip and only drives along the same streets again. GTT does not always say what it does
 * next, and then it would look very late. On the recordings of 24 December 2026, with a look every 15 minutes, that was behind
 * 24% of all vehicles that seemed over 10 minutes late, and with this rule behind 11%. On 29 December it was 5% and 1%.
 */
function isOver({ state, delay, leg, against, listed }, known, pastEnd) {
  if (state !== 'running') return false;
  // The GPS and the compass waver. So while GTT lists the trip, a single sign is not enough, or late vehicles would lose it.
  const turned = listed ? leg < known.leg - 1 || (leg < known.leg && against) : leg < known.leg || against;
  return (delay > TURNED && turned) || (!listed && pastEnd > Math.max(0, known.delay) + OVERDUE);
}

/**
 * Pairs on one line where the second follows much closer behind the first than planned. How far apart they passed the
 * follower's last stop follows from the timetable and how late each of them runs.
 */
export function findBunches(vehicles) {
  const lines = Map.groupBy(vehicles.filter((v) => v.trip), (v) => v.route);
  const pairs = new Map();
  for (const line of lines.values()) {
    for (const follower of line) {
      const stop = follower.trip.stops[follower.leg];
      const due = (v, n) => v.zero + v.trip.times[n];
      let closest = null;
      for (const leader of line) {
        const n = leader.trip.stops.lastIndexOf(stop, leader.leg);
        if (leader === follower || n < 0) continue;
        const ahead = due(follower, follower.leg) - due(leader, n);
        const gap = ahead + follower.delay - leader.delay;
        if (gap >= 0 && !(closest?.gap <= gap)) closest = { leader, gap, planned: Math.abs(ahead) };
      }
      if (!closest || !isBunched(closest)) continue;
      const { leader, gap, planned } = closest;
      const key = [follower.id, leader.id].sort().join();
      if (pairs.get(key)?.gap <= gap) continue;
      pairs.set(key, { line: follower.line, mode: follower.mode, to: follower.to, ids: [follower.id, leader.id], gap, planned });
    }
  }
  return [...pairs.values()].sort((a, b) => a.gap - b.gap);
}

/**
 * Under a quarter of the planned gap, and never more than three minutes. Lines planned closer than four minutes apart
 * are left out: they are meant to be close.
 */
export const isBunched = ({ gap, planned }) => planned >= 240 && gap <= Math.min(180, Math.max(60, planned / 4));
