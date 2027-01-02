// When to tell somebody to leave for a trip: the moment their notification comes, and when it comes once more. docs/leave-now.md
// has the reasons.
//
// An entry is a trip that somebody wants to be told about. It says what they chose: { id, day, by, goal, line, mode, stop, legs,
// walks, ahead }, and how that was last worked out: { leave, be, leaves, delay, heading, basis, inTime, isLost, checked }.
// `at` is when the notification comes or came, and `told` is by when one had to leave as it said, or null as long as it has not
// come. `at` and `checked` are epoch seconds, like every `now` here. The other times are in seconds from the start of the
// service day.

import { likely } from './advice.js';
import { dayStart } from './clock.js';
import { startOf } from './planner.js';

export const USUAL = 5; // minutes before one has to leave, until somebody chooses another time
const CHOICES = [0, 5, 10, 15, 20, 30];
const LEAST = 120; // seconds; with less time left, nobody needs to be told
const MORE = 180; // seconds that one must have gained since the notification for another one
const NEARBY = 90; // seconds of walking by which two starts may differ and still be the same: a phone's position is some metres off

/** By when one has to leave, cut to the minute as on the screen. */
const leaveBy = (way) => Math.floor(startOf(way) / 60) * 60;

/** Whether there is enough time left to be told about a way. */
export const canTell = (way, day, now) => dayStart(day) + leaveBy(way) - now >= LEAST;

/** How a way is now, as far as an entry has to know. */
function outcomeOf(way) {
  const { leaves, delay, heading } = likely(way.legs[0]);
  return { leave: leaveBy(way), be: way.be, leaves, delay, heading, basis: way.legs[0].basis, inTime: way.inTime, isLost: false };
}

/** Makes an entry of a way that Trips shows. Of where somebody was, it only keeps how long they walk. */
export function enter(way, { id, day, by, goal }, ahead, now) {
  const legs = way.legs.map(({ route, direction, on, off }) => ({ route, direction, on: on.code, off: off.code }));
  const [{ line, mode, on: { name } }] = way.legs;
  return withLead({ id, day, by, goal, line, mode, stop: name, legs, walks: way.walks, ...outcomeOf(way), checked: now }, ahead, now);
}

const comesAt = ({ day, leave }, ahead) => dayStart(day) + leave - 60 * ahead;

/** How many minutes before one has to leave the notification can still come. */
export const choices = (entry, now) => CHOICES.filter((ahead) => !ahead || comesAt(entry, ahead) > now);

/** Changes how many minutes before it comes. If it is too late for that, it comes when one has to leave. */
export function withLead(entry, wanted, now) {
  const ahead = choices(entry, now).includes(wanted) ? wanted : 0;
  return { ...entry, ahead, at: Math.max(now, comesAt(entry, ahead)), told: null };
}

/** Whether an entry is about this way of a trip, { day, by }. */
export function isAbout(entry, way, { day, by }) {
  const isSame = entry.day === day && entry.by === by && entry.legs.length === way.legs.length
    && entry.legs.every((leg, n) => leg.route === way.legs[n].route && leg.direction === way.legs[n].direction
      && leg.on === way.legs[n].on.code && leg.off === way.legs[n].off.code)
    && Math.abs(entry.walks[0] - way.walks[0]) < NEARBY;
  // To be somewhere in time, any vehicle will do until somebody has been told to go for one.
  return isSame && ((by !== undefined && entry.told === null) || entry.leaves === likely(way.legs[0]).leaves);
}

/** What the notification said about when to leave, or null if it has not come yet. The phone does that without the app. */
const toldOf = ({ told, at, leave }, now) => told ?? (at <= now ? leave : null);

/** Works out the way of an entry again: null if it no longer works out, and once somebody has been told, when that vehicle has left. */
export function workOut(entry, planner, { now, live }) {
  const isTold = toldOf(entry, now) !== null;
  if (isTold && !planner.again({ ...entry, by: undefined }, { now, live })) return null;
  return planner.again(entry, { now, live });
}

/**
 * What becomes of an entry when `way` is how it was worked out now. Null if it is over. As long as somebody has not been told,
 * the notification moves along, and comes at once if that moment has passed. After that it only comes again if there is more time
 * than it said.
 */
export function follow(entry, way, now) {
  const told = toldOf(entry, now);
  if (!way) return told === null ? { ...entry, isLost: true, checked: now } : null;
  const next = { ...entry, ...outcomeOf(way), checked: now, told };
  if (entry.by === undefined) next.leaves = entry.leaves; // they have seen that vehicle and count on it
  const at = comesAt(next, entry.ahead);
  if (told === null) return { ...next, at: Math.max(now, at) };
  return next.leave >= told + MORE && at > now ? { ...next, at, told: null } : next;
}
