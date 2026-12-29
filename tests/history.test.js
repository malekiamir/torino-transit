import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayStart, kindOfDay, serviceDay } from '../web/core/clock.js';
import { History } from '../web/core/history.js';
import { DAY, memory, TEN, timetable } from './helpers.js';

const zero = dayStart(DAY);
const lines = timetable();
/** A vehicle on its way, as board.js describes it. `trip` is any name, driven like trip A of the made-up city. */
const running = (trip, delay, { route = '4U', leg = 2 } = {}) => ({ id: trip, route, delay, leg, zero, trip: { ...lines.trip('A'), id: trip } });
const routes = new Map([['4U', { id: '4U', line: '4', mode: 'tram', ends: 'Ovest - Est' }]]);
const look = async (history, at, ...vehicles) => {
  await history.add({ at, vehicles });
  await history.save();
};

test('a trip counts once every ten minutes, and vehicles without a delay never', async () => {
  const history = new History(memory());
  for (const seconds of [0, 20, 599]) await look(history, TEN + seconds, running('1', 0), { id: '2', route: '4U' });
  assert.equal(history.figures(routes).network.seen, 1);
  await look(history, TEN + 600, running('1', 0));
  assert.deepEqual([history.figures(routes).network.seen, history.figures(routes).looks], [2, 2]);
});

test('near the end of a trip vehicles only count when the late ones there are known too', async () => {
  const trip = { ...lines.trip('A'), times: Array.from({ length: 11 }, (_, n) => n * 300) }; // fifty minutes
  const at = (leg) => ({ route: '4U', delay: 0, leg, zero, trip: { ...trip, id: `trip at stop ${leg}` } });
  const seen = async (knowsEnds) => {
    const history = new History(memory());
    await history.add({ at: TEN, vehicles: [7, 8, 9].map(at), knowsEnds });
    return history.figures(routes).network.seen;
  };
  assert.deepEqual([await seen(true), await seen(false)], [3, 1]); // 15 minutes before the end, but not 10 or 5
});

test('figures give shares per line, over all days, also after a restart', async () => {
  const files = memory();
  const history = new History(files);
  await look(history, TEN, running('1', -90), running('2', 0), running('3', 301), running('4', 601));
  await look(history, TEN + 86_400, running('1', 0), running('9', 0, { route: 'gone' }));
  const again = new History(files);
  await again.load();
  for (const h of [history, again]) {
    const { since, days, network, lines } = h.figures(routes);
    assert.deepEqual([since, days, network.seen], ['2026-12-15', 2, 6]);
    assert.deepEqual(lines, [{ ...routes.get('4U'), seen: 5, early: 0.2, late: 0.4, veryLate: 0.2 }]);
  }
  await look(again, TEN + 86_400 + 90, running('1', 0));
  assert.equal(again.figures(routes).network.seen, 6); // it remembers what it counted before the restart
});

test('counts by kind of day and hour, for the city and for one line', async () => {
  const history = new History(memory());
  await look(history, TEN, running('1', 0), running('2', 400), running('3', -90, { route: '9U' })); // Tuesday
  await look(history, TEN + 86_400, running('1', 0)); // Wednesday, the same kind of day
  await look(history, TEN + 86_400 + 3600, running('1', 0));
  await look(history, TEN + 5 * 86_400, running('1', 700)); // Sunday
  const { workday, saturday, sunday } = history.byHour();
  assert.deepEqual([workday, saturday, sunday], [{ 10: [4, 1, 1, 0], 11: [1, 0, 0, 0] }, {}, { 10: [1, 0, 1, 1] }]);
  assert.deepEqual(history.byHour('9U'), { workday: { 10: [1, 1, 0, 0] }, saturday: {}, sunday: {} });
});

test('keeps where, when and exactly how late every counted vehicle ran', async () => {
  const files = memory();
  const history = new History(files);
  await look(history, TEN + 130, running('1', -35), running('2', 410, { leg: 7 }));
  await look(history, TEN + 200, running('1', -20), running('3', 0, { route: '9U' })); // too soon to count the first again
  const kept = JSON.parse(files.kept.get('delays-2026-12-15.json'));
  assert.deepEqual(kept, {
    looks: [602, 603], // minutes of the day
    lines: { '4U 0': [602, 600, 102, -35, 602, 600, 107, 410], '9U 0': [603, 600, 102, 0] }, // minute, start, stop, delay
  });
});

test('gives back every sighting by day and kind of day, those of today and after a restart included', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 60)); // a Tuesday
  const history = new History(files);
  await Promise.all([history.sightings(), look(history, TEN + 4 * 86_400, running('2', 90))]); // a Saturday
  await look(history, TEN + 660, running('3', 120)); // more for the Tuesday
  const days = await history.sightings();
  assert.deepEqual(days.map(({ day, kind, lines }) => [day, kind, lines['4U 0'].filter((_, n) => n % 4 === 3)]),
    [['2026-12-15', 'workday', [60, 120]], ['2026-12-19', 'saturday', [90]]]);
});

