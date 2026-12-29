import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindsOf, lineDrawing, stopsOf, tripDrawing, waysOf } from '../web/core/line.js';
import { Timetable } from '../web/core/timetable.js';
import { along, LAST, stored, TEN, timetable } from './helpers.js';

const DAY = '2026-12-15';
const names = (stops) => stops.map(({ stop }) => stop.name);

test('a line has its ways in both directions, on the day or the next one that it runs', () => {
  const ways = waysOf(timetable(), '4', DAY);
  assert.deepEqual(ways.map(({ direction, heading, pattern, trips }) => [direction, heading, pattern, trips]), [[0, 'Est', 0, 3], [1, 'Ovest', 1, 1]]);
  assert.equal(waysOf(timetable(), '4', '2026-12-19').length, 2); // a Saturday, on which it rests
  assert.equal(waysOf(timetable(), '9', DAY).length, 1); // a round trip
  assert.deepEqual(waysOf(timetable(), '4', '2027-02-01'), []); // after the timetable ends
  assert.deepEqual(waysOf(timetable(), 'X', DAY), []);
});

test('knows on which kinds of day a line runs', () => {
  const kinds = (line, day, trips = stored().trips) => [...kindsOf(new Timetable(stored({ trips, from: '2027-01-11' })), line, day)].sort();
  assert.deepEqual(kinds('4', '2027-01-12'), ['workday']);
  assert.deepEqual(kinds('4', '2027-01-12', { ...stored().trips, E: [0, 0, 0, 0, 0, 36_000, 1] }), ['saturday', 'sunday', 'workday']);
  assert.deepEqual([kinds('X', '2027-01-12'), kinds('4', '2027-03-01')], [[], []]); // no such line, and after the timetable ends
});

test('the way most trips take comes first, and one that hardly any takes is left out', () => {
  const trip = (n, pattern, heading = 0) => [`T${n}`, [0, 0, heading, pattern, pattern, 36_000 + 60 * n, 0]];
  const trips = (rare) => Object.fromEntries([...Array.from({ length: 40 }, (_, n) => trip(n, 0)), ...Array.from({ length: rare }, (_, n) => trip(100 + n, 2, n ? 2 : 1))]);
  const city = (rare) => new Timetable(stored({ trips: trips(rare), times: [stored().times[0], [], [0, 300, 700, 1200]] }));
  assert.deepEqual(waysOf(city(2), '4', DAY).map((way) => way.pattern), [0]); // 2 of 42
  assert.deepEqual(waysOf(city(3), '4', DAY).map((way) => [way.pattern, way.heading]), [[0, 'Est'], [2, 'Giro']]); // 3 of 43, and most of those go to 'Giro'
});

test('every stop comes once, the ends of the main ways are marked, and poles across the street share a name', () => {
  const base = stored();
  const across = Array.from({ length: LAST + 1 }, (_, n) => [`Stop ${n}`, along(n, 20).lat, along(n, 20).lon, 200 + n, 0, '']);
  const back = Array.from({ length: LAST + 1 }, (_, n) => 12 + LAST - n);
  const city = new Timetable({ ...base, stops: [...base.stops, ...across], patterns: [base.patterns[0], back, base.patterns[2]] });
  const stops = stopsOf(city, waysOf(city, '4', DAY));
  assert.equal(stops.length, 2 * (LAST + 1));
  assert.deepEqual(stops.filter((one) => one.end).map(({ stop }) => stop.code), [100, 110, 210, 200]);
  assert.equal(stops.filter((one) => one.named).length, LAST + 1);
  assert.equal(new Set(names(stops.filter((one) => one.named))).size, LAST + 1);
  const loop = stopsOf(city, waysOf(city, '9', DAY));
  assert.deepEqual(names(loop), ['Stop 0', 'Stop 5', 'Corner']); // it starts and ends at the first
});

test('the drawing of a line has one part for every way', () => {
  const { parts, stops } = lineDrawing(timetable(), waysOf(timetable(), '4', DAY));
  assert.deepEqual(parts.map(({ points }) => points.length), [LAST + 1, LAST + 1]);
  assert.equal(stops.length, LAST + 1);
});

test('the drawing of a trip tells what is behind the vehicle and what is ahead', () => {
  const city = timetable();
  const given = city.trip('A');
  const { parts, stops } = tripDrawing(city, { given, leg: 3, ...along(3.5, 12) });
  assert.deepEqual(parts.map(({ passed }) => Boolean(passed)), [true, false]);
  assert.ok(Math.abs(parts[0].points.at(-1)[0] - along(3.5).lon) < 1e-5);
  assert.deepEqual(parts[1].points[0], parts[0].points.at(-1));
  assert.deepEqual(stops.filter((one) => one.passed).map(({ stop }) => stop.id).sort(), [0, 1, 2, 3]);
  const further = tripDrawing(city, { given, leg: 3, ...along(3.5, 12) }, 1110); // the marker has moved on since
  assert.ok(Math.abs(further.parts[0].points.at(-1)[0] - along(3.7).lon) < 1e-5);
  assert.deepEqual(further.stops, stops);
  const waiting = tripDrawing(city, { given, zero: TEN, ...along(0) });
  assert.equal(waiting.stops.some((one) => one.passed), false);
  assert.equal(waiting.parts[1].points.length, LAST + 1);
  assert.equal(tripDrawing(city, along(3)), null);
});

test('on a round trip, the first stop is still ahead until the end', () => {
  const city = timetable();
  const { stops } = tripDrawing(city, { given: city.trip('L'), leg: 1, ...along(5) });
  assert.deepEqual(stops.map(({ stop, passed }) => [stop.name, passed]), [['Stop 0', false], ['Stop 5', true], ['Corner', false]]);
});
