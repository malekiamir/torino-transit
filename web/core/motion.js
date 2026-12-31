// Where the vehicles are right now. GTT's positions are already 8 to 16 seconds old when they arrive, and each vehicle gets a
// new one about every 14 seconds. Until then its marker goes on along the path of its trip: at first as fast as the vehicle last
// went, then as planned, and it waits a while at every stop. When there is news, it neither leaps nor goes backwards. If it is
// behind its vehicle, it catches up within some seconds, and if it is ahead, it waits.

import { distance, flat, round } from './place.js';

const SPEED_OVER = [5, 45]; // seconds between the two positions that tell how fast a vehicle goes
const TOO_FAST = 25; // metres per second; more means that a vehicle was not where it seemed to be on its path
const KEEPS = 15; // seconds that a marker keeps this speed; on a recording, the timetable was the better guide after that
const PAUSE = 20; // seconds that it waits at a stop, or its vehicle would too often still be on the way there
const FASTEST = 15; // metres per second between two stops, for when that leaves too little of the planned time
const LONGEST = 120; // seconds that it goes on without a new position, because at times GTT is silent for so long
const CATCH_UP = 5; // seconds in which it makes up for what it is behind ...
const HURRY = 15; // ... unless it would have to go more than so many metres per second faster for that
const ASIDE = [2, 20]; // seconds at least and at most for what it has to go beside its path, or without one all the way
const JUMP = 400; // metres; a marker that is further off is at its new place at once
const BESIDE = 60; // metres; a vehicle this near the path of the trip that it has just ended is still on it
const WAVER = 25; // metres that it may seem to go back there
const ANSWERS = 5; // from GTT in a row that have to say that the phone's clock is fast, because one may only have been slow
const WRONG_CLOCK = 5; // seconds that it may be fast

const none = { x: 0, y: 0 };
const within = ([least, most], n) => Math.min(most, Math.max(least, n));

export class Motion {
  #markers = new Map(); // vehicle's id -> what markerOf() makes, and glide() changes
  #ahead = 0; // seconds that GTT's clock is ahead of the phone's
  #clocks = Array(ANSWERS).fill(0); // the same as each of the latest answers has it, less the time it took to come
  #latest = 0; // GTT's time in the last one

