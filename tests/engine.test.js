import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from '../web/core/engine.js';
import { History } from '../web/core/history.js';
import { along, fix, memory, positionsFeed, report, stored, TEN, tripsFeed } from './helpers.js';

const running = (id, delay, { route = '4U', trip = id } = {}) => ({ id, route, delay, trip: { id: trip } });
const routes = new Map([['4U', { id: '4U', line: '4', mode: 'tram', ends: 'Ovest - Est' }]]);

test('a trip counts once every ten minutes, and vehicles without a delay never', async () => {
  const history = new History(memory());
  for (const seconds of [0, 20, 599]) await history.add({ at: TEN + seconds, vehicles: [running('1', 0), { id: '2', route: '4U' }] });
  assert.equal(history.figures(routes).network.seen, 1);
  await history.add({ at: TEN + 600, vehicles: [running('1', 0)] });
  assert.deepEqual([history.figures(routes).network.seen, history.figures(routes).looks], [2, 2]);
});

test('figures give shares per line, over all days, also after a restart', async () => {
  const files = memory();
  const history = new History(files);
  await history.add({ at: TEN, vehicles: [running('1', -90), running('2', 0), running('3', 301), running('4', 601)] });
  await history.add({ at: TEN + 86_400, vehicles: [running('1', 0), running('9', 0, { route: 'gone' })] });
  const again = new History(files);
  await again.load();
  for (const h of [history, again]) {
    const { since, days, network, lines } = h.figures(routes);
    assert.deepEqual([since, days, network.seen], ['2026-12-15', 2, 6]);
    assert.deepEqual(lines, [{ ...routes.get('4U'), seen: 5, early: 0.2, late: 0.4, veryLate: 0.2 }]);
  }
  await again.add({ at: TEN + 86_400 + 30, vehicles: [running('1', 0)] });
  assert.equal(again.figures(routes).network.seen, 6); // it remembers what it counted before the restart
});

test('a damaged day does not take the others with it', async () => {
  const files = memory();
  await new History(files).add({ at: TEN, vehicles: [running('1', 0)] });
  files.kept.set('seen-2026-12-14.json', '{"looks": 3, "li');
  const history = new History(files);
  await history.load();
  assert.deepEqual([history.figures(routes).days, history.figures(routes).network.seen], [1, 1]);
});

/** An engine with a pretend GTT. Change `gtt` to change what it answers. */
async function engine({ files = memory(), ...answers } = {}) {
  const gtt = { fixes: [fix('1U', TEN + 150, along(2.5))], reports: [report('1U', 'A')], version: 'v1', timetable: stored(), ...answers };
  const asked = [];
  const get = async (address, { method = 'GET' } = {}) => {
    asked.push(`${method} ${address}`);
    if (gtt.offline) throw new Error('offline');
    if (gtt.bare && address === 'timetable.json') throw new Error('404');
    const body = {
      'timetable.json': () => JSON.stringify(stored()),
      'gtt/vehicle_position': () => positionsFeed(TEN + 150, gtt.fixes),
      'gtt/trip_update': () => tripsFeed(TEN + 150, gtt.reports),
      'gtt/timetable': () => '',
    }[address]();
    return new Response(body, { headers: { ETag: gtt.version } });
  };
  const convert = async (version) => {
    asked.push(`convert ${version}`);
    if (gtt.broken) throw new Error('not a zip');
    return JSON.stringify({ ...gtt.timetable, version });
  };
  const made = new Engine({ get, files, convert });
  if (!gtt.offline) await made.start();
  return { engine: made, gtt, asked, files };
}
const settled = async (e) => { while (e.updating) await new Promise((go) => setImmediate(go)); };

test('a look fetches both feeds, describes the city and counts what it saw', async () => {
  const { engine: e, asked } = await engine();
  const picture = await e.look();
  assert.deepEqual([picture.at, picture.vehicles[0].line, picture.vehicles[0].status], [TEN + 150, '4', 'ontime']);
  assert.equal(e.figures().network.seen, 1);
  assert.deepEqual(asked, ['GET timetable.json', 'GET gtt/vehicle_position', 'GET gtt/trip_update']);
});

