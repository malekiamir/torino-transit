// Where the vehicles are right now. GTT's positions are already 8 to 16 seconds old when they arrive, and each vehicle gets a
// new one about every 7 seconds. Until then its marker goes on along the path of its trip, as fast as the vehicle last went,
// but no further than its next stop. If it went too far, it waits for the vehicle. On a recording of the evening of
// 29 December 2026, half of the markers were then less than 35 metres from their vehicle. Without going on it was 68 metres,
// and with a look every 20 seconds only 111 metres.

import { distance, flat, round } from './place.js';

const SPEED_OVER = [5, 45]; // seconds between the two positions that tell how fast a vehicle goes
const FASTEST = 25; // metres per second; more means that a vehicle was not where it seemed to be on its path
const LONGEST = 30; // seconds that a marker goes on without a new position
const GLIDE = 1.5; // seconds in which a marker makes up for two thirds of what it is behind
const BACK = 30; // the same if it is too far ahead and its vehicle does not come. That is slow, because no tram goes backwards
const JUMP = 400; // metres; a marker that is further off does not glide there
const ANSWERS = 5; // from GTT in a row that have to say that the phone's clock is fast, because one may only have been slow
const WRONG_CLOCK = 5; // seconds that it may be fast

const none = { x: 0, y: 0 };

export class Motion {
  #markers = new Map(); // vehicle's id -> { v, here, side, seen, speed, end } from markerOf(), and more from glide()
  #ahead = 0; // seconds that GTT's clock is ahead of the phone's
  #clocks = Array(ANSWERS).fill(0); // the same as each of the latest answers has it, less the time it took to come

  /** Takes in a picture from core/board.js. `now` is the phone's time. Without `glides`, markers jump to their new places. */
  see({ at, vehicles }, now, { glides = true } = {}) {
    this.#clocks = [...this.#clocks.slice(1), at - now];
    const ahead = Math.max(...this.#clocks); // the quickest answer tells best
    if (ahead > this.#ahead || ahead < this.#ahead - WRONG_CLOCK) this.#ahead = ahead;
    const time = now + this.#ahead;
    const before = this.#markers;
    this.#markers = new Map(vehicles.map((v) => {
      const old = before.get(v.id);
      if (old && ['fix', 'path', 'leg'].every((key) => old.v[key] === v[key])) return [v.id, old];
      const marker = markerOf(v, old);
      if (old && glides) glide(marker, old, time);
      return [v.id, marker];
    }));
  }

  /** Where to draw a vehicle at a moment: { lat, lon, course }, and on the path of its trip also how many metres `along`. */
  at(id, now) {
    const marker = this.#markers.get(id);
    const { x, y, along } = placed(marker, now + this.#ahead);
    const { path, course } = marker.v;
    return { ...round({ x, y }), along, course: path ? path.course(along) : course };
  }
}

/** Where a vehicle was seen: `here`, and on a path also how far beside it. How fast it goes there, and where it stops next. */
function markerOf(v, old) {
  const marker = { v, here: flat(v), side: none, seen: [], since: 0, start: 0, gap: 0, drift: none };
  const { path, along, fix, leg, trip } = v;
  if (!path) return marker;
  const spot = path.spot(along);
  marker.side = { x: marker.here.x - spot.x, y: marker.here.y - spot.y };
  marker.end = path.stops[leg + 1];
  const earlier = old?.v.path === path ? old.seen.filter((one) => fix - one.fix <= SPEED_OVER[1]) : [];
  marker.seen = [...earlier, { fix, along }];
  const from = earlier.findLast((one) => fix - one.fix >= SPEED_OVER[0]);
  const planned = () => (marker.end - path.stops[leg]) / Math.max(20, trip.times[leg + 1] - trip.times[leg]);
  const speed = from && (along - from.along) / (fix - from.fix);
  marker.speed = Math.abs(speed) <= FASTEST ? Math.max(0, speed) : planned();
  return marker;
}

/** Lets a marker begin where it was drawn until now: `gap` metres after `start` on its path, and a `drift` beside it. */
function glide(marker, old, time) {
  const [was, should] = [placed(old, time), placed(marker, time)];
  if (distance(was, should) > JUMP) return;
  // Where a path meets itself again, two places near each other may still be far apart on it.
  const samePath = marker.v.path && old.v.path === marker.v.path && Math.abs(was.along - should.along) <= JUMP;
  const [from, to] = samePath ? [was.beside, marker.side] : [was, should];
  Object.assign(marker, { since: time, drift: { x: from.x - to.x, y: from.y - to.y } });
  if (samePath) Object.assign(marker, { start: should.along, gap: was.along - should.along });
}

function placed({ v, here, side, speed, end, since, start, gap, drift }, time) {
  const waited = Math.max(0, time - since); // a clock that is put right may go back
  const left = (seconds) => Math.exp(-waited / seconds); // how much of a gap there still is
  const beside = { x: side.x + drift.x * left(GLIDE), y: side.y + drift.y * left(GLIDE) };
  if (!v.path) return { x: here.x + beside.x, y: here.y + beside.y, beside };
  const goal = Math.min(end, v.along + speed * Math.min(LONGEST, Math.max(0, time - v.fix)));
  const along = gap > 0 ? Math.max(goal, start + gap * left(BACK)) : goal + gap * left(GLIDE);
  const spot = v.path.spot(along);
  return { x: spot.x + beside.x, y: spot.y + beside.y, along, beside };
}
