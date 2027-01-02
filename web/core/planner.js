// Answers what the Trips tab asks: which places there are, when to leave, and how far the city is from somewhere.

import { advise, adviseAgain, adviseOn, SURE } from './advice.js';
import { areasOf, rank } from './areas.js';
import { dayStart, kindOfTraffic, serviceDay } from './clock.js';
import { distance, flat } from './place.js';
import { DayPlan, firstFrom } from './plan.js';
import { Stops } from './stops.js';
import { shortHeading } from './timetable.js';
import { at, Usual } from './usual.js';

const TO_STOP = 500; // metres to walk to a stop
const TO_FAR_STOP = 1200; // metres if there is none that near, or no way from there
const ON_FOOT = 1000; // metres that are quicker to walk than to ride
const UNSAID = 90; // seconds; a shorter walk is not on the screen, so what counts then is when to be at the stop
const RECORD_AGE = 60; // seconds before the phone's record is read again, if there is more in it
const OVERDUE = 3600; // seconds after its planned time that a vehicle may still come
const GONE = 30; // seconds after which a departure is over
const SOON = 3600; // seconds; what leaves later counts only if nothing leaves until then
const HASTE = 60; // seconds that one may be late for a departure: people run, and the phone's position can be some metres off
const SMALL_HOURS = 25 * 3600; // who asks from one at night on
const MORNING = 8 * 3600; // needs the next day's trips up to this hour as well

export class Planner {
  #engine;
  #timetable = null;
  #stops = null;
  #areas = null;
  #plans = new Map(); // day -> DayPlan
  #usual = null;
  #read = 0; // when the record was read
  #added = 0; // how many looks had been added to it by then
  days = 0; // on how many the phone saw vehicles run

  constructor(engine) {
    this.#engine = engine;
  }

