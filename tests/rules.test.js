// Rules that would be easy to break without another test noticing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advise } from '../web/core/advice.js';
import { Board } from '../web/core/board.js';
import { dayStart, kindOfDay, kindOfTraffic, nextAt, serviceDay } from '../web/core/clock.js';
import { heat } from '../web/core/heat.js';
import { DayPlan } from '../web/core/plan.js';
import { Planner } from '../web/core/planner.js';
import { Stops } from '../web/core/stops.js';
import { Timetable } from '../web/core/timetable.js';
import { at, spread, Usual } from '../web/core/usual.js';
import { along, fix, report, stored, TEN, timetable } from './helpers.js';

const TUESDAY = '2026-12-15';
const ten = 10 * 3600;
const list = (length, make) => Array.from({ length }, (_, n) => make(n));
const minutes = (seconds) => (seconds - ten) / 60;
const known = (...values) => ({ delays: spread(values), seen: 100 });
const names = (ways) => ways.map((way) => way.legs.map((leg) => leg.line).join('+'));

// --- advice ---

/** Line 4 every ten minutes from 10:00, line 8 along the same stops at a pace of its own, and line 7 from stop 5 to the corner. */
function city({ eight = [], pace = 60, seven = [] } = {}) {
  const made = stored();
  for (const id of ['B', 'C', 'W', 'L']) delete made.trips[id];
  for (let n = 1; n < 6; n++) made.trips[`A${n}`] = [0, 0, 0, 0, 0, ten + n * 600, 0];
  made.routes.push(['7U', '7', 'bus', ''], ['8U', '8', 'bus', '']);
  made.patterns.push([5, 11]);
  made.times.push([0, 240], list(11, (n) => n * pace));
  seven.forEach((start, n) => (made.trips[`S${n}`] = [2, 0, 2, 3, 2, start, 0]));
  eight.forEach((start, n) => (made.trips[`E${n}`] = [3, 0, 2, 0, 3, start, 0]));
  const table = new Timetable(made);
  const plan = new DayPlan(table, TUESDAY);
  const spot = ([n, walk = 0]) => ({ stop: table.stops[n], walk });
  return (from, to, options) => advise(plan, new Stops(table), from.map(spot), [spot(to)], options);
}

test('the way one can set out for last comes first, and one ten minutes worse is not worth saying', () => {
  const by = { until: ten + 1800 };
  assert.deepEqual(names(city({ eight: [ten + 1320], pace: 45 })([[0]], [8], by)), ['8', '4']); // 10:22, then 10:20
  assert.deepEqual(names(city({ eight: [ten + 1200], pace: 70 })([[0]], [8], by)), ['4', '8']); // both at 10:20, but the 4 is there first
  assert.deepEqual(names(city({ eight: [ten + 720] })([[0]], [8], by)), ['4', '8']); // eight minutes earlier
  assert.deepEqual(names(city({ eight: [ten + 540] })([[0]], [8], by)), ['4']); // eleven
  const [best, other] = city({ eight: [ten + 1320], pace: 45 })([[0]], [8], by);
  assert.deepEqual([best, other].map((way) => way.legs[0].trips.map((trip) => minutes(trip.leaves))), [[22], [20]]); // each its own trips
});

test('to go now, what counts is when one is there nine times out of ten, not when one usually is', () => {
  const usual = (run, n) => (run.course.line === '8' && n ? known(...list(10, (k) => (k < 7 ? 0 : 600))) : null);
  const ways = city({ eight: [ten + 660], pace: 30 })([[0]], [8], { now: ten + 600, usual });
  assert.deepEqual([names(ways)[0], minutes(ways[0].usual), minutes(ways.at(-1).usual)], ['4', 18, 15]);
});

test('to go now, the walk to the stop comes first', () => {
  assert.equal(minutes(city()([[0, 240]], [8], { now: ten + 420 })[0].be), 20); // there at 10:11, so the 10:10 is gone
});

test('of two ways that end in the same vehicle, the one without a change comes first', () => {
  // Line 7 leaves stop 5 at 10:17, which is ten minutes on foot or five on line 4.
  assert.deepEqual(names(city({ seven: [ten + 1020] })([[3], [5, 600]], [11], { now: ten })), ['7']);
});

test('a live delay counts more than the usual one', () => {
  const [way] = city()([[0]], [8], { now: ten, live: () => ({ ...known(30), live: true, now: 30 }), usual: () => known(300) });
  assert.deepEqual([way.legs[0].basis, way.legs[0].trips[0].delay], ['live', 30]);
});

