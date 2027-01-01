import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutOf, alertCount } from '../web/alerts.js';
import { Alerts, isNew } from '../web/core/alerts.js';
import { readAlerts } from '../web/core/feed.js';
import { alertsFeed, positionsFeed, TEN, timetable } from './helpers.js';

const DAY = 86_400;
const many = ['1', '2', '3']; // stops, by the numbers that GTT only uses itself
/** The headlines are GTT's, from 31 December 2026. */
const alert = (headline, more = {}) => ({ from: TEN - DAY, to: TEN + DAY, routes: ['4U'], stops: many, headline, text: 'Causa lavori stradali', ...more });
const alerts = (...list) => new Alerts(readAlerts(alertsFeed(TEN, list)), timetable());
const headlines = (list) => list.map((one) => one.headline);

test("reads GTT's alerts from its feed", () => {
  const { at, alerts: [one, bare] } = readAlerts(alertsFeed(TEN, [
    { from: TEN, to: TEN + 60, routes: ['17U', '17BU', '17U'], stops: ['11', '12'], headline: ' Linee 17 e 17 Calcio deviate in entrambe le direzioni', text: 'Sabato 2 Gennaio\nDirezione via Ventimiglia' },
    { headline: 'Servizio Extraurbano' }, // GTT has always given times, but does not have to
    { from: TEN, to: TEN + 60, headline: ' ' }, // says nothing
  ]));
  assert.equal(at, TEN);
  assert.deepEqual(one, { from: TEN, to: TEN + 60, routes: ['17U', '17BU'], stops: ['11', '12'], headline: 'Linee 17 e 17 Calcio deviate in entrambe le direzioni', text: 'Sabato 2 Gennaio\nDirezione via Ventimiglia' });
  assert.deepEqual([bare.routes, bare.stops, bare.text, bare.from, bare.to], [[], [], '', TEN, Infinity]);
  assert.deepEqual(readAlerts(positionsFeed(TEN, [])), { at: TEN, alerts: [] });
  assert.throws(() => readAlerts(new TextEncoder().encode('<html>')), /not a live feed/);
});

test('an alert that lists a single stop is about that stop, whose number is in the headline', () => {
  const stopOf = (headline, stops = ['1855']) => alerts(alert(headline, { stops })).all(TEN).map(({ stop, kind, label }) => [stop, kind, label])[0];
  for (const [headline, stop] of [
    ['Fermata n. 2686 Strada Superga n.90 temporaneamente sospesa', 2686],
    ['Fermata n.1120 denominata “Marsigli Cap.” temporaneamente arretrata', 1120],
    ['Fermata 750 "Croce Rossa" sospesa', 750],
    ['Fermata sospesa n. 11132 (cascina Savonera)', 11132],
    ['Fermata n. 2814 - SAN BARTOLOMEO', 2814],
  ]) assert.deepEqual(stopOf(headline), [stop, 'stop', 'Stop alert']);
  assert.deepEqual(stopOf('Capolinea spostato'), [null, 'city', 'Notice']); // no number to go by
  assert.deepEqual(stopOf('Linea 4 fermata 107 soppressa', many), [null, 'city', 'Notice']);
});

test('the headline tells what kind of alert it is', () => {
  const labels = (...list) => list.map((headline) => alerts(alert(headline)).all(TEN)[0].label);
  assert.deepEqual(labels('Linee 17 e 17 Calcio deviate in entrambe le direzioni', 'Linea 54 deviata'), ['Detour', 'Detour']);
  assert.deepEqual(labels('Linea 1435 Torino - C.A.A.T. - SITO corse soppresse', 'Linea 3131 corsa sospesa'), ['Trips cancelled', 'Trips cancelled']);
  assert.deepEqual(labels('Linea 54 sospesa', 'Linee 67 e 67F'), ['Suspended', 'Notice']);
});

test('lines go by the names that people know, and what GTT says for each line apart becomes one alert', () => {
  const list = alerts(
    alert('Linee 4 e 4 Calcio deviate', { routes: ['4U'], from: TEN - 2 * DAY }),
    alert('Linee 4 e 4 Calcio deviate', { routes: ['4BU'], to: TEN + 9 * DAY }),
    alert('Linee 4 e 4 Calcio deviate', { text: 'Causa neve' }),
    alert('Linea 3106 Crescentino - Chivasso - Torino FCA', { routes: ['3106E'], from: TEN - 3 * DAY }),
    alert('Star Plus continua anche a gennaio e febbraio 2027', { routes: [], stops: [], from: TEN - 4 * DAY }),
  ).all(TEN);
  assert.deepEqual(list.map(({ lines, kind }) => [lines, kind]), [[['4', '4B'], 'city'], [['4'], 'city'], [['3106'], 'suburban'], [[], 'other']]);
  assert.deepEqual([list[0].from, list[0].to], [TEN - DAY, TEN + 9 * DAY]);
});

test('an alert is new for a week', () => {
  const list = alerts(alert('today'), alert('last week', { from: TEN - 8 * DAY })).all(TEN);
  assert.deepEqual(list.map((one) => [one.headline, isNew(one, TEN)]), [['today', true], ['last week', false]]);
});

