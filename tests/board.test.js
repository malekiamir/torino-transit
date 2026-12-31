import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Board, isBunched, punctuality } from '../web/core/board.js';
import { pack, STEPS } from '../web/core/path.js';
import { Timetable } from '../web/core/timetable.js';
import { along, fix, LAST, report, stored, TEN, timetable } from './helpers.js';

const board = () => new Board(timetable());
const look = (b, seconds, fixes, reports) => b.look({ at: TEN + seconds, fixes }, reports);

test('describes a vehicle: line, destination, delay and next stop', () => {
  const { vehicles } = look(board(), 570, [fix('8001U', TEN + 570, along(2.5))], [report('8001U', 'A')]);
  const [v] = vehicles;
  assert.deepEqual([v.id, v.line, v.mode, v.to, v.delay, v.status, v.next], ['8001', '4', 'tram', 'Est', 420, 'late', 'Stop 3']);
  assert.equal(v.eta, TEN + 180 + 420);
});

test('early, on time and late follow the limits', () => {
  assert.deepEqual([-61, -60, 300, 301].map(punctuality), ['early', 'ontime', 'ontime', 'late']);
});

test('a vehicle at the terminus shows when it leaves, and is late once that is long past', () => {
  const early = look(board(), -300, [fix('1U', TEN - 300, along(0))], [report('1U', 'A')]).vehicles[0];
  assert.equal(early.leaves, TEN);
  assert.equal(early.status, undefined);
  assert.equal(early.delay, undefined);
  const [soon, late] = [200, 400].map((seconds) => look(board(), seconds, [fix('1U', TEN + seconds, along(0))], [report('1U', 'A')]).vehicles[0]);
  assert.deepEqual([soon, late].map((v) => [v.leaves, v.status, v.delay]), [[TEN, undefined, 200], [TEN, 'late', 400]]);
});

test('a vehicle that comes back from the trip before, along the same streets, has not begun the next one', () => {
  const drive = (...looks) => {
    const b = board();
    return looks.map(([seconds, spot]) => look(b, seconds, [fix('1U', TEN + seconds, along(spot))], [report('1U', 'A')]).vehicles[0]);
  };
  // At first nobody knows how it moves. Then it goes west, but the only trip that GTT lists goes east from stop 0 at 10:00.
  const [first, before, after, ...east] = drive([-60, 1.5], [-20, 1], [20, 0.7], [140, 0.6], [180, 1.2], [200, 1]);
  assert.equal(first.trip.id, 'A');
  assert.deepEqual([before, after].map((v) => [v.trip, v.given.id, v.leaves, Math.round(v.course), v.path]), [[undefined, 'A', TEN, 270, null], [undefined, 'A', undefined, 270, null]]);
  assert.deepEqual(east.slice(1).map((v) => [v.trip?.id, Math.round(v.course)]), [['A', 90], ['A', 90]]); // from now on only its GPS wavers
});

test('a vehicle that crosses its path, or makes a detour beside it, is still on its trip', () => {
  const drive = (...looks) => {
    const b = board();
    return looks.map(([seconds, ...spot]) => look(b, seconds, [fix('1U', TEN + seconds, along(...spot))], [report('1U', 'A')]).vehicles[0]);
  };
  const [, across] = drive([240, 4, -50], [250, 4, 50]);
  const [, beside] = drive([240, 4, 100], [260, 3.7, 100]);
  assert.deepEqual([across, beside].map((v) => [v.trip?.id, Math.round(v.course)]), [['A', 90], ['A', 270]]);
});

test('a trip that GTT stops listing is remembered while it is still being driven', () => {
  const b = board();
  look(b, 800, [fix('1U', TEN + 800, along(5))], [report('1U', 'A')]);
  const [v] = look(b, 900, [fix('1U', TEN + 900, along(6))], [report('1U', 'W')]).vehicles;
  assert.deepEqual([v.to, v.delay], ['Est', 540]);
});

test('once a trip is over, driving the same street again does not bring it back', () => {
  const b = board();
  look(b, 600, [fix('1U', TEN + 600, along(LAST))], [report('1U', 'A')]);
  assert.equal(look(b, 900, [fix('1U', TEN + 900, along(3))], []).vehicles[0].to, undefined);
  const missedTheEnd = board();
  look(missedTheEnd, 540, [fix('1U', TEN + 540, along(8.8))], [report('1U', 'A')]);
  assert.equal(look(missedTheEnd, 900, [fix('1U', TEN + 900, along(3))], []).vehicles[0].to, undefined);
});

