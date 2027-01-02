import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Planner } from '../web/core/planner.js';
import { Timetable } from '../web/core/timetable.js';
import { along, stored, TEN } from './helpers.js';

const TUESDAY = '2026-12-15';
const ten = 10 * 3600;
const minutes = (seconds) => (seconds - ten) / 60;

/** Line 4 as it was seen before: a trip every minute from 9:00, always on time, at each of its eleven stops. */
const seenAt = (trip, n) => [540 + trip + n, 540 + trip, 100 + n, 0];
const punctual = [{ kind: 'workday', lines: { '4U 0': Array.from({ length: 1100 }, (_, n) => seenAt(Math.floor(n / 11), n % 11)).flat() } }];

/** A planner for the street of line 4, with a trip going east every ten minutes from 10:00. */
async function planner({ sightings = punctual, more = {} } = {}) {
  const made = stored(more);
  delete made.trips.C;
  for (let n = 2; n < 6; n++) made.trips[`A${n}`] = [0, 0, 0, 0, 0, ten + n * 600, 0];
  const engine = { timetable: new Timetable(made), history: { added: 0, sightings: async () => (engine.asked++, sightings) }, asked: 0 };
  const made4 = new Planner(engine);
  await made4.prepare(TEN);
  return { engine, planner: made4, place: (name) => made4.search(name)[0] };
}
const vehicle = (id, { leg, delay }) => ({ given: { id }, leg, delay });

test('to be somewhere by a time, or to go now', async () => {
  const { planner: p, place } = await planner();
  const [from, to] = [place('stop 0'), place('stop 9')];
  const by = p.ways(from, to, { now: TEN, day: TUESDAY, by: ten + 1800 });
  assert.deepEqual([by.late, by.walk, by.ways.length, minutes(by.ways[0].be)], [false, null, 1, 20]);
  const now = p.ways(from, to, { now: TEN + 60 });
  assert.deepEqual([now.day, minutes(now.ways[0].be), minutes(now.ways[0].usual)], [TUESDAY, 10, 19]);
  const tomorrow = p.ways(from, to, { now: TEN, day: '2026-12-16', by: ten - 600 });
  assert.deepEqual([tomorrow.late, tomorrow.ways], [false, []]); // nothing runs that early
});

test('when it is too late to count on it, says so and shows the way for now', async () => {
  const { planner: p, place } = await planner();
  const { late, ways } = p.ways(place('stop 0'), place('stop 9'), { now: TEN + 1300, day: TUESDAY, by: ten + 1800 });
  assert.deepEqual([late, minutes(ways[0].be), minutes(ways[0].usual)], [true, 30, 39]);
  assert.equal(p.ways(place('stop 0'), place('stop 9'), { now: TEN + 86_400, day: '2026-12-17', by: ten + 1800 }).late, false); // that is tomorrow
});

test('as long as one can count on being there in time, it is not too late, though the best moment has passed', async () => {
  const { trips } = stored();
  const { planner: p, place } = await planner({ more: { trips: { ...trips, S: [0, 0, 0, 0, 0, ten + 1240, 0] } } }); // 40 seconds after the 10:20
  const go = (now) => p.ways(place('stop 0'), place('stop 9'), { now: TEN + now, day: TUESDAY, by: ten + 1800 });
  assert.deepEqual([1200, 1220, 1241].map((now) => [go(now).late, go(now).ways[0].legs[0].trips[0].leaves - ten]), [[false, 1200], [false, 1240], [true, 1800]]);
});

test('a short walk between the poles of a stop, which the screen does not mention, is no reason to give up early', async () => {
  const { routes, stops, patterns, paths, times, trips } = stored();
  const { lat, lon } = along(0, 60);
  const more = { // another line leaves from the other pole, in the afternoon
    routes: [...routes, ['6U', '6', 'bus', '']], stops: [...stops, ['Stop 0', lat, lon, 120, 0, '']],
    patterns: [...patterns, [12, 11]], paths: [...paths, ''], times: [...times, [0, 900]], trips: { ...trips, S: [2, 0, 0, 3, 2, ten + 18_000, 0] },
  };
  const { planner: p, place } = await planner({ more });
  const go = (now, from = place('stop 0')) => p.ways(from, place('stop 9'), { now: TEN + now, day: TUESDAY, by: ten + 1800 });
  const [best] = go(1100).ways;
  assert.deepEqual([minutes(best.be), best.walks[0]], [20, 30]);
  assert.deepEqual([go(1190).late, go(1190).ways[0].legs[0].trips[0].leaves - ten], [false, 1200]);
  assert.equal(go(1190, p.placeAt(along(0, 30).lat, along(0, 30).lon)).late, true); // but from where the phone is, a walk is a walk
});

