// What GTT says about its lines and stops, on the screen: rows that open one text, and lists in which the texts unfold.

import { isNew } from './core/alerts.js';
import { dayNumber, serviceDay } from './core/clock.js';
import { byLine, clock, dayTime, down, el, onDay, onward } from './format.js';

const byFirstLine = (a, b) => byLine(namesOf(a)[0], namesOf(b)[0]);
const PARTS = [ // of the whole list, below what is new: title, kind, order
  ['City lines', 'city', byFirstLine],
  ['Stops', 'stop', (a, b) => a.stop - b.stop],
  ['Suburban lines', 'suburban', byFirstLine],
  ['Other', 'other', () => 0],
];

/** 'Stop alert, posted 11 May' */
export function aboutOf({ label, from, to }, now = Date.now() / 1000) {
  if (to < now) return `${label}, over since ${clock(to)}`;
  const [day, today] = [from, now].map(serviceDay);
  const year = day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`;
  return `${label}, posted ${['today', 'yesterday'][dayNumber(today) - dayNumber(day)] ?? `${onDay(day)}${year}`}`;
}

/** 'Alerts: 11 new, 111 older' */
export function alertCount(alerts, now = Date.now() / 1000) {
  const fresh = alerts.filter((one) => isNew(one, now)).length;
  return `Alerts: ${[[fresh, 'new'], [alerts.length - fresh, 'older']].filter(([count]) => count).map((part) => part.join(' ')).join(', ')}`;
}

const namesOf = ({ lines }) => [...lines].sort(byLine);
const linesText = (names) => `${names.length > 1 ? 'Lines' : 'Line'} ${names.join(', ')}`;

function titleOf(one) {
  if (one.stop) return `Stop ${one.stop}`;
  if (one.lines.length > 2) return `${one.lines.length} lines`;
  return one.lines.length ? linesText(namesOf(one)) : one.label;
}

/** GTT writes in Italian only. Marked as that, VoiceOver reads it properly. */
const headlineOf = (one) => el('span', { class: 'headline', lang: 'it' }, one.headline);

/** The text, and all lines if there was no room for them above it. */
const textOf = (one) => el('div', { class: 'text' },
  el('p', { lang: 'it' }, one.text),
  one.lines.length > 2 || (one.stop && one.lines.length) ? el('p', { class: 'meta' }, linesText(namesOf(one))) : null);

/** A row for each alert. `open` is called with the one that was tapped. */
export const alertRows = (alerts, open) => (alerts.length
  ? el('div', { class: 'alerts' }, ...alerts.map((one) =>
    el('button', { type: 'button', 'data-key': one.headline, 'aria-haspopup': 'dialog', onclick: () => open(one) },
      el('span', {}, el('span', { class: 'meta' }, aboutOf(one)), headlineOf(one)), onward())))
  : null);

/** What a sheet about one alert shows: [title, content]. `back` leads to the sheet in which it was tapped. */
export const alertSheet = (one, back = null) => [titleOf(one), el('div', {},
  el('p', { class: 'meta' }, aboutOf(one)), headlineOf(one), textOf(one),
  back ? el('div', { class: 'actions' }, el('button', { type: 'button', onclick: back }, 'Back')) : null)];

/** The same about all alerts, and about those of a line. */
export function allAlerts(alerts, now = Date.now() / 1000) {
  const all = alerts.all(now);
  const older = all.filter((one) => !isNew(one, now));
  const parts = [['New', all.filter((one) => isNew(one, now))], ...PARTS.map(([title, kind, order]) => [title, older.filter((one) => one.kind === kind).sort(order)])];
  return ['Alerts', el('div', {}, asOf(alerts.at, now),
    ...parts.filter(([, some]) => some.length).flatMap(([title, some]) => [el('h2', {}, `${title} (${some.length})`), listOf(some)]))];
}
export const lineAlerts = (line, some, at) => [`Alerts for line ${line}`, el('div', {}, asOf(at), listOf(some))];

const asOf = (at, now = Date.now() / 1000) => el('p', { class: 'note' }, `As of ${now - at < 43_200 ? clock(at) : dayTime(at)}. GTT writes them in Italian.`);

const listOf = (alerts) => el('ol', { class: 'line-list texts' }, ...alerts.map((one) => el('li', {},
  el('details', {}, el('summary', {}, el('span', {}, pillsOf(namesOf(one)), el('span', {}, el('span', { class: 'meta' }, aboutOf(one)), headlineOf(one)), down())), textOf(one)))));

const pillsOf = (names) => el('span', { class: 'pills' }, ...names.slice(0, 2).map((name) => el('span', { class: 'pill' }, name)),
  names.length > 2 ? el('span', { class: 'meta' }, `+${names.length - 2}`) : null);
