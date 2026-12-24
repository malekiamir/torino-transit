// Clock helpers. Everything is kept as epoch seconds; only the screen shows local time.

const romeHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23' });
const romeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }); // writes 2026-12-24

/** When a service day such as '20261224' starts counting: noon minus 12 hours, so clock changes do no harm. */
export function dayStart(day) {
  const noon = Date.UTC(day.slice(0, 4), day.slice(4, 6) - 1, day.slice(6, 8), 12) / 1000;
  const ahead = romeHour.format(noon * 1000) - 12; // Rome is one or two hours ahead of UTC
  return noon - (ahead + 12) * 3600;
}

/** The service day a moment belongs to: trips after midnight still count for the day before. */
export const serviceDay = (at) => romeDate.format((at - 4 * 3600) * 1000);

export const hourOf = (at) => Number(romeHour.format(at * 1000));
