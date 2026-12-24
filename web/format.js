// Small helpers for building elements and wording times.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child != null));
  return node;
}

const minutes = (seconds) => Math.round(Math.abs(seconds) / 60);

export function delayText(delay) {
  if (minutes(delay) === 0) return 'On time';
  return `${minutes(delay)} min ${delay < 0 ? 'early' : 'late'}`;
}

/** 40 -> "40 s", 540 -> "9 min" */
export const span = (seconds) => (seconds < 90 ? `${Math.round(seconds)} s` : `${minutes(seconds)} min`);

/** How far apart two bunched vehicles run. */
export const apart = (gap) => (gap < 30 ? 'Together' : `${span(gap)} apart`);

export const clock = (epoch) =>
  new Date(epoch * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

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

/** 2 before 10, and 10 before 10N */
export const byLine = (a, b) => a.localeCompare(b, 'it', { numeric: true });

export const modeName = { tram: 'Tram', bus: 'Bus', metro: 'Metro', train: 'Train', funicular: 'Funicular' };