test('a vehicle on its way back is not a late one, also when GTT does not say what it does next', () => {
  const seenAgain = (...first) => (seconds, spot, bearing, reports = []) => {
    const b = board();
    for (const [at, where] of first) look(b, at, [fix('1U', TEN + at, along(where))], [report('1U', 'A')]);
    return look(b, seconds, [fix('1U', TEN + seconds, along(spot), { bearing })], reports).vehicles[0].delay;
  };
  const onTime = seenAgain([240, 4]); // at stop 4 on time; the trip ends at 10:10
  assert.equal(onTime(840, 8, 270), undefined); // heading back, six minutes 'late'
  assert.equal(onTime(840, 2, 90), undefined); // behind where it was: the next round
  assert.equal(onTime(600, 6, 90), 240); // held up on the way
  assert.equal(onTime(960, 9, 90), undefined); // should have arrived six minutes ago, and GTT no longer lists the trip
  assert.equal(onTime(960, 9, 90, [report('1U', 'A')]), 420); // GTT still does
  assert.equal(seenAgain([540, 4])(960, 9, 90), 420); // it was five minutes late before, so this is no surprise
});

test('while GTT lists the trip, neither a wrong compass nor a jump of the GPS to the stop before ends it', () => {
  const delays = (...looks) => {
    const b = board();
    return looks.map(([seconds, spot, bearing]) => look(b, seconds, [fix('1U', TEN + seconds, along(spot), { bearing })], [report('1U', 'A')]).vehicles[0].delay);
  };
  assert.deepEqual(delays([480, 4.1, 90], [500, 4.2, 290], [520, 3.9, 90]), [234, 248, 286]);
  assert.deepEqual(delays([480, 4.1, 90], [520, 3.9, 290], [540, 5, 90]), [234, undefined, 240]); // both at once do, but not for good
  assert.deepEqual(delays([480, 4.1, 90], [840, 1, 90]), [234, undefined]); // the next round
});

const course = (b, seconds, spot, more, reports = [report('1U', 'A')]) =>
  look(b, seconds, [fix('1U', TEN + seconds, spot, more)], reports).vehicles[0].course;

test('a vehicle on a trip goes the way of its path, whatever the compass says', () => {
  assert.equal(Math.round(course(board(), 270, along(4.5), { bearing: 120 })), 90);
  assert.equal(Math.round(course(board(), 1500, along(5), { bearing: 0 }, [report('1U', 'W')])), 270);
  assert.equal(Math.round(course(board(), -200, along(0), { bearing: 200 })), 90); // waiting at the terminus: the way it will leave
});

test('without a trip, a vehicle goes the way it last moved, and by the compass only at first', () => {
  const b = board();
  assert.equal(course(b, 0, along(5, 900), { bearing: 200 }, []), 200);
  assert.equal(course(b, 20, along(5.02, 900), { bearing: 210 }, []), 210); // six metres are no movement
  assert.equal(Math.round(course(b, 40, along(5.2, 900), { bearing: 210 }, [])), 90);
  assert.equal(Math.round(course(b, 60, along(5.2, 905), { bearing: 210 }, [])), 90); // it stands
  assert.equal(course(b, 600, along(8, 900), { bearing: 45 }, []), 45); // that long ago says nothing
});

test('a vehicle far off its path goes the way it moves', () => {
  const b = board();
  course(b, 270, along(4.5, 100), { bearing: 10 });
  assert.equal(Math.round(course(b, 290, along(4.5, 140), { bearing: 300 })), 0);
});

/** What a board says about vehicle 1 on a trip as it goes along the street: [seconds, spot, bearing]. The first look is a full one. */
function drive(city, trip, ...spots) {
  const b = new Board(city);
  const seen = ([seconds, spot, bearing]) => ({ at: TEN + seconds, fixes: [{ ...fix('1U', TEN + seconds, along(spot)), bearing }] });
  return spots.map((spot, n) => (n % 2 ? b.follow(seen(spot)) : b.look(seen(spot), [report('1U', trip)])).vehicles[0]);
}

/** The city with a single trip that goes along the street and then back on its other side, 10 metres away. */
function thereAndBack() {
  const east = Array.from({ length: LAST + 1 }, (_, n) => n);
  const { stops } = stored();
  const street = [...east.map((n) => along(n)), ...east.toReversed().map((n) => along(n, 10))];
  const times = east.map((n) => n * 60);
  return new Timetable(stored({
    stops: [...stops, ...east.map((n) => [`Stop ${n} back`, along(n, 10).lat, along(n, 10).lon, 200 + n, 0, ''])],
    patterns: [[...east, ...east.toReversed().map((n) => stops.length + n)]],
    paths: [pack(street.map(({ lat, lon }) => [lat, lon].map((n) => Math.round(n * STEPS))))],
    times: [[...times, ...times.map((time) => time + 660)]],
    trips: { A: [0, 0, 0, 0, 0, 36_000, 0] },
  }));
}