/** What is kept of a way to work it out again. */
const kept = ({ legs, walks }, { day = TUESDAY, by } = {}) => ({
  day, by, walks, leaves: legs[0].trips[0].leaves, legs: legs.map(({ route, direction, on, off }) => ({ route, direction, on: on.code, off: off.code })),
});

test('a way that was chosen can be worked out again, and is the same if nothing has changed', async () => {
  const { planner: p, place } = await planner();
  const [from, to] = [p.placeAt(along(0, 300).lat, along(0, 300).lon), place('stop 9')];
  for (const options of [{ now: TEN - 50_000, day: TUESDAY, by: ten + 1800 }, { now: TEN, day: TUESDAY, by: ten + 1800 }, { now: TEN }]) {
    const [way] = p.ways(from, to, options).ways;
    assert.deepEqual(p.again(kept(way, options), options), way);
  }
});

test('to be there in time, another vehicle takes the place of one that runs too late, as long as one can set out for it', async () => {
  const { planner: p, place } = await planner();
  const way = p.ways(place('stop 3'), place('stop 9'), { now: TEN - 50_000, day: TUESDAY, by: ten + 1800 }).ways[0];
  const again = (now, ...live) => p.again(kept(way, { by: ten + 1800 }), { now: TEN + now, live });
  assert.deepEqual([minutes(way.be), minutes(way.usual)], [23, 29]); // the 10:20, which is at stop 3 at 10:23
  const late = (now) => vehicle('A2', { leg: 0, delay: 300 });
  assert.deepEqual([minutes(again(700, late()).be), again(700, late()).inTime], [13, 1]); // the 10:10 is there at 10:13
  const stuck = again(790, late()); // too late for that one, so what counts is when to be there for the other
  assert.deepEqual([stuck.legs[0].trips[0].leaves, stuck.legs[0].trips[0].delay, stuck.inTime < 0.1], [ten + 1380, 300, true]);
});

test('to leave now, a chosen way stays with its vehicle, also for somebody on the way to the stop, until that has left', async () => {
  const { planner: p, place } = await planner();
  const from = p.placeAt(along(3, 300).lat, along(3, 300).lon); // five minutes from stop 3
  const way = p.ways(from, place('stop 9'), { now: TEN }).ways[0];
  assert.deepEqual([minutes(way.be), way.walks[0]], [13, 300]);
  const again = (now, ...live) => p.again(kept(way), { now: TEN + now, live });
  assert.equal(minutes(again(600).be), 13); // setting out at 10:10 would be too late, but they are on the way
  assert.equal(minutes(again(600, vehicle('B', { leg: 0, delay: 200 })).legs[0].trips[0].delay + ten), 200 / 60);
  assert.equal(minutes(again(900, vehicle('B', { leg: 2, delay: 200 })).be), 15);
  assert.equal(again(900), null); // it was due at 10:13, and nobody has seen it
  assert.equal(again(700, vehicle('B', { leg: 3, delay: -90 })), null); // it was early
});

test('a chosen way is given up when its stop, its line or its day is gone', async () => {
  const { routes, trips } = stored();
  const { planner: p, place } = await planner({ more: { routes: [...routes, ['M1', 'M1', 'metro', '']], trips: { ...trips, S: [2, 0, 0, 0, 0, ten + 1200, 0] } } });
  const options = { now: TEN - 50_000, day: TUESDAY, by: ten + 1800 };
  const ways = p.ways(place('stop 0'), place('stop 9'), options).ways.map((way) => kept(way, options));
  const [tram, metro] = ['4U', 'M1'].map((route) => ways.find(({ legs }) => legs[0].route === route));
  const change = (more) => p.again({ ...tram, legs: [{ ...tram.legs[0], ...more }] }, options);
  assert.ok(change({}));
  assert.deepEqual([change({ on: 999 }), change({ off: 999 }), change({ route: '5U' }), change({ direction: 1 })], Array(4).fill(null));
  // Another day lends its metro to one on which GTT forgot it, but not to one that GTT has not planned yet.
  assert.deepEqual(['2026-12-16', '2027-01-12'].map((day) => Boolean(p.again({ ...metro, day }, options))), [true, false]);
});

