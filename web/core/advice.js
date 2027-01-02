// Turns ways into advice. The question is not when a tram is planned, but when to be at the stop: early enough for a tram
// that leaves ahead of time, for a change that may fail and for arriving late. So a way is a pair of lines rather than of
// trips, and it is played through many times with vehicles that run well or badly, always taking the first that really comes.

import { POINTS } from './usual.js';
import { findWays } from './ways.js';

export const SURE = 0.9; // "9 times out of 10"
const TIGHT = 0.5; // for whom an even chance is enough
const LOOK_BACK = 6000; // seconds before the wanted arrival to look for ways, and three times as much if there are none
const LATE_VEHICLES = 1800; // a vehicle that should have left this long ago may still come
const LATER = 7200; // seconds after the last first ride in which to look for a change
const APART = 900; // seconds; no vehicle runs this much earlier than usual
const MOST = 12; // ways to play through; the timetable tells which are hopeless
const SHOWN = 4;
const NEARLY = 600; // seconds by which another way may be worse and still be worth knowing
const WORTH_SAYING = 0.05; // a trip that is taken less often than this is left out

/**
 * Finds the best ways to be somewhere at `until`, or as soon as possible when setting out at `now` or later; both in seconds
 * from the start of the day.
 * `live(run, n)` and `usual(run, n)` give what to expect of a trip at the n-th stop of its course: { delays, seen, others } as
 * in usual.js, or null if nothing is known. The first is for vehicles on their way, and says `live` and the delay `now` as
 * well. `gone(run)` tells whether one has left.
 *
 * Gives the best first: [{ be, setOut, usual, sure, inTime, works, walks, legs }], where every leg says what it goes by: a
 * 'live' vehicle, what was 'seen' of the line, what was seen of 'others', a 'guess', or the 'plan' alone. Be at the first stop
 * at `be`, the latest moment that is early enough, and you usually arrive by `usual`, and 9 times out of 10 by `sure`. `works`
 * is how often one gets there at all, and `inTime` how often by `until`. Both are below 9 out of 10 only if nothing better was
 * found, and for the second way when that is the same as the first, at the last moment that still works out every other time.
 */
export function advise(plan, stops, from, to, { now, until, wanted = until, live = () => null, usual = () => null, gone = () => false }) {
  const aim = until === undefined ? { now } : { until };
  const windows = until === undefined ? [[now - LATE_VEHICLES, now + LOOK_BACK]] : windowsUntil(until);
  const searches = windows.map(([after, before]) => {
    const about = { after, before: before + LATER, gone };
    let planned = null;
    const search = () => pairsOfLines(findWays(plan, stops, from, to, { after, before })).map((pair) => prepare(plan, pair, { ...about, expect: live }));
    return { about, planned: () => (planned ??= search()) };
  });
  for (const share of [SURE, TIGHT]) { // setting out much earlier is better than an even chance
    for (const { about, planned } of searches) {
      const hopeful = best(planned().map((way) => judge(way, aim, share))).slice(0, MOST);
      const expect = (run, n) => live(run, n) ?? usual(run, n);
      const judged = best(hopeful.map(({ pair }) => judge(prepare(plan, pair, { ...about, expect }), aim, share)));
      const good = judged.filter((one, n) => !judged.slice(0, n).some((other) => beats(other, one, aim)));
      if (!good.length) continue;
      const shown = good.slice(0, SHOWN);
      const tight = until === undefined ? null : judge(good[0], aim, TIGHT);
      if (tight?.be >= good[0].be + 120) shown.splice(1, 0, tight);
      return shown.map((way) => describe(way, wanted));
    }
  }
  return [];
}

/**
 * Works out one of these ways once more, later on: when to be at the same stop, to be there at `until` with whatever vehicle of
 * the same lines. `chosen` is { legs, walks } of the way. Null if it no longer works out.
 */
export function adviseAgain(plan, chosen, { until, ...known }) {
  const ways = windowsUntil(until).map((window) => prepareChosen(plan, chosen, window, known));
  for (const share of [SURE, TIGHT]) {
    for (const way of ways) {
      const found = judge(way, { until }, share);
      if (found) return describe(found, until);
    }
  }
  return null;
}

/**
 * The same for somebody who counts on one vehicle: the one that is planned to leave the first stop at `leaves`. They can set out
 * at `now`, or later if there is time. Null once that vehicle has left.
 */
export function adviseOn(plan, chosen, { now, leaves, wanted, ...known }) {
  const way = prepareChosen(plan, chosen, [leaves - LATE_VEHICLES, leaves], known);
  const mine = way.legs[0].runs.find((run) => run.leaves === leaves);
  if (!mine) return null;
  const aim = { now: Math.max(now, inTimeFor(mine) - way.walks[0]) };
  const found = judge(way, aim, SURE) ?? judge(way, aim, TIGHT);
  const shown = found && describe(found, wanted);
  return shown && likely(shown.legs[0]).leaves <= leaves ? shown : null;
}

