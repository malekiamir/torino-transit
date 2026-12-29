import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPositions, readTrips } from '../web/core/feed.js';
import { distance } from '../web/core/place.js';
import { convert, stopLabel, tidy, Timetable } from '../web/core/timetable.js';
import { along, DAY, fix, positionsFeed, report, stored, TEN, tripsFeed, zip } from './helpers.js';

test('reads positions, without the ones outside the city', () => {
  const here = fix('8001U', TEN - 5, along(2), { bearing: 298 });
  const { at, fixes } = readPositions(positionsFeed(TEN, [here, fix('8002U', TEN, { lat: 0, lon: 0 })]));
  assert.equal(at, TEN);
  assert.equal(fixes.length, 1);
  assert.deepEqual([fixes[0].vehicle, fixes[0].route, fixes[0].at, fixes[0].bearing], ['8001U', '4U', TEN - 5, 298]);
  assert.ok(Math.abs(fixes[0].lon - here.lon) < 1e-5);
});

test('a heading of exactly north, east, south or west says nothing, because GTT writes that for vehicles that stand', () => {
  const headings = [0, 90, 180, 270, 1, 89.5].map((bearing, n) => fix(`${n}U`, TEN, along(n), { bearing }));
  assert.deepEqual(readPositions(positionsFeed(TEN, headings)).fixes.map((one) => one.bearing), [undefined, undefined, undefined, undefined, 1, 89.5]);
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
  'stops.txt': 'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon\r\n7,10,"Fermata 10 - PORTA ""NUOVA""",V. NIZZA / V. ROMA,45.07,7.6\r\n8,PORTASUSA,VIA ROMA,,45.07,7.61\r\n9,12,P.ZA D\'ARMI CAP,,45.07,7.62',
  'stop_attributes.txt': 'stop_id,stop_city\n7,Torino\n9,Nichelino\n99,Nowhere\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWEEK,1,1,1,1,1,0,0,20270104,20270117\nREST,0,0,0,0,0,1,1,20270104,20270117\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nWEEK,20270106,2\nREST,20270106,1\nEXTRA,20270118,1\n',
  'trips.txt': 'route_id,trip_id,trip_headsign,direction_id,service_id\n4U,T1,"CORSO VITTORIO EMANUELE II, TORINO",1,WEEK\n4U,T2,CENTRO,0,REST\n4U,T3,NOWHERE,0,WEEK\n4U,T4,CENTRO,0,EXTRA\n4U,T5,CENTRO,0,UNHEARD\n',
  'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,25:01:30,25:01:30,9,12\nT2,08:00:00,08:00:00,8,1\nT1,24:59:00,24:59:00,7,2\nT2,08:02:00,08:02:00,9,2\nT1,25:00:00,25:00:00,8,3\nT3,08:00:00,08:00:00,8,1\nT4,09:00:00,09:00:00,7,1\nT4,09:05:00,09:05:00,9,2\nT5,09:00:00,09:00:00,7,1\nT5,09:05:00,09:05:00,9,2\n',
};

for (const packed of [true, false]) {
  test(`boils a ${packed ? 'packed' : 'plain'} timetable down and finds trips in it again`, async () => {
    const text = JSON.stringify(await convert(zip(FILES, { packed }), 'v7'));
    const timetable = new Timetable(JSON.parse(text));
    assert.equal(timetable.version, 'v7');
    assert.deepEqual(timetable.routes.get('4U'), { id: '4U', line: '4', mode: 'tram', ends: 'via A, B - via C', suburban: false });
    const trip = timetable.trip('T1');
    assert.deepEqual([trip.route, trip.direction, trip.heading], ['4U', 1, 'Corso Vittorio Emanuele II, Torino']);
    assert.deepEqual(trip.stops.map((stop) => stop.name), ['Porta "Nuova"', 'Via Roma', "P.za d'Armi Cap"]);
    assert.deepEqual(trip.times, [89940, 90000, 90090]); // past midnight, in the order of the stops
    assert.deepEqual(trip.stops.map(({ code, town }) => [code, town]), [[10, 'Torino'], ['PORTASUSA', ''], [12, 'Nichelino']]);
    assert.equal(trip.stops[0].about, 'V. Nizza / V. Roma');
    assert.deepEqual([timetable.trip('T3'), timetable.has('T3'), timetable.has('T2')], [null, false, true]); // T3 has a single stop
  });
}

test('knows on which days a trip runs, holidays and extra days included', async () => {
  const timetable = new Timetable(await convert(zip(FILES), 'v1'));
  const january = ['04', '06', '08', '09', '10', '17', '18', '19'];
  const days = (trip) => january.filter((day) => timetable.entriesOn(`2027-01-${day}`).has(timetable.stored.trips[trip][6]));
  assert.deepEqual(days('T1'), ['04', '08']);
  assert.deepEqual(days('T2'), ['06', '09', '10', '17']); // 6 January is a holiday
  assert.deepEqual(days('T4'), ['18']);
  assert.deepEqual(days('T5'), []); // GTT does not say when it runs
  assert.equal(timetable.entriesOn('2027-01-03').size, 0); // before the calendar starts
});

test('knows which days GTT has planned, though a few trips have dates long after the last one', () => {
  const trips = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`T${n}`, [0, 0, 0, 0, 0, n, n < 28 ? 0 : 1]]));
  const timetable = new Timetable(stored({ trips, calendar: ['1111100', '1111111'] }));
  const days = ['2026-12-13', '2026-12-14', '2026-12-18', '2026-12-19', '2026-12-21'];
  assert.deepEqual(days.map((day) => timetable.covers(day)), [false, true, true, false, false]);
});