test('sightings from a workday in the Christmas holidays say nothing about a normal one', async () => {
  const files = memory({ 'delays-2026-12-29.json': JSON.stringify({ looks: [600], lines: { '4U 0': [600, 590, 102, 0] } }) });
  assert.deepEqual((await new History(files).sightings()).map(({ kind }) => kind), ['holidays']);
});

test('what a second start of the app adds, while the first is in the background, is not lost', async () => {
  const files = memory();
  const first = new History(files);
  await look(first, TEN - 86_400, running('0', 0)); // the day before
  await look(first, TEN, running('1', 60));
  first.release();
  const second = new History(files);
  await second.load();
  await look(second, TEN + 60, running('2', 90));
  await look(second, TEN + 120, running('3', 120));
  const { read } = files;
  const asked = [];
  files.read = (name) => { asked.push(name); return read(name); };
  await first.load();
  assert.deepEqual(asked, ['seen-2026-12-15.json']); // it still has the day before
  assert.deepEqual([first.figures(routes).days, first.figures(routes).network.seen], [2, 4]);
  await look(first, TEN + 180, running('4', 150));
  const [seen, delays] = ['seen', 'delays'].map((kind) => JSON.parse(files.kept.get(`${kind}-2026-12-15.json`)));
  assert.deepEqual([seen.looks, seen.lines['4U'][10][0], delays.looks.length, delays.lines['4U 0'].length], [4, 4, 4, 16]);
  assert.deepEqual((await first.sightings()).map(({ lines }) => lines['4U 0'].length / 4), [1, 4]);
});

test('a day that could not be saved yet is kept while the app is in the background', async () => {
  const files = memory();
  const history = new History(files);
  await history.add({ at: TEN, vehicles: [running('1', 60)] });
  history.release();
  assert.equal(history.figures(routes).network.seen, 1);
  await history.save();
  history.release();
  assert.equal(history.figures(routes).network.seen, 0);
});

test('reading the record while a look is being added loses nothing', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 60));
  const history = new History(files);
  await Promise.all([history.sightings(), look(history, TEN + 660, running('2', 90)), history.sightings()]);
  assert.equal(JSON.parse(files.kept.get('delays-2026-12-15.json')).lines['4U 0'].length, 8);
});

test('a look that is added while the figures are being read is not forgotten', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 60));
  const history = new History(files);
  const { read } = files;
  const before = files.kept.get('seen-2026-12-15.json');
  let finish = null;
  files.read = () => { files.read = read; return new Promise((resolve) => { finish = () => resolve(before); }); }; // slow once
  const loading = history.load();
  while (!finish) await null;
  await look(history, TEN + 660, running('2', 90));
  finish();
  await loading;
  assert.deepEqual([history.figures(routes).network.seen, history.figures(routes).looks], [2, 2]);
});

test('a look that was saved before the app was ended does not count again', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 60));
  const history = new History(files);
  await history.load();
  for (const seconds of [0, 1200]) await look(history, TEN + seconds, running('1', 60));
  await look(history, TEN, running('1', 60));
  assert.deepEqual([history.figures(routes).network.seen, history.figures(routes).looks], [2, 2]);
});

test('what was seen more than four weeks of looking ago stays on the phone but no longer counts', async () => {
  const files = memory();
  const history = new History(files);
  for (let day = 0; day < 30; day++) await look(history, TEN + day * 86_400, running('1', day < 2 ? 900 : 0));
  const again = new History(files);
  await again.load();
  for (const h of [history, again]) {
    const { days, since, network } = h.figures(routes);
    assert.deepEqual([days, since, network.seen, network.late], [28, '2026-12-17', 28, 0]);
    assert.equal((await h.sightings()).length, 28);
  }
  assert.equal([...files.kept.keys()].filter((name) => name.startsWith('delays-')).length, 30);
});

test('the record of an earlier version, which has no single sightings, still counts', async () => {
  const files = memory({ 'seen-2026-12-14.json': '{"looks":3,"counted":{},"lines":{"4U":{"8":[10,1,2,0]}}}' });
  const history = new History(files);
  await history.load();
  await look(history, TEN, running('1', 0));
  assert.deepEqual([history.figures(routes).network.seen, history.figures(routes).days], [11, 2]);
  assert.deepEqual((await history.sightings()).map(({ day }) => day), ['2026-12-15']);
});

test('leaves the widget what it shows', async () => {
  const files = memory();
  const history = new History(files);
  await look(history, TEN, running('1', 0), running('2', 0), running('3', -90), running('4', 400));
  await look(history, TEN + 86_400, running('1', 0));
  assert.deepEqual(JSON.parse(files.kept.get('widget.json')), { onTime: 0.6, days: 2 });
});