  /** Gets ready to answer. Quick when nothing has changed since the last time. */
  async prepare(now) {
    this.#allStops();
    const { history } = this.#engine;
    if (!this.#usual || (history.added !== this.#added && now - this.#read > RECORD_AGE)) {
      [this.#read, this.#added] = [now, history.added];
      const days = await history.sightings();
      const today = serviceDay(now);
      this.#usual = new Usual(days, { day: today, kind: kindOfTraffic(today), minute: (now - dayStart(today)) / 60 });
      this.days = days.filter(({ lines }) => Object.keys(lines).length).length;
    }
  }

  /** Forgets everything about an earlier timetable. */
  #renew() {
    if (this.#timetable === this.#engine.timetable) return;
    this.#timetable = this.#engine.timetable;
    this.#stops = null;
    this.#areas = null;
    this.#plans.clear();
  }

  /** All stops of the timetable that counts now. */
  #allStops() {
    this.#renew();
    return (this.#stops ??= new Stops(this.#timetable));
  }

  search(text) {
    return this.#allStops().search(text);
  }

  /** A place saved earlier as the numbers of its stops; null if GTT has given all of them up. */
  placeWith(codes) {
    return this.#allStops().withCodes(codes);
  }

  /** The place at a point on the map, such as where the phone is. */
  placeAt(lat, lon) {
    return { lat, lon, ...flat({ lat, lon }) };
  }

  /**
   * The best ways between two places, best first, as advice.js describes them. With `by`, in seconds from the start of `day`,
   * one is there in time; without, one sets out now. `live` are the vehicles on the map at this moment.
   *
   * Gives { day, walk, ways, late, unplanned }: `walk` is set when going on foot is as good, in seconds, `late` when it is no
   * longer possible to count on being there in time, so that `ways` are for setting out now, and `unplanned` when GTT's
   * timetable does not go that far.
   */
  ways(from, to, { now, day, by, live = [] }) {
    const today = serviceDay(now);
    const clock = now - dayStart(today); // seconds into the service day
    const vehicles = underway(live, now);
    const ask = (when, aim) => {
      const plan = this.#planOf(when, aim.now);
      const known = this.#known(plan, when === today ? vehicles : new Map(), clock);
      const search = (metres) => advise(plan, this.#stops, this.#access(from, plan, metres), this.#access(to, plan, metres), { ...aim, ...known });
      let ways = search(TO_STOP);
      if (!ways.length) ways = search(TO_FAR_STOP);
      // Nobody rides to walk just as far, or when setting out on foot at once does as well.
      const better = (way) => !walk || (aim.until === undefined ? way.usual < clock + walk : way.setOut > aim.until - walk);
      return ways.filter((way) => way.walks.reduce((sum, one) => sum + one) < away && better(way));
    };
    const away = distance(from, to);
    const walk = away <= ON_FOOT ? Math.round(away) : null;
    if (!this.covers(day ?? today)) return { day: day ?? today, walk, ways: [], late: false, unplanned: true };
    if (by === undefined) return { day: today, walk, ways: ask(today, { now: clock }), late: false };
    const ways = ask(day, { until: by });
    if (day !== today) return { day, walk, ways, late: false };
    const start = (way) => (from.stops ? startOf(way) : way.setOut);
    if ((ways.length ? start(ways[0]) : by - (walk ?? 0)) >= clock) return { day, walk, ways: ways.filter((way) => start(way) >= clock), late: false };
    const next = ask(today, { now: clock, wanted: by }); // often still in time, because the advice leaves some room
    return { day, walk, ways: next, late: !(next[0]?.inTime >= SURE) };
  }

  /**
   * Works out a way from ways() once more, with the same lines and stops. `chosen` is { day, legs: [{ route, direction, on, off }],
   * walks, by, leaves }, with the numbers of the stops. With `by`, a better vehicle may take the place of the one in question, as
   * long as there is time to set out for it. Otherwise it stays with the one that is planned to leave the first stop at `leaves`,
   * and tells when to be there, also to somebody who is on the way to it. Gives null if that vehicle has left, or if the way no
   * longer works out.
   */
  again({ day, legs, walks, by, leaves }, { now, live = [] }) {
    this.#renew();
    const stop = (code) => this.#timetable.stops.find((one) => one.code === code);
    const chosen = { walks, legs: legs.map(({ route, direction, on, off }) => {
      const { line, mode } = this.#timetable.routes.get(route) ?? {};
      return { route, direction, line, mode, on: stop(on), off: stop(off) };
    }) };
    if (!this.covers(day)) return null;
    const isAhead = day > serviceDay(now);
    const clock = now - dayStart(day);
    const known = (plan) => this.#known(plan, isAhead ? new Map() : underway(live, now), clock);
    if (by !== undefined) {
      const plan = this.#planOf(day);
      const way = adviseAgain(plan, chosen, { until: by, ...known(plan) });
      if (isAhead || (way && startOf(way) >= clock)) return way;
    }
    const plan = this.#planOf(day, leaves); // it was found at that hour or before
    return adviseOn(plan, chosen, { now: clock - walks[0], leaves, wanted: by, ...known(plan) });
  }

  /** What advice.js asks about the trips of a plan: whether they have left a stop, and how late they are or usually run. */
  #known(plan, vehicles, clock) {
    return {
      gone: ({ trip, on }) => vehicles.get(trip.id)?.leg >= on,
      live: ({ trip }, n) => (vehicles.has(trip.id) ? this.#fromNow(trip, n, vehicles.get(trip.id), clock) : null),
      // The metro is never seen, but it keeps to its times.
      usual: ({ course, trip }, n) => (course.mode === 'metro' ? null : this.#usual.delays(course, trip, n, plan.kind)),
    };
  }

  /** Whether GTT's timetable goes as far as this day. */
  covers(day) {
    return this.#timetable.covers(day);
  }

  /**
   * Which lines stop somewhere today, and the next departures, soonest first: { lines, next: [{ line, heading, planned, delay,
   * at, away, vehicle }] }. The times are epoch seconds, and `delay` and `vehicle` are null when nobody has seen it. Once it is on
   * its way, it is so many stops `away`, and 1 means that this one is its next.
   */
  departures(stop, { now, live = [], most = 4 }) {
    this.#renew();
    const today = this.#today(now, live);
    const known = this.#timetable.stops.find(({ code }) => code === stop.code); // `stop` may be from an earlier timetable
    const calls = today.plan.calls(known);
    return { lines: new Set(calls.map(({ course }) => course.line)), next: this.#leaving(calls, now - GONE, today, most).slice(0, most) };
  }

  /**
   * What one can still catch on foot from a place, stop by stop and the nearest first: { stops: [{ stop, walk, next }], within,
   * later }. The walk takes so many seconds. `next` has one departure for each line and where it goes, as departures() gives them,
   * and `then` is when the one after leaves, or null. A trip counts only at the nearest stop where one can get on. If that one
   * may be closed, which `isDoubtful(stop)` tells, the trip counts at the next one as well.
   *
   * It looks `within` so many metres, and further if nothing leaves there within the hour, and for what leaves `later` if that
   * does not help. Without any stop, `within` is null.
   */
  nearby(place, { now, live = [], isDoubtful = () => false }) {
    const all = this.#allStops();
    const today = this.#today(now, live);
    const search = (metres, until) => {
      const passed = new Set(); // the courses that a nearer stop has
      return all.near(place, metres).flatMap(({ stop, walk }) => {
        const calls = today.plan.calls(stop).filter(({ course }) => !passed.has(course));
        const leaving = this.#leaving(calls, now + Math.max(walk - HASTE, -GONE), today);
        const ways = [...Map.groupBy(leaving, ({ line, heading }) => `${line} ${shortHeading(heading)}`).values()].filter(([first]) => first.at <= until);
        if (!isDoubtful(stop)) for (const { course } of ways.flat()) passed.add(course);
        return ways.length ? [{ stop, walk, next: ways.map(([first, second]) => ({ ...first, then: second?.at ?? null })) }] : [];
      });
    };
    for (const later of [false, true]) {
      for (const within of [TO_STOP, TO_FAR_STOP]) {
        const stops = search(within, later ? Infinity : now + SOON);
        if (stops.length) return { stops, within, later };
      }
    }
    return { stops: [], within: all.near(place, TO_FAR_STOP).length ? TO_FAR_STOP : null, later: true };
  }

  /** What counts at a moment: the plan of that day, when it started, and the vehicles that are on their way. */
  #today(now, live) {
    const day = serviceDay(now);
    const zero = dayStart(day);
    return { plan: this.#planOf(day, now - zero), zero, vehicles: underway(live, now) };
  }

  /** What leaves from a moment on, soonest first. `calls` are the courses of a stop, and each one gives so many trips at most. */
  #leaving(calls, from, { zero, vehicles }, most = 4) {
    const found = [];
    for (const { course, n } of calls) {
      if (n === course.stops.length - 1) continue; // nobody gets on there
      for (let t = firstFrom(course, n, from - zero - OVERDUE), more = most; t < course.trips.length && more; t++) {
        const trip = course.trips[t];
        const { id = null, leg, delay = null } = vehicles.get(trip.id) ?? {};
        const planned = zero + trip.start + trip.times[n];
        const at = planned + (delay ?? 0);
        if (leg >= n || at < from) continue; // it has left
        found.push({ course, line: course.line, heading: trip.heading, planned, delay, at, away: leg >= 0 ? n - leg : null, vehicle: id });
        more--;
      }
    }
    return found.sort((a, b) => a.at - b.at);
  }

  /**
   * Neighbourhoods and towns by how long before `by` one has to be at the stop there to get to a place in time:
   * [{ name, inTown, place, usual, safe }], nearest first, both in seconds. `usual` goes by how the lines usually run, and
   * `safe` allows for each vehicle being as early or late as it is 1 time out of 10. `safe` is Infinity if there is no such
   * way, and null when this phone has not seen most lines often enough. Then `usual` goes by the timetable.
   */
  areas(to, { day, by }) {
    const plan = this.#planOf(day);
    this.#areas ??= areasOf(this.#stops);
    let [asked, answered] = [0, 0];
    const allowFor = (share) => (course, n) => {
      if (course.mode === 'metro') return { early: 0, late: 0 };
      const trip = course.trips[firstFrom(course, n, by - 3600)] ?? course.trips.at(-1);
      const { delays, seen, others } = this.#usual.delays(course, trip, n, plan.kind);
      asked++;
      if (seen && !others) answered++;
      return { early: Math.min(0, at(delays, 1 - share)), late: Math.max(0, at(delays, share)) };
    };
    const ranked = (expect) => rank(this.#areas, plan, this.#stops, to, by, expect);
    const usual = ranked(allowFor(0.5));
    const known = answered > asked / 2;
    const safe = known && new Map(ranked(allowFor(SURE)).map((area) => [area.name, area.seconds]));
    return (known ? usual : ranked()).map(({ name, inTown, seconds, stop }) => (
      { name, inTown, place: this.#stops.placeOf(stop), usual: seconds, safe: known ? safe.get(name) : null }));
  }

  /** What to expect at the n-th stop of a trip whose vehicle is on its way: its delay now, and what may change until then. */
  #fromNow(trip, n, { leg, delay }, clock) {
    const planned = trip.start + trip.times[n];
    const least = leg < 0 ? clock - planned : -Infinity; // while it still waits at the terminus, it has not been here
    const changes = this.#usual.changes(Math.max(0, planned + delay - clock) / 60);
    return { live: true, now: delay, seen: 1, others: false, delays: changes.map((change) => Math.max(least, delay + change)) };
  }

  /** The stops to walk to, within so many metres if there is one. A line that rests on that day does not count as near. */
  #access(place, plan, metres) {
    const near = this.#stops.near(place, metres);
    const served = near.some(({ stop }) => plan.calls(stop).some(({ course }) => !course.suburban));
    return served ? near : this.#stops.near(place, TO_FAR_STOP);
  }

  /** The plan of a day for a question asked at `clock`, in seconds from its start. */
  #planOf(day, clock = 0) {
    const until = clock < SMALL_HOURS ? undefined : MORNING;
    const key = `${day} ${until}`;
    if (!this.#plans.has(key)) {
      if (this.#plans.size > 2) this.#plans.clear();
      this.#plans.set(key, new DayPlan(this.#timetable, day, until));
    }
    return this.#plans.get(key);
  }
}

/** When one has to go for a way. What counts is when to be at the stop if the walk is too short for the screen to mention it. */
export const startOf = ({ walks: [walk], be, setOut }) => (walk < UNSAID ? be : setOut);

/**
 * What is known by now about the trips of vehicles on the map: trip's id -> { id, leg, delay }, with the id of the vehicle. One
 * that should have left its terminus gets later by the minute, and its leg is -1.
 */
function underway(live, now) {
  const trips = new Map();
  for (const { id, given, leg, delay, leaves } of live) {
    if (leg !== undefined) trips.set(given.id, { id, leg, delay });
    else if (leaves < now) trips.set(given.id, { id, leg: -1, delay: now - leaves });
  }
  return trips;
}