test('one of the two calendar files is enough, and stops may do without a town', async () => {
  const { 'calendar.txt': _, 'stop_attributes.txt': __, ...some } = FILES;
  const timetable = new Timetable(await convert(zip(some), 'v1'));
  const runs = (trip, day) => timetable.entriesOn(day).has(timetable.stored.trips[trip][6]);
  assert.deepEqual([runs('T2', '2027-01-06'), runs('T1', '2027-01-07')], [true, false]);
  assert.equal(timetable.stops[0].town, '');
  const { 'calendar_dates.txt': ___, ...none } = some;
  await assert.rejects(convert(zip(none), 'v1'), /no calendar/);
});

test('refuses a timetable that another version of the app has stored', () => {
  assert.throws(() => new Timetable({ version: 'v1', routes: [], stops: [], trips: {} }), /another version/);
});

const SHAPES = {
  'trips.txt': FILES['trips.txt'].replace('service_id\n', 'service_id,shape_id\n').replace(/(WEEK|REST|EXTRA|UNHEARD)\n/g, '$1,\n').replace('1,WEEK,', '1,WEEK,bend').replace('0,REST,', '0,REST,gone'),
  'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nbend,45.07,7.62,4\nbend,45.07,7.6,1\nbend,45.071,7.605,2\nbend,45.07,7.61,3\n',
};

test('keeps the path that a trip takes along the streets, and goes straight where GTT drew none', async () => {
  const timetable = new Timetable(JSON.parse(JSON.stringify(await convert(zip({ ...FILES, ...SHAPES }), 'v1'))));
  const path = (trip) => timetable.path(timetable.trip(trip).pattern);
  assert.deepEqual(path('T1').points.map(({ lat, lon }) => [lat, lon]), [[45.07, 7.6], [45.071, 7.605], [45.07, 7.61], [45.07, 7.62]]); // in order
  assert.deepEqual(path('T2').points.map(({ lon }) => lon), [7.61, 7.62]); // GTT names a path that it does not give
  const { stops } = timetable.trip('T1');
  const [first, second] = [path('T1').stops[1], distance(stops[0], stops[1])];
  assert.ok(first > second && first < second + 60, 'the bend makes the way to the second stop longer');
});

test('a trip to "NULL, NULL" goes to its last stop', async () => {
  const trips = FILES['trips.txt'].replace('CENTRO,0,REST', '"NULL, NULL",0,REST');
  const timetable = new Timetable(await convert(zip({ ...FILES, 'trips.txt': trips }), 'v1'));
  assert.equal(timetable.trip('T2').heading, "P.za d'Armi Cap");
});

test('rows that are cut in two while unpacking come out whole', async () => {
  const names = Array.from({ length: 20_000 }, (_, n) => `STOP NUMBER ${n}`);
  const stops = `stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon\n${names.map((name, n) => `${n},${n},"${name}",,45,7`).join('\n')}\n`;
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
  assert.deepEqual(["CITTA' GIARDINO", "CIRIE' (STAZIONE)", "CA' BIANCA", "UNITA' D'ITALIA", "SANT' ANNA"].map(tidy), ['Città Giardino', 'Ciriè (Stazione)', "Ca' Bianca", "Unità d'Italia", "Sant' Anna"]);
});