const prepareChosen = (plan, chosen, [after, before], { live = () => null, usual = () => null, gone = () => false }) =>
  prepare(plan, chosen, { after, before: before + LATER, gone, expect: (run, n) => live(run, n) ?? usual(run, n) });

/** When a first ride may leave, if one has to be there at `until`. The second try is for when the first finds nothing. */
const windowsUntil = (until) => [[until - LOOK_BACK, until], [until - 3 * LOOK_BACK, until]];

/** The best first. Of ways that end in the very same vehicle, that is the one without a change before it. */
const best = (judged) => judged.filter(Boolean).sort((a, b) => a.rank - b.rank || a.usual - b.usual || a.legs.length - b.legs.length || b.setOut - a.setOut);

/**
 * Whether a better way leaves nothing to say for another, because that one has an extra change for nothing or is much worse.
 * With a time to be there, all that counts is how late one can set out.
 */
const beats = (a, b, { until }) => (until !== undefined || a.usual <= b.usual)
  && (a.legs.length < b.legs.length || (a.legs.length === b.legs.length && b.rank - a.rank > NEARLY));

/** One way for each pair of lines: where most of its trips change. */
function pairsOfLines(ways) {
  const pairs = new Map();
  for (const { rides, walks } of ways) {
    const legs = rides.map(({ course: { route, direction, line, mode, stops }, on, off }) => ({ route, direction, line, mode, on: stops[on], off: stops[off] }));
    const pair = legs.map((leg) => `${leg.route} ${leg.direction}`).join();
    const place = legs.map((leg) => `${leg.on.id} ${leg.off.id}`).join();
    if (!pairs.has(pair)) pairs.set(pair, new Map());
    const places = pairs.get(pair);
    if (!places.has(place)) places.set(place, { legs, walks, trips: 0 });
    places.get(place).trips++;
  }
  return [...pairs.values()].map((places) => [...places.values()].reduce((most, one) => (one.trips > most.trips ? one : most)));
}

/** Adds the trips of each line between the stops in question, and what to expect of them at either end. */
function prepare(plan, pair, { after, before, expect, gone }) {
  let varied = false; // whether anything but the timetable is known
  const legs = pair.legs.map((leg) => {
    const runs = [];
    for (const { course, n: on } of plan.calls(leg.on)) {
      if (course.route !== leg.route || course.direction !== leg.direction) continue;
      const off = course.stops.indexOf(leg.off, on + 1);
      if (off < 0) continue;
      for (const trip of course.trips) {
        const run = { course, trip, on, off, leaves: trip.start + trip.times[on], arrives: trip.start + trip.times[off] };
        if (run.leaves >= after && run.leaves <= before && !gone(run)) runs.push(run);
      }
    }
    runs.sort((a, b) => a.leaves - b.leaves);
    for (const run of runs) {
      [run.boarding, run.leaving] = [expect(run, run.on), expect(run, run.off)];
      if (run.boarding || run.leaving) varied = true;
    }
    return { ...leg, runs };
  });
  return { pair, legs, walks: pair.walks, points: varied ? POINTS : 1 };
}

/**
 * Stands at the first stop from `time` on, once for every play: [{ there, taken: [n, n] }], in order of arrival, with the
 * place of the vehicles taken in their lists. Each vehicle has its own luck in each play. One that is late at one end of a
 * ride is as late as it gets at the other.
 */
function play({ legs, walks, points }, time) {
  const plays = [];
  for (let a = 0; a < points; a++) {
    for (let b = 0; b < points; b++) {
      let there = time;
      const taken = legs.map((leg, n) => {
        const ride = board(leg.runs, n ? there + walks[n] : there, a, b, n);
        there = ride.off;
        return ride.n;
      });
      plays.push({ there: there + walks.at(-1), taken });
    }
  }
  return plays.sort((one, other) => one.there - other.there);
}

/** Takes the first vehicle that comes at `time` or later: its place in the list, and when it gets to the other end. */
function board(runs, time, a, b, line) {
  let first = null;
  for (let n = 0; n < runs.length; n++) {
    const run = runs[n];
    if (first && run.leaves > first.leaves + APART) break; // even running early it will not be here before
    const luck = luckOf(n, line, a, b);
    let delay = run.boarding ? run.boarding.delays[luck] : 0;
    // Nobody should come after the planned time only because a line tends to be late. Seeing the vehicle is another matter.
    if (!line && !run.boarding?.live) delay = Math.min(0, delay);
    const leaves = run.leaves + delay;
    if (leaves >= time && !(first?.leaves <= leaves)) first = { leaves, n, off: run.arrives + (run.leaving?.delays[luck] ?? 0) };
  }
  return first ?? { n: Infinity, off: Infinity };
}

