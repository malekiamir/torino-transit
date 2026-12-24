// The live picture: where every vehicle is, how late it runs, and which ones are bunched up.

import { dayStart } from './clock.js';
import { place } from './place.js';

const EARLY = 60; // seconds before the planned time
const LATE = 300;
const STALE = 300; // seconds without a new position before a vehicle is left out
const REMEMBER = 3600; // seconds after a trip's planned end

export function punctuality(delay) {
  if (delay < -EARLY) return 'early';
  return delay > LATE ? 'late' : 'ontime';
}

export class Board {
  /** Trips each vehicle was given, by vehicle. GTT drops late trips from its feed while they are still being driven. */
  #given = new Map();

  constructor(timetable) {
    this.timetable = timetable;
  }

  /** Describes the city at one moment, from both live feeds. */
  look({ at, fixes }, reports) {
    const listed = Map.groupBy(reports, (report) => report.vehicle);
    const vehicles = fixes
      .filter((fix) => this.timetable.routes.has(fix.route) && at - fix.at <= STALE)
      .map((fix) => this.#describe(fix, listed.get(fix.vehicle) ?? []));
    return { at, vehicles, bunches: findBunches(vehicles) };
  }

  /** The trip a vehicle is on: the running one that fits best, or else the first one it is still to start. */
  #find(fix, reports) {
    const given = this.#given.get(fix.vehicle) ?? new Map();
    this.#given.set(fix.vehicle, given);
    for (const { trip: id, day } of reports) {
      const trip = this.timetable.trip(id);
      if (trip && !given.has(id)) given.set(id, { trip, zero: dayStart(day), leg: 0 });
    }
    const listed = new Set(reports.map((report) => report.trip));
    const options = [];
    for (const [id, known] of given) {
      const option = { ...known, listed: listed.has(id), ...place(known.trip, known.zero, fix) };
      const again = !option.listed && option.leg < known.leg - 1; // already on its next round
      if (option.state === 'done' || again || fix.at > known.zero + known.trip.times.at(-1) + REMEMBER) given.delete(id);
      else options.push(option);
      if (option.state === 'running') known.leg = option.leg;
    }
    const running = options.filter((o) => o.state === 'running').sort((a, b) => a.cost - b.cost);
    const toStart = options.filter((o) => o.listed).sort((a, b) => a.zero + a.trip.times[0] - b.zero - b.trip.times[0]);
    return running[0] ?? toStart.find((o) => o.state === 'waiting') ?? toStart[0];
  }

  #describe(fix, reports) {
    const { line, mode } = this.timetable.routes.get(fix.route);
    const vehicle = { id: fix.vehicle.replace(/[A-Z]+$/, ''), route: fix.route, line, mode, lat: fix.lat, lon: fix.lon, fix: fix.at };
    const on = this.#find(fix, reports);
    if (!on) return vehicle;
    const { trip, zero, state, leg } = on;
    const planned = (stop) => zero + trip.times[stop];
    vehicle.to = trip.heading;
    if (state === 'waiting') {
      vehicle.leaves = planned(0);
      const delay = fix.at - vehicle.leaves;
      if (delay > LATE) Object.assign(vehicle, { delay, status: 'late' });
    } else if (state === 'running') {
      const delay = Math.round(on.delay);
      const status = punctuality(delay);
      Object.assign(vehicle, { trip, zero, leg, delay, status, next: trip.stops[leg + 1].name, eta: planned(leg + 1) + delay });
    }
    return vehicle;
  }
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
