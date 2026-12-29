// The Lines tab: how punctual each line was whenever this phone looked.

import { byLine, el, fill, number, onward, percent, splitBar } from './format.js';
import { ENOUGH } from './hours.js';

const SETTLED_DAYS = 20;
const GTT_VERY_LATE_2025 = '2.3%'; // Carta della mobilità 2026, page 38

/** `open` is called with a line, or with null for all of them, when someone wants to know more. */
export function renderLines({ days, network, lines }, sort, open) {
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
  fill(document.getElementById('line-list'),
    row({ line: 'All', ends: 'All lines together', ...network }, () => open(null)),
    ...known.map((line) => row(line, () => open(line))),
    ...thin.map(thinRow),
  );
}

const onTime = ({ early, late }) => 1 - early - late;

export const endsOf = (line) => line.ends.replaceAll(' - ', ' – ');

const tile = (label, value, detail) =>
  el('div', {}, el('dt', {}, label), el('dd', {}, value, el('small', {}, detail)));

const row = (line, onclick) =>
  el('li', {}, el('button', { type: 'button', 'data-key': line.line, 'aria-haspopup': 'dialog', onclick },
    el('span', { class: 'pill' }, line.line),
    el('div', {},
      el('span', { class: 'ends' }, endsOf(line)),
      splitBar(line),
      el('span', { class: 'meta' }, `${percent(line.early)} early · ${percent(line.late)} late · ${number(line.seen)} sightings`)),
    el('span', { class: 'figure', 'aria-label': `${percent(onTime(line))} on time` }, percent(onTime(line)), onward())));

const thinRow = (line) =>
  el('li', {},
    el('span', { class: 'pill' }, line.line),
    el('div', {}, el('span', { class: 'ends' }, endsOf(line)), el('span', { class: 'meta' }, `Not enough yet (${line.seen} seen)`)),
    el('span', { class: 'figure', 'aria-label': 'not known' }, '–'));
