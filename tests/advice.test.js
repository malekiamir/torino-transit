import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advise } from '../web/core/advice.js';
import { DayPlan } from '../web/core/plan.js';
import { Stops } from '../web/core/stops.js';
import { Timetable } from '../web/core/timetable.js';
import { at, spread, Usual } from '../web/core/usual.js';
import { stored } from './helpers.js';

const ten = 10 * 3600;
const list = (length, make) => Array.from({ length }, (_, n) => make(n));

// --- how late a line usually is ---

/** Sightings of line 4 going east, each on a trip of its own, which all start at about ten: [minute, stop number, delay] */
const day = (kind, ...sightings) => ({ kind, lines: { '4U 0': sightings.flatMap(([minute, stop, delay], n) => [minute, 600 + n / 1000, stop, delay]) } });
const course = () => new DayPlan(new Timetable(stored()), '2026-12-15').courses[0];
/** What a record says about the ten o'clock trip of line 4 at stop 2. */
const ask4 = (usual, { kind = 'workday', direction = 0 } = {}) => usual.delays({ ...course(), direction }, course().trips[0], 2, kind);

test('uses what was seen at the stops and hours around, and widens the circle only as far as needed', () => {
  const near = list(20, () => [600, 103, 60]);
  const far = list(20, () => [600, 110, 300]);
  const later = list(20, () => [710, 103, 600]);
  const typical = (...sightings) => {
    const { seen, delays } = ask4(new Usual([day('workday', ...sightings)]));
    return seen ? at(delays, 0.5) : 'never seen';
  };
  assert.equal(typical(...near, ...far, ...later), 60);
  assert.equal(typical(...far, ...later), 300); // the same hour further along comes before another hour
  assert.equal(typical(...later), 600);
  assert.equal(typical(...near.slice(1)), 'never seen'); // too few to say anything
  assert.equal(typical(...list(40, () => [723, 103, 60])), 'never seen'); // more than two hours after 10:02
  const again = list(40, (n) => [600, 600 + (n % 19), 103, 60]).flat(); // forty sightings, but only nineteen trips
  assert.equal(ask4(new Usual([{ kind: 'workday', lines: { '4U 0': again } }])).seen, 0);
});

test('keeps kinds of day, directions and lines apart, and says on how many trips an answer rests', () => {
  const usual = new Usual([day('workday', ...list(25, () => [600, 103, 60])), day('workday', ...list(25, () => [610, 103, 60])), day('sunday', ...list(99, () => [600, 103, 0]))]);
  assert.deepEqual([ask4(usual).seen, ask4(usual, { kind: 'sunday' }).seen, ask4(usual, { kind: 'saturday' }).seen], [50, 99, 0]);
  assert.deepEqual([ask4(usual).others, ask4(usual, { direction: 1 }).others], [false, true]);
});

test('until the phone has seen an hour, delays are spread as they were on recorded evenings', () => {
  const usual = new Usual([]);
  const trip = { start: ten, times: [0, 0, 750, 1500, 3000] }; // at the start, and after 12, 25 and 50 minutes
  const spreadAt = (n) => { const { delays } = usual.delays(course(), trip, n, 'workday'); return Math.round(Math.sqrt(delays.reduce((sum, d) => sum + d * d, 0) / delays.length)); };
  // Measured on 24 and 29 December 2026: 107, 183, 220 and 268 seconds.
  assert.deepEqual([1, 2, 3, 4].map(spreadAt).map((s, n) => Math.abs(s - [107, 183, 220, 268][n]) < 25), [true, true, true, true]);
  assert.deepEqual([usual.delays(course(), trip, 1, 'workday').delays[9], usual.delays(course(), trip, 1, 'workday').seen], [0, 0]);
});

test('for a line that was hardly seen, others stand in that had been on their way for as long', () => {
  const seen = (minute, start, delay) => list(30, (n) => [minute, start + n / 1000, 555, delay]).flat();
  // At 10:02, line 9 was two minutes into its trips and a minute late, and forty minutes into them it was ten minutes late.
  const lines = { '9U 0': [...seen(603, 600, 60), ...seen(612, 562, 600)], '8U 1': seen(605, 603, 0), '7U 0': seen(900, 898, 999) };
  const usual = new Usual([{ kind: 'workday', lines: { ...lines, '4U 0': [602, 600, 102, 999] } }]);
  assert.deepEqual([ask4(usual).others, ask4(usual).seen, at(ask4(usual).delays, 0.25), at(ask4(usual).delays, 0.75)], [true, 60, 0, 60]);
  const only = (minute, start) => ask4(new Usual([{ kind: 'workday', lines: { '8U 1': seen(minute, start, 30) } }])).seen;
  assert.deepEqual([only(700, 698), only(725, 723)], [30, 0]); // up to two hours away, if there is nothing closer
});