test('a vehicle on the road today says nothing about the same trip of another day', async () => {
  const { planner: p, place } = await planner();
  const options = { now: TEN + 600, day: '2026-12-16', by: ten + 1800 };
  const [way] = p.ways(place('stop 0'), place('stop 9'), options).ways;
  assert.deepEqual(p.again(kept(way, options), { ...options, live: [vehicle('A2', { leg: 4, delay: 900 })] }), way);
});

test('live vehicles count: a late one can still be caught, one that has passed is gone', async () => {
  const { planner: p, place } = await planner();
  const go = (...live) => p.ways(place('stop 3'), place('stop 9'), { now: TEN + 300, live }).ways[0];
  const late = go(vehicle('A', { leg: 1, delay: 240 }));
  assert.deepEqual([late.legs[0].basis, late.legs[0].trips[0].delay, Math.round(minutes(late.usual))], ['live', 240, 13]);
  assert.equal(minutes(go(vehicle('A', { leg: 3, delay: 120 })).usual), 19); // the 10:00 has just left stop 3
  assert.equal(minutes(go().usual), 19); // nobody knows where the 10:00 is, so do not count on it
});

test('in the Christmas holidays, how vehicles went on at that hour of a normal workday says nothing', async () => {
  const later = (change) => ({ '4U 0': Array.from({ length: 50 }, (_, n) => [595, 590 + n / 100, 101, 0, 605, 590 + n / 100, 105, change]).flat() });
  const sightings = [{ day: TUESDAY, kind: 'workday', lines: later(300) }, { day: '2026-12-28', kind: 'holidays', lines: later(0) }];
  const { engine, planner: p, place } = await planner({ sightings });
  const now = TEN + 14 * 86_400 + 240;
  engine.history.added = 1;
  await p.prepare(now);
  const [{ usual }] = p.ways(place('stop 3'), place('stop 9'), { now, live: [vehicle('A', { leg: 2, delay: 120 })] }).ways;
  assert.equal(minutes(usual), 11); // two minutes late now and then as well, and not five more
});

test('short trips are walked, and nobody rides to walk as far', async () => {
  const { planner: p, place } = await planner();
  const go = (to, now, by) => p.ways(place('stop 0'), place(to), { now, day: TUESDAY, by });
  assert.deepEqual([go('stop 3', TEN).walk, go('stop 3', TEN).ways.length], [900, 1]);
  assert.equal(go('stop 2', TEN + 30).ways.length, 0); // ten minutes on foot, and the next tram is there at 10:12
  assert.equal(go('stop 2', TEN, ten + 1320).ways.length, 1); // the 10:20 is there at 10:22
  assert.equal(go('stop 2', TEN, ten + 1319).ways.length, 0); // the 10:10 would do, but on foot one can set out at 10:12
});

test('any point on the map can be a start, also when the next stop is far', async () => {
  const { planner: p, place } = await planner();
  const at = (n, aside) => { const { lat, lon } = along(n, aside); return p.placeAt(lat, lon); };
  assert.equal(p.ways(at(0, 200), place('stop 9'), { now: TEN }).ways[0].legs[0].on.name, 'Stop 0');
  assert.equal(p.ways(at(0, 900), place('stop 9'), { now: TEN }).ways.length, 1);
  assert.deepEqual(p.ways(at(0, 5000), place('stop 9'), { now: TEN }).ways, []);
});