  /** Takes in a picture from core/board.js. `now` is the phone's time. Without `glides`, markers jump to their new places. */
  see({ at, vehicles }, now, { glides = true } = {}) {
    if (at !== this.#latest) this.#clocks = [...this.#clocks.slice(1), at - now]; // or GTT stands still, and not the clock
    this.#latest = at;
    const ahead = Math.max(...this.#clocks); // the quickest answer tells best
    const wasWrong = Math.abs(ahead - this.#ahead) > WRONG_CLOCK; // then the markers were too, so they start anew
    if (ahead > this.#ahead || wasWrong) this.#ahead = ahead;
    const time = now + this.#ahead;
    const before = this.#markers;
    this.#markers = new Map(vehicles.map((v) => {
      const old = before.get(v.id);
      if (old && ['fix', 'path', 'leg'].every((key) => old.v[key] === v[key])) return [v.id, old];
      const marker = markerOf(v, old);
      if (old && glides && !wasWrong) glide(marker, old, time);
      return [v.id, marker];
    }));
  }

  /** Where to draw a vehicle at a moment: { lat, lon, course }, and on the path of its trip also how many metres `along`. */
  at(id, now) {
    const marker = this.#markers.get(id);
    const { x, y, along } = placed(marker, now + this.#ahead);
    const { path, course } = marker.v;
    return { ...round({ x, y }), ...(path ? { along, course: path.course(along) } : { course }) };
  }
}

/**
 * A marker that is where its vehicle should be by now. That was seen `here`, and if it is on a `path`, so far to its `side`.
 * `seen` is where it was lately on that path, and `plan` where it should be next.
 */
function markerOf(v, old) {
  const here = flat(v);
  const marker = { v, here, path: v.path, side: none, seen: [], plan: [], since: 0, drift: none, lasts: 1, behind: 0, held: 0 };
  const on = v.path ? v : old?.path && stillOn(old, here);
  if (!on) return marker;
  const { path, along } = on;
  const spot = path.spot(along);
  const side = { x: here.x - spot.x, y: here.y - spot.y };
  const earlier = old?.path === path ? old.seen.filter((one) => v.fix - one.fix <= SPEED_OVER[1]) : [];
  const plan = v.path ? planOf(v, speedOf(v, earlier)) : [[v.fix, along]];
  return { ...marker, path, side, seen: [...earlier, { fix: v.fix, along }], plan };
}

/**
 * A trip counts as over some way before its last stop, and the marker may be there already. So it stays on that path for as long
 * as its vehicle comes along it, but does not go on by itself. Null once the vehicle turns off or goes back.
 */
function stillOn({ path, seen }, here) {
  const { along } = seen.at(-1);
  const spot = path.onward(here, { at: along, leg: 0 }, BESIDE);
  return spot && spot.at > along - WAVER ? { path, along: spot.at } : null;
}

/** How fast a vehicle goes along its path, in metres per second; undefined if nothing tells. */
function speedOf({ fix, along }, earlier) {
  const from = earlier.findLast((one) => fix - one.fix >= SPEED_OVER[0]);
  const speed = from && (along - from.along) / (fix - from.fix);
  return Math.abs(speed) <= TOO_FAST ? Math.max(0, speed) : undefined;
}

/** What a vehicle will probably do from where it was seen: pairs of a moment and how far along its path it is then. */
function planOf({ path, trip: { times }, along, leg, fix }, speed) {
  const plan = [[fix, along]];
  let [time, at] = plan[0];
  const go = (metres, seconds) => plan.push([(time += seconds), (at += metres)]);
  const toStop = path.stops[leg + 1] - along;
  if (speed !== undefined) go(Math.min(toStop, speed * KEEPS), Math.min(KEEPS, toStop / speed || 0));
  for (let n = leg; n + 1 < path.stops.length && time < fix + LONGEST; n++) {
    const metres = path.stops[n + 1] - path.stops[n];
    const planned = times[n + 1] - times[n];
    const pace = Math.max(0.1, Math.min(FASTEST, metres / Math.max(1, planned - PAUSE)));
    go(path.stops[n + 1] - at, (path.stops[n + 1] - at) / pace);
    go(0, Math.max(0, planned - metres / pace)); // it waits at the stop
  }
  return plan;
}

/** How far along its path a vehicle should be at a moment. */
function goalOf(plan, time) {
  const then = Math.min(time, plan[0][0] + LONGEST);
  const n = plan.findIndex(([moment]) => moment > then);
  if (n < 1) return plan.at(n)[1]; // before the first moment, or after the last
  const [[from, start], [to, end]] = [plan[n - 1], plan[n]];
  return start + ((then - from) / (to - from)) * (end - start);
}

/**
 * Lets a marker begin where it was drawn until now. On its path that is some metres `behind`, or further on, where it is `held`
 * until its vehicle has come by. The `drift` beside the path, or all the way without one, `lasts` some seconds.
 */
function glide(marker, old, time) {
  const [was, should] = [placed(old, time), placed(marker, time)];
  if (distance(was, should) > JUMP) return;
  // Where a path meets itself again, two places near each other may still be far apart on it.
  const samePath = marker.path && old.path === marker.path && Math.abs(was.along - should.along) <= JUMP;
  const [from, to] = samePath ? [was.beside, marker.side] : [was, should];
  const drift = { x: from.x - to.x, y: from.y - to.y };
  const atLeast = marker.path ? 0 : marker.v.fix - old.v.fix; // as long as the vehicle took from its last place to this one
  const lasts = within(ASIDE, Math.max(atLeast, distance(from, to) / HURRY));
  Object.assign(marker, { since: time, drift, lasts });
  if (!samePath) return;
  if (was.along > should.along) marker.held = was.along;
  else marker.behind = should.along - was.along;
}

function placed({ path, plan, here, side, since, drift, lasts, behind, held }, time) {
  const waited = Math.max(0, time - since); // a clock that is put right may go back
  const left = Math.max(0, 1 - waited / lasts); // of the drift
  const beside = { x: side.x + drift.x * left, y: side.y + drift.y * left };
  if (!path) return { x: here.x + beside.x, y: here.y + beside.y, beside };
  const caughtUp = waited * Math.min(HURRY, behind / CATCH_UP);
  const along = Math.max(held, goalOf(plan, time) - Math.max(0, behind - caughtUp));
  const spot = path.spot(along);
  return { x: spot.x + beside.x, y: spot.y + beside.y, along, beside };
}
