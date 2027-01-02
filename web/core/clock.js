// Clock and calendar helpers. Everything is kept as epoch seconds; only the screen shows local time.

const DAY = 86_400_000; // ms

const romeHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23' });
const romeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }); // writes 2026-12-24

/** Counts days from 1970 on. A day may be written 20261224, as GTT does, or 2026-12-24. */
export function dayNumber(day) {
  const [, year, month, date] = day.match(/^(\d{4})-?(\d\d)-?(\d\d)$/);
  return Date.UTC(year, month - 1, date) / DAY;
}

/** The other way round: 20811 -> '2026-12-24' */
export const dayOf = (number) => new Date(number * DAY).toISOString().slice(0, 10);

/** When a service day such as '20261224' starts counting: noon minus 12 hours, so clock changes do no harm. */
export function dayStart(day) {
  const noon = (dayNumber(day) * DAY) / 1000 + 12 * 3600;
  const ahead = romeHour.format(noon * 1000) - 12; // Rome is one or two hours ahead of UTC
  return noon - (ahead + 12) * 3600;
}

export const hourOf = (at) => Number(romeHour.format(at * 1000));

/** The date of a moment in Turin, as in '2026-12-24'. */
export const dateOf = (at) => romeDate.format(at * 1000);

/** The service day a moment belongs to: until four in the morning, trips still count for the day before. */
export function serviceDay(at) {
  const day = dateOf(at);
  return hourOf(at) < 4 ? dayOf(dayNumber(day) - 1) : day;
}

/**
 * When a time such as '09:00' comes next, at least ten minutes from now: { day, by }, the service day and the seconds from its
 * start. Hours up to four belong to the night after a day.
 */
export function nextAt(time, now) {
  const [hours, minutes] = time.split(':').map(Number);
  const by = (hours < 4 ? hours + 24 : hours) * 3600 + minutes * 60;
  const today = serviceDay(now);
  return { by, day: dayStart(today) + by > now + 600 ? today : dayOf(dayNumber(today) + 1) };
}

// The days on which GTT runs its Sunday timetable whatever the weekday. 24 June is the feast of Turin's patron saint.
const HOLIDAYS = ['01-01', '01-06', '04-25', '05-01', '06-02', '06-24', '08-15', '10-04', '11-01', '12-08', '12-25', '12-26'];

/** 'workday', 'saturday' or 'sunday'. Holidays count as Sundays. */
export function kindOfDay(day) {
  const number = dayNumber(day);
  const text = dayOf(number);
  const weekday = new Date(number * DAY).getUTCDay();
  if (weekday === 0 || HOLIDAYS.includes(text.slice(5)) || number === easter(Number(text.slice(0, 4))) + 1) return 'sunday';
  return weekday === 6 ? 'saturday' : 'workday';
}

/**
 * The same for how late vehicles run. Workdays in the Christmas holidays are a kind of their own, 'holidays': the streets are
 * empty, and in the morning GTT plans a fifth fewer trips.
 */
export function kindOfTraffic(day) {
  const date = dayOf(dayNumber(day)).slice(5);
  return kindOfDay(day) === 'workday' && (date > '12-22' || date < '01-07') ? 'holidays' : kindOfDay(day);
}

/** Easter Sunday, by the usual rule for the Gregorian calendar. */
function easter(year) {
  const whole = Math.floor;
  const [a, b, c] = [year % 19, whole(year / 100), year % 100];
  const d = (19 * a + b - whole(b / 4) - whole((b - whole((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * whole(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * whole((a + 11 * d + 22 * e) / 451) + 114;
  return Date.UTC(year, whole(f / 31) - 1, (f % 31) + 1) / DAY;
}
