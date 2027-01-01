// Reads GTT's live feeds. They come as GTFS-Realtime, a protobuf format; only the fields the app needs are read.

const decoder = new TextDecoder();
const text = (bytes) => decoder.decode(bytes);

// Field number -> [name, how to read it]. No reader means a plain number, a list means the field repeats.
const TRIP = { 1: ['id', text], 3: ['day', text], 5: ['route', text] };
const VEHICLE = { 1: ['id', text] };
const PLACE = { 1: ['lat'], 2: ['lon'], 3: ['bearing'] };
const WORDS = { 1: ['in', [{ 1: ['text', text] }]] }; // once in each language, which with GTT is only Italian
const ALERT = {
  1: ['times', [{ 1: ['from'], 2: ['to'] }]],
  5: ['about', [{ 2: ['route', text], 5: ['stop', text] }]],
  10: ['headline', WORDS],
  11: ['text', WORDS],
};
const ENTITY = {
  3: ['update', { 1: ['trip', TRIP], 3: ['vehicle', VEHICLE] }],
  4: ['position', { 1: ['trip', TRIP], 2: ['place', PLACE], 5: ['at'], 8: ['vehicle', VEHICLE] }],
  5: ['alert', ALERT],
};
const FEED = { 1: ['header', { 3: ['at'] }], 2: ['entities', [ENTITY]] };

// Fixes outside this box are GPS garbage.
const inTurin = ({ lat, lon }) => lat > 44.7 && lat < 45.5 && lon > 7.2 && lon < 8.1;

// For a vehicle that stands or creeps, GTT often sends exactly 0, 90, 180 or 270 degrees, wherever it is heading.
const headingOf = ({ bearing }) => (bearing % 90 ? bearing : undefined);

/** Where the vehicles are: { at, fixes: [{ vehicle, route, lat, lon, bearing, at }] }, with `bearing` only if it is known. */
export function readPositions(bytes) {
  const { header, entities = [] } = parse(bytes);
  const fixes = entities
    .map((entity) => entity.position)
    .filter((p) => p?.vehicle?.id && p.place && inTurin(p.place))
    .map((p) => ({ vehicle: p.vehicle.id, route: p.trip?.route, ...p.place, bearing: headingOf(p.place), at: p.at }));
  return { at: header.at, fixes };
}

/** Which vehicle drives which trip: [{ vehicle, trip, day }]. GTT's own arrival estimates are left aside. */
export function readTrips(bytes) {
  const { entities = [] } = parse(bytes);
  return entities
    .map((entity) => entity.update)
    .filter((u) => u?.vehicle?.id && u.trip?.id && u.trip.day)
    .map((u) => ({ vehicle: u.vehicle.id, trip: u.trip.id, day: u.trip.day }));
}

/**
 * What GTT says about its lines and stops: { at, alerts: [{ from, to, routes, stops, headline, text }] }. `stops` are numbers that
 * GTT only uses itself, and not those on the signs.
 */
export function readAlerts(bytes) {
  const { header, entities = [] } = parse(bytes);
  const wordsOf = (one) => one?.in?.[0]?.text?.trim() ?? '';
  const alerts = entities
    .map((entity) => entity.alert)
    .filter((alert) => wordsOf(alert?.headline))
    .map(({ times = [], about = [], headline, text: more }) => ({
      from: times[0]?.from ?? header.at,
      to: times.at(-1)?.to ?? Infinity,
      routes: [...new Set(about.flatMap(({ route }) => route ?? []))],
      stops: [...new Set(about.flatMap(({ stop }) => stop ?? []))],
      headline: wordsOf(headline),
      text: wordsOf(more),
    }));
  return { at: header.at, alerts };
}

function parse(bytes) {
  let feed;
  try {
    feed = reader(bytes)(FEED, bytes.length);
  } catch (error) {
    throw new Error(`not a live feed: ${error.message}`);
  }
  if (!feed.header?.at) throw new Error('not a live feed: no time in it');
  return feed;
}

/**
 * Gives a function that reads one message after the other: the fields that its `shape` names, up to where it has to `end`. A
 * feed has thousands of them, most only a few bytes long. So they all share what it takes to read them, which leaves the phone
 * half as much to clear away.
 */
function reader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = view.getUint8(at++);
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  };
  const number = (kind) => {
    if (kind === 0) return varint();
    if (kind !== 5 && kind !== 1) throw new Error('it is not protobuf');
    const value = kind === 5 ? view.getFloat32(at, true) : view.getFloat64(at, true);
    at += kind === 5 ? 4 : 8;
    return value;
  };
  return function read(shape, end) {
    const out = {};
    while (at < end) {
      const tag = varint();
      const [name, how] = shape[Math.floor(tag / 8)] ?? [];
      if (tag % 8 !== 2) { // everything but text and messages
        const value = number(tag % 8);
        if (how) throw new Error('it has a number in the wrong place');
        if (name) out[name] = value;
        continue;
      }
      const size = varint();
      const next = at + size;
      if (next > end) throw new Error('it is cut short');
      if (Array.isArray(how)) (out[name] ??= []).push(read(how[0], next));
      else if (typeof how === 'function') out[name] = how(bytes.subarray(at, next));
      else if (how) out[name] = read(how, next);
      at = next;
    }
    if (at > end) throw new Error('it is cut short');
    return out;
  };
}
