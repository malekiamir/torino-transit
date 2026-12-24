// The Lines tab: how punctual each line was whenever this phone looked.

import { byLine, el, number, percent } from './format.js';

const ENOUGH = 30; // fewer sightings than this say nothing about a line
const SETTLED_DAYS = 20;
const GTT_VERY_LATE_2025 = '2.3%'; // Carta della mobilità 2026, page 38

export function renderLines({ days, network, lines }, sort) {
  document.getElementById('lines-body').hidden = !network.seen;
  document.getElementById('lines-note').textContent = !network.seen
    ? 'Nothing counted yet. The first figures appear as soon as the app sees vehicles with a known delay.'
    : `What this phone saw on ${number(days)} ${days === 1 ? 'day' : 'days'}.${days < SETTLED_DAYS ? ' Too few to compare lines fairly: give it about four weeks.' : ''}`;
  if (!network.seen) return;

  document.getElementById('tiles').replaceChildren(
    tile('On time', percent(onTime(network)), `${number(network.seen)} sightings`),
    tile('Over 1 min early', percent(network.early), 'easy to miss'),
    tile('Over 10 min late', percent(network.veryLate), `GTT says ${GTT_VERY_LATE_2025} for 2025`),
  );
  const byNumber = (a, b) => byLine(a.line, b.line);
  const known = lines.filter((line) => line.seen >= ENOUGH);
  const thin = lines.filter((line) => line.seen < ENOUGH);
  known.sort(sort === 'ontime' ? (a, b) => onTime(a) - onTime(b) || byNumber(a, b) : byNumber);
  thin.sort(byNumber);
  document.getElementById('line-list').replaceChildren(...known.map(row), ...thin.map(thinRow));
}

const onTime = ({ early, late }) => 1 - early - late;

const tile = (label, value, detail) =>
  el('div', {}, el('dt', {}, label), el('dd', {}, value, el('small', {}, detail)));

function row(line) {
  const parts = { early: line.early, ontime: onTime(line), late: line.late };
  const bar = el('div', { class: 'split', 'aria-hidden': 'true' });
  for (const [kind, share] of Object.entries(parts)) {
    if (share > 0) {
      const part = el('i', { class: kind });
      part.style.flex = `${share} 0 0`;
      bar.append(part);
    }
  }
  const detail = `${percent(line.early)} early · ${percent(line.late)} late · ${number(line.seen)} sightings`;
  return item(line, [bar, el('span', { class: 'meta' }, detail)], percent(parts.ontime), `${percent(parts.ontime)} on time`);
}

const thinRow = (line) => item(line, [el('span', { class: 'meta' }, `Not enough yet (${line.seen} seen)`)], '–', 'not known');

const item = (line, details, figure, spoken) =>
  el('li', {},
    el('span', { class: 'pill' }, line.line),
    el('div', {}, el('span', { class: 'ends' }, line.ends.replaceAll(' - ', ' – ')), ...details),
    el('span', { class: 'figure', 'aria-label': spoken }, figure));
