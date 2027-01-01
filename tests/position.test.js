import assert from 'node:assert/strict';
import test from 'node:test';
import { Position, ROUGH } from '../web/position.js';

/** Plays a phone whose position comes from `answers`, one after the other: metres it may be off, or the code of an error. */
function phone(t, ...answers) {
  const asked = { times: 0 };
  const getCurrentPosition = (found, failed) => {
    const { accuracy, code } = answers[Math.min(asked.times++, answers.length - 1)];
    setImmediate(() => (code ? failed({ code }) : found({ coords: { latitude: 45.07, longitude: 7.68, accuracy } })));
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { geolocation: { getCurrentPosition } }, configurable: true });
  t.after(() => (before ? Object.defineProperty(globalThis, 'navigator', before) : delete globalThis.navigator));
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  return asked;
}

test('a position counts for a minute, for everybody who asks', async (t) => {
  const asked = phone(t, { accuracy: 12 });
  const position = new Position();
  assert.equal(position.latest, null);
  const [one, other] = await Promise.all([position.find(), position.find()]);
  assert.deepEqual(one, { at: 1_000_000, lat: 45.07, lon: 7.68, accuracy: 12 });
  assert.equal(other, one);
  t.mock.timers.tick(59_000);
  assert.equal(await position.find(), one);
  assert.equal(asked.times, 1);
  t.mock.timers.tick(1_000);
  assert.equal((await position.find()).at, 1_060_000);
  assert.equal(asked.times, 2);
});

test('without an answer, or with a rough one, the phone is asked again right away', async (t) => {
  const asked = phone(t, { code: 2 }, { code: 1 }, { accuracy: ROUGH + 1 }, { accuracy: ROUGH });
  const position = new Position();
  assert.deepEqual(await position.find(), { at: 1_000_000, refused: false });
  assert.deepEqual(await position.find(), { at: 1_000_000, refused: true });
  assert.equal((await position.find()).accuracy, ROUGH + 1);
  assert.equal((await position.find()).accuracy, ROUGH);
  assert.equal((await position.find()).accuracy, ROUGH);
  assert.equal(asked.times, 4);
  assert.equal(position.latest.accuracy, ROUGH);
});
