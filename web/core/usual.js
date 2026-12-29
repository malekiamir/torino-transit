// How late a line usually is at a stop at some time of the day, from everything this phone has seen on the last
// 28 days on which it looked.
//
// One stop alone is seen too seldom. So sightings from the stops around it and the hours around it count as well, and only
// as many as needed: the steps go from what is most alike to what is least alike, and stop as soon as there are enough. For
// a line that was hardly ever seen, all others stand in: those at the same hour that had been on their way for as long. And
// until the phone has seen that hour at all, there is a rule of thumb.

const ENOUGH = 20; // different trips; with fewer, "9 times out of 10" would rest on a single one
const STEPS = [
  { around: 4, minutes: 60 },
  { around: 10, minutes: 60 },
  { around: 10, minutes: 120 },
  { around: Infinity, minutes: 120 },
];
const OTHERS = [{ onTheWay: 10, minutes: 60 }, { onTheWay: 10, minutes: 120 }];

// How a delay changes along the way. On recordings of 24 December 2026 it wandered at random, so its spread doubles in four
// times the time. After ten minutes, two vehicles out of three were within two minutes of the delay they had.
const WANDERING = [-72, -52, -41, -33, -26, -20, -15, -9, -5, 0, 5, 9, 15, 20, 26, 33, 41, 52, 72]; // seconds in one minute
const APART = [5, 40]; // minutes between two sightings of a trip that tell how its delay has changed
// On some days all vehicles lose or gain time on their way. So what they did in the last so many minutes tells most, then
// what they did at this hour on other days of the kind, and then the rest.
const LATELY = 40;
const AROUND = 60;
const PAIRS = 40; // changes it takes to tell
// On the same recordings and those of 29 December, delays were spread as if every vehicle had wandered since eight minutes
// before its first stop. Whether they were early or late on the whole was a matter of the day, so that is left out.
const BEFORE = 8; // minutes
export const POINTS = 19; // a result is boiled down to this many equally likely delays; advice.js needs a prime number

export class Usual {
  #lines = new Map(); // 'kind route direction' -> sightings
  #kinds = new Map(); // kind -> sightings of all lines
  #known = new Map(); // answers given before
  #changes = { lately: [], around: [], any: [] }; // [minutes, seconds] by which the delay of a vehicle has changed
  #change = null;

  /**
   * `days` are what history.js gives: [{ day, kind, lines: { 'route direction': [minute, start, stop, delay, ...] } }], and
   * `now` is this moment: { day, kind, minute }.
   */
  constructor(days, now = {}) {
    let trips = 0; // so far, to tell them apart
    for (const { day, kind, lines } of days) {
      for (const [line, list] of Object.entries(lines)) {
        const last = new Map(); // start -> { trip, minute, delay } when that trip was last seen
        const lists = [[this.#lines, `${kind} ${line}`], [this.#kinds, kind]].map(([where, key]) => {
          if (!where.has(key)) where.set(key, { trips: [], minutes: [], starts: [], stops: [], delays: [] });
          return where.get(key);
        });
        for (let n = 0; n < list.length; n += 4) {
          const [minute, start, stop, delay] = list.slice(n, n + 4);
          const before = last.get(start);
          const trip = before?.trip ?? trips++;
          for (const seen of lists) {
            seen.trips.push(trip);
            seen.minutes.push(minute);
            seen.starts.push(start);
            seen.stops.push(stop);
            seen.delays.push(delay);
          }
          const apart = minute - before?.minute;
          if (apart >= APART[0] && apart <= APART[1]) {
            const change = [apart, delay - before.delay];
            this.#changes.any.push(change);
            if (kind === now.kind && Math.abs(now.minute - minute) <= AROUND) this.#changes.around.push(change);
            if (day === now.day && now.minute - minute <= LATELY) this.#changes.lately.push(change);
          }
          last.set(start, { trip, minute, delay });
        }
      }
    }
  }

