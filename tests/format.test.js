import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortHeading } from '../web/core/timetable.js';
import { dayStart } from '../web/core/clock.js';
import { ago, byLine, clock, dayWord, delayShown, delayText, often, percent, whenText } from '../web/format.js';

test('a destination is short, and it is a place', () => {
  const cases = {
    'Porta Susa, Corso Bolzano': 'Porta Susa', Falchera: 'Falchera', 'Fermi,': 'Fermi', 'Limitato, P.le Caio Mario': 'P.le Caio Mario',
    'Diretto, Torino, Corso Stati Uniti': 'Torino', 'Navetta, Cimitero Parco': 'Cimitero Parco', 'Prolugato, Ist. Psicopedagogico': 'Ist. Psicopedagogico',
    'Circolare Destra, Porta Palazzo': 'Porta Palazzo', '4 Rosso, Via delle Querce': 'Via delle Querce', 'Superga Express, Basilica di Superga': 'Basilica di Superga',
    'Scolastico 6, Castello di Rivoli': 'Castello di Rivoli', 'Linea 5, Destinazione; Ivrea, Stazione': 'Ivrea', 'Limitato Zara': 'Limitato Zara', '': '',
  };
  for (const [heading, short] of Object.entries(cases)) assert.equal(shortHeading(heading), short);
});

test('how often something works out is rounded down', () => {
  assert.deepEqual([1, 0.95, 0.949, 0.9, 0.899, 0.12, 0.05].map(often),
    [...Array(4).fill('9 times out of 10'), '8 times out of 10', '1 time out of 10', 'hardly ever']); // "always" would be a promise
  assert.deepEqual([0, 0.004, 0.5].map(percent), ['0%', '<1%', '50%']);
});

test('a delay adds up with the times on the screen, which are cut to the minute', () => {
  const at = (minutes, seconds) => 60 * minutes + seconds;
  const cases = [[at(2, 5), at(4, 55), 2], [at(2, 40), at(5, 30), 3], [at(2, 50), at(3, 10), 1], [at(2, 0), at(2, 59), 0], [at(2, 10), at(0, 50), -2]];
  for (const [planned, real, minutes] of cases) assert.equal(delayShown(planned, real), 60 * minutes);
  assert.deepEqual([[at(2, 50), at(3, 10)], [at(2, 0), at(2, 59)]].map((two) => delayText(delayShown(...two))), ['1 min late', 'On time']);
});

test('how long ago something was comes in seconds, and then as a time', () => {
  const now = Date.now() / 1000;
  assert.deepEqual([now + 3, now, now - 9, now - 89].map(ago), ['0 s ago', '0 s ago', '9 s ago', '89 s ago']);
  assert.equal(ago(now - 91), `at ${clock(now - 91)}`);
});

test('a day is called by what it is from here, going by the date and not by the night before', () => {
  const at = (hours) => dayStart('2027-01-14') + hours * 3600; // a Thursday
  assert.deepEqual([[8, -2], [8, 0.5], [8, 7], [56, 8], [-2, 8]].map(([then, now]) => dayWord(at(then), at(now))), ['tomorrow', '', '', 'on Saturday', 'on Wednesday']);
  assert.deepEqual([[8.5, -2], [8.5, 1], [-2, 8]].map(([then, now]) => whenText(at(then), at(now))), ['tomorrow at 08:30', 'at 08:30', 'on Wednesday at 22:00']);
});

test('lines are sorted the way people count', () => {
  assert.deepEqual(['10N', '2', 'STAR 1', '10', '58/', '58'].sort(byLine), ['2', '10', '10N', '58', '58/', 'STAR 1']);
});