test('where a path goes along a street twice, a vehicle that stands there stays where it is', () => {
  const city = thereAndBack();
  // It is at stop 8.5 on the way there. Soon the way back fits its planned times better, and while it stands GTT sends no heading.
  const stands = drive(city, 'A', [500, 8.3, 90], [510, 8.5, 90], [600, 8.5], [640, 8.5], [680, 8.51], [720, 8.49]);
  assert.deepEqual(stands.map((v) => [v.leg, Math.round(v.along / 30)]), [[8, 83], [8, 85], [8, 85], [8, 85], [8, 85], [8, 85]]);
  assert.deepEqual([stands[2], stands[4]].map((v) => Math.round(v.delay)), [90, 169]);
  const goesOn = drive(city, 'A', [510, 8.5, 90], [600, 9.9, 90], [660, 9.9], [690, 9.4, 270], [720, 8.8, 270]);
  assert.deepEqual(goesOn.map((v) => v.leg), [8, 9, 9, 11, 12]); // round the end of the street
});

test('a vehicle that turns back is not on its path, so that its marker does not drive backwards', () => {
  const [, there, , back, slipped] = drive(timetable(), 'A', [240, 4, 90], [260, 4.3, 90], [280, 4.6, 90], [300, 4.3, 270], [320, 4.6, 90]);
  assert.deepEqual([there.path === null, Math.round(there.course), Math.round(there.along)], [false, 90, 1290]);
  assert.deepEqual([back.path, back.along, Math.round(back.course)], [null, null, 270]);
  assert.equal(Math.round(slipped.along), 1380); // and on it again
  const [, , , wavers] = drive(timetable(), 'A', [240, 4, 90], [260, 4.3, 90], [280, 4.6, 90], [300, 4.4, 90]);
  assert.deepEqual([Math.round(wavers.along), Math.round(wavers.course)], [1320, 90]); // the compass says that it still goes east
});

test('in a bend, the compass is no reason to take a trip from an early vehicle', () => {
  const early = drive(timetable(), 'A', [50, 4.2, 90], [60, 4.4, 90], [70, 4.6, 250], [80, 4.8, 250]);
  assert.deepEqual(early.map((v) => v.trip?.id), ['A', 'A', 'A', 'A']);
});

test('a vehicle that waits or is somewhere else still has the trip GTT gave it', () => {
  const [waiting] = look(board(), -100, [fix('1U', TEN - 100, along(0))], [report('1U', 'A')]).vehicles;
  assert.deepEqual([waiting.given.id, waiting.trip, waiting.zero + 36_000], ['A', undefined, TEN]);
  const [lost] = look(board(), 300, [fix('1U', TEN + 300, along(5, 900))], [report('1U', 'A')]).vehicles;
  assert.deepEqual([lost.given.id, lost.trip, lost.leaves], ['A', undefined, undefined]);
});

test('a vehicle belongs to the line of its trip, though GTT lists line 72/ as line 72', () => {
  const [on, off] = ['A', 'STRANGE'].map((trip) => look(board(), 150, [fix('1U', TEN + 150, along(2.5), { route: '9U' })], [report('1U', trip)]).vehicles[0]);
  assert.deepEqual([on.route, on.line, on.mode], ['4U', '4', 'tram']);
  assert.deepEqual([off.route, off.line, off.mode], ['9U', '9', 'bus']);
});

test('of two trips that could be, the one that fits best wins, whatever their order', () => {
  for (const trips of [['A', 'W'], ['W', 'A']]) {
    const [v] = look(board(), 1500, [fix('1U', TEN + 1500, along(5), { bearing: 270 })], trips.map((trip) => report('1U', trip))).vehicles;
    assert.deepEqual([v.to, v.delay], ['Ovest', 0]);
  }
});

test('at the terminus only the trips GTT lists now matter', () => {
  const b = board();
  look(b, -100, [fix('1U', TEN - 100, along(0))], [report('1U', 'A')]);
  assert.equal(look(b, 620, [fix('1U', TEN + 620, along(0))], [report('1U', 'C')]).vehicles[0].leaves, TEN + 780);
});

test('of two trips, the vehicle is on the one that fits, and then on the next', () => {
  const both = [report('1U', 'A'), report('1U', 'W')];
  const b = board();
  assert.equal(look(b, 300, [fix('1U', TEN + 300, along(5))], both).vehicles[0].to, 'Est');
  const next = look(b, 700, [fix('1U', TEN + 700, along(LAST))], both).vehicles[0];
  assert.deepEqual([next.to, next.leaves], ['Ovest', TEN + 1200]);
});