test('nineteen values stand for a whole list, and shares are read off between them', () => {
  assert.deepEqual(spread(list(19, (n) => 18 - n)), list(19, (n) => n));
  assert.deepEqual(spread([5]), list(19, () => 5));
  assert.equal(spread(list(1000, (n) => n)).length, 19);
  assert.deepEqual([at([0, 10], 0.5), at([0, 10], 0), at([0, 10], 1), at([7], 0.9)], [5, 0, 10, 7]);
});

test('learns from trips seen twice how a delay changes on the way, and has a rule of thumb until then', () => {
  const thumb = new Usual([]).changes(3);
  assert.deepEqual([thumb.length, thumb[9], thumb[0], thumb[18]], [19, 0, -144, 144]); // twice as far as right now
  assert.equal(new Usual([]).changes(0)[18], 72); // even that is only right to about half a minute
  // Forty trips seen ten minutes apart: half of them lost 20 seconds, the others 80. Pairs too close or too far apart do not count.
  const trips = list(40, (n) => [600, 500 + n, 101, 0, 610, 500 + n, 105, n % 2 ? 20 : 80, 611, 500 + n, 106, 999, 652, 500 + n, 107, 0]).flat();
  const learned = new Usual([{ kind: 'workday', lines: { '4U 0': trips } }]);
  assert.deepEqual([learned.changes(9)[0], learned.changes(9)[9], learned.changes(9)[18]], [22, 50, 78]);
  assert.equal(learned.changes(39)[9], 200); // it keeps losing time at the same pace
});

test('how delays change follows the last minutes first, then this hour on other days, then the rest', () => {
  const pairs = (day, kind, minute, change) => ({ day, kind, lines: { '4U 0': list(40, (n) => [minute - 10, minute - 20 + n / 1000, 101, 0, minute, minute - 20 + n / 1000, 105, change]).flat() } });
  const typical = (...days) => new Usual(days, { day: 'today', kind: 'workday', minute: 600 }).changes(9)[9];
  const [lately, around] = [pairs('today', 'workday', 590, 100), pairs('last week', 'workday', 650, 200)];
  const rest = [pairs('today', 'workday', 500, 300), pairs('on Sunday', 'sunday', 600, 300)];
  assert.deepEqual([typical(lately, around, ...rest), typical(around, ...rest), typical(...rest)], [100, 200, 300]);
});

// --- advice ---

/** The street of line 4 (a trip every ten minutes from 10:00), and line 7, which goes from stop 5 to the corner. */
function city({ seven = [ten + 420, ten + 1020, ten + 1620, ten + 2220], four = [] } = {}) {
  const made = stored();
  four.forEach((start, n) => (made.trips[`X${n}`] = [0, 0, 0, 0, 0, start, 0])); // more trips of line 4
  for (const id of ['B', 'C', 'W', 'L']) delete made.trips[id];
  for (let n = 1; n < 6; n++) made.trips[`A${n}`] = [0, 0, 0, 0, 0, ten + n * 600, 0];
  made.routes.push(['7U', '7', 'bus', '']);
  made.patterns.push([5, 11]);
  made.times.push([0, 240]);
  seven.forEach((start, n) => (made.trips[`S${n}`] = [2, 0, 2, 3, 2, start, 0]));
  const timetable = new Timetable(made);
  return { plan: new DayPlan(timetable, '2026-12-15'), stops: new Stops(timetable), at: (n, walk = 0) => [{ stop: timetable.stops[n], walk }] };
}
const known = (...values) => ({ delays: spread(values), seen: 100 });
const minutes = (seconds) => (seconds - ten) / 60;
const ask = (from, to, options, { plan, stops, at } = city()) => advise(plan, stops, at(...from), at(...to), options);