test('ranks neighbourhoods and towns by the timetable, or by what was seen once that is enough', async () => {
  const named = stored().stops.map((stop, n) => (n < 5 ? [...stop.slice(0, 4), 1, ''] : stop));
  const more = { towns: ['Torino', 'Collegno'], stops: named };
  const { planner: p, place } = await planner({ more, sightings: [] });
  const planned = p.areas(place('stop 10'), { day: TUESDAY, by: ten + 2400 });
  // The street runs from Cenisia along the edge of Pozzo Strada to Parella. Five stops at its far end are not a town.
  assert.deepEqual(planned.map(({ name }) => name), ['Cenisia', 'Pozzo Strada', 'Parella']);
  assert.ok(planned.every(({ inTown, safe }) => inTown && safe === null));
  assert.ok(planned[0].usual < planned[1].usual && planned[0].place.name.startsWith('Stop'));
  const list = Array.from({ length: 300 }, (_, n) => [600 + (n % 30), 600 + n / 1000, 105 + (n % 6), n % 10 < 2 ? 420 : 0]).flat();
  const ranked = async (lines) => {
    const seen = await planner({ more, sightings: [{ kind: 'workday', lines }] });
    return seen.planner.areas(seen.place('stop 10'), { day: TUESDAY, by: ten + 2400 });
  };
  const known = await ranked({ '4U 0': list, '4U 1': list });
  assert.deepEqual(known.map(({ usual }) => usual), planned.map(({ usual }) => usual)); // usually on time
  assert.ok(known[1].safe > known[1].usual); // but one time in five seven minutes late
  const evening = list.map((value, n) => (n % 4 < 2 ? value + 600 : value));
  assert.deepEqual(await ranked({ '4U 0': evening, '4U 1': evening }), planned); // says nothing about mornings
  const late = list.map((value, n) => (n % 4 === 3 ? 420 : value));
  assert.deepEqual(await ranked({ '9U 0': late }), planned); // what was seen of other lines is not enough for a ranking
});

test('ways that one should have set out for already are left out', async () => {
  const { routes, patterns, paths, times, trips } = stored();
  const five = { routes: [...routes, ['5U', '5', 'bus', '']], patterns: [...patterns, [0, 9]], paths: [...paths, ''], times: [...times, [0, 900]], trips: { ...trips, S: [2, 0, 0, 3, 2, ten + 720, 0] } };
  const { planner: p, place } = await planner({ more: five });
  // To be there by 10:30, there is line 4 at 10:20 and line 5 at 10:12.
  const at = (now) => p.ways(place('stop 0'), place('stop 9'), { now, day: TUESDAY, by: ten + 1800 }).ways.map((way) => way.legs[0].line);
  assert.deepEqual([at(TEN + 600), at(TEN + 780)], [['4', '5'], ['4']]);
});

test('says so when GTT has not planned the wanted day yet', async () => {
  const { planner: p, place } = await planner();
  const go = (to) => p.ways(place('stop 0'), place(to), { now: TEN, day: '2027-01-05', by: ten });
  assert.deepEqual(go('stop 9'), { day: '2027-01-05', walk: null, ways: [], late: false, unplanned: true });
  assert.equal(go('stop 2').walk, 600);
  assert.deepEqual([p.covers(TUESDAY), p.covers('2027-01-05')], [true, false]);
});

test('a stop where nothing runs that day does not hide the next one', async () => {
  const { routes, stops, patterns, paths, times, trips } = stored();
  const [lonely, further] = [[0, 900], [0, 1300]].map(([n, aside]) => along(n, aside));
  const more = {
    routes: [...routes, ['6U', '6', 'bus', '']], stops: [...stops, ['Lonely', lonely.lat, lonely.lon, 201, 0, ''], ['Further', further.lat, further.lon, 202, 0, '']],
    patterns: [...patterns, [12, 13]], paths: [...paths, ''], times: [...times, [0, 60]], trips: { ...trips, S: [2, 0, 0, 3, 2, ten, 1] }, // on weekends
  };
  const { planner: p, place } = await planner({ more });
  assert.deepEqual(p.ways(place('lonely'), place('stop 9'), { now: TEN }).ways.map((way) => way.legs[0].line), ['4']);
});

test('a longer walk is better than no way at all', async () => {
  const { routes, stops, patterns, paths, times, trips } = stored();
  const [home, away] = [[2, 1100], [2, 1400]].map(([n, aside]) => along(n, aside));
  const more = {
    routes: [...routes, ['6U', '6', 'bus', '']], stops: [...stops, ['Home', home.lat, home.lon, 201, 0, ''], ['Away', away.lat, away.lon, 202, 0, '']],
    patterns: [...patterns, [12, 13]], paths: [...paths, ''], times: [...times, [0, 60]], trips: { ...trips, S: [2, 0, 0, 3, 2, ten, 0] },
  };
  const { planner: p, place } = await planner({ more });
  // Line 6 leaves from the door, but only line 4, almost twenty minutes on foot, goes to stop 9.
  const [way] = p.ways(place('home'), place('stop 9'), { now: TEN }).ways;
  assert.deepEqual([way.legs[0].line, way.legs[0].on.name, way.walks[0]], ['4', 'Stop 3', 1140]); // where one has a minute more
  assert.equal(p.ways(place('home'), place('away'), { now: TEN - 60 }).ways[0].legs[0].line, '6');
});

