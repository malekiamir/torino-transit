// Where is a vehicle on its trip, and how late does it run? One GPS fix is enough to tell.
//
// GTT's feed says which trip each vehicle drives. Its arrival estimates are not used, because they run on with the clock
// when a vehicle is held up. Instead, the position is matched to the line between the trip's stops, and the timetable
// says when the vehicle should have been there.

const METRES = 111_195; // per degree of latitude
const SQUEEZE = Math.cos((45.07 * Math.PI) / 180); // degrees of longitude are shorter in Turin

const OFF_ROUTE = 150; // metres from the line between two stops
export const AT_TERMINUS = 150; // metres; vehicles often wait a little away from the stop itself
const GONE = 45; // metres along the first leg, to tell leaving from waiting
const TOO_SOON = 300; // seconds before the planned start; nobody sets off earlier than this

/** Metres on a flat plane, accurate enough across one city. */
export const flat = ({ lat, lon }) => ({ x: lon * METRES * SQUEEZE, y: lat * METRES });

/** The way back from that plane to the globe. */
export const round = ({ x, y }) => ({ lat: y / METRES, lon: x / (METRES * SQUEEZE) });

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** The direction from one point to another, in degrees clockwise from north. */
export const direction = (from, to) => ((Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI + 360) % 360;

/** How far two directions are apart, in degrees; not a number if one of them is unknown. */
export const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/** The spot nearest to a point on the straight line between two others: how far `along` it is, and how far `off` the point. */
export function nearest(point, from, to) {
  const dx = to.x - from.x; // no arrays in here: finding the paths for the first look calls this about half a million times
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const ahead = length && ((point.x - from.x) * dx + (point.y - from.y) * dy) / length;
  const along = Math.min(length, Math.max(0, ahead));
  const share = length && along / length;
  return { along, share, off: Math.hypot(point.x - from.x - share * dx, point.y - from.y - share * dy) };
}

/**
 * Places a vehicle on a trip. `zero` is when the trip's service day starts. `spot` is where on the trip the vehicle is, as
 * Path.onward() tells it, if that is known. The state is one of:
 *   waiting  at the terminus, or still on the trip before this one
 *   running  between stop `leg` and the next, `delay` seconds behind the timetable
 *   done     at the last stop
 *   unknown  somewhere that does not fit the trip
 */
export function place(trip, zero, fix, spot = null) {
  const { stops, times } = trip;
  const here = flat(fix);
  const now = fix.at - zero;
  const best = spot ? rate(spot, trip, now, fix.bearing) : closestLeg(trip, here, now, fix.bearing);
  const secondHalf = now > (times[0] + times.at(-1)) / 2; // tells start from end where they are the same place

  if (distance(here, stops.at(-1)) <= AT_TERMINUS && secondHalf) return { state: 'done' };
  const gone = best.leg > 0 || (best.along > GONE && best.off < GONE && !best.against);
  if (distance(here, stops[0]) <= AT_TERMINUS && !gone) return { state: 'waiting' };
  // Going against the route and far ahead of time: this is the trip before, on the same streets.
  if (now < times[0] - TOO_SOON || (best.against && best.delay < -180)) return { state: now < times[0] ? 'waiting' : 'unknown' };
  return best.off <= OFF_ROUTE ? { state: 'running', ...best } : { state: 'unknown' };
}

/** The leg between two stops that fits best. */
function closestLeg(trip, here, now, bearing) {
  let best = { cost: Infinity };
  for (let leg = 0; leg + 1 < trip.stops.length; leg++) {
    const [from, to] = [trip.stops[leg], trip.stops[leg + 1]];
    const option = rate({ leg, course: direction(from, to), ...nearest(here, from, to) }, trip, now, bearing);
    if (option.cost < best.cost) best = option;
  }
  return best;
}

/** How well a spot on a leg fits: close to the vehicle, near its planned time and in its direction. */
function rate({ leg, along, share, off, course }, { times }, now, bearing) {
  const delay = now - times[leg] - share * (times[leg + 1] - times[leg]);
  const against = turn(bearing, course) > 100;
  return { leg, along, off, delay, against, cost: (off / 60) ** 2 + Math.min((delay / 300) ** 2, 9) + (against ? 4 : 0) };
}
