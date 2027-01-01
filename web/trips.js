// The Trips tab: when to be at the stop, how likely the change works out, and when one is there.

import { alertRows, alertSheet } from './alerts.js';
import { punctuality } from './core/board.js';
import { dayNumber, dayOf, dayStart, kindOfDay, nextAt, serviceDay } from './core/clock.js';
import { byLine, clock, delayShown, delayText, down, el, fill, minutes, often, onward, shortHeading } from './format.js';

const SAVED = 'trips.json';
const RECENT = 6; // places offered again
const POSITION_AGE = 60_000; // ms before asking where the phone is again
const HERE = { here: true };
const CITY = 'Torino';

const $ = (id) => document.getElementById(id);

// The keyboard covers the lower part of the page without telling anyone. This leaves room below lists to scroll above it.
const keyboard = () => document.body.style.setProperty('--keyboard', `${Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop)}px`);
for (const event of ['resize', 'scroll']) window.visualViewport?.addEventListener(event, keyboard);

export class Trips {
  #engine;
  #files;
  #sheet;
  #live;
  #isWaiting; // whether live delays are still on their way
  #planner;
  #wish = { from: HERE, to: null, when: 'now', by: '09:00', recent: [] }; // places as { name, town, codes }
  #loaded = null;
  #back = null; // the day on which the trip was turned around, to leave now; from the next one on it is as saved
  #unfolded = false; // whether the form is open although nothing is missing
  #day = null; // chosen by hand; otherwise the next one on which the time is still ahead
  #position = null; // { at, place } or { at, refused }
  #latest = null; // { ways, screen } as last worked out
  #turn = 0; // the number of the latest show(); it ends those before it

