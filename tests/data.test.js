import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPositions, readTrips } from '../web/core/feed.js';
import { convert, stopLabel, tidy, Timetable } from '../web/core/timetable.js';
import { along, DAY, fix, positionsFeed, report, TEN, tripsFeed, zip } from './helpers.js';

test('reads positions, without the ones outside the city', () => {
  const here = fix('8001U', TEN - 5, along(2), { bearing: 298 });
  const { at, fixes } = readPositions(positionsFeed(TEN, [here, fix('8002U', TEN, { lat: 0, lon: 0 })]));
  assert.equal(at, TEN);
  assert.equal(fixes.length, 1);
  assert.deepEqual([fixes[0].vehicle, fixes[0].route, fixes[0].at, fixes[0].bearing], ['8001U', '4U', TEN - 5, 298]);
  assert.ok(Math.abs(fixes[0].lon - here.lon) < 1e-5);
});

test('reads which vehicle drives which trip, and skips the rest', () => {
  assert.deepEqual(readTrips(tripsFeed(TEN, [report('8001U', 'A')])), [{ vehicle: '8001U', trip: 'A', day: DAY }]);
  assert.deepEqual(readTrips(tripsFeed(TEN, [])), []);
});

test('refuses anything that is not a live feed', () => {
  const good = positionsFeed(TEN, [fix('1U', TEN, along(2))]);
  assert.throws(() => readPositions(good.subarray(0, good.length - 3)), /not a live feed/);
  assert.throws(() => readTrips(new TextEncoder().encode('<html>Service unavailable</html>')), /not a live feed/);
  assert.throws(() => readTrips(new Uint8Array(0)), /not a live feed/);
});

const FILES = {
  'routes.txt': '"route_id","route_short_name","route_long_name","route_type"\n"4U","4","via A, B - via C","0"\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\r\n7,"Fermata 10 - PORTA ""NUOVA""",45.07,7.6\r\n8,VIA ROMA,45.07,7.61\r\n9,P.ZA D\'ARMI CAP,45.07,7.62',
  'trips.txt': 'route_id,trip_id,trip_headsign,direction_id\n4U,T1,"CORSO VITTORIO EMANUELE II, TORINO",1\n4U,T2,CENTRO,0\n4U,T3,NOWHERE,0\n',
  'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,25:01:30,25:01:30,9,12\nT2,08:00:00,08:00:00,8,1\nT1,24:59:00,24:59:00,7,2\nT2,08:02:00,08:02:00,9,2\nT1,25:00:00,25:00:00,8,3\nT3,08:00:00,08:00:00,8,1\n',
};

for (const packed of [true, false]) {
  test(`boils a ${packed ? 'packed' : 'plain'} timetable down and finds trips in it again`, async () => {
    const text = JSON.stringify(await convert(zip(FILES, { packed }), 'v7'));
    const timetable = new Timetable(JSON.parse(text));
    assert.equal(timetable.version, 'v7');
    assert.deepEqual(timetable.routes.get('4U'), { id: '4U', line: '4', mode: 'tram', ends: 'via A, B - via C' });
    const trip = timetable.trip('T1');
    assert.deepEqual([trip.route, trip.direction, trip.heading], ['4U', 1, 'Corso Vittorio Emanuele II, Torino']);
    assert.deepEqual(trip.stops.map((stop) => stop.name), ['Porta "Nuova"', 'Via Roma', "P.za d'Armi Cap"]);
    assert.deepEqual(trip.times, [89940, 90000, 90090]); // past midnight, in the order of the stops
    assert.deepEqual([timetable.trip('T3'), timetable.has('T3'), timetable.has('T2')], [null, false, true]); // T3 has a single stop
  });
}

test('rows that are cut in two while unpacking come out whole', async () => {
  const names = Array.from({ length: 20_000 }, (_, n) => `STOP NUMBER ${n}`);
  const stops = `stop_id,stop_name,stop_lat,stop_lon\n${names.map((name, n) => `${n},"${name}",45,7`).join('\n')}\n`;
  const { stops: read } = await convert(zip({ ...FILES, 'stops.txt': stops }), 'v1');
  assert.equal(read.length, 20_000);
  assert.ok(read.every(([name], n) => name === `Stop Number ${n}`));
});

test('leaves out calls of unknown trips, at unknown stops or without a time', async () => {
  const calls = ['T9,08:00:00,7,1', 'T2,8:00:00,7,1', 'T2,08:01:00,99,2', 'T2,,8,3', 'T2,08:02:05,9,4'];
  const file = `trip_id,arrival_time,stop_id,stop_sequence\n${calls.join('\n')}\n`;
  const timetable = new Timetable(await convert(zip({ ...FILES, 'stop_times.txt': file }), 'v1'));
  const { times, stops } = timetable.trip('T2');
  assert.deepEqual([times, stops.map((stop) => stop.name)], [[28800, 28925], ['Porta "Nuova"', "P.za d'Armi Cap"]]);
  assert.equal(timetable.has('T1'), false);
});

test('says what is wrong with a broken timetable', async () => {
  const { 'trips.txt': _, ...withoutTrips } = FILES;
  await assert.rejects(convert(zip(withoutTrips), 'v1'), /no trips.txt/);
  await assert.rejects(convert(zip({ ...FILES, 'stops.txt': 'stop_id,name\n' }), 'v1'), /no stop_name/);
  await assert.rejects(convert(new TextEncoder().encode('<html>'.repeat(10)), 'v1'), /not a zip/);
});

test('makes shouted names readable', () => {
  assert.equal(tidy('PIAZZA DELLA REPUBBLICA'), 'Piazza della Repubblica');
  assert.equal(tidy('  C.SO   XI FEBBRAIO'), 'C.so XI Febbraio');
  assert.equal(stopLabel('Fermata 2514 - CAIO MARIO CAP'), 'Caio Mario Cap');
});