  /** By how much the delay of a vehicle usually changes in so many minutes: equally likely, in seconds and in order. */
  changes(minutes) {
    this.#change ??= this.#learnChange();
    return wander(this.#change.luck, minutes + 1, this.#change.drift); // a single look is only right to about half a minute
  }

  #learnChange() {
    const { lately, around, any } = this.#changes;
    const known = [lately, around, any].find((changes) => changes.length >= PAIRS);
    if (!known) return { drift: 0, luck: WANDERING };
    const drift = at(known.map(([apart, change]) => change / apart).sort((a, b) => a - b), 0.5);
    return { drift, luck: spread(known.map(([apart, change]) => (change - drift * apart) / Math.sqrt(apart))) };
  }

  /**
   * Equally likely delays, in seconds and in order, for a trip at the n-th stop of its course. `seen` says how many trips
   * they rest on, and `others` whether those are of other lines. With none, it is the rule of thumb.
   */
  delays(course, trip, n, kind) {
    const minute = (trip.start + trip.times[n]) / 60;
    const onTheWay = trip.times[n] / 60;
    const line = `${kind} ${course.route} ${course.direction}`;
    const answer = (question, find) => {
      if (!this.#known.has(question)) this.#known.set(question, find());
      return this.#known.get(question);
    };
    const time = Math.floor(minute / 20); // close enough to share an answer
    return answer(`${line} ${course.stops[n].code} ${time}`, () => this.#ofLine(line, course, n, minute))
      ?? answer(`${kind} ${time} ${Math.floor(onTheWay / 5)}`, () => this.#ofOthers(kind, onTheWay, minute))
      ?? { delays: wander(WANDERING, onTheWay + BEFORE), seen: 0, others: false };
  }

  #ofLine(line, course, n, minute) {
    const seen = this.#lines.get(line);
    if (!seen) return null;
    for (const { around, minutes } of STEPS) {
      const nearby = around < Infinity && new Set(course.stops.slice(Math.max(0, n - around), n + around + 1).map((stop) => stop.code));
      const found = pick(seen, (i) => Math.abs(seen.minutes[i] - minute) <= minutes && (!nearby || nearby.has(seen.stops[i])));
      if (found) return { ...found, others: false };
    }
    return null;
  }

  #ofOthers(kind, onTheWay, minute) {
    const seen = this.#kinds.get(kind);
    if (!seen) return null;
    for (const step of OTHERS) {
      const found = pick(seen, (i) => Math.abs(seen.minutes[i] - minute) <= step.minutes
        && Math.abs(seen.minutes[i] - seen.starts[i] - seen.delays[i] / 60 - onTheWay) <= step.onTheWay);
      if (found) return { ...found, others: true };
    }
    return null;
  }
}

/** The delays of the sightings that fit, and of how many trips they are; null if those are too few. */
function pick(seen, fits) {
  const delays = [];
  const trips = new Set();
  for (let i = 0; i < seen.delays.length; i++) {
    if (!fits(i)) continue;
    delays.push(seen.delays[i]);
    trips.add(seen.trips[i]);
  }
  return trips.size >= ENOUGH ? { delays: spread(delays), seen: trips.size } : null;
}

/** Where delays get to in so many minutes, from how far they get in one. */
const wander = (luck, minutes, drift = 0) => luck.map((seconds) => Math.round(drift * minutes + seconds * Math.sqrt(minutes)));

/** Boils a list down to equally likely values: the middle of its first nineteenth, of the second, and so on. */
export function spread(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return Array.from({ length: POINTS }, (_, n) => Math.round(at(sorted, (n + 0.5) / POINTS)));
}

/** The value below which this share of a sorted list lies. */
export function at(sorted, share) {
  const place = Math.min(sorted.length - 1, Math.max(0, share * sorted.length - 0.5));
  const low = Math.floor(place);
  return sorted[low] + (place - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
}