test('goes through the looks taken while the app was closed, skips a broken one, and clears them away', async () => {
  const early = TEN - 3000;
  const files = memory({
    [`look-${TEN + 760}-vehicle_position`]: positionsFeed(TEN + 760, [fix('1U', TEN + 760, along(8))]),
    [`look-${TEN + 760}-trip_update`]: tripsFeed(TEN + 760, []), // GTT has dropped the late trip by now
    [`look-${TEN + 120}-vehicle_position`]: positionsFeed(TEN + 120, [fix('1U', TEN + 120, along(2))]),
    [`look-${TEN + 120}-trip_update`]: tripsFeed(TEN + 120, [report('1U', 'A')]),
    [`look-${early}-vehicle_position`]: positionsFeed(early, []).subarray(0, 3),
    [`look-${early}-trip_update`]: tripsFeed(early, []),
  });
  const { engine: e } = await engine({ files });
  await e.catchUp();
  assert.deepEqual([e.figures().network.seen, e.figures().looks], [2, 2]);
  assert.deepEqual([...files.kept.keys()], ['seen-2026-12-15.json']);
});

test('gets the new timetable when too many trips are unknown, and keeps it', async () => {
  const fresh = stored();
  fresh.trips.NEW = fresh.trips.A;
  const { engine: e, asked, files } = await engine({ reports: [report('1U', 'NEW')], version: 'v2', timetable: fresh });
  assert.equal((await e.look()).vehicles[0].to, undefined);
  await settled(e);
  assert.equal((await e.look()).vehicles[0].to, 'Est');
  assert.deepEqual(asked.filter((a) => /timetable$|convert/.test(a)), ['HEAD gtt/timetable', 'convert v2']);
  const next = await engine({ files });
  assert.equal(next.engine.timetable.version, 'v2');
  assert.ok(!next.asked.includes('GET timetable.json'));
});

test('does not download the timetable it already has, nor keep asking', async () => {
  const { engine: e, asked } = await engine({ reports: [report('1U', 'STRANGE')] });
  for (let n = 0; n < 3; n++) await e.look();
  await settled(e);
  assert.deepEqual(asked.filter((a) => /timetable$|convert/.test(a)), ['HEAD gtt/timetable']);
});

test('one strange trip among many is no reason for a new timetable', async () => {
  const reports = [...Array.from({ length: 10 }, (_, n) => report(`${n}U`, 'A')), report('99U', 'STRANGE')];
  const { engine: e, asked } = await engine({ reports, version: 'v2' });
  await e.look();
  await settled(e);
  assert.ok(!asked.includes('HEAD gtt/timetable'));
});

test('carries on with the old timetable when the new one fails', async () => {
  const { engine: e } = await engine({ reports: [report('1U', 'NEW'), report('2U', 'A')], fixes: [fix('2U', TEN + 150, along(2.5))], version: 'v2', broken: true });
  await e.look();
  await settled(e);
  assert.equal((await e.look()).vehicles[0].to, 'Est');
});

test('falls back to the built-in timetable when the saved one is damaged', async () => {
  const { engine: e, asked } = await engine({ files: memory({ 'timetable.json': '{"version": "v0", "routes": [' }) });
  assert.equal(e.timetable.version, 'v1');
  assert.ok(asked.includes('GET timetable.json'));
});

test('gets the timetable from GTT when none is built in, and keeps it', async () => {
  const { engine: e, asked, files } = await engine({ bare: true });
  assert.deepEqual(asked, ['GET timetable.json', 'HEAD gtt/timetable', 'convert v1']);
  assert.equal((await e.look()).vehicles[0].to, 'Est');
  assert.equal(JSON.parse(files.kept.get('timetable.json')).version, 'v1');
});

test('a first start without a connection can be made again', async () => {
  const { engine: e, gtt } = await engine({ bare: true, offline: true });
  await assert.rejects(e.start(), /offline/);
  assert.equal(e.updating, false);
  gtt.offline = false;
  await e.start();
  assert.equal(e.timetable.version, 'v1');
});

test('a look without a connection fails and leaves everything as it was', async () => {
  const { engine: e, gtt } = await engine();
  await e.look();
  gtt.offline = true;
  await assert.rejects(e.look(), /offline/);
  assert.equal(e.figures().network.seen, 1);
});