/**
 * Which of its equally likely delays a vehicle has in play (a, b). For any two vehicles that matter to each other, all
 * plays together have every combination of their delays exactly once: that is why their number is prime.
 */
const luckOf = (vehicle, line, a, b) => (a + b * (line ? 9 + (vehicle % 10) : vehicle % 9)) % POINTS;

/** Works out when to be at the first stop and what then happens; null if the way works out less often than `share`. */
function judge(way, { now, until }, share = SURE) {
  const last = until === undefined ? now + way.walks[0] : lastMoment(way, until, share);
  const next = last === null ? null : forTheNext(way, last);
  if (next === null) return null;
  const be = until === undefined ? Math.max(last, next) : Math.min(last, next);
  const plays = play(way, be);
  const [usual, sure] = [by(0.5, plays), by(SURE, plays)];
  if (by(share, plays) === Infinity) return null;
  const setOut = be - way.walks[0];
  return { ...way, plays, be, setOut, usual, sure, rank: until === undefined ? by(share, plays) : -setOut };
}

/** The latest minute that still gets one there by `until`. Coming earlier never makes one arrive later, so halving finds it. */
function lastMoment(way, until, share) {
  const works = (minute) => by(share, play(way, minute * 60)) <= until;
  let [low, high] = [Math.floor(until / 60) - LOOK_BACK / 20, Math.floor(until / 60) + 1];
  if (!works(low)) return null;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (works(middle)) low = middle;
    else high = middle;
  }
  return low * 60;
}

/** When to be there for the vehicle one usually gets by coming at `time`, early enough even if it leaves ahead of time. */
function forTheNext(way, time) {
  const taken = play(way, time).map((one) => one.taken[0]).sort((a, b) => a - b);
  const run = way.legs[0].runs[taken[taken.length >> 1]];
  return run ? inTimeFor(run) : null;
}

/** When to be there for a vehicle: the minute that is early enough even if it leaves ahead of time. */
function inTimeFor({ leaves, boarding }) {
  const earliest = early(boarding);
  return Math.floor((leaves + (boarding?.live ? earliest : Math.min(0, earliest))) / 60) * 60;
}

/** The delay at which a vehicle has not left yet 9 times out of 10. */
const early = (known) => known?.delays[1] ?? 0;

/** The moment by which one is there in this share of all plays. */
const by = (share, plays) => plays[Math.ceil(share * plays.length) - 1].there;

/** What a ride goes by: the weaker of what is known about its two ends. */
function basisOf({ boarding, leaving }) {
  if (!boarding) return 'plan';
  if (boarding.live) return 'live';
  if (!boarding.seen || !leaving.seen) return 'guess';
  return boarding.others || leaving.others ? 'others' : 'seen';
}

/** How late a vehicle is on its way, as the map has it too; null if it has not been seen. */
const delayNow = ({ boarding }) => (boarding?.live ? boarding.now : null);

/** The trip one gets most often, of those that a leg lists. */
export const likely = (leg) => leg.trips.find((trip) => trip.odds >= 0.5) ?? leg.trips[0];

/** What the screen shows of a way. */
function describe({ legs, walks, plays, be, setOut, usual, sure }, until) {
  const shown = legs.map(({ runs, ...leg }, l) => {
    // How often one has got aboard by each trip, up to the one that is all but certain.
    const trips = [];
    for (let n = 0, before = 0; n < runs.length && before < SURE; n++) {
      const odds = plays.filter(({ taken }) => taken[l] <= n).length / plays.length;
      if (odds - before < WORTH_SAYING) continue;
      const { trip: { id, heading }, leaves, arrives, boarding } = runs[n];
      trips.push({
        id, heading, leaves, arrives, odds, basis: basisOf(runs[n]),
        delay: delayNow(runs[n]),
        early: boarding?.live ? 0 : Math.max(0, -early(boarding)), // how far ahead of time it leaves now and then
        next: runs[n + 1] && runs[n + 1].leaves + (delayNow(runs[n + 1]) ?? 0), // when the one after it leaves
      });
      before = odds;
    }
    return { ...leg, basis: trips[0]?.basis ?? 'plan', trips };
  });
  const share = (moment) => plays.filter(({ there }) => there <= moment).length / plays.length;
  return { be, setOut, usual, sure, inTime: until === undefined ? null : share(until), works: share(Number.MAX_VALUE), walks, legs: shown };
}