test('every vehicle has its own luck', () => {
  // Both are three minutes late every other time. The 10:07 is missed only when line 4 is and line 7 is not: one time in four.
  const usual = () => known(...list(19, (k) => (k < 9 ? 0 : 180)));
  const [way] = city({ seven: [ten + 420, ten + 1020] })([[0]], [11], { now: ten - 60, usual });
  assert.equal(Math.round(20 * way.legs[1].trips[0].odds), 15);
});

test('sightings of the line elsewhere come last, and the time that counts is that at the stop', () => {
  const day = (...sightings) => [{ kind: 'workday', lines: { '4U 0': sightings.flatMap(([minute, stop, delay], n) => [minute, 600 + n / 1000, stop, delay]) } }];
  const [course] = new DayPlan(timetable(), TUESDAY).courses;
  const typical = (n, ...sightings) => at(new Usual(day(...sightings)).delays(course, course.trips[0], n, 'workday')?.delays ?? [NaN], 0.5);
  const elsewhere = list(40, () => [600, 555, 300]); // a stop that this trip does not serve
  assert.equal(new Usual(day(...elsewhere)).delays(course, course.trips[0], 2, 'workday').others, false);
  assert.deepEqual([typical(2, ...elsewhere), typical(2, ...elsewhere, ...list(40, () => [710, 103, 60]))], [300, 60]);
  assert.equal(typical(2, ...list(40, () => [650, 106, 60]), ...list(40, () => [600, 107, 300])), 60); // four stops away, but not five
  assert.equal(typical(10, ...list(40, () => [670, 110, 60]), ...list(40, () => [715, 110, 300])), 60); // at 10:10, not at 10:00
});

test('for a line hardly seen, those count that had been on their way for as long, whatever their delay', () => {
  const lines = { '9U 0': list(40, (n) => [640, 618 + n / 1000, 555, 1200]).flat() }; // two minutes into the trip, and twenty late
  const [course] = new DayPlan(timetable(), TUESDAY).courses;
  assert.equal(new Usual([{ kind: 'workday', lines }]).delays(course, course.trips[0], 2, 'workday').delays[9], 1200);
});

// --- planning ---

/** A planner for line 4, every ten minutes from 10:00, and what others were seen to do at that hour. */
async function planner(more = {}) {
  const made = stored(more);
  for (let n = 1; n < 6; n++) made.trips[`A${n}`] = [0, 0, 0, 0, 0, ten + n * 600, 0];
  const lines = { '9U 0': list(300, (n) => [600 + (n % 30), 599 + (n % 30) - (n % 10) + n / 1000, 555, n % 60]).flat() };
  const p = new Planner({ timetable: new Timetable(made), history: { added: 0, sightings: async () => [{ kind: 'workday', lines }] } });
  await p.prepare(TEN);
  return { p, place: (name) => p.search(name)[0] };
}

test('the metro counts as punctual, whatever the other lines do', async () => {
  const go = async (mode) => {
    const { p, place } = await planner({ routes: [['4U', '4', mode, ''], ['9U', '9', 'bus', '']] });
    const [way] = p.ways(place('stop 0'), place('stop 9'), { now: TEN, day: TUESDAY, by: ten + 1800 }).ways;
    return [way.legs[0].basis, way.usual === way.sure];
  };
  assert.deepEqual([await go('tram'), await go('metro')], [['others', false], ['plan', true]]);
});

test('a live delay is less certain the longer it still takes, and says nothing about tomorrow', async () => {
  const { p, place } = await planner();
  const live = [{ given: { id: 'A' }, leg: 1, delay: 240 }];
  const go = (to) => p.ways(place('stop 3'), place(to), { now: TEN + 300, live }).ways[0];
  const doubt = [go('stop 7'), go('stop 10')].map((way) => way.sure - way.usual);
  assert.deepEqual(doubt, [177, 212]); // it grows like the root of the minutes it takes and one more: here seven, and ten
  const tomorrow = p.ways(place('stop 3'), place('stop 9'), { now: TEN + 300, day: '2026-12-16', by: ten + 900, live });
  assert.notEqual(tomorrow.ways[0].legs[0].basis, 'live');
});

test("GTT's numbers of suburban lines end in E", () => {
  const suburban = (id) => new DayPlan(new Timetable(stored({ routes: [[id, '4', 'bus', ''], ['9U', '9', 'bus', '']] })), TUESDAY).courses[0].suburban;
  assert.deepEqual([suburban('4U'), suburban('1068E')], [false, true]);
});

// --- the clock ---

