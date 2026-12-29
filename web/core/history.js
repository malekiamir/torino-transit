// What this phone has seen. Every day has two files. seen-<day>.json is small and says how many vehicles ran early, on time
// or late, by line and hour. delays-<day>.json has every single sighting, for advice on how late a line runs where and when.
// widget.json is what the widget shows, because that may not use enough memory to work it out.

import { dayStart, hourOf, kindOfDay, kindOfTraffic, serviceDay } from './clock.js';
import { punctuality } from './board.js';

const COUNT_AGAIN = 600; // seconds before the same trip counts again
const ENDING = 720; // seconds on the way before the end of a trip, where late vehicles are sometimes missing: see board.js
const RECENT = 28; // days with a look; what a line did before that says little about today's timetable and traffic
export const VERY_LATE = 600; // the threshold GTT itself reports on

const seenOn = (day) => `seen-${day}.json`;
const delaysOn = (day) => `delays-${day}.json`;

export class History {
  #files;
  #days = new Map(); // day -> { looks, counted: { trip: when }, lines: { route: { hour: [seen, early, late, very late] } } }
  #delays = new Map(); // day -> a promise of { looks: [minute], lines: { 'route direction': [minute, start, stop, delay, ...] } }
  #changed = new Set(); // days that are not saved yet
  added = 0; // looks since the app started

  constructor(files) {
    this.#files = files;
  }