test('says on how many days the phone saw vehicles run', async () => {
  assert.equal((await planner({ sightings: [...punctual, { kind: 'sunday', lines: {} }, ...punctual] })).planner.days, 2);
});

test('reads the record again only now and then, and starts over with a new timetable', async () => {
  const { engine, planner: p } = await planner();
  await p.prepare(TEN + 700);
  assert.equal(engine.asked, 1); // nothing new
  engine.history.added = 1;
  await p.prepare(TEN + 720);
  assert.equal(engine.asked, 2);
  engine.history.added = 2;
  await p.prepare(TEN + 740);
  assert.equal(engine.asked, 2); // too soon
  await p.prepare(TEN + 800);
  assert.equal(engine.asked, 3);
  engine.timetable = new Timetable(stored({ stops: stored().stops.map(([name, ...rest]) => [name.replace('Stop', 'Halt'), ...rest]) }));
  await p.prepare(TEN + 710);
  assert.deepEqual([p.search('stop').length, p.search('halt').length, p.placeWith([103]).name], [0, 11, 'Halt 3']);
});

test('the next departures from a stop, with live delays, and without what has left', async () => {
  const { planner: p, engine } = await planner();
  const at = (code) => engine.timetable.stops.find((stop) => stop.code === code);
  const board = (code, now, ...live) => p.departures(at(code), { now: TEN + now, live }).next.map((one) => [one.line, one.heading, (one.at - TEN) / 60, one.delay]);
  // Line 4 is at stop 3 three minutes after it leaves; the 10:20 to the west comes by at 10:27.
  assert.deepEqual(board(103, 0), [['4', 'Est', 3, null], ['4', 'Est', 13, null], ['4', 'Est', 23, null], ['4', 'Ovest', 27, null]]);
  const live = (id, more) => ({ given: { id }, ...more });
  assert.deepEqual(board(103, 600, live('A', { leg: 1, delay: 540 }), live('B', { leaves: TEN + 600 })).slice(0, 2), [['4', 'Est', 12, 540], ['4', 'Est', 13, null]]);
  assert.deepEqual(board(103, 100, live('A', { leg: 3, delay: -90 }))[0], ['4', 'Est', 13, null]); // it was early and has left
  const away = (...live) => p.departures(at(103), { now: TEN + 600, live }).next[0].away;
  assert.deepEqual([away(live('A', { leg: 1, delay: 540 })), away(live('A', { leg: 2, delay: 540 })), away(live('B', { leaves: TEN + 590 })), away()], [2, 1, null, null]);
  assert.deepEqual(board(110, 0), [['4', 'Ovest', 20, null]]); // nobody gets on where the others end
  assert.deepEqual(board(111, 0), [['9', 'Giro', 700 / 60, null]]);
  assert.deepEqual([...p.departures(at(105), { now: TEN }).lines].sort(), ['4', '9']);
  const saturday = p.departures(at(105), { now: TEN + 4 * 86_400 });
  assert.deepEqual([saturday.lines.size, saturday.next], [0, []]);
});

/** What leaves near a spot on the street of line 4, as { 103: ['4 Est 3 13'] }: the minutes until the next one and the one after. */
function around(p, spot, now, { metresAside = 0, ...more } = {}) {
  const { lat, lon } = along(spot, metresAside);
  const { stops, ...rest } = p.nearby(p.placeAt(lat, lon), { now: TEN + now, ...more });
  const wait = (at) => Math.round((at - TEN - now) / 60);
  return { ...rest, stops: Object.fromEntries(stops.map(({ stop, next }) => [`at ${stop.code}`, next.map((one) => [one.line, one.heading, wait(one.at), one.then && wait(one.then)].join(' '))])) };
}