test('an alert stays an hour longer than GTT says, although GTT leaves it out as soon as it is over', () => {
  const listAt = (at, list, earlier) => new Alerts(readAlerts(alertsFeed(at, list)), timetable(), earlier);
  const suspended = alert('Linea 54 sospesa', { to: TEN + 600 });
  const first = listAt(TEN, [suspended, alert('Linea 4 deviata')]);
  const second = listAt(TEN + 1200, [], first); // GTT has taken back the other one before its time
  assert.deepEqual(headlines(second.all(TEN + 1200)), ['Linea 54 sospesa']);
  const third = listAt(TEN + 1800, [], second);
  assert.deepEqual([TEN + 4100, TEN + 4300].map((at) => third.all(at).length), [1, 0]);
  const again = listAt(TEN + 1200, [{ ...suspended, to: TEN + DAY }], first);
  assert.deepEqual(again.all(TEN + 1200).map((one) => one.to), [TEN + DAY]);
});

const closed = (stop, more) => alert(`Fermata n. ${stop} temporaneamente sospesa`, { stops: ['1855'], from: TEN - 200 * DAY, ...more });

test('a line has its own alerts and those about its stops, and a stop only those about itself', () => {
  const list = alerts(alert('Linea 4 deviata', { from: TEN - 20 * DAY }), alert('Linea 9 deviata', { routes: ['9U'] }), closed(103), closed(300, { routes: ['4U'] }));
  assert.deepEqual(headlines(list.ofLine('4', [102, 103], TEN)), ['Linea 4 deviata', 'Fermata n. 103 temporaneamente sospesa']);
  assert.deepEqual(headlines(list.ofStop(103, TEN)), ['Fermata n. 103 temporaneamente sospesa']);
  assert.deepEqual(list.ofStop(104, TEN), []);
});

test('before a ride, one is told about both stops, and what is new about the line', () => {
  const list = alerts(
    alert('Linea 4 deviata'), alert('Linea 4 corse soppresse', { from: TEN - 20 * DAY }), alert('Linea 9 deviata', { routes: ['9U'] }),
    closed(103), closed(105, { routes: [] }), closed(104, { routes: ['4U'] }),
  );
  const rides = [{ line: '4', stops: [100, 105], at: TEN }, { line: '9', stops: [105, 103], at: TEN + 1200 }];
  assert.deepEqual(list.ofRides(rides, TEN).map(headlines), [
    ['Fermata n. 105 temporaneamente sospesa', 'Linea 4 deviata'], // but nothing about stop 104, where one only passes
    ['Fermata n. 103 temporaneamente sospesa', 'Linea 9 deviata'], // stop 105 was told before
  ]);
});

test('an alert that ends before the ride does not count, unless GTT writes that the end is open', () => {
  const list = alerts(alert('until tomorrow'), alert('open', { from: TEN - 2 * DAY, text: 'Da giovedi 22 ottobre e sino a nuove comunicazioni.' }));
  const on = (at) => headlines(list.ofRides([{ line: '4', stops: [], at }], TEN)[0]);
  assert.deepEqual([on(TEN), on(TEN + DAY), on(TEN + 2 * DAY)], [['until tomorrow', 'open'], ['until tomorrow', 'open'], ['open']]);
  assert.deepEqual(list.ofRides([{ line: '4', stops: [], at: TEN + 3 * DAY }], TEN + 2 * DAY), [[]]); // GTT would still list it by then
});

test('that all lifts work is no reason to alarm anyone', () => {
  const list = alerts(alert('Situazione aggiornata ascensori metro', { text: 'Tutti gli ascensori sono funzionanti.' }));
  const broken = alerts(alert('Situazione aggiornata ascensori metro', { text: 'Fermi: Dante, lato via Nizza.' }));
  assert.deepEqual([list, broken].map((one) => one.ofRides([{ line: '4', stops: [], at: TEN }], TEN)[0].length), [0, 1]);
  assert.equal(list.all(TEN).length, 1);
});

test('says what kind of alert it is and when GTT posted it, or since when it is over', () => {
  const about = (from, to = TEN + DAY) => aboutOf({ label: 'Detour', from, to }, TEN);
  assert.deepEqual([about(TEN - 3600), about(TEN - DAY), about(TEN - 2 * DAY)], ['Detour, posted today', 'Detour, posted yesterday', 'Detour, posted 13 December']);
  assert.equal(about(TEN - 365 * DAY), 'Detour, posted 15 December 2025');
  assert.equal(about(TEN - DAY, TEN - 900), 'Detour, over since 09:45');
});

test('counts the alerts, and leaves out what there is none of', () => {
  const [fresh, older] = [{ from: TEN - DAY }, { from: TEN - 30 * DAY }];
  assert.deepEqual([[fresh, older, older], [fresh], [older]].map((list) => alertCount(list, TEN)), ['Alerts: 1 new, 2 older', 'Alerts: 1 new', 'Alerts: 1 older']);
});
