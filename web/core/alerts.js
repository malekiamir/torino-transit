// GTT's alerts about its lines and stops, and which of them matter to someone who is about to go. docs/service-alerts.md tells
// where these rules come from.

const NEW = 7 * 86_400; // seconds since GTT posted an alert; whoever takes a line every day knows the older ones
const MARGIN = 3600; // seconds that an alert stays after its end, because a line was once suspended for longer than GTT said
const STOP_NUMBER = /fermat\D*(\d{1,5})\b/i; // as on the sign: 'Fermata n. 2686 Strada Superga n.90'
const LABELS = [ // the first one that fits the headline; GTT's own categories are wrong too often
  ['Detour', /deviat/i],
  ['Trips cancelled', /cors[ea] (sospes|soppress)/i],
  ['Suspended', /sospes/i],
  ['Notice', /^/],
];
const OPEN_END = /nuov[ae] comunicazion|cessate esigenze/i; // 'until further notice', whatever end GTT gives besides
const ALL_WELL = /tutti gli ascensori sono funzionanti/i; // GTT also posts that nothing is wrong with the lifts of the metro

/** Whether it was posted in the last days. */
export const isNew = ({ from }, now) => now - from < NEW;

const isOver = ({ to }, now) => now > to + MARGIN;
const wordsOf = ({ headline, text }) => `${headline}\n${text}`;

export class Alerts {
  #all;

  /**
   * Makes what core/feed.js reads easier to use: { from, to, label, headline, text, lines, stop, kind }, the latest first. An
   * alert that lists a single stop is about that `stop`, and the others are about their `lines`. The `kind` is 'stop', 'city',
   * 'suburban' or 'other'. `at` is when GTT made the list. GTT leaves out what is over by its own times, so that comes from the
   * `earlier` list.
   */
  constructor({ at, alerts }, timetable, earlier = null) {
    this.at = at;
    const told = new Map();
    for (const alert of alerts) {
      const one = describe(alert, timetable);
      const same = told.get(wordsOf(alert)); // GTT says some things once for each line
      if (!same) told.set(wordsOf(alert), one);
      else Object.assign(same, { from: Math.max(same.from, one.from), to: Math.max(same.to, one.to), lines: [...new Set([...same.lines, ...one.lines])] });
    }
    for (const one of earlier?.all(at) ?? []) if (one.to <= at && !told.has(wordsOf(one))) told.set(wordsOf(one), one);
    this.#all = [...told.values()].sort((a, b) => b.from - a.from);
  }

  /** All that hold, and those that were over less than an hour ago. */
  all(now) {
    return this.#all.filter((one) => !isOver(one, now));
  }

  /** Those about a line, and about one of its stops, given by their numbers. */
  ofLine(line, stops, now) {
    return this.all(now).filter((one) => (one.kind === 'stop' ? stops.includes(one.stop) : one.lines.includes(line)));
  }

  ofStop(stop, now) {
    return this.all(now).filter((one) => one.stop === stop);
  }

  /**
   * What to know before some rides, { line, stops, at }, with the stops where one gets on and off: all about these stops, and
   * what is new about the line, if it still holds at that time. Gives a list for each ride, and tells nothing twice.
   */
  ofRides(rides, now) {
    const told = new Set();
    return rides.map(({ line, stops, at }) => {
      const some = this.ofLine(line, stops, now)
        .filter((one) => !told.has(one) && (!isOver(one, at) || OPEN_END.test(one.text)))
        .filter((one) => one.kind === 'stop' || (isNew(one, now) && !ALL_WELL.test(one.text)))
        .sort((a, b) => (b.kind === 'stop') - (a.kind === 'stop'));
      for (const one of some) told.add(one);
      return some;
    });
  }
}

function describe({ from, to, routes, stops, headline, text }, timetable) {
  const number = stops.length === 1 && headline.match(STOP_NUMBER)?.[1];
  const lines = routes.map((id) => timetable.routes.get(id)?.line ?? id.slice(0, -1)); // for buses instead of trams, GTT has lines of their own
  const [label] = number ? ['Stop alert'] : LABELS.find(([, words]) => words.test(headline));
  const area = routes.every((id) => id.endsWith('E')) ? 'suburban' : 'city';
  return { from, to, label, headline, text, lines, stop: number ? Number(number) : null, kind: number ? 'stop' : routes.length ? area : 'other' };
}