  /** Reads the figures of the last 28 days with a look, unless they are here. Older ones stay on the phone, but no longer count. */
  async load() {
    const days = (await this.#recorded('seen')).slice(-RECENT).filter((day) => !this.#days.has(day));
    await Promise.all(days.map(async (day) => {
      const found = await this.#read(seenOn(day)).catch((error) => console.warn(`skipped ${day}:`, error));
      if (found && !this.#days.has(day)) this.#days.set(day, found);
    }));
  }

  /**
   * Forgets the latest day once it is saved, for when the app goes to the background. Until it comes back, it may have been
   * started a second time, and that one adds to the same files.
   */
  release() {
    const latest = this.#recentDays().at(-1);
    if (this.#changed.has(latest)) return;
    this.#days.delete(latest);
    this.#delays.delete(latest);
  }

  /** The days that have a file of this kind, in order. */
  async #recorded(kind) {
    const days = (await this.#files.list()).map((name) => name.match(/^(\w+)-(\d{4}-\d\d-\d\d)\.json$/));
    return days.filter((found) => found?.[1] === kind).map((found) => found[2]).sort();
  }

  /** What a file holds, or null if there is none or it is damaged. Fails if the phone cannot read it just now. */
  async #read(name) {
    const text = await this.#files.read(name);
    try {
      return JSON.parse(text);
    } catch (error) {
      console.warn(`skipped the damaged record ${name}:`, error);
      return null;
    }
  }

  /** The sightings of a day. Everyone gets the same record, also while it is still being read, so that nothing gets lost. */
  #delaysOf(day) {
    if (!this.#delays.has(day)) {
      const reading = this.#read(delaysOn(day)).then((found) => found ?? { looks: [], lines: {} });
      reading.catch(() => this.#delays.delete(day)); // so that the next one tries again
      this.#delays.set(day, reading);
    }
    return this.#delays.get(day);
  }

  /**
   * Counts every vehicle under way, but the same trip only once every ten minutes. Those near the end of their trips are left
   * out when the late ones among them are not known, or the lines would seem punctual there. Call save() afterwards.
   */
  async add({ at, vehicles, knowsEnds = true }) {
    const day = serviceDay(at);
    const midnight = dayStart(day);
    const minute = Math.floor((at - midnight) / 60);
    const delays = await this.#delaysOf(day);
    if (delays.looks.includes(minute)) return; // counted before, and then the app was ended before it could tidy up
    const seen = this.#days.get(day) ?? (await this.#read(seenOn(day))) ?? { looks: 0, counted: {}, lines: {} };
    const { counted, lines } = seen;
    const isEnding = ({ trip, leg }) => trip.times.at(-1) - trip.times[leg] < ENDING;
    const fresh = vehicles.filter((v) => v.trip && (knowsEnds || !isEnding(v)) && !(Math.abs(at - counted[v.trip.id]) < COUNT_AGAIN));
    if (!fresh.length) return;
    this.#days.set(day, seen);
    seen.looks++;
    this.added++;
    delays.looks.push(minute);
    for (const { trip, zero, leg, route, delay } of fresh) {
      counted[trip.id] = at;
      const hours = (lines[route] ??= {});
      const count = (hours[hourOf(at)] ??= [0, 0, 0, 0]);
      const status = punctuality(delay);
      count[0]++;
      if (status === 'early') count[1]++;
      if (status === 'late') count[2]++;
      if (delay > VERY_LATE) count[3]++;
      const start = Math.round((zero + trip.times[0] - midnight) / 60);
      (delays.lines[`${route} ${trip.direction}`] ??= []).push(minute, start, trip.stops[leg].code, delay);
    }
    for (const id of Object.keys(counted)) if (at - counted[id] >= COUNT_AGAIN) delete counted[id];
    this.#changed.add(day);
  }

  async save() {
    if (!this.#changed.size) return;
    for (const day of this.#changed) {
      const delays = JSON.stringify(await this.#delaysOf(day));
      // Handed over together, so that nothing is half done when the page ends right now. The first one knows which looks are in.
      await Promise.all([this.#files.write(delaysOn(day), delays), this.#files.write(seenOn(day), JSON.stringify(this.#days.get(day)))]);
      this.#changed.delete(day);
    }
    const { days, network } = this.figures(new Map());
    await this.#files.write('widget.json', JSON.stringify({ onTime: Number((1 - network.early - network.late).toFixed(3)), days }));
  }

  #recentDays() {
    return [...this.#days.keys()].sort().slice(-RECENT);
  }

  /** What the Lines tab shows. */
  figures(routes) {
    const total = [0, 0, 0, 0];
    const byLine = new Map();
    const days = this.#recentDays();
    for (const day of days) {
      for (const [route, hours] of Object.entries(this.#days.get(day).lines)) {
        if (!byLine.has(route)) byLine.set(route, [0, 0, 0, 0]);
        for (const count of Object.values(hours)) {
          add(byLine.get(route), count);
          add(total, count);
        }
      }
    }
    return {
      since: days[0],
      days: days.length,
      looks: days.reduce((sum, day) => sum + this.#days.get(day).looks, 0),
      network: shares(total),
      lines: [...byLine].filter(([route]) => routes.has(route)).map(([route, count]) => ({ ...routes.get(route), ...shares(count) })),
    };
  }

  /** Counts by kind of day and hour, for one route or for the whole city: { workday: { 8: [seen, early, late, very late] } } */
  byHour(route) {
    const kinds = { workday: {}, saturday: {}, sunday: {} };
    for (const day of this.#recentDays()) {
      const { lines } = this.#days.get(day);
      for (const hours of route ? [lines[route] ?? {}] : Object.values(lines)) {
        for (const [hour, count] of Object.entries(hours)) add((kinds[kindOfDay(day)][hour] ??= [0, 0, 0, 0]), count);
      }
    }
    return kinds;
  }

  /**
   * How well the phone has kept watch in the last 24 hours: in how many of them it looked, and the longest gap in seconds. Null
   * for the first day after version 1.2, which counted without keeping when.
   */
  async watch(now) {
    const looks = [];
    for (const day of new Set([now - 86_400, now - 43_200, now].map(serviceDay))) { // three when the clocks change
      const midnight = dayStart(day);
      const minutes = (await this.#delaysOf(day)).looks;
      if (this.#days.has(day) && !minutes.length) return null;
      for (const minute of minutes) looks.push(midnight + 60 * minute);
    }
    const recent = looks.filter((at) => at > now - 86_400).sort((a, b) => a - b);
    const gaps = [...recent, now].map((at, n) => at - (recent[n - 1] ?? now - 86_400));
    return { hours: new Set(recent.map((at) => Math.floor((now - at) / 3600))).size, gap: Math.max(...gaps) };
  }

  /** Every sighting that still counts: [{ day, kind, lines }], where lines is as in delays-<day>.json. */
  async sightings() {
    const days = new Set([...(await this.#recorded('delays')), ...this.#delays.keys()]);
    const recent = [...days].sort().slice(-RECENT);
    return Promise.all(recent.map(async (day) => ({ day, kind: kindOfTraffic(day), lines: (await this.#delaysOf(day)).lines })));
  }
}

export const add = (total, count) => count.forEach((n, i) => (total[i] += n));

export const shares = ([seen, early, late, veryLate]) => ({
  seen, early: seen && early / seen, late: seen && late / seen, veryLate: seen && veryLate / seen,
});
