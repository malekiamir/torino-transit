import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DayPlan } from '../web/core/plan.js';
import { timesTo } from '../web/core/reach.js';
import { Stops } from '../web/core/stops.js';
import { Timetable } from '../web/core/timetable.js';
import { arrives, findWays, leaves } from '../web/core/ways.js';
import { along, stored } from './helpers.js';

const TUESDAY = '2026-12-15';
const ten = 10 * 3600;

/** A city around the street of line 4. `lines` adds routes with trips: { id: { mode, stops: [n], times, starts, entry } } */
function city(lines = {}, { stops = [], calendar = [] } = {}) {
  const made = stored();
  made.stops.push(...stops);
  made.calendar.push(...calendar);
  for (const [id, { mode = 'bus', stops: at, times, starts, entry = 0 }] of Object.entries(lines)) {
    made.routes.push([id, id.slice(0, -1), mode, '']);
    made.patterns.push(at);
    made.times.push(times);
    for (const start of starts) {
      made.trips[`${id} ${start}`] = [made.routes.length - 1, 0, 0, made.patterns.length - 1, made.times.length - 1, start, entry];
    }
  }
  const timetable = new Timetable(made);
  return { timetable, stops: new Stops(timetable), plan: new DayPlan(timetable, TUESDAY), at: (n, walk = 0) => ({ stop: timetable.stops[n], walk }) };
}
const describe = (way) => way.rides.map(({ course, trip, on, off }) => `${course.line} ${course.stops[on].name} ${(trip.start + trip.times[on] - ten) / 60} - ${course.stops[off].name}`).join(', ');
const morning = { after: ten - 1800, before: ten + 1800 };

// --- stops ---

test('poles with the same name are one place only when they stand close together', () => {
  const pole = (name, n, code, town = 0) => [name, along(n).lat, along(n).lon, code, town, ''];
  const names = [pole('Nizza', 20, 201), pole('Nizza', 20.5, 202), pole('Nizza', 21, 203), pole('Nizza', 24, 204), pole('Nizza', 20.2, 205, 1), pole('Unserved', 20.3, 206)];
  const { stops } = city({ '1U': { stops: [12, 13, 14, 15, 16], times: [0, 60, 120, 180, 240], starts: [ten] } }, { stops: names });
  assert.deepEqual(stops.places.filter((place) => place.name === 'Nizza').map((place) => place.stops.map((stop) => stop.code)), [[201, 202, 203], [204], [205]]);
  assert.equal(stops.search('unserved').length, 0); // no line stops there
});

test('finds places by the beginnings of words in any order, by the number on the sign, and the busiest first', () => {
  const pole = (name, n, code) => [name, along(n).lat, along(n).lon, code, 0, ''];
  const names = [pole('Palazzo di Città', 20, 201), pole('Città Studi', 25, 202), pole('Porta Nuova', 30, 1030), pole('Porta Susa', 35, 203)];
  const lines = { '1U': { stops: [12, 13, 14, 15], times: [0, 60, 120, 180], starts: [ten] }, '2U': { stops: [15, 12], times: [0, 60], starts: [ten] } };
  const { stops } = city(lines, { stops: names });
  const search = (text) => stops.search(text).map((place) => place.name);
  assert.deepEqual(search('citta'), ['Città Studi', 'Palazzo di Città']); // a name that starts with it goes first
  assert.deepEqual(search('CITTÀ pal'), ['Palazzo di Città']);
  assert.deepEqual(search('porta'), ['Porta Susa', 'Porta Nuova']); // two lines before one
  assert.deepEqual([search('1030'), search('77'), search('  '), search('?')], [['Porta Nuova'], [], [], []]);
});

test('finds a place again by its stop numbers, and says how far stops are to walk', () => {
  const { stops, timetable } = city();
  assert.equal(stops.withCodes([104, 999]).name, 'Stop 4');
  assert.equal(stops.withCodes([999]), null);
  assert.deepEqual(stops.near(timetable.stops[3], 310).map(({ stop, walk }) => [stop.name, walk]), [['Stop 3', 0], ['Stop 2', 300], ['Stop 4', 300]]);
});

// --- the plan of a day ---