test('every holiday is a Sunday, and the day ends at four in the morning', () => {
  const holidays = ['2027-01-01', '2027-01-06', '2028-04-25', '2028-05-01', '2028-06-02', '2027-06-24', '2028-08-15', '2027-10-04', '2027-11-01', '2027-12-08', '2028-12-25', '2028-12-26'];
  assert.deepEqual(holidays.filter((day) => kindOfDay(day) !== 'sunday' || new Date(day).getUTCDay() === 0), []); // none is one anyway
  assert.deepEqual(['2024-04-01', '2025-04-21', '2027-03-29', '2028-04-17', '2029-04-02', '2030-04-22'].map(kindOfDay), list(6, () => 'sunday')); // Easter Mondays
  const morning = dayStart('2026-12-16') + 4 * 3600;
  assert.deepEqual([serviceDay(morning - 1), serviceDay(morning)], ['2026-12-15', '2026-12-16']);
});

test('for how late vehicles run, workdays in the Christmas holidays are a kind of their own', () => {
  const days = ['2026-12-22', '2026-12-23', '2026-12-26', '2026-12-31', '2027-01-02', '20270105', '2027-01-07'];
  assert.deepEqual(days.map(kindOfTraffic), ['workday', 'holidays', 'sunday', 'holidays', 'saturday', 'holidays', 'workday']);
  assert.equal(new DayPlan(timetable(), '2026-12-29').kind, 'holidays');
});

test('a time up to four belongs to the night after the day, and one that is over to tomorrow', () => {
  const go = (time, hour) => {
    const { day, by } = nextAt(time, dayStart(TUESDAY) + hour * 3600);
    return [day.slice(8), by / 3600];
  };
  assert.deepEqual([go('09:00', 8.5), go('09:00', 8.9), go('03:30', 23), go('03:30', 27), go('04:00', 27)], [['15', 9], ['16', 9], ['15', 27.5], ['15', 27.5], ['16', 4]]);
});

// --- the live picture ---

/** The only vehicle of a look. */
const look = (board, seconds, spot, reports = []) => board.look({ at: TEN + seconds, fixes: [fix('1U', TEN + seconds, spot)] }, reports).vehicles[0];

test('an area is named after the stop where most was seen', () => {
  const near = stored().stops.map((stop, n) => (n === 1 ? ['Stop 1', along(0.2).lat, along(0.2).lon, 101, 0, ''] : stop));
  const sightings = [600, 600, 100, 0, 601, 600, 101, 0, 611, 600, 101, 0];
  assert.deepEqual(heat([{ lines: { '4U 0': sightings } }], new Timetable(stored({ stops: near }))).map((cell) => cell.name), ['Stop 1']);
});

test('the closest pairs come first, and each vehicle belongs to the one right in front', () => {
  const made = stored();
  for (let n = 2; n < 5; n++) made.trips[`A${n}`] = [0, 0, 0, 0, 0, ten + n * 600, 0];
  const cars = [['1U', 'A', 9.2], ['2U', 'B', 8.2], ['3U', 'A2', 7.8]]; // the first 18 minutes late, the third on time
  const fixes = cars.map(([id, , spot]) => fix(id, TEN + 1668, along(spot)));
  const { bunches } = new Board(new Timetable(made)).look({ at: TEN + 1668, fixes }, cars.map(([id, trip]) => report(id, trip)));
  assert.deepEqual(bunches.map((pair) => [pair.ids, pair.gap]), [[['3', '2'], 24], [['2', '1'], 60]]);
});

test('of two trips it could be driving, a vehicle is on the one that fits best', () => {
  for (const trips of [['A', 'B'], ['B', 'A']]) {
    assert.equal(look(new Board(timetable()), 960, along(5), trips.map((trip) => report('1U', trip))).delay, 60); // not eleven minutes late
  }
});

test('on its next round a vehicle does not take up the old trip again, and a jump of the GPS hides a delay for one look only', () => {
  const round = new Board(timetable());
  look(round, 540, along(8.8), [report('1U', 'A')]);
  assert.deepEqual([[840, 2], [870, 2.5], [900, 3]].map(([seconds, spot]) => look(round, seconds, along(spot)).delay), [undefined, undefined, undefined]);
  const jump = new Board(timetable());
  look(jump, 420, along(3.5), [report('1U', 'A')]);
  look(jump, 480, along(4.1), [report('1U', 'A')]);
  assert.deepEqual([[500, 3.9], [520, 3.95]].map(([seconds, spot]) => look(jump, seconds, along(spot)).delay), [undefined, 283]);
});
