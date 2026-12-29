// How punctual a line or the whole city is by hour and kind of day, for the sheet that opens from the Lines tab.

import { add, shares } from './core/history.js';
import { el, number, percent, splitBar } from './format.js';

export const ENOUGH = 30; // fewer sightings than this say nothing
const SOLID = 60; // sightings; the worst of many bars with fewer is mostly an accident
const KINDS = { workday: 'Monday to Friday', saturday: 'Saturday', sunday: 'Sunday and holidays' };
const [FIRST, NIGHT] = [5, 24]; // the last column holds everything after midnight

/**
 * The chart with a sentence above it, which tells about the bar under the finger. `kinds` comes from history.js, and `planned`
 * has the kinds of day on which there are any trips.
 */
export function hourChart(kinds, planned = new Set(Object.keys(KINDS))) {
  const reading = el('p', { class: 'reading', role: 'status' }, ...summary(kinds));
  const told = new Map(); // bar -> what it says
  const rows = [];
  const missing = [];
  for (const [kind, name] of Object.entries(KINDS)) {
    const all = columns(kinds[kind]);
    if (!all.some(isEnough)) {
      missing.push(el('span', { class: 'meta' }, `${name}: ${planned.has(kind) ? 'not enough yet' : 'no trips planned'}`));
      continue;
    }
    rows.push(el('span', { class: 'meta' }, name), ...all.map((column) => {
      const bar = isEnough(column) ? splitBar(shares(column.count)) : el('div', { class: 'split' });
      bar.style.gridColumn = `${column.from - FIRST + 1} / ${column.to - FIRST + 2}`;
      told.set(bar, column.count[0] ? [el('strong', {}, `${name}, ${hoursOf(column)}`), el('br'), sentence(column.count)] : null);
      return bar;
    }));
  }
  const scale = rows.length ? [6, 9, 12, 15, 18, 21, 24].map((hour) => {
    const mark = el('small', {}, String(hour));
    mark.style.gridColumn = String(hour - FIRST + 1);
    return mark;
  }) : [];
  const chart = el('div', { class: 'hours', role: 'img', 'aria-label': 'Shares early, on time and late by hour' }, ...rows, ...scale, ...missing);
  const read = ({ clientX, clientY }) => {
    const bar = document.elementFromPoint(clientX, clientY)?.closest('.hours .split');
    if (!told.get(bar)) return;
    chart.querySelector('.read')?.classList.remove('read');
    bar.classList.add('read');
    reading.replaceChildren(...told.get(bar));
  };
  chart.addEventListener('pointerdown', read);
  chart.addEventListener('pointermove', read);
  return el('div', {}, reading, chart, el('ul', { class: 'legend', 'aria-label': 'Bar colours' },
    el('li', {}, el('i', { class: 'box early' }), 'Top: over 1 min early'),
    el('li', {}, el('i', { class: 'box ontime' }), 'On time'),
    el('li', {}, el('i', { class: 'box late' }), 'Bottom: over 5 min late')));
}

const isEnough = ({ count }) => count[0] >= ENOUGH;

/**
 * One column for every hour from 5 to 24. Neighbours with few sightings share one until it has enough; what is left over
 * joins the column before. Hours without any sighting stay by themselves.
 */
export function columns(hours) {
  const counts = new Map();
  for (const [hour, count] of Object.entries(hours)) {
    const column = hour < 4 ? NIGHT : Math.max(FIRST, hour);
    if (!counts.has(column)) counts.set(column, [0, 0, 0, 0]);
    add(counts.get(column), count);
  }
  const found = [];
  for (let hour = FIRST; hour <= NIGHT; hour++) {
    const count = counts.get(hour) ?? [0, 0, 0, 0];
    const before = found.at(-1);
    if (count[0] && before?.count[0] && !isEnough(before)) {
      before.to = hour;
      add(before.count, count);
    } else {
      found.push({ from: hour, to: hour, count });
    }
  }
  return found.reduce((kept, column) => {
    const before = kept.at(-1);
    if (column.count[0] && !isEnough(column) && before && isEnough(before)) {
      before.to = column.to;
      add(before.count, column.count);
    } else {
      kept.push(column);
    }
    return kept;
  }, []);
}

/** '8 to 9', 'before 6' or 'after midnight' */
const hoursOf = ({ from, to }) => (from === NIGHT ? 'after midnight' : to === NIGHT ? `after ${from}` : from === FIRST ? `before ${to + 1}` : `${from} to ${to + 1}`);

function sentence(count) {
  const { seen, early, late } = shares(count);
  return `${percent(early)} early, ${percent(late)} late, ${number(seen)} sightings`;
}

/** When it is worst. */
function summary(kinds) {
  const all = Object.entries(KINDS).flatMap(([kind, name]) => columns(kinds[kind]).filter(isEnough).map((column) => ({ name, column, ...shares(column.count) })));
  if (!all.length) return ['Not enough yet. The first hours appear after 30 sightings.'];
  const solid = all.filter(({ seen }) => seen >= SOLID);
  const most = (what) => (solid.length ? solid : all).reduce((worst, one) => (one[what] > worst[what] ? one : worst));
  const [late, early] = [most('late'), most('early')];
  const when = ({ name, column }) => `${name}, ${hoursOf(column)}`;
  const tell = (what, one) => (one[what] ? `Most often ${what} so far: ${when(one)} (${percent(one[what])}).` : `Never ${what} so far.`);
  return [tell('late', late), el('br'), tell('early', early)];
}