test('near a place, each trip counts at the nearest stop where one can get on, and one row tells a line and where it goes', async () => {
  const { planner: p } = await planner();
  // Stops 2, 3 and 4 are within 500 metres, and every trip of line 4 calls at all of them.
  assert.deepEqual(around(p, 3.1, 0), { stops: { 'at 103': ['4 Est 3 13', '4 Ovest 27 '] }, within: 500, later: false });
  // At the end of the street nobody gets on a trip to the east, but at the stop before it, one can.
  assert.deepEqual(around(p, 10, 0).stops, { 'at 110': ['4 Ovest 20 '], 'at 109': ['4 Est 9 19'] });
  // Line 9 leaves from stop 0 as well. Trips to the west end there, so they count at the stop before.
  assert.deepEqual(around(p, 0, 0).stops, { 'at 100': ['4 Est 0 10', '9 Giro 0 '], 'at 101': ['4 Ovest 29 '] });
});

test('near a place, the nearest stop comes first, and the walk is in seconds', async () => {
  const { planner: p } = await planner({ more: { patterns: [[0, 1, 2, 3], stored().patterns[1], stored().patterns[2]], times: [[0, 60, 120, 180], stored().times[0], stored().times[1]], trips: {
    A: [0, 0, 0, 0, 0, ten, 0], W: [0, 1, 1, 1, 1, ten + 300, 0], L: [1, 0, 2, 2, 2, ten, 0],
  } } });
  const { stops } = p.nearby(p.placeAt(along(2.6).lat, along(2.6).lon), { now: TEN });
  // The trips to the east end at stop 3, so the nearest stop for them is the second.
  assert.deepEqual(stops.map(({ stop, walk, next }) => [stop.code, walk, next.map((one) => one.heading)]), [[103, 120, ['Ovest']], [102, 180, ['Est']]]);
});

test('near a place, only what one can still catch on foot is listed, or misses by less than a minute', async () => {
  const { planner: p } = await planner();
  // Half way between stops 3 and 4 one walks for 150 seconds. The trip of 10:00 leaves stop 3 at 10:03.
  const first = (spot, now) => Object.values(around(p, spot, now).stops)[0][0];
  assert.deepEqual([first(3.49, 0), first(3.49, 80), first(3.49, 100)], ['4 Est 3 13', '4 Est 2 12', '4 Est 11 21']);
  assert.deepEqual([first(3, 205), first(3, 215)], ['4 Est 0 10', '4 Est 9 19']); // right at the stop, it has gone after half a minute
});

test('near a place, live delays count, and tell which vehicle it is', async () => {
  const { planner: p } = await planner();
  const live = [{ id: '7', given: { id: 'A' }, leg: 1, delay: 240 }, { id: '8', given: { id: 'B' }, leaves: TEN + 600 }];
  const { lat, lon } = along(3);
  const [{ next: [one] }] = p.nearby(p.placeAt(lat, lon), { now: TEN + 300, live }).stops;
  assert.deepEqual([one.vehicle, one.delay, one.away, one.at - TEN, one.then - TEN], ['7', 240, 2, 420, 780]);
  const [{ next: [other] }] = p.nearby(p.placeAt(lat, lon), { now: TEN + 500, live }).stops;
  assert.deepEqual([other.vehicle, other.delay, other.at - TEN], [null, null, 780]); // it waits for its time, so nobody knows more than the timetable
  const [{ next: [late] }] = p.nearby(p.placeAt(lat, lon), { now: TEN + 660, live: [live[1]] }).stops;
  assert.deepEqual([late.vehicle, late.delay, late.away, late.at - TEN], ['8', 60, null, 840]); // it should have left
});

test('near a place, trips also count at the next stop if the nearest one may be closed', async () => {
  const { planner: p } = await planner();
  const isDoubtful = ({ code }) => code === 103;
  assert.deepEqual(around(p, 3.1, 0, { isDoubtful }).stops, { 'at 103': ['4 Est 3 13', '4 Ovest 27 '], 'at 104': ['4 Est 4 14', '4 Ovest 26 '] });
});

