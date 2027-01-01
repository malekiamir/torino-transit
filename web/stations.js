// Tells more about a line's stops: the cards that open on the map, and the list of all stops in order.

import { alertRows } from './alerts.js';
import { isNew } from './core/alerts.js';
import { punctuality } from './core/board.js';
import { shortHeading } from './core/timetable.js';
import { byLine, clock, delayShown, delayText, el, minutes } from './format.js';
import { endsOf } from './lines.js';

const MOST_ALERTS = 2; // new ones in the card of a line, or it would hide the map

/** What the card of a line says. `route` comes from the timetable, `stops` from core/line.js, and `alerts` from core/alerts.js. */
export function lineCard(route, stops, count, alerts, { openStops, openAlert, openAlerts }) {
  const shown = alerts.filter((one) => isNew(one, Date.now() / 1000)).slice(0, MOST_ALERTS);
  const button = (text, onclick) => el('button', { type: 'button', 'aria-haspopup': 'dialog', onclick }, text);
  return [
    el('div', { class: 'card-head' }, el('span', { class: 'pill' }, route.line), el('strong', {}, endsOf(route))),
    el('p', {}, stops.length ? `${stops.filter((one) => one.named).length} stops, ${onTheMap(route, count)}` : 'It does not run in the next two weeks.'),
    alertRows(shown, openAlert),
    el('div', { class: 'actions' },
      stops.length ? button('All stops', openStops) : null,
      alerts.length > shown.length ? button(`Alerts (${alerts.length})`, openAlerts) : null),
  ];
}

function onTheMap({ mode, suburban }, count) {
  if (count) return `${count} ${count === 1 ? 'vehicle' : 'vehicles'} on the map now`;
  return mode === 'metro' || suburban ? 'never seen live' : 'no vehicle on the map now';
}

/** What the card of a stop says. The lines and the next departures come from core/planner.js, and `alerts` from core/alerts.js. */
export const stopCard = ({ name, code, town }, { lines, next }, alerts, openAlert) => [
  el('div', { class: 'card-head' }, el('strong', {}, town && town !== 'Torino' ? `${name}, ${town}` : name)),
  el('p', {}, `Stop ${code}${lines.size ? `: ${lines.size > 1 ? 'lines' : 'line'} ${[...lines].sort(byLine).join(', ')}` : ''}`),
  alertRows(alerts, openAlert),
  next.length ? el('ol', { class: 'line-list' }, ...next.map(departureRow)) : el('p', {}, 'Nothing leaves here any more today.'),
];

const departureRow = (one) => el('li', {},
  departurePill(one),
  el('div', {}, el('span', { class: 'ends' }, `To ${shortHeading(one.heading)}`), el('span', { class: 'meta' }, ...departureState(one))),
  el('span', { class: 'figure' }, clock(one.at)));

/** The line of a departure from core/planner.js. It is hollow as long as nobody has seen the vehicle. */
export const departurePill = ({ line, delay }) => el('span', { class: `pill${delay === null ? ' unseen' : ''}` }, line);

/** How late a departure is, and how far away its vehicle, or that nobody has seen it. */
export function departureState({ planned, delay, at, away }) {
  if (delay === null) return ['planned'];
  const off = delayShown(planned, at);
  const where = away ? `${away} ${away === 1 ? 'stop' : 'stops'} away` : off ? `planned ${clock(planned)}` : null; // there is no room for both
  return [el('i', { class: `dot ${punctuality(delay)}` }), [delayText(off), where].filter(Boolean).join(', ')];
}

/**
 * All stops in order, for every way the line takes. `ways` come from core/line.js, `stopsOn(way)` gives the stops, and
 * `choose` is called with the one that was tapped.
 */
export function stopList(ways, stopsOn, choose) {
  const list = el('ol', { class: 'route' });
  const show = (n) => list.replaceChildren(...stopsOn(ways[n]).map((stop) => stopRow(stop, null, choose)));
  const names = ways.map((way) => {
    const stops = stopsOn(way);
    return `${stops[0].name} – ${stops.at(-1).name}`;
  });
  const field = el('select', { class: 'field', 'aria-label': 'Way', onchange: () => show(field.selectedIndex) }, ...names.map((name) => el('option', {}, name)));
  show(0);
  return el('div', {}, field, list);
}

/** The stops that a vehicle still has ahead, with the times it will be there if it does not catch up or fall behind. */
export function stopsAhead({ given: { stops, times }, zero, leg = -1, delay = 0 }, choose) {
  return el('div', {},
    el('p', { class: 'note' }, minutes(delay) ? `If it stays ${delayText(delay)}:` : 'If it keeps to the timetable:'),
    el('ol', { class: 'route' }, ...stops.slice(leg + 1).map((stop, n) => stopRow(stop, clock(zero + times[leg + 1 + n] + delay), choose))));
}

const stopRow = (stop, time, choose) => el('li', {}, el('button', { type: 'button', 'data-key': stop.id, onclick: () => choose(stop) },
  el('span', {}, stop.name), time ? el('span', { class: 'figure' }, time) : null));