  /**
   * `sheet` has open(title, content, later), where `later` gives title and content anew, update() and close(). `live()` gives
   * the vehicles on the map, none without a connection.
   */
  constructor({ engine, planner, files, sheet, live, isWaiting }) {
    this.#engine = engine;
    this.#files = files;
    this.#sheet = sheet;
    this.#live = live;
    this.#isWaiting = isWaiting;
    this.#planner = planner;
    $('trips-title').addEventListener('click', ({ target }) => {
      if (!target.closest('button')) return;
      this.#unfolded = !this.#unfolded;
      this.#fillForm();
    });
    $('trip-back').addEventListener('click', () => {
      this.#back = this.#isBack ? null : serviceDay(Date.now() / 1000);
      this.show();
    });
    $('trip-from').addEventListener('click', () => this.#choose('from'));
    $('trip-to').addEventListener('click', () => this.#choose('to'));
    for (const radio of document.querySelectorAll('input[name="when"]')) {
      radio.addEventListener('change', () => this.#change({ when: radio.value }));
    }
    $('trip-by').addEventListener('change', ({ target }) => target.value && this.#change({ by: target.value }));
    $('trip-by').addEventListener('blur', ({ target }) => (target.value ||= this.#wish.by)); // iOS lets one empty it
    $('trip-day').addEventListener('change', ({ target }) => {
      this.#day = target.value;
      this.show();
    });
  }

  /** Works everything out again: when the tab opens, and after every look at the city. */
  async show() {
    const turn = ++this.#turn;
    try {
      await this.#answer(turn);
    } catch (error) {
      console.warn('no answer for this trip:', error);
      if (turn === this.#turn) this.#say('That did not work', 'The app tries again in a moment.');
    }
  }

  async #answer(turn) {
    await (this.#loaded ??= this.#load());
    if (turn !== this.#turn) return;
    this.#fillForm();
    if (!this.#engine.timetable) return this.#say('The app is still starting up', "Trips need GTT's timetable.");
    if (!$('trip-answer').childElementCount) this.#say('Working it out…');
    await this.#planner.prepare(Date.now() / 1000);
    if (turn !== this.#turn) return;
    const { from, to } = this.#trip;
    const goal = this.#find(to);
    if (!goal) return this.#say('Where do you want to go?', 'Choose a stop as “To”. The app remembers it.');
    const start = from?.here || to.here ? await this.#whereAmI() : null;
    if (turn !== this.#turn) return;
    if (start && !start.place) {
      const instead = `choose a stop as “${from?.here ? 'From' : 'To'}”`;
      return this.#say('Where are you?', start.refused
        ? `The app may not know your position. Allow it in the iPhone’s settings, or ${instead}.`
        : `The phone does not know your position yet. The app keeps asking. Or ${instead}.`);
    }
    const begin = from?.here ? start.place : this.#find(from);
    if (!begin) return this.#say('Where do you start?', 'Choose a stop as “From”.'); // GTT may have given up the one from last time
    this.#showWays(begin, to.here ? start.place : goal);
  }

  // --- what is wanted ---

  async #load() {
    try {
      const text = await this.#files.read(SAVED);
      if (text) Object.assign(this.#wish, JSON.parse(text));
    } catch (error) {
      console.warn('no earlier trip:', error);
    }
  }

  get #isBack() {
    return this.#back === serviceDay(Date.now() / 1000);
  }

  /** What is asked for: the saved trip, or the way back from there. */
  get #trip() {
    const { from, to, when, by } = this.#wish;
    return this.#isBack ? { from: to, to: from, when: 'now', by } : { from, to, when, by };
  }

  async #change(more) {
    await (this.#loaded ??= this.#load()); // or it would overwrite the earlier trip
    Object.assign(this.#wish, this.#trip, more);
    this.#back = null;
    this.#files.write(SAVED, JSON.stringify(this.#wish)).catch((error) => console.warn('this trip was not saved:', error));
    this.show();
  }

  #find(place) {
    if (!place) return null;
    return place.here ? HERE : this.#planner.placeWith(place.codes);
  }

  /** The form folds into the headline once it has all it needs, so that the answer comes first. `missing` keeps it open. */
  #fillForm({ missing = false } = {}) {
    const { from, to, when, by } = this.#trip;
    const complete = Boolean(from && to);
    const open = !complete || missing || this.#unfolded;
    $('trip-form').hidden = !open;
    $('trip-back').hidden = !complete || Boolean(from.here || to.here);
    $('trip-back').setAttribute('aria-pressed', String(this.#isBack));
    fill($('trips-title'), complete
      ? el('button', { type: 'button', 'aria-expanded': String(open), 'aria-controls': 'trip-form' }, `To ${nameIn(to)}${when === 'now' ? ', now' : ` by\u00a0${by}`}`, down())
      : 'Trips');
    $('trips-note').textContent = complete
      ? `From ${nameIn(from)}${when === 'now' ? '' : `, ${dayName(this.#when().day)}`}`
      : 'When to be at the stop, how likely you are to catch the change, and when you will usually be there.';
    for (const [id, place] of [['trip-from', from], ['trip-to', to]]) {
      $(id).querySelector('strong').replaceChildren(place ? nameOf(place) : 'Choose a stop', down());
    }
    document.querySelector(`input[name="when"][value="${when}"]`).checked = true;
    $('trip-day').hidden = when === 'now';
    $('trip-by').hidden = when === 'now';
    if (document.activeElement !== $('trip-by')) $('trip-by').value = by;
    const today = dayNumber(serviceDay(Date.now() / 1000));
    if (this.#day && dayNumber(this.#day) < today) this.#day = null;
    if (document.activeElement === $('trip-day')) return; // someone is choosing
    $('trip-day').replaceChildren(...Array.from({ length: 7 }, (_, n) => el('option', { value: dayOf(today + n) }, dayName(dayOf(today + n)))));
    $('trip-day').value = this.#when().day;
  }

  /** The wanted day, and the time in seconds from its start. */
  #when() {
    const { by, day } = nextAt(this.#wish.by, Date.now() / 1000);
    return { by, day: this.#day ?? day };
  }

  /** Where the phone is: { place }, or { refused } if it may not or does not say. Then it is asked again the next time. */
  async #whereAmI() {
    if (this.#position?.place && Date.now() - this.#position.at < POSITION_AGE) return this.#position;
    if (!this.#position) this.#say('Finding your position…');
    const found = await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => resolve({ place: this.#planner.placeAt(coords.latitude, coords.longitude) }),
        ({ code }) => resolve({ refused: code === 1 }),
      );
    });
    this.#position = { at: Date.now(), ...found };
    return this.#position;
  }

  // --- choosing a place ---

  async #choose(end) {
    if (!this.#engine.timetable) return;
    await (this.#loaded ??= this.#load());
    await this.#planner.prepare(Date.now() / 1000);
    const { from, to } = this.#trip;
    const other = end === 'from' ? to : from;
    const list = el('ul', { class: 'bunch-list stops' });
    const pick = (place) => () => {
      this.#sheet.close();
      const recent = [place, ...this.#wish.recent.filter((one) => one.codes[0] !== place.codes?.[0])].filter((one) => one.codes).slice(0, RECENT);
      if (same(place, other)) this.#change({ from: to, to: from }); // turned around
      else this.#change({ [end]: place, recent });
    };
    const option = (name, details, place) => el('li', {}, el('button', { type: 'button', onclick: pick(place) },
      el('span', {}, el('strong', {}, name), el('small', {}, details))));
    const fill = () => {
      const text = field.value.trim();
      if (text) {
        const found = this.#planner.search(text);
        const twice = (place) => found.some((one) => one !== place && one.name === place.name && one.town === place.town);
        list.replaceChildren(...found.map((place) => option(nameOf(place), detailsOf(place, twice(place)), saved(place))));
        if (!found.length) list.append(el('li', { class: 'note' }, 'No stop is called that.'));
        return;
      }
      const options = [option('My position', 'where the phone is now', HERE)];
      if (other?.codes) options.push(option(nameOf(other), 'turns the trip around', other));
      for (const one of this.#wish.recent) {
        const place = this.#planner.placeWith(one.codes);
        if (place && !same(one, other)) options.push(option(nameOf(place), detailsOf(place), saved(place)));
      }
      list.replaceChildren(...options);
    };
    const field = el('input', {
      class: 'field', type: 'search', placeholder: 'Stop name or number', 'aria-label': 'Stop name or number',
      autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', oninput: fill,
    });
    fill();
    this.#sheet.open(end === 'from' ? 'From' : 'To', el('div', {}, field, list));
  }

  // --- answers ---

  #say(title, ...lines) {
    if (/^Where/.test(title)) {
      this.#fillForm({ missing: true });
      $('trip-back').hidden = true; // there is no way back from nowhere
    }
    answer(el('div', { class: 'card static' }, el('strong', {}, title), ...lines.map((line) => el('p', {}, line))));
  }

  #showWays(from, to) {
    const now = Date.now() / 1000;
    const trip = this.#trip;
    const wanted = trip.when === 'by' ? this.#when() : {};
    const live = this.#live();
    const { day, walk, ways, late, unplanned } = this.#planner.ways(from, to, { now, ...wanted, live });
    if (walk !== null && walk < 60) return this.#say('That is right here', 'Less than a minute on foot.');
    const zero = dayStart(day);
    const today = day === serviceDay(now);
    const byNow = trip.when === 'now' || late;
    const screen = {
      zero,
      at: (seconds) => clock(zero + seconds),
      by: (seconds) => clock(zero + Math.ceil(seconds / 60) * 60), // arrivals are rounded up, so that nobody is there too late
      goal: trip.to.here ? 'your position' : nameOf(trip.to),
      now: today ? now - zero : null,
      day: today ? 'today' : dayName(day).split(',')[0],
      wanted: trip.by,
      late,
      alerts: (way) => this.#alertsOf(way, zero),
      openAlert: (one) => this.#sheet.open(...alertSheet(one)),
    };
    this.#latest = { ways, screen };
    if (this.#sheet.update()) return; // the rest once that is closed

    const [best, ...others] = ways;
    this.#fillForm({ missing: !best && walk === null });
    const parts = [];
    if (late && !best) parts.push(el('p', { class: 'note' }, `It is too late to be there by ${trip.by}.`));
    if (best) parts.push(bestCard(best, screen, { days: this.#planner.days, live: !(byNow && today) || live.length ? 'here' : this.#isWaiting() ? 'coming' : 'missing' }));
    if (walk) parts.push(el('div', { class: 'card static' }, el('strong', {}, best ? 'Or on foot' : 'Go on foot'), el('p', {}, `About ${minutes(walk)} min.`)));
    if (unplanned) {
      parts.push(el('div', { class: 'card static' }, el('strong', {}, 'GTT has not planned that day yet'),
        el('p', {}, 'Its timetable ends before. The app gets the next one by itself once it is published.')));
    } else if (!best && !walk) {
      parts.push(el('div', { class: 'card static' }, el('strong', {}, 'Nothing found for that time'),
        el('p', {}, 'The app looks for trips with one change at most. Try another time, or a bigger stop nearby.')));
    }
    if (others.length) {
      parts.push(
        el('div', { class: 'list-tools' }, el('h2', {}, 'Other ways'), el('span', { class: 'meta' }, others.some(isKnown) ? 'usually there' : 'planned there')),
        el('ol', { class: 'line-list wide' }, ...others.map((way) => otherRow(way, best, screen, () => this.#open(keyOf(way))))),
      );
    }
    if (trip.to.codes) {
      parts.push(el('button', { class: 'onward', type: 'button', 'data-key': 'areas', 'aria-haspopup': 'dialog', onclick: () => this.#openAreas() },
        `Which neighbourhoods get to ${trip.to.name} fastest?`, onward()));
    }
    answer(...parts);
  }

  /** What GTT says about each ride of a way: a list for each. */
  #alertsOf(way, zero) {
    const rides = way.legs.map((leg) => ({ line: leg.line, stops: [leg.on.code, leg.off.code], at: zero + expected(likely(leg)) }));
    return this.#engine.alerts?.ofRides(rides, Date.now() / 1000) ?? rides.map(() => []);
  }

  /**
   * Opens a sheet with one of the ways, and keeps it up to date until its first vehicle has left. After that it stays as it is,
   * and so it does while the way is not among the best: whoever has set out still needs to know where to change.
   */
  #open(key) {
    let last = null; // how the way was when it was last worked out
    const now = () => {
      const time = Date.now() / 1000;
      const { ways, screen } = this.#latest;
      const way = !(last?.leaves < time) && ways.find((one) => keyOf(one) === key);
      if (way) last = { way, screen, best: ways[0], at: time, leaves: screen.zero + expected(likely(way.legs[0])) };
      return last && [headOf(last), el('div', {},
        way ? null : el('p', { class: 'note' }, `This is how it looked at ${clock(last.at)}.`), roughText(last.way), legList(last.way, { ...last.screen, openAlert }))];
    };
    const openAlert = (one) => this.#sheet.open(...alertSheet(one, () => this.#sheet.open(...now(), now)));
    const shown = now();
    if (shown) this.#sheet.open(...shown, now);
  }

  /** A sheet with neighbourhoods by how long before the wanted time one has to be at a stop there. */
  async #openAreas() {
    const { to, by: time } = this.#trip;
    const title = `Time to ${to.name}`;
    this.#sheet.open(title, el('p', { class: 'note' }, 'Working it out…'));
    const { by } = this.#when();
    const isWorkday = (day) => kindOfDay(dayOf(day)) === 'workday';
    let day = dayNumber(serviceDay(Date.now() / 1000)) + 1;
    while (!isWorkday(day)) day++;
    while (day > 0 && !(isWorkday(day) && this.#planner.covers(dayOf(day)))) day--; // near its end, the last one in the timetable
    await new Promise((resolve) => setTimeout(resolve, 50)); // lets the screen say so first
    const areas = this.#planner.areas(this.#find(to), { day: dayOf(day), by }).filter((area) => area.usual < Infinity);
    if (!$('sheet').open) return; // closed meanwhile
    if (!areas.length) return this.#sheet.open(title, el('p', { class: 'note' }, `None of the city’s lines gets there by ${time}. Try a later time, or a bigger stop nearby.`));
    const known = areas.some((area) => area.safe !== null);
    const longest = Math.max(...areas.map((area) => area.usual));
    const pick = (area) => () => {
      this.#sheet.close();
      this.#change({ from: saved(area.place), when: 'by' });
    };
    const rows = (list) => el('ol', { class: 'line-list areas' }, ...list.map((area) => areaRow(area, 1 + list.filter((one) => minutes(one.usual) < minutes(area.usual)).length, longest, pick(area))));
    this.#sheet.open(title, el('div', {},
      el('p', { class: 'note' }, `Monday to Friday, arriving by ${time}. From a stop in the neighbourhood, with the wait and up to two changes.${known ? '' : ' By the timetable only, so far.'}`),
      rows(areas.filter((area) => area.inTown)),
      el('h2', {}, 'Towns around Turin'),
      rows(areas.filter((area) => !area.inTown))));
  }
}

function answer(...parts) {
  fill($('trip-answer'), ...parts);
  const said = $('trip-answer').querySelector('.state, strong')?.textContent ?? '';
  if ($('trip-said').textContent !== said) $('trip-said').textContent = said; // the headline, and only when it changes
}

// --- names ---

const saved = ({ name, town, stops }) => ({ name, town, codes: stops.map((stop) => stop.code) });
const same = (a, b) => Boolean(a && b && ((a.here && b.here) || (a.codes && b.codes && a.codes[0] === b.codes[0])));

const nameIn = (place) => (place.here ? 'my position' : nameOf(place)); // within a sentence

function nameOf(place) {
  if (place.here) return 'My position';
  return place.town && place.town !== CITY ? `${place.name}, ${place.town}` : place.name;
}

/** The lines that stop there, and the street when another place has the same name. */
function detailsOf(place, twice = false) {
  const lines = [...place.lines].sort(byLine).join(', ');
  return twice && place.about ? `${place.about}: ${lines}` : lines;
}

function dayName(day) {
  const ahead = dayNumber(day) - dayNumber(serviceDay(Date.now() / 1000));
  const weekday = new Date(dayNumber(day) * 86_400_000).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  return ['today', `tomorrow, ${weekday}`][ahead] ?? weekday; // at half past midnight, "tomorrow" alone could mean two days
}

// --- one way ---

/** Whether anything but the timetable speaks for it. The metro is never seen. */
const isKnown = (way) => way.legs.some((leg) => leg.basis !== 'plan');

/** Whether part of it does not go by what this phone saw of that very line. Then there is nothing to count. */
const isRough = (way) => way.legs.some((leg) => leg.basis === 'guess' || leg.basis === 'others');

/** What the advice goes by, when it is less than it should be. */
function roughText(way) {
  if (!isKnown(way)) return el('p', { class: 'alert' }, 'This is only the timetable. The metro is never seen live.');
  if (way.legs.some((leg) => leg.basis === 'guess')) return el('p', { class: 'alert' }, 'Still rough: this phone has never looked at this hour, so the app allows for a few minutes either way.');
  const lines = way.legs.filter((leg) => leg.basis === 'others').map((leg) => leg.line);
  return lines.length
    ? el('p', { class: 'alert' }, `Still rough: this phone has hardly seen ${lines.length > 1 ? 'lines' : 'line'} ${lines.join(' and ')} at this hour, so it goes by the other lines.`)
    : null;
}

/** What it rests on, in the last line of the card. */
function footOf(way, days) {
  if (isRough(way) || !isKnown(way)) return null;
  return el('p', { class: 'meta foot' }, days ? `From how this phone saw the lines run on ${days} ${days === 1 ? 'day' : 'days'}.` : 'From where the vehicles are now.');
}

/** Tells ways apart from one look to the next. The same lines come twice when the second is the last moment that may still do. */
const keyOf = (way) => way.legs.map((leg) => `${leg.line} ${leg.on.name} ${leg.off.name}`).join() + (way.inTime !== null && way.inTime < 0.9 ? ' at risk' : '');

function headOf({ way, screen, best }) {
  const { on } = way.legs[0];
  return `Be at ${on.name}${isOtherPole(on, best.legs[0].on) ? `, stop ${on.code},` : ''} by ${screen.at(way.be)}`;
}

/** `live` tells whether live delays are 'here', 'coming' or 'missing'. */
function bestCard(way, screen, { days, live }) {
  const label = isRough(way) ? 'Best guess so far' : 'Best choice';
  const left = screen.now === null ? null : Math.floor((way.be - screen.now) / 60);
  const parts = [
    screen.late ? el('p', { class: 'alert' }, `Too late ${way.inTime < 0.1 ? 'for' : 'to count on'} ${screen.wanted}. This is the next best.`) : el('p', {}, label),
    el('div', { class: 'be' },
      el('div', { class: 'state' }, el('span', {}, 'Be at ', el('b', {}, way.legs[0].on.name), ' by'), ' ', el('span', { class: 'moment' }, screen.at(way.be))),
      el('span', { class: 'soon' }, left === null || left >= 60 ? screen.day : left < 1 ? 'now' : `in ${left} min`)),
  ];
  const walk = minutes(way.walks[0]);
  if (walk > 1) parts.push(el('p', {}, `About ${walk} min on foot, so leave ${screen.now !== null && way.setOut < screen.now + 60 ? 'now' : `by ${screen.at(way.setOut)}`}.`));
  if (live === 'missing') parts.push(el('p', { class: 'alert' }, 'No live delays just now. This is how it usually runs.'));
  return el('div', { class: 'card static trip' }, ...parts, roughText(way), legList(way, screen), live === 'coming' ? el('p', { class: 'meta foot' }, 'Getting the live delays…') : footOf(way, days)); // in the last line, so that nothing jumps when they are here
}

/** When a trip leaves, as far as anyone can tell: a vehicle on its way is as late or early as it is now. */
const expected = (trip) => trip.leaves + (trip.delay ?? 0);

/** The trip one gets most often. */
const likely = (leg) => leg.trips.find((trip) => trip.odds >= 0.5) ?? leg.trips[0];

/** Stops of the same name that are not the same: only their numbers tell them apart. */
const isOtherPole = (a, b) => a !== b && a.name === b.name;

function legList(way, screen) {
  const known = isKnown(way);
  const alerts = screen.alerts(way);
  const rows = way.legs.map((leg, n) => {
    const trip = likely(leg);
    const where = n ? `from ${leg.on.name}${isOtherPole(leg.on, way.legs[n - 1].off) ? `, stop ${leg.on.code}` : ''}` : way.legs.length > 1 ? `off at ${leg.off.name}` : 'no change';
    return el('li', {},
      pillOf(leg),
      el('div', {}, el('span', { class: 'ends' }, `To ${shortHeading(trip.heading)}, ${where}`),
        el('span', { class: 'meta' }, ...(n ? [changeText(way, screen)] : departureText(leg, trip, screen)))),
      el('span', { class: 'figure' }, screen.at(expected(trip))),
      alertRows(alerts[n], screen.openAlert));
  });
  return el('ol', { class: 'line-list' }, ...rows, el('li', {},
    el('span', {}),
    el('div', {}, el('span', { class: 'ends' }, `${known ? 'Usually' : 'Planned'} at ${screen.goal}`),
      el('span', { class: 'meta' }, known ? sureText(way, screen) : 'if the metro is on time')),
    el('span', { class: 'figure' }, screen.by(way.usual))));
}

/** A line's name. Hollow, like a vehicle on the map that nobody has seen run, when only the timetable speaks for it. */
const pillOf = (leg) => el('span', { class: `pill${leg.basis === 'plan' || leg.basis === 'guess' ? ' unseen' : ''}` }, leg.line);

function sureText(way, { by, late, wanted }) {
  const guess = isRough(way);
  if (late && !guess && way.inTime >= 0.1) return `9 times out of 10 by ${by(way.sure)}, by ${wanted} only ${often(way.inTime)}`;
  if (!late && way.inTime !== null && way.inTime < 0.9) return guess ? 'may well be late' : `in time only ${often(way.inTime)}`;
  if (way.works < 0.9) return guess ? 'may not work out' : `works out only ${often(way.works)}`;
  return `${guess ? 'probably' : '9 times out of 10'} by ${by(way.sure)}`;
}

function departureText(leg, { delay, early, leaves, next }, { at }) {
  const then = next ? `. Next:\u00a0${at(next)}` : '. The last one';
  if (delay !== null) {
    const off = delayShown(leaves, leaves + delay);
    return [el('i', { class: `dot ${punctuality(delay)}` }), `${off ? `${delayText(off)} now, planned ${at(leaves)}` : 'On time now'}${then}`];
  }
  if (leg.mode === 'metro') return [`by the timetable${then}`];
  return [`${early >= 90 ? `planned, can leave ${minutes(early)} min early` : 'planned'}${then}`];
}

/** How often the change works out. */
function caughtText(way) {
  const trip = likely(way.legs[1]);
  if (isRough(way)) return trip.odds >= 0.75 ? 'probably caught' : 'may be missed';
  return `caught ${often(trip.odds)}${way.legs.some((leg) => leg.mode === 'metro') ? ' if the metro is on time' : ''}`;
}

function changeText(way, { at }) {
  const trip = likely(way.legs[1]);
  const walk = minutes(way.walks[1]);
  const next = trip.next ? `, else\u00a0${at(trip.next)}` : ', and it is the last one';
  return `${walk ? `${walk} min on foot, ` : ''}${caughtText(way)}${next}`;
}

/** The same lines as the best way, but at the last moment that still works out every other time. */
const isLastChance = (way, best) => way.inTime !== null && way.inTime < 0.9 && way.legs.map((leg) => leg.line).join() === best.legs.map((leg) => leg.line).join();

function otherRow(way, best, screen, onclick) {
  const [first, second] = way.legs;
  const trip = likely(first);
  const known = isKnown(way);
  const start = best.legs[0].on;
  const place = first.on === start ? 'the stop' : isOtherPole(first.on, start) ? `stop ${first.on.code}` : first.on.name;
  const alerts = screen.alerts(way).flat().length;
  const lines = [
    second ? `${screen.at(expected(trip))}, then ${screen.at(expected(likely(second)))}` : `${screen.at(expected(trip))}, no change`,
    second && likely(second).odds < (isRough(way) ? 0.75 : 0.9) ? `change ${caughtText(way)}` : null, // only when there is reason to worry
    known ? sureText(way, screen) : null,
    alerts ? `${alerts} ${alerts === 1 ? 'alert' : 'alerts'}` : null,
  ].filter(Boolean);
  return el('li', {}, el('button', { type: 'button', 'data-key': keyOf(way), 'aria-haspopup': 'dialog', onclick },
    el('span', { class: 'pills' }, ...way.legs.map(pillOf)),
    el('div', {},
      el('span', { class: 'ends' }, isLastChance(way, best) ? `Last chance at the stop: ${screen.at(way.be)}` : `Be at ${place} by ${screen.at(way.be)}`),
      el('span', { class: 'meta' }, ...lines.flatMap((line, n) => (n ? [el('br'), line] : [line])))),
    el('span', { class: 'figure' }, screen.by(way.usual), onward())));
}

// --- one neighbourhood ---

function areaRow({ name, usual }, rank, longest, onclick) {
  const bar = el('i', { class: 'long', 'aria-hidden': 'true' });
  bar.style.width = `${(100 * usual) / longest}%`;
  return el('li', {}, el('button', { type: 'button', onclick },
    el('span', { class: 'meta' }, String(rank)),
    el('div', {}, el('span', { class: 'ends' }, name), bar),
    el('span', { class: 'figure' }, `${minutes(usual)} min`, onward())));
}
