import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from '../web/core/engine.js';
import { alertsFeed, along, fix, memory, positionsFeed, report, stored, TEN, tripsFeed } from './helpers.js';

/** The made-up city, but line 4 takes twenty minutes more to its last stop. Otherwise it would all be near the end: see history.js. */
const city = (more) => stored({ times: [[0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 1800], [0, 300, 700, 1200]], ...more });

/** An engine with a pretend GTT. Change `gtt` to change what it answers. */
async function engine({ files = memory(), ...answers } = {}) {
  const gtt = { fixes: [fix('1U', TEN + 150, along(2.5))], reports: [report('1U', 'A')], version: 'v1', timetable: city(), ...answers };
  const asked = [];
  const get = async (address, { method = 'GET' } = {}) => {
    asked.push(`${method} ${address}`);
    if (gtt.offline) throw new Error('offline');
    if (gtt.bare && address === 'timetable.json') throw new Error('404');
    if (gtt.busy && address === 'gtt/timetable') throw new Error('503');
    if (gtt.silent && address === 'gtt/alerts') throw new Error('503');
    const body = {
      'timetable.json': () => JSON.stringify(city()),
      'gtt/vehicle_position': () => positionsFeed(TEN + 150, gtt.fixes),
      'gtt/trip_update': () => tripsFeed(TEN + 150, gtt.reports),
      'gtt/alerts': () => alertsFeed(gtt.alertsAt ?? TEN, gtt.alerts ?? []),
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
const settled = async (e) => { do await new Promise((go) => setImmediate(go)); while (e.updating); }; // it asks GTT first

test('a look fetches both feeds, describes the city and counts what it saw', async () => {
  const { engine: e, asked } = await engine();
  const picture = await e.look();
  assert.deepEqual([picture.at, picture.vehicles[0].line, picture.vehicles[0].status], [TEN + 150, '4', 'ontime']);
  assert.equal(e.figures().network.seen, 1);
  assert.deepEqual(asked, ['GET timetable.json', 'GET gtt/vehicle_position', 'GET gtt/trip_update']);
});

test('following the vehicles takes their positions alone, and leaves the record as it is', async () => {
  const { engine: e, gtt, asked, files } = await engine();
  assert.equal(await e.follow(), null);
  await e.look();
  const kept = new Map(files.kept);
  asked.length = 0;
  gtt.fixes = [fix('1U', TEN + 160, along(2.7))];
  const { vehicles: [v] } = await e.follow();
  assert.deepEqual([v.fix, v.to, asked], [TEN + 160, 'Est', ['GET gtt/vehicle_position']]);
  assert.deepEqual([e.figures().looks, files.kept], [1, kept]);
  gtt.offline = true;
  await assert.rejects(e.follow(), /offline/);
});

test('the alerts come every ten minutes, or a minute after a failure, which is nobody else\'s trouble', async () => {
  const { engine: e, gtt, asked } = await engine({ silent: true, alerts: [{ from: TEN - 60, to: TEN + 300, routes: ['4U'], headline: 'Linea 4 sospesa' }] });
  asked.length = 0;
  const questions = async (...times) => {
    const answers = [];
    for (const time of times) answers.push(await e.hear(TEN + time));
    return [answers, asked.splice(0).length];
  };
  assert.deepEqual([await questions(0, 59), e.alerts], [[[false, false], 1], null]);
  gtt.silent = false;
  assert.deepEqual(await questions(60, 80, 659), [[true, false, false], 1]);
  assert.deepEqual(e.alerts.ofLine('4', [], TEN + 60).map((one) => one.headline), ['Linea 4 sospesa']);
  Object.assign(gtt, { alertsAt: TEN + 660, alerts: [] });
  assert.deepEqual(await questions(660), [[true], 1]);
  assert.equal(e.alerts.all(TEN + 660).length, 1); // over by GTT's times, but not for an hour yet
  gtt.silent = true;
  assert.deepEqual([await questions(1260), e.alerts.at], [[[false], 1], TEN + 660]); // the earlier ones stay
});

test('nobody asks for the alerts before there is a timetable, which has the names of the lines', async () => {
  const { engine: e, asked } = await engine({ offline: true });
  assert.deepEqual([await e.hear(TEN), asked], [false, []]);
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
  assert.deepEqual([...files.kept.keys()], ['delays-2026-12-15.json', 'seen-2026-12-15.json', 'widget.json']);
});

test('looks taken while the app was closed wait for a timetable that knows their trips', async () => {
  const files = memory({
    [`look-${TEN + 150}-vehicle_position`]: positionsFeed(TEN + 150, [fix('1U', TEN + 150, along(2.5))]),
    [`look-${TEN + 150}-trip_update`]: tripsFeed(TEN + 150, [report('1U', 'NEW')]),
  });
  const fresh = city();
  fresh.trips.NEW = fresh.trips.A;
  const { engine: e, gtt, asked } = await engine({ files, version: 'v2', timetable: fresh, broken: true });
  let read = 0;
  const { bytes } = files;
  files.bytes = (name) => (read++, bytes(name));
  for (let n = 0; n < 3; n++) {
    await e.catchUp();
    await settled(e);
  }
  assert.deepEqual([files.kept.size, read, asked.filter((a) => a === 'convert v2').length], [2, 2, 1]); // nobody goes through them in vain
  gtt.broken = false;
  await e.update(Date.now() / 1000 + 7200);
  await e.catchUp();
  assert.equal(e.figures().network.seen, 1);
  assert.deepEqual([...files.kept.keys()], ['timetable.json', 'delays-2026-12-15.json', 'seen-2026-12-15.json', 'widget.json']);
});

test('looks from before GTT changed its timetable are counted at once, and a strange one does not stop them', async () => {
  const files = memory();
  const keep = (time, reports) => {
    files.kept.set(`look-${time}-vehicle_position`, positionsFeed(time, [fix('1U', time, along((time - TEN) / 60))]));
    files.kept.set(`look-${time}-trip_update`, tripsFeed(time, reports));
  };
  keep(TEN + 60, [report('1U', 'A')]);
  keep(TEN + 120, [{ ...report('1U', 'A'), day: 'soon' }]);
  keep(TEN + 180, [report('1U', 'A')]);
  for (let n = 0; n < 25; n++) keep(TEN + 240 + n, [report('1U', 'NEW')]);
  const { engine: e, gtt } = await engine({ files, version: 'v2', broken: true });
  await e.catchUp();
  await settled(e);
  assert.equal(e.figures().network.seen, 1); // the trip counts once
  assert.equal([...files.kept.keys()].filter((name) => name.startsWith('look-')).length, 50);
  const fresh = city();
  Object.assign(gtt, { broken: false, timetable: { ...fresh, trips: { NEW: fresh.trips.A } } }); // the old trips are gone from it
  await e.update(Date.now() / 1000 + 7200);
  await e.catchUp();
  assert.deepEqual([e.figures().network.seen, [...files.kept.keys()].some((name) => name.startsWith('look-'))], [2, false]);
});

test('looks with trips that GTT itself does not know do not wait for ever', async () => {
  const files = memory({
    [`look-${TEN + 150}-vehicle_position`]: positionsFeed(TEN + 150, [fix('1U', TEN + 150, along(2.5)), fix('2U', TEN + 150, along(1.5))]),
    [`look-${TEN + 150}-trip_update`]: tripsFeed(TEN + 150, [report('1U', 'A'), report('2U', 'STRANGE')]),
  });
  const { engine: e } = await engine({ files });
  await e.catchUp();
  await settled(e); // GTT has no newer one
  await e.catchUp();
  assert.deepEqual([e.figures().network.seen, [...files.kept.keys()].filter((name) => name.startsWith('look-'))], [1, []]);
});

test('the live picture does not depend on saving, and earlier looks wait until they are saved', async () => {
  const time = TEN + 60;
  const files = memory({
    [`look-${time}-vehicle_position`]: positionsFeed(time, [fix('2U', time, along(1))]),
    [`look-${time}-trip_update`]: tripsFeed(time, [report('2U', 'A')]),
  });
  const { write } = files;
  files.write = async () => { throw new Error('the phone is full'); };
  const { engine: e } = await engine({ files });
  for (let n = 0; n < 2; n++) {
    await e.catchUp();
    assert.equal((await e.look()).vehicles.length, 1);
    assert.equal(files.kept.size, 2);
  }
  files.write = write;
  await e.catchUp();
  assert.deepEqual([...files.kept.keys()], ['delays-2026-12-15.json', 'seen-2026-12-15.json', 'widget.json']);
  assert.equal(e.figures().network.seen, 1); // trying again did not count anything twice
});

test('gets the new timetable when too many trips are unknown, and keeps it', async () => {
  const fresh = city();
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
  const reports = [...Array.from({ length: 100 }, (_, n) => report(`${n}U`, 'A')), report('999U', 'STRANGE')];
  const { engine: e, asked } = await engine({ reports, version: 'v2' });
  await e.look();
  await settled(e);
  assert.ok(!asked.includes('HEAD gtt/timetable'));
});

test('looks for a new timetable when the one it has is more than a week old, or ends within a week', async () => {
  const day = '1111111';
  for (const [more, times] of [[{ from: '2026-12-08' }, 0], [{ from: '2026-12-07' }, 1], [{ calendar: [day, day] }, 1], [{ calendar: [`${day}11`, day] }, 0]]) {
    const { engine: e, asked } = await engine({ files: memory({ 'timetable.json': JSON.stringify(city(more)) }) });
    for (let n = 0; n < 2; n++) await e.look();
    await settled(e);
    assert.equal(asked.filter((a) => a === 'HEAD gtt/timetable').length, times);
  }
});

test('a moment in which GTT does not answer is not a check for a new timetable', async () => {
  const { engine: e, gtt, asked } = await engine({ reports: [report('1U', 'STRANGE')], busy: true });
  const checks = () => asked.filter((a) => a === 'HEAD gtt/timetable').length;
  for (let n = 1; n < 4; n++) {
    await e.look();
    await settled(e);
    assert.equal(checks(), n);
  }
  gtt.busy = false;
  for (let n = 0; n < 3; n++) {
    await e.look();
    await settled(e);
  }
  assert.equal(checks(), 4); // and now not for an hour
});

test('asks for a new timetable once at a time', async () => {
  const { engine: e, asked } = await engine({ version: 'v2' });
  await Promise.all([e.update(TEN), e.update(TEN + 1), e.update(TEN + 7200)]);
  assert.deepEqual(asked.filter((a) => /timetable$|convert/.test(a)), ['HEAD gtt/timetable', 'convert v2']);
});

test('says that a new timetable comes only while it does', async () => {
  const { engine: e, gtt } = await engine({ reports: [report('1U', 'STRANGE')] });
  const told = [];
  let updating = false;
  Object.defineProperty(e, 'updating', { get: () => updating, set: (now) => { updating = now; told.push(now); } });
  await e.update(TEN);
  assert.ok(!told.includes(true)); // it is the one the phone has
  gtt.version = 'v2';
  await e.update(TEN + 7200);
  assert.ok(told.includes(true));
  assert.equal(e.updating, false);
});

test('carries on with the old timetable when the new one fails', async () => {
  const { engine: e } = await engine({ reports: [report('1U', 'NEW'), report('2U', 'A')], fixes: [fix('2U', TEN + 150, along(2.5))], version: 'v2', broken: true });
  await e.look();
  await settled(e);
  assert.equal((await e.look()).vehicles[0].to, 'Est');
});

test('a download that broke off is tried again after ten minutes, then after twenty, and one that worked after an hour', async () => {
  const { engine: e, gtt, asked } = await engine({ version: 'v2', broken: true });
  const tries = async (...seconds) => {
    asked.length = 0;
    for (const time of seconds) await e.update(TEN + time);
    return asked.filter((one) => one.startsWith('convert')).length;
  };
  assert.deepEqual([await tries(0), await tries(20, 590), await tries(600)], [1, 0, 1]);
  gtt.broken = false;
  gtt.version = 'v3';
  assert.deepEqual([await tries(1200, 1790), await tries(1800)], [0, 1]);
  gtt.version = 'v4';
  assert.deepEqual([await tries(2400, 5390), await tries(5400)], [0, 1]);
});

test('falls back to the built-in timetable when the saved one is damaged', async () => {
  const { engine: e, asked } = await engine({ files: memory({ 'timetable.json': '{"version": "v0", "routes": [' }) });
  assert.equal(e.timetable.version, 'v1');
  assert.ok(asked.includes('GET timetable.json'));
});

test('fetches the timetable again when the one on the phone was stored by an older version of the app', async () => {
  const { form: _, ...older } = city();
  const { engine: e, asked } = await engine({ bare: true, files: memory({ 'timetable.json': JSON.stringify(older) }) });
  assert.deepEqual(asked, ['GET timetable.json', 'HEAD gtt/timetable', 'convert v1']);
  assert.equal((await e.look()).vehicles[0].to, 'Est');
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