test('near a place, it looks further if nothing leaves within the hour, and then later', async () => {
  const { planner: p } = await planner();
  // 700 metres beside the street. The corner where line 9 stops is 30 metres further away than stop 3.
  const aside = (now) => around(p, 3, now, { metresAside: 700 });
  assert.deepEqual(aside(0), { stops: { 'at 103': ['4 Est 13 23', '4 Ovest 27 '], 'at 111': ['9 Giro 12 '] }, within: 1200, later: false });
  assert.deepEqual(around(p, 3, -7200), { stops: { 'at 103': ['4 Est 123 133', '4 Ovest 147 '] }, within: 500, later: true });
  assert.deepEqual(aside(-7200), { stops: { 'at 103': ['4 Est 123 133', '4 Ovest 147 '], 'at 111': ['9 Giro 132 '] }, within: 1200, later: true });
  assert.deepEqual(around(p, 3, 3 * 3600), { stops: {}, within: 1200, later: true }); // nothing leaves any more
  assert.deepEqual(around(p, 3, 0, { metresAside: 3000 }), { stops: {}, within: null, later: true }); // there is no stop
});

test('a vehicle that should have left its terminus is still to come, and gets later by the minute', async () => {
  const { planner: p, engine, place } = await planner();
  const live = [{ given: { id: 'A' }, leaves: TEN, delay: 100 }];
  const next = (code, now) => {
    const [one] = p.departures(engine.timetable.stops.find((stop) => stop.code === code), { now: TEN + now, live }).next;
    return [one.at - TEN, one.delay];
  };
  assert.deepEqual([next(100, 120), next(103, 120), next(103, 400)], [[120, 120], [300, 120], [580, 400]]);
  const [{ legs: [{ basis, trips }], usual }] = p.ways(place('stop 3'), place('stop 9'), { now: TEN + 240, live }).ways;
  assert.deepEqual([basis, trips[0].leaves - ten, trips[0].delay, Math.round(minutes(usual))], ['live', 180, 240, 13]);
  // Who stands at the terminus gets it for sure. Further on one has to allow for it making up time.
  const go = (from) => p.ways(place(from), place('stop 10'), { now: TEN + 180, live }).ways[0];
  const [first, later] = [go('stop 0'), go('stop 6')];
  assert.deepEqual([first.be - ten, first.legs[0].trips.map(({ id, odds }) => [id, odds])], [180, [['A', 1]]]);
  assert.ok(later.be < ten + 6 * 60 + 180 && later.legs[0].trips[0].id === 'A', `${later.be - ten}`);
});

test('in the small hours the first trips of the morning are the next ones, but not during the day before', async () => {
  // On Sunday there is only line 9, at five in the morning, and on Monday line 4 begins at half past four.
  const { planner: p, engine, place } = await planner({ more: { trips: { ...stored().trips, M: [0, 0, 0, 0, 0, 4.5 * 3600, 0], S: [1, 0, 2, 2, 1, 5 * 3600, 1] } } });
  const sunday = TEN + 5 * 86_400;
  const card = (hours) => {
    const { lines, next } = p.departures(engine.timetable.stops[0], { now: sunday + hours * 3600 });
    return [[...lines].sort(), next.map(({ at }) => (at - sunday) / 3600)];
  };
  assert.deepEqual([2, 14.9, 16.5].map(card), [[['9'], []], [['9'], []], [['4', '9'], [18.5]]]); // noon, nearly one at night, half past two
  const [way] = p.ways(place('stop 0'), place('stop 9'), { now: sunday + 17 * 3600 }).ways;
  assert.equal(way.legs[0].trips[0].leaves / 3600, 28.5);
  const again = (hours) => p.again(kept(way, { day: '2026-12-20' }), { now: sunday + hours * 3600 });
  assert.deepEqual(again(17), way);
  assert.deepEqual([18.2, 18.6].map((hours) => again(hours)?.be), [way.be, undefined]); // Monday has begun
});

test('departures go by the timetable of the moment', async () => {
  const { planner: p, engine } = await planner();
  const [stop] = engine.timetable.stops;
  assert.equal(p.departures(stop, { now: TEN }).next.length, 4);
  const { stops } = stored();
  engine.timetable = new Timetable(stored({ trips: { Z: [0, 0, 0, 0, 0, ten + 60, 0] } }));
  assert.deepEqual(p.departures(engine.timetable.stops[0], { now: TEN }).next.map((one) => one.at - TEN), [60]);
  assert.deepEqual(p.departures(stop, { now: TEN }).next.map((one) => one.at - TEN), [60]); // its card was opened before
  engine.timetable = new Timetable(stored({ stops: stops.map(([name, lat, lon, code, ...rest]) => [name, lat, lon, code + 50, ...rest]) }));
  assert.deepEqual(p.departures(stop, { now: TEN }), { lines: new Set(), next: [] }); // GTT has given it up
});
