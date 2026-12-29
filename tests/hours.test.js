import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columns } from '../web/hours.js';

const seen = (hours) => Object.fromEntries(Object.entries(hours).map(([hour, n]) => [hour, [n, 0, 0, 0]]));
const shape = (hours) => columns(seen(hours)).filter(({ count }) => count[0]).map(({ from, to, count }) => [from, to, count[0]]);

test('one column for every hour from 5 to 24, whatever was seen', () => {
  for (const hours of [{}, { 8: 40 }, { 8: 5, 9: 5, 22: 1 }, Object.fromEntries(Array.from({ length: 24 }, (_, n) => [n, n]))]) {
    const all = columns(seen(hours));
    assert.deepEqual(all.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, n) => from + n)), Array.from({ length: 20 }, (_, n) => n + 5));
    assert.equal(all.reduce((sum, { count }) => sum + count[0], 0), Object.values(hours).reduce((sum, n) => sum + n, 0));
  }
});

test('neighbouring hours share a column until it has thirty sightings, and leftovers join the one before', () => {
  assert.deepEqual(shape({ 8: 30, 9: 40 }), [[8, 8, 30], [9, 9, 40]]);
  assert.deepEqual(shape({ 8: 10, 9: 10, 10: 10, 11: 30 }), [[8, 10, 30], [11, 11, 30]]);
  assert.deepEqual(shape({ 8: 30, 9: 10 }), [[8, 9, 40]]);
  assert.deepEqual(shape({ 8: 10, 10: 30 }), [[8, 8, 10], [10, 10, 30]]); // nothing was seen from 9 to 10
});

test('nights count for the last column, and the first hour starts at four', () => {
  assert.deepEqual(shape({ 0: 20, 1: 15, 3: 5, 4: 10, 5: 20 }), [[5, 5, 30], [24, 24, 40]]);
});