test('tells how well it has kept watch in the last 24 hours', async () => {
  const history = new History(memory());
  const hour = 3600;
  for (const at of [-30, -20.4, -20.1, -3, -0.5]) await look(history, TEN + at * hour, running(`trip at ${at}`, 0)); // the first is too long ago
  const { hours, gap } = await history.watch(TEN);
  assert.deepEqual([hours, Math.round(gap / 60)], [3, 17.1 * 60]);
  assert.deepEqual(await new History(memory()).watch(TEN), { hours: 0, gap: 24 * hour });
  // Version 1.2 counted without keeping when. So for a day after it nobody can tell.
  const updated = new History(memory({ 'seen-2026-12-14.json': JSON.stringify({ looks: 3, counted: {}, lines: { '4U': { 8: [5, 0, 0, 0] } } }) }));
  await updated.load();
  await look(updated, TEN, running('1', 0));
  assert.equal(await updated.watch(TEN), null);
});

test('a damaged day does not take the others with it', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 0));
  files.kept.set('seen-2026-12-14.json', '{"looks": 3, "li');
  files.kept.set('delays-2026-12-14.json', '{"looks": [3], "li');
  const history = new History(files);
  await history.load();
  assert.deepEqual([history.figures(routes).days, history.figures(routes).network.seen], [1, 1]);
  assert.deepEqual((await history.sightings()).map(({ lines }) => Object.keys(lines).length), [0, 1]);
});

test('a day that could not be read at the start is not begun anew', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 0));
  const { read } = files;
  files.read = async (name) => { throw new Error(`busy with ${name}`); };
  const history = new History(files);
  await history.load();
  files.read = read;
  await look(history, TEN + 660, running('2', 0));
  assert.deepEqual([history.figures(routes).network.seen, JSON.parse(files.kept.get('seen-2026-12-15.json')).looks], [2, 2]);
});

test('ended between saving the two files of a day, the app does not add the look to the record twice', async () => {
  const files = memory();
  const { write } = files;
  files.write = async (name, text) => { if (name.startsWith('seen-')) throw new Error('the app was ended'); await write(name, text); };
  await assert.rejects(look(new History(files), TEN, running('1', 0)));
  files.write = write;
  const history = new History(files);
  await history.load();
  await look(history, TEN, running('1', 0)); // the look is still there, because it was never cleared away
  await look(history, TEN + 1200, running('1', 0));
  assert.equal(JSON.parse(files.kept.get('delays-2026-12-15.json')).lines['4U 0'].length, 8);
});

test('a record that cannot be read just now is not mistaken for an empty one', async () => {
  const files = memory();
  await look(new History(files), TEN, running('1', 0));
  const { read } = files;
  files.read = async () => { throw new Error('busy'); };
  const history = new History(files);
  await history.load();
  await assert.rejects(look(history, TEN + 660, running('2', 0)), /busy/);
  files.read = read;
  await look(history, TEN + 720, running('2', 0));
  assert.equal(JSON.parse(files.kept.get('delays-2026-12-15.json')).lines['4U 0'].length, 8);
});

test('the night belongs to the day before until four, also when the clocks change', () => {
  const at = (...moment) => serviceDay(Date.UTC(...moment) / 1000);
  assert.deepEqual([at(2026, 11, 15, 2, 59), at(2026, 11, 15, 3, 0)], ['2026-12-14', '2026-12-15']); // an hour behind Turin
  assert.deepEqual([at(2026, 9, 25, 2, 59), at(2026, 9, 25, 3, 0)], ['2026-10-24', '2026-10-25']); // from 3 back to 2 o'clock
  assert.deepEqual([at(2027, 2, 28, 1, 59), at(2027, 2, 28, 2, 0)], ['2027-03-27', '2027-03-28']); // from 2 on to 3 o'clock
});

test('no day is left out of the last 24 hours when the clocks change', async () => {
  const history = new History(memory());
  const now = Date.UTC(2027, 2, 28, 2, 10) / 1000; // ten past four in the morning; 24 hours before it was ten past three
  await look(history, now - 43_200, { ...running('1', 0), zero: dayStart('20270327') });
  assert.equal((await history.watch(now)).hours, 1);
});

test('holidays count as Sundays, because GTT runs its Sunday timetable', () => {
  const days = ['2027-01-04', '2027-01-06', '2027-01-09', '2027-01-10', '2027-03-29', '2027-06-24', '2027-10-04', '2028-04-17', '2028-04-18'];
  assert.deepEqual(days.map(kindOfDay), ['workday', 'sunday', 'saturday', 'sunday', 'sunday', 'sunday', 'sunday', 'sunday', 'workday']);
});