test('knows the late vehicles near the ends of the lines if it looked 12 to 40 minutes before', () => {
  const board = new Board(timetable());
  const minutes = [0, 11, 12, 51, 57]; // the last one is 45 minutes after the third, and 6 after the fourth
  assert.deepEqual(minutes.map((minute) => board.look({ at: TEN + 60 * minute, fixes: [] }, []).knowsEnds), [false, false, true, true, false]);
});

test('between two looks, vehicles go on with the trips and delays they had', () => {
  const b = board();
  const fixes = [fix('1U', TEN + 145, along(2.25)), fix('2U', TEN + 145, along(5)), fix('3U', TEN + 145, along(0))];
  assert.equal(b.follow({ at: TEN + 145, fixes }), null); // nobody has looked yet
  const [one, other] = look(b, 150, fixes, [report('1U', 'A'), report('3U', 'B')]).vehicles;
  assert.deepEqual([one.leg, one.next, one.along > 670 && one.along < 680], [2, 'Stop 3', true]);
  const later = b.follow({ at: TEN + 200, fixes: [fix('1U', TEN + 198, along(3.5)), fix('2U', TEN + 140, along(9)), fix('9U', TEN + 198, along(1))] });
  assert.equal(later.at, TEN + 200);
  assert.deepEqual(later.vehicles.map((v) => v.id), ['1', '2', '3']); // whoever is new waits for the next look
  const [moved, old, waiting] = later.vehicles;
  assert.deepEqual([moved.fix, moved.leg, moved.next, moved.delay, moved.status, moved.trip], [TEN + 198, 3, 'Stop 4', one.delay, one.status, one.trip]);
  assert.equal(moved.eta, TEN + 240 + one.delay);
  assert.ok(Math.abs(moved.along - 1050) < 1 && Math.abs(moved.lon - along(3.5).lon) < 1e-9);
  assert.deepEqual(old, other); // that was an older position
  assert.equal(waiting.leaves, TEN + 600);
  assert.equal(b.follow({ at: TEN + 190, fixes: [] }).at, TEN + 200); // an answer that was overtaken changes nothing
  // At the end of the street the trip is over, but only the next look says so.
  const [there] = b.follow({ at: TEN + 700, fixes: [fix('1U', TEN + 700, along(LAST))] }).vehicles;
  assert.deepEqual([there.to, there.leg], ['Est', 3]);
});

test('leaves out old positions and unknown lines, keeps vehicles without a trip', () => {
  const fixes = [fix('1U', TEN - 301, along(1)), fix('2U', TEN, along(1), { route: 'X' }), fix('3U', TEN, along(1))];
  const { vehicles } = look(board(), 0, fixes, [report('3U', 'not in the timetable')]);
  assert.deepEqual(vehicles.map((v) => [v.id, v.to]), [['3', undefined]]);
});

test('two trams ten minutes apart by plan and one minute apart on the street are bunched', () => {
  const fixes = [fix('1U', TEN + 960, along(7)), fix('2U', TEN + 960, along(6))]; // A nine minutes late, B on time
  const { bunches } = look(board(), 960, fixes, [report('1U', 'A'), report('2U', 'B')]);
  assert.equal(bunches.length, 1);
  assert.deepEqual(bunches[0].ids, ['2', '1']); // the follower first
  assert.deepEqual([bunches[0].line, bunches[0].to, bunches[0].gap, bunches[0].planned], ['4', 'Est', 60, 600]);
});

test('between the same two stops, the one behind is the follower', () => {
  const fixes = [fix('1U', TEN + 1000, along(6.8)), fix('2U', TEN + 1000, along(6.2))];
  const { bunches } = look(board(), 1000, fixes, [report('1U', 'A'), report('2U', 'B')]);
  assert.deepEqual(bunches.map((b) => [b.ids, b.gap]), [[['2', '1'], 36]]);
});

test('no pair when planned close together, well apart, or running in opposite directions', () => {
  const pairs = (seconds, ...cars) => look(board(), seconds, cars.map(([id, , spot, bearing]) => fix(id, TEN + seconds, along(spot), { bearing })), cars.map(([id, trip]) => report(id, trip))).bunches.length;
  assert.equal(pairs(900, ['1U', 'B', 5, 90], ['2U', 'C', 4, 90]), 0);
  assert.equal(pairs(960, ['1U', 'A', 9.4, 90], ['2U', 'B', 3, 90]), 0);
  assert.equal(pairs(1500, ['1U', 'W', 5, 270], ['2U', 'B', 5.2, 90]), 0);
});

test('bunched means under a quarter of the plan, between one and three minutes', () => {
  const cases = [[59, 240], [61, 240], [150, 600], [151, 600], [180, 1200], [181, 1200], [10, 239]];
  assert.deepEqual(cases.map(([gap, planned]) => isBunched({ gap, planned })), [true, false, true, false, true, false, false]);
});
