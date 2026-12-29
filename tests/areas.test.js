import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areasOf, rank } from '../web/core/areas.js';
import { NEIGHBOURHOODS } from '../web/core/neighbourhoods.js';
import { DayPlan } from '../web/core/plan.js';
import { Stops } from '../web/core/stops.js';
import { Timetable } from '../web/core/timetable.js';
import { along, stored } from './helpers.js';

const ten = 10 * 3600;
const box = (name, from, to) => ({ name, outline: [along(from, -90), along(from, 90), along(to, 90), along(to, -90)].map(({ lat, lon }) => [lat, lon]) });

/** The street of line 4 with a tram every five minutes, a stop in another town at its end, and areas along it. */
function city({ town = 1 } = {}) {
  const made = stored();
  for (const id of ['A', 'B', 'C', 'W', 'L']) delete made.trips[id];
  for (let n = 0; n < 24; n++) made.trips[`E${n}`] = [0, 0, 0, 0, 0, ten - 3600 + n * 300, 0];
  made.towns.push('Nichelino');
  made.stops = made.stops.map((stop, n) => (n < town ? [...stop.slice(0, 4), 1, ''] : stop));
  const timetable = new Timetable(made);
  return { stops: new Stops(timetable), plan: new DayPlan(timetable, '2026-12-15') };
}

test('a stop belongs to every neighbourhood it is in or right next to, and otherwise to its town', () => {
  const { stops } = city();
  const areas = areasOf(stops, [box('West', 0.5, 4.8), box('East', 5.2, 11), box('Hills', 30, 40)]);
  const names = (area) => area.stops.map((stop) => stop.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  assert.deepEqual(names(areas[0]), ['Stop 1', 'Stop 2', 'Stop 3', 'Stop 4', 'Stop 5']); // stop 5 is on the avenue between the two
  assert.deepEqual(names(areas[1]), ['Stop 5', 'Stop 6', 'Stop 7', 'Stop 8', 'Stop 9', 'Stop 10']);
  assert.deepEqual([areas[2].stops, areas[3].name, areas[3].inTown, names(areas[3])], [[], 'Nichelino', false, ['Stop 0']]);
});

test('ranks areas by the stop in their middle, nearest first, and leaves out what has no stops', () => {
  const { stops, plan } = city();
  const areas = areasOf(stops, [box('West', 0.5, 3.5), box('East', 6.5, 9.5), box('Hills', 30, 40)]);
  const place = stops.search('stop 10')[0];
  const ranked = rank(areas, plan, stops, place, ten);
  assert.deepEqual(ranked.map((area) => area.name), ['East', 'West']); // one stop is not a town
  // From stop 8 it is two minutes, and from stop 2 eight, to be there at 9:30, 9:35 and so on; trams come at :00 and :05.
  assert.deepEqual(ranked.map((area) => area.seconds), [120, 480]);
});

test('usual delays make places that depend on them further away', () => {
  const { stops, plan } = city();
  const areas = areasOf(stops, [box('West', 0.5, 3.5), box('East', 6.5, 9.5)]);
  const seconds = (expect) => rank(areas, plan, stops, stops.search('stop 10')[0], ten, expect).map((area) => area.seconds);
  const late = (course, n) => (n > 5 ? 60 : 0); // a minute late in the east
  assert.deepEqual(seconds((...at) => ({ early: 0, late: late(...at) })), [420, 780]); // the tram that is there on the minute no longer does, so take the one before
  assert.deepEqual(seconds((...at) => ({ early: -60, late: late(...at) })), [480, 840]); // and be there a minute before it, because it may leave ahead of time
});

test('the outlines are the 23 quartieri of Turin, each a closed area within the city', () => {
  assert.equal(NEIGHBOURHOODS.length, 23);
  assert.equal(new Set(NEIGHBOURHOODS.map((area) => area.name)).size, 23);
  for (const { name, outline } of NEIGHBOURHOODS) {
    assert.ok(outline.length > 8, name);
    assert.ok(outline.every(([lat, lon]) => lat > 45 && lat < 45.15 && lon > 7.57 && lon < 7.78), name);
  }
});