test('a day has only the trips that run on it, in order of departure', () => {
  const { timetable } = city({ '4N': { stops: [0, 1], times: [0, 60], starts: [ten], entry: 1 } });
  const lines = (day) => new DayPlan(timetable, day).courses.map(({ line, trips }) => [line, trips.map((trip) => trip.start - ten)]);
  assert.deepEqual(lines(TUESDAY), [['4', [0, 600, 780]], ['4', [1200]], ['9', [0]]]);
  assert.deepEqual(lines('2026-12-19'), [['4', [0]]]); // a Saturday
});

test('the last buses of the night belong to it, though GTT counts them to the day after', () => {
  const { timetable } = city({ N4U: { stops: [0, 9], times: [0, 600], starts: [3.5 * 3600], entry: 1 } }); // half past three on Saturdays and Sundays
  const starts = (day) => new DayPlan(timetable, day).courses.filter(({ line }) => line === 'N4').flatMap(({ trips }) => trips.map((trip) => trip.start / 3600));
  assert.deepEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'].map(starts), [[27.5], [3.5, 27.5], [3.5], []]);
});

test('for whoever asks before four in the morning, the first trips after that belong to the night too', () => {
  const { timetable } = city({ N4U: { stops: [0, 9], times: [0, 600], starts: [4.25 * 3600, 9 * 3600], entry: 0 } });
  const [night] = new DayPlan(timetable, TUESDAY).courses.filter(({ line }) => line === 'N4');
  assert.deepEqual(night.trips.map((trip) => trip.start / 3600), [4.25, 9, 28.25]);
});

test('the last buses of a night in which the clocks change keep their times', () => {
  // Half past three on Sunday 28 March is only two and a half hours after midnight, and on 31 October four and a half.
  for (const [from, saturday, hours] of [['2027-03-22', '2027-03-27', 26.5], ['2027-10-25', '2027-10-30', 28.5]]) {
    const made = new Timetable(stored({ from, trips: { N: [0, 0, 0, 0, 0, 3.5 * 3600, 1] } }));
    assert.deepEqual(new DayPlan(made, saturday).courses[0].trips.map((trip) => trip.start / 3600), [3.5, hours]);
  }
});
test('when GTT leaves the metro out, the nearest day of the same kind stands in', () => {
  const lines = { M1U: { mode: 'metro', stops: [0, 9], times: [0, 300], starts: [ten], entry: 2 }, '7U': { stops: [0, 9], times: [0, 300], starts: [ten], entry: 2 } };
  const { timetable } = city(lines, { calendar: ['000010100000000000000'] }); // Friday 18 and Sunday 20 December
  const plan = (day) => new DayPlan(timetable, day);
  const has = ({ courses }, line) => courses.some((course) => course.line === line);
  assert.deepEqual([plan(TUESDAY).metroDay, has(plan(TUESDAY), 'M1'), has(plan(TUESDAY), '7')], ['2026-12-18', true, false]); // only the metro
  assert.deepEqual([plan('2026-12-18').metroDay, plan('2026-12-27').metroDay, plan('2026-12-19').metroDay], ['2026-12-18', '2026-12-20', null]);
  assert.equal(city().plan.metroDay, null); // a city without one
});

test('a Friday, when the metro runs until one, stands in for other days only if nothing else can', () => {
  const lines = { M1U: { mode: 'metro', stops: [0, 9], times: [0, 300], starts: [ten], entry: 2 }, M1SU: { stops: [0, 9], times: [0, 600], starts: [ten], entry: 3 } };
  const plan = (day, ...calendar) => new DayPlan(city(lines, { calendar }).timetable, day);
  const week = ['1000100'.repeat(3), '1001000'.repeat(3)]; // the metro on Mondays and Fridays, and the bus after it on Mondays and Thursdays
  const days = ['14', '15', '16', '17', '18', '19'].map((day) => plan(`2026-12-${day}`, ...week).metroDay?.slice(8) ?? null);
  assert.deepEqual(days, ['14', '14', '14', '14', '18', null]); // Thursday is nearer to Friday than to Monday
  assert.equal(plan('2026-12-18', '100000000000001000000', '0'.repeat(21)).metroDay, '2026-12-14'); // no Friday has one
  assert.ok(plan('2026-12-16', ...week).courses.some(({ line }) => line === 'M1S')); // the bus comes along with the metro
});

