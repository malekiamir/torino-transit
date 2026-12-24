import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayStart, serviceDay } from '../web/core/clock.js';
import { place } from '../web/core/place.js';
import { along, DAY, fix, LAST, TEN, timetable } from './helpers.js';

const zero = dayStart(DAY);
const at = (trip, seconds, spot, options) => place(timetable().trip(trip), zero, fix('1U', TEN + seconds, spot, options));

test('a vehicle between two stops runs as late as the timetable says it should have been there earlier', () => {
  const onTime = at('A', 150, along(2.5));
  assert.equal(onTime.state, 'running');
  assert.equal(onTime.leg, 2);
  assert.ok(Math.abs(onTime.delay) < 1);
  assert.ok(Math.abs(at('A', 150 + 420, along(2.5)).delay - 420) < 1);
  assert.ok(Math.abs(at('A', 30, along(2.5)).delay + 120) < 1);
});

test('GPS that is a street wide of the line still counts, further off does not', () => {
  assert.equal(at('A', 150, along(2.5, 100)).state, 'running');
  assert.equal(at('A', 150, along(2.5, 400)).state, 'unknown');
});

test('at the first stop it is waiting until it has clearly set off', () => {
  assert.equal(at('A', -120, along(0)).state, 'waiting');
  assert.equal(at('A', 400, along(0.05, 60)).state, 'waiting');
  assert.equal(at('A', 15, along(0.3)).state, 'running');
});

test('at the last stop the trip is over', () => {
  assert.equal(at('A', 600, along(LAST)).state, 'done');
  assert.equal(at('A', 590, along(LAST - 0.3)).state, 'done');
});

test('on a loop, time tells the start from the end', () => {
  assert.equal(at('L', -60, along(0)).state, 'waiting');
  assert.equal(at('L', 1200, along(0)).state, 'done');
});

test('a vehicle still on the trip before, on the same street, is not taken to run early', () => {
  assert.equal(at('W', 900, along(4), { bearing: 90 }).state, 'waiting'); // 5 minutes before it leaves
  assert.equal(at('W', 1190, along(5), { bearing: 90 }).state, 'waiting');
  assert.equal(at('W', 800, along(5), { bearing: 270 }).state, 'waiting'); // nobody sets off this early
  assert.equal(at('W', 1500, along(5), { bearing: 270 }).state, 'running');
});

test('where a trip passes the same spot twice, time and direction decide', () => {
  const trip = timetable().trip('A');
  const thereAndBack = {
    ...trip,
    stops: [...trip.stops, ...trip.stops.toReversed()],
    times: [...trip.times, ...trip.times.map((t) => t + 660)],
  };
  const look = (seconds, spot, bearing) => place(thereAndBack, zero, fix('1U', TEN + seconds, along(spot), { bearing })).leg;
  assert.equal(look(390, 6.5, 0), 6);
  assert.equal(look(870, 6.5, 0), 14);
  assert.equal(look(630, 8.5, 90), 8); // two minutes late on the way there, or two early on the way back?
  assert.equal(look(630, 8.5, 270), 12);
});

test('a service day starts at midnight, also when the clocks change', () => {
  assert.equal(dayStart('20261215'), Date.parse('2026-12-15T00:00+01:00') / 1000);
  assert.equal(dayStart('20260715'), Date.parse('2026-07-15T00:00+02:00') / 1000);
  assert.equal(dayStart('20260329'), Date.parse('2026-03-28T23:00Z') / 1000 - 3600); // noon minus 12 hours
  assert.equal(serviceDay(Date.parse('2026-12-16T01:30+01:00') / 1000), '2026-12-15');
  assert.equal(serviceDay(Date.parse('2026-12-16T05:00+01:00') / 1000), '2026-12-16');
});
