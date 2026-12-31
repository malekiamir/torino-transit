// Reads GTT's live feeds. They come as GTFS-Realtime, a protobuf format; only the fields the app needs are read.

const text = (bytes) => new TextDecoder().decode(bytes);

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
    feed = read(bytes, FEED);
  } catch (error) {
    throw new Error(`not a live feed: ${error.message}`);
  }
  if (!feed.header?.at) throw new Error('not a live feed: no time in it');
  return feed;
}

function read(bytes, shape) {
  const out = {};
  for (const [number, value] of fields(bytes)) {
    if (!shape[number]) continue;
    const [name, how] = shape[number];
    if (Array.isArray(how)) (out[name] ??= []).push(read(value, how[0]));
    else if (typeof how === 'function') out[name] = how(value);
    else out[name] = how ? read(value, how) : value;
  }
  return out;
}

/** Each field of a protobuf message: bytes for text and nested messages, a number for everything else. */
function* fields(bytes) {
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
  while (at < bytes.length) {
    const tag = varint();
    const number = Math.floor(tag / 8);
    const kind = tag % 8;
    if (kind === 0) {
      yield [number, varint()];
    } else if (kind === 2) {
      const size = varint();
      if (at + size > bytes.length) throw new Error('it is cut short');
      at += size;
      yield [number, bytes.subarray(at - size, at)];
    } else if (kind === 5) {
      at += 4;
      yield [number, view.getFloat32(at - 4, true)];
    } else if (kind === 1) {
      at += 8;
      yield [number, view.getFloat64(at - 8, true)];
    } else {
      throw new Error('it is not protobuf');
    }
  }
}