test('by the timetable alone, be there when the last useful trip leaves', () => {
  const [best] = ask([0, 120], [8, 60], { until: ten + 1800 });
  // There by 10:30, a minute's walk included: the 10:20 gets off at 10:28.
  assert.deepEqual([best.be, best.setOut, best.usual, best.sure].map(minutes), [20, 18, 29, 29]);
  assert.deepEqual(ask([8], [0], { until: ten + 1800 }), []); // nothing goes back
});

test('a line that sometimes leaves early asks for being there earlier, a late one for an earlier trip', () => {
  const early = ask([0], [8], { until: ten + 1800, usual: (run, n) => known(...list(20, (k) => (k < 4 ? -180 : 0)).map((d) => (n ? 0 : d))) });
  assert.equal(minutes(early[0].be), 17); // one time in five it leaves three minutes ahead
  const late = ask([0], [8], { until: ten + 1800, usual: () => known(...list(20, (k) => (k < 16 ? 0 : 240))) });
  assert.equal(minutes(late[0].be), 10); // with the 10:20 one would be too late one time in five
  const rare = ask([0], [8], { until: ten + 1800, usual: () => known(...list(20, (k) => (k < 19 ? 0 : 240))) });
  assert.equal(minutes(rare[0].be), 20); // one time in twenty is a risk worth taking
});

test('names no moment at which the tram it names may have left', () => {
  // Three times out of ten the 10:20 leaves two minutes ahead. Coming at 10:20 would do all the same, because of the 10:22.
  const usual = (run, n) => known(...list(20, (k) => (k < 6 && !n ? -120 : 0)));
  const [best] = ask([0], [8], { until: ten + 1800, usual }, city({ four: [ten + 1320] }));
  assert.deepEqual([best.be, best.legs[0].trips[0].leaves].map(minutes), [18, 20]);
  assert.equal(best.inTime, 1);
  // The one after it is told as well, for whoever misses it, and nothing after the last one.
  assert.equal(minutes(best.legs[0].trips[0].next), 22);
  assert.equal(ask([0], [8], { until: ten + 3600 })[0].legs[0].trips[0].next, undefined);
});

test('when it is too late for the wanted time, says how often it still works out', () => {
  const [late] = ask([0], [8], { now: ten + 60, wanted: ten + 1200, usual: () => known(...list(20, (k) => (k < 10 ? -120 : 0))) });
  assert.equal(minutes(late.legs[0].trips[0].leaves), 10);
  assert.equal(Math.round(late.inTime * 100), 100);
  assert.equal(ask([0], [8], { now: ten + 660, wanted: ten + 1200 })[0].inTime, 0);
});

test('a change that often fails counts with the wait for the next one', () => {
  // The 10:00 is at stop 5 at 10:05, two minutes before line 7. When line 4 is late, the 7 is gone and the next comes ten minutes later.
  const usual = (run) => (run.course.line === '4' ? known(...list(20, (k) => (k < 12 ? 0 : 180))) : known(0));
  const [best] = ask([0], [11], { until: ten + 720, usual });
  assert.deepEqual([minutes(best.be), Math.round(10 * best.inTime)], [0, 6]); // there by 10:12 only six times out of ten, and it says so
  const [safe] = ask([0], [11], { until: ten + 1320, usual });
  assert.deepEqual([minutes(safe.be), minutes(safe.usual), minutes(safe.sure)], [0, 11, 21]); // there by 10:22 whatever happens
});

test('to go now, takes what is there first nine times out of ten, a late vehicle included, and does not make one wait', () => {
  const now = ten + 720; // 10:12
  const go = (options) => ask([0, 60], [8], { now, ...options }).map(({ be, usual }) => [be, usual].map(minutes));
  assert.deepEqual(go({}), [[20, 28]]); // the 10:20 is the next, so there is no point in being there before
  const late = (run) => (run.trip.start === ten + 600 ? known(240) : null);
  assert.deepEqual(go({ live: (run, n) => late(run, n) && { ...late(run, n), live: true } }), [[14, 22]]); // the 10:10 is on its way and four minutes late
  assert.deepEqual(go({ usual: late }), [[20, 28]]); // it usually is, but nobody knows where it is today
  assert.deepEqual(go({ usual: () => known(240), gone: (run) => run.trip.start === ten + 600 }), [[20, 32]]);
});

test('leaves out ways that another one beats', () => {
  const made = city({ seven: [ten + 420, ten + 1020, ten + 1620] });
  const all = ask([0], [11], { until: ten + 2400 }, made);
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].legs.map((leg) => leg.line), ['4', '7']);
});

