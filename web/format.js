// Small helpers for building elements and wording times.

import { dateOf, dayNumber } from './core/clock.js';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node[key] = value;
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child != null));
  return node;
}

/**
 * Puts something new into an element. What stays the same is left alone, or a tap would miss a button that is renewed under
 * the finger. The focus stays on the same button, which is the one with the same data-key or at the same place, or else goes to
 * the last one, so that nobody using VoiceOver has to start over.
 */
export function fill(node, ...parts) {
  const buttons = () => [...node.querySelectorAll('button')];
  const inUse = buttons().indexOf(document.activeElement);
  const { key } = document.activeElement?.dataset ?? {};
  renew(node, el(node.localName, {}, ...parts));
  if (inUse < 0 || node.contains(document.activeElement)) return;
  (buttons().find((button) => key && button.dataset.key === key) ?? buttons()[inUse] ?? buttons().at(-1))?.focus({ preventScroll: true });
}

function renew(node, fresh) {
  const [old, now] = [[...node.childNodes], [...fresh.childNodes]];
  now.forEach((one, n) => {
    const before = old[n];
    if (!before) {
      node.append(one);
    } else if (!isAlike(before, one)) {
      before.replaceWith(one);
    } else if (one.nodeType === Node.TEXT_NODE) {
      if (before.data !== one.data) before.data = one.data;
    } else {
      [before.onclick, before.onchange] = [one.onclick, one.onchange]; // these know what the button is about now
      const { value } = one; // of a menu, before its options move
      renew(before, one);
      if (one.localName === 'select') before.value = value;
    }
  });
  for (const gone of old.slice(now.length)) gone.remove();
}

const isAlike = (a, b) => a.nodeType === b.nodeType && (a.nodeType === Node.TEXT_NODE || a.cloneNode().isEqualNode(b.cloneNode()));

/** A small arrow, drawn in a square of 12. */
function arrow(path) {
  const [picture, line] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
  picture.setAttribute('viewBox', '0 0 12 12');
  picture.setAttribute('aria-hidden', 'true');
  line.setAttribute('d', path);
  picture.append(line);
  return picture;
}
export const down = () => arrow('M2.5 4.5 6 8l3.5-3.5');
export const onward = () => arrow('M4.5 2.5 8 6 4.5 9.5');

/** The same cross as the one that closes sheets. */
export const cross = () => document.getElementById('close-sheet').firstElementChild.cloneNode(true);

/** A line's name. Hollow, like a vehicle on the map that nobody has seen run, when only the timetable speaks for it. */
export const linePill = ({ line, basis }) => el('span', { class: `pill${basis === 'plan' || basis === 'guess' ? ' unseen' : ''}` }, line);

/** Shares early, on time and late as a bar in three colours. */
export function splitBar({ early, late }) {
  const bar = el('div', { class: 'split', 'aria-hidden': 'true' });
  for (const [kind, share] of [['early', early], ['ontime', 1 - early - late], ['late', late]]) {
    if (share <= 0) continue;
    const part = el('i', { class: kind });
    part.style.flex = `${share} 0 0`;
    bar.append(part);
  }
  return bar;
}

export const minutes = (seconds) => Math.round(Math.abs(seconds) / 60);

export function delayText(delay) {
  if (minutes(delay) === 0) return 'On time';
  return `${minutes(delay)} min ${delay < 0 ? 'early' : 'late'}`;
}

/** The delay between two times as the screen has them, cut to the minute. Otherwise "3 min late" may stand between 10:02 and 10:04. */
export const delayShown = (planned, at) => 60 * (Math.floor(at / 60) - Math.floor(planned / 60));

/** 40 -> "40 s", 540 -> "9 min" */
export const span = (seconds) => (seconds < 90 ? `${Math.round(seconds)} s` : `${minutes(seconds)} min`);

/** How far apart two bunched vehicles run. */
export const apart = (gap) => (gap < 30 ? 'Together' : `${span(gap)} apart`);

/** How long ago something was: "9 s ago", or "at 21:54" once that is longer. */
export function ago(epoch) {
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - epoch));
  return seconds < 90 ? `${seconds} s ago` : `at ${clock(epoch)}`;
}

export const clock = (epoch) =>
  new Date(epoch * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

/** How the day of a moment is called next to its time, seen from `now`: '' for the same day, 'tomorrow' or 'on Thursday'. */
export function dayWord(epoch, now) {
  const ahead = dayNumber(dateOf(epoch)) - dayNumber(dateOf(now));
  const weekday = new Date(epoch * 1000).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Europe/Rome' });
  return ['', 'tomorrow'][ahead] ?? `on ${weekday}`;
}

/** 'at 08:28', 'tomorrow at 08:28' or 'on Thursday at 08:28' */
export const whenText = (epoch, now) => `${dayWord(epoch, now)} at ${clock(epoch)}`.trim();

/** '2026-12-24' -> '24 December' */
export const onDay = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** 'Thursday 31 December, 21:40' */
export const dayTime = (epoch) =>
  `${new Date(epoch * 1000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' })}, ${clock(epoch)}`;

export const number = (value) => value.toLocaleString('en-GB');

export function percent(share) {
  const value = share * 100;
  return value > 0 && value < 1 ? '<1%' : `${Math.round(value)}%`;
}

/** 0.89 -> "8 times out of 10". Rounded down, because nobody minds a tram that comes more often than the app said. Never more than 9. */
export function often(share) {
  const times = Math.min(9, Math.floor(share * 10 + 0.001));
  if (times === 0) return 'hardly ever';
  return times === 1 ? '1 time out of 10' : `${times} times out of 10`;
}

/** 2 before 10, and 10 before 10N */
export const byLine = (a, b) => a.localeCompare(b, 'it', { numeric: true });

export const modeName = { tram: 'Tram', bus: 'Bus', metro: 'Metro', train: 'Train', funicular: 'Funicular' };