// --- ways ---

test('a direct ride: aboard where one can set out last, off where one is there first', () => {
  const { plan, stops, at } = city();
  const ways = findWays(plan, stops, [at(1, 200), at(2, 30), at(3, 400)], [at(7, 300), at(8, 10), at(9, 200)], morning);
  assert.deepEqual(ways.map(describe), ['4 Stop 2 2 - Stop 8', '4 Stop 2 12 - Stop 8', '4 Stop 2 15 - Stop 8']);
  assert.deepEqual([leaves(ways[0]), arrives(ways[0]), ways[0].walks], [ten + 90, ten + 490, [30, 10]]);
});

test('a trip that has left the nearest stop can still be caught further on', () => {
  const { plan, stops, at } = city();
  const ways = findWays(plan, stops, [at(2, 0), at(5, 60)], [at(8)], { after: ten + 200, before: ten + 400 });
  assert.deepEqual(ways.map(describe), ['4 Stop 5 5 - Stop 8']);
});

test('with a change: every line once, changing where that leaves most time', () => {
  // Line 7 runs along the street two minutes behind line 4, from stop 3 on, and then turns off to the corner.
  const { plan, stops, at } = city({ '7U': { stops: [3, 4, 5, 11], times: [0, 90, 180, 400], starts: [ten + 300, ten + 900] } });
  const ways = findWays(plan, stops, [at(0)], [at(11)], { after: ten, before: ten + 60 });
  assert.deepEqual(ways.map(describe).sort(), [
    '4 Stop 0 0 - Stop 5, 7 Stop 5 8 - Corner', '4 Stop 0 0 - Stop 5, 9 Stop 5 5 - Corner', // at stop 3 or 4 there is less time for the 7
    '9 Stop 0 0 - Corner', '9 Stop 0 0 - Stop 5, 7 Stop 5 8 - Corner',
  ]);
  assert.ok(ways.every((way) => way.walks.length === way.rides.length + 1));
});

test('nobody has to wait for more than forty minutes at a change', () => {
  const later = (minutes) => {
    const { plan, stops, at } = city({ '7U': { stops: [8, 11], times: [0, 60], starts: [ten + 480 + minutes * 60] } });
    return findWays(plan, stops, [at(6)], [at(11)], { after: ten, before: ten + 400 }).length;
  };
  assert.deepEqual([later(40), later(46)], [1, 0]);
});

test('suburban lines, which need another ticket, only come in when nothing else gets there', () => {
  const lines = { '1068E': { stops: [0, 8, 11], times: [0, 60, 120], starts: [ten] } };
  const { plan, stops, at } = city(lines);
  const inTown = findWays(plan, stops, [at(0)], [at(8)], morning);
  assert.ok(inTown.length && inTown.every((way) => way.rides.every((ride) => !ride.course.suburban)));
  assert.deepEqual(findWays(plan, stops, [at(8)], [at(11)], morning).map(describe), ['1068 Stop 8 1 - Corner']);
});

// --- how far everything is ---

test('times to a place count the wait, and use up to two changes or a walk', () => {
  const lines = { '7U': { stops: [8, 11], times: [0, 60], starts: [ten + 1200, ten + 1500] }, '6U': { stops: [12, 2], times: [0, 300], starts: [ten] } };
  const across = ['Stop 8', along(8, 20).lat, along(8, 20).lon, 208, 0, '']; // the other side of the street, where line 6 goes the wrong way
  const { plan, stops, timetable } = city(lines, { stops: [across] });
  const place = timetable.stops[11]; // over a kilometre north of the street, so only line 7 and 9 get there
  const times = timesTo(plan, stops, place, [ten + 1320, ten + 1620]);
  const minutes = (n) => times.get(timetable.stops[n]) / 60;
  assert.equal(minutes(8), 2); // 10:20 for 10:22, and 10:25 for 10:27
  // For 10:22 take the 10:10 (off at 10:18). For 10:27 the 10:13 (off at 10:21, line 7 at 10:25).
  assert.equal(minutes(0), (12 + 14) / 2);
  assert.equal(minutes(11), 0);
  assert.equal(times.get(timetable.stops[12]), 120 + 20); // crosses the street
});