test('setting out long before is better than an even chance', () => {
  // The last bus of line 7 leaves at 10:27. The tram of 10:20 gets one there six times out of ten, the one of 10:10 always.
  const usual = (run) => (run.course.line === '4' ? known(...list(20, (k) => (k < 12 ? 0 : 180))) : known(0));
  const ways = ask([0], [11], { until: ten + 7200, usual }, city({ seven: [ten + 420, ten + 1620] }));
  assert.deepEqual(ways.map((way) => [minutes(way.be), Math.round(10 * way.inTime)]), [[10, 10], [20, 6]]);
});

test('also tells the last moment that still works out every other time, when that is later', () => {
  // In three plays out of ten a trip loses four minutes, so the 10:20 is in time seven times out of ten.
  const usual = (run, n) => known(...list(10, (k) => (n && k >= 7 ? 240 : 0)));
  const ways = ask([0], [8], { until: ten + 1800, usual });
  assert.deepEqual(ways.map((way) => [minutes(way.be), Math.round(10 * way.inTime)]), [[10, 10], [20, 7]]);
  assert.deepEqual(ask([0], [8], { until: ten + 1800 }).map((way) => way.inTime), [1]); // no risk, no second
  assert.equal(ask([0], [8], { now: ten, usual })[0].inTime, null);
});

test('the last trip of the day still counts while it is on its way, and a change that may fail is shown with its risk', () => {
  const now = ten + 3000 + 120; // the last tram left at 10:50, by the timetable
  assert.deepEqual(ask([0], [8], { now }), []);
  const [late] = ask([0], [8], { now, live: () => ({ ...known(300), live: true }) });
  assert.deepEqual([late.be, late.usual].map(minutes), [55, 63]);
  // Line 7 leaves stop 5 for the last time at 10:07. Line 4 is there at 10:05, but late four times out of ten.
  const made = city({ seven: [ten + 420] });
  const usual = (run) => (run.course.line === '4' ? known(...list(20, (k) => (k < 12 ? 0 : 180))) : known(0));
  const [risky] = ask([0], [11], { now: ten - 60, usual }, made);
  assert.deepEqual([minutes(risky.be), minutes(risky.usual), Math.round(10 * risky.works)], [0, 11, 6]);
});

test('never says to come after the planned time, however late a line usually is', () => {
  const [best] = ask([0], [8], { until: ten + 2400, usual: () => known(360) });
  assert.deepEqual([best.be, best.usual].map(minutes), [20, 34]);
});

test('explains itself: the trips, the change and its odds, and what they rest on', () => {
  const usual = (run) => (run.course.line === '4' ? known(...list(19, (k) => (k < 12 ? 0 : 180))) : null);
  const [{ legs, walks }] = ask([0, 60], [11], { until: ten + 1320, usual });
  assert.deepEqual(legs.map(({ line, on, off, basis, trips }) => [line, on.name, off.name, basis, trips[0].heading]),
    [['4', 'Stop 0', 'Stop 5', 'seen', 'Est'], ['7', 'Stop 5', 'Corner', 'plan', 'Giro']]);
  const odds = legs.map(({ trips }) => trips.map((trip) => [minutes(trip.leaves), Number(trip.odds.toFixed(2)), trip.delay]));
  assert.deepEqual(odds, [[[0, 1, null]], [[7, 0.63, null], [17, 1, null]]]); // the 10:07 is caught 12 times out of 19, or else the 10:17
  assert.deepEqual(walks, [60, 0, 0]);
  const [now] = ask([0], [8], { now: ten, live: () => ({ ...known(50), live: true, now: 30 }) }); // it will lose time on its way
  assert.deepEqual([now.legs.length, now.legs[0].basis, now.legs[0].trips[0].delay], [1, 'live', 30]);
});

test('a ride rests on what is known least, at its start or at its end', () => {
  const basis = (start, end) => ask([0], [8], { until: ten + 1800, usual: (run, n) => (n ? end : start) })[0].legs[0].basis;
  const [seen, others, guess] = [known(0), { ...known(0), others: true }, { ...known(0), seen: 0 }];
  assert.deepEqual([basis(seen, seen), basis(seen, others), basis(others, seen), basis(seen, guess), basis(guess, others)], ['seen', 'others', 'others', 'guess', 'guess']);
});
