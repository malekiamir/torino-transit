// What this phone has seen: how many vehicles ran early, on time or late, by day, line and hour. One small file a day.

import { hourOf, serviceDay } from './clock.js';
import { punctuality } from './board.js';

const COUNT_AGAIN = 600; // seconds before the same trip counts again
export const VERY_LATE = 600; // the threshold GTT itself reports on

const fileOf = (day) => `seen-${day}.json`;

export class History {
  #files;
  #days = new Map(); // day -> { looks, counted: { trip: when }, lines: { route: { hour: [seen, early, late, very late] } } }

  constructor(files) {
    this.#files = files;
  }

  async load() {
    const days = (await this.#files.list()).map((name) => name.match(/^seen-(.+)\.json$/)?.[1]).filter(Boolean);
    await Promise.all(days.map(async (day) => {
      try {
        this.#days.set(day, JSON.parse(await this.#files.read(fileOf(day))));
      } catch (error) {
        console.warn(`skipped the damaged record of ${day}:`, error);
      }
    }));
  }

  /** Counts every vehicle under way, but the same trip only once every ten minutes. */
  async add({ at, vehicles }) {
    const day = serviceDay(at);
    if (!this.#days.has(day)) this.#days.set(day, { looks: 0, counted: {}, lines: {} });
    const { counted, lines } = this.#days.get(day);
    const fresh = vehicles.filter((v) => v.trip && !(Math.abs(at - counted[v.trip.id]) < COUNT_AGAIN));
    if (!fresh.length) return;
    this.#days.get(day).looks++;
    for (const { trip, route, delay } of fresh) {
      counted[trip.id] = at;
      const hours = (lines[route] ??= {});
      const count = (hours[hourOf(at)] ??= [0, 0, 0, 0]);
      const status = punctuality(delay);
      count[0]++;
      if (status === 'early') count[1]++;
      if (status === 'late') count[2]++;
      if (delay > VERY_LATE) count[3]++;
    }
    for (const id of Object.keys(counted)) if (at - counted[id] >= COUNT_AGAIN) delete counted[id];
    await this.#files.write(fileOf(day), JSON.stringify(this.#days.get(day)));
  }

  /** What the Lines tab shows. */
  figures(routes) {
    const total = [0, 0, 0, 0];
    const byLine = new Map();
    for (const { lines } of this.#days.values()) {
      for (const [route, hours] of Object.entries(lines)) {
        if (!byLine.has(route)) byLine.set(route, [0, 0, 0, 0]);
        for (const count of Object.values(hours)) {
          count.forEach((n, i) => {
            byLine.get(route)[i] += n;
            total[i] += n;
          });
        }
      }
    }
    const days = [...this.#days.keys()].sort();
    return {
      since: days[0],
      days: days.length,
      looks: [...this.#days.values()].reduce((sum, day) => sum + day.looks, 0),
      network: shares(total),
      lines: [...byLine].filter(([route]) => routes.has(route)).map(([route, count]) => ({ ...routes.get(route), ...shares(count) })),
    };
  }
}

const shares = ([seen, early, late, veryLate]) => ({
  seen, early: seen && early / seen, late: seen && late / seen, veryLate: seen && veryLate / seen,
});
