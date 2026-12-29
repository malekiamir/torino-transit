import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areasSeen, heat } from '../web/core/heat.js';
import { distance, flat } from '../web/core/place.js';
import { along, stored } from './helpers.js';
import { Timetable } from '../web/core/timetable.js';

const middle = ({ corners }) => flat({ lat: (corners[0][1] + corners[3][1]) / 2, lon: (corners[0][0] + corners[3][0]) / 2 });

test('counts early and late vehicles by area, for the city or for one line', () => {
  const timetable = new Timetable(stored());
  const days = [
    { lines: { '4U 0': [600, 600, 100, 301, 602, 600, 100, 0], '9U 0': [600, 600, 100, -61] } }, // all three at stop 0
    { lines: { '4U 1': [600, 600, 100, 900, 700, 690, 110, -60, 700, 690, 999, 0] } }, // one at stop 10, one at a stop that is gone
  ];
  const cells = heat(days, timetable).sort((a, b) => b.seen - a.seen);
  assert.deepEqual(cells.map(({ name, seen, early, late }) => [name, seen, early, late]), [['Stop 0', 4, 0.25, 0.5], ['Stop 10', 1, 0, 0]]);
  assert.deepEqual(heat(days, timetable, new Set(['9U'])).map(({ seen, early }) => [seen, early]), [[1, 1]]);
  assert.deepEqual(heat([], timetable), []);
});

test('every stop lies in the hexagon whose middle is nearest, and the hexagons leave no gaps', () => {
  const stops = Array.from({ length: 900 }, (_, n) => [`S${n}`, 45.07 + (n % 30) * 0.0011, 7.6 + Math.floor(n / 30) * 0.0017, n + 1, 0, '']);
  const timetable = new Timetable(stored({ stops }));
  const cellOf = (stop) => heat([{ lines: { '4U 0': [600, 600, stop.code, 0] } }], timetable)[0];
  const middles = heat([{ lines: { '4U 0': timetable.stops.flatMap((stop) => [600, 600, stop.code, 0]) } }], timetable).map(middle);
  for (const stop of timetable.stops) {
    const cell = cellOf(stop);
    const away = distance(stop, middle(cell));
    assert.ok(away <= 262, `${stop.name} is ${away} m from the middle`);
    assert.ok(middles.every((other) => distance(stop, other) >= away - 3), `${stop.name} is nearer to another one`);
  }
  const shared = new Map();
  for (const { corners } of heat([{ lines: { '4U 0': timetable.stops.flatMap((stop) => [600, 600, stop.code, 0]) } }], timetable)) {
    assert.deepEqual(corners[0], corners[6]); // a closed line
    for (const corner of corners.slice(1)) shared.set(corner.join(), (shared.get(corner.join()) ?? 0) + 1);
  }
  assert.ok([...shared.values()].some((n) => n === 3)); // inside, three meet at every corner
});

test('areas are small once most sightings lie in areas with enough of them, and twice as wide until then', () => {
  const timetable = new Timetable(stored()); // eleven stops in a row, 300 metres apart
  const seen = (...counts) => [{ lines: { '4U 0': counts.flatMap((count, n) => Array.from({ length: count }, () => [600, 600, 100 + n, 0]).flat()) } }];
  const width = ({ corners }) => Math.round(distance(...[0, 3].map((n) => flat({ lat: corners[n][1], lon: corners[n][0] }))));
  const areas = (days, enough = 30) => areasSeen(days, timetable, null, enough);
  const often = areas(seen(...Array(11).fill(40)));
  assert.ok(often.length > 5 && often.every((cell) => width(cell) === 520 && cell.seen >= 30));
  const seldom = areas(seen(...Array(11).fill(12)));
  assert.ok(seldom.length > 1 && seldom.every((cell) => width(cell) === 1040 && cell.seen >= 30));
  assert.deepEqual(areas(seen(...Array(11).fill(1))), []);
  assert.deepEqual(areas([]), []);
});
