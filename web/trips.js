// The Trips tab: when to be at the stop, how likely the change works out, and when one is there.

import { alertRows, alertSheet } from './alerts.js';
import { likely } from './core/advice.js';
import { punctuality } from './core/board.js';
import { dayNumber, dayOf, dayStart, kindOfDay, nextAt, serviceDay } from './core/clock.js';
import { shortHeading } from './core/timetable.js';
import { clock, delayShown, delayText, down, el, fill, linePill, minutes, often, onward } from './format.js';
import { HERE, nameOf, placeList, same, saved, withDetails } from './places.js';

const SAVED = 'trips.json';
const RECENT = 6; // places offered again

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
  #position;
  #notifications;
  #wish = { from: HERE, to: null, when: 'now', by: '09:00', recent: [] }; // places as { name, town, codes }
  #loaded = null;
  #back = null; // the day on which the trip was turned around, to leave now; from the next one on it is as saved
  #unfolded = false; // whether the form is open although nothing is missing
  #day = null; // chosen by hand; otherwise the next one on which the time is still ahead
  #latest = null; // { ways, screen } as last worked out
  #tapped = null; // the id of a notification whose trip is to be opened once it has been worked out
  #turn = 0; // the number of the latest show(); it ends those before it

  /**
   * `sheet` has open(title, content, later), where `later` gives title and content anew, update() and close(). `live()` gives
   * the vehicles on the map, none without a connection. `position` comes from position.js, and `notifications` from leave.js.
   */
  constructor({ engine, planner, position, files, sheet, live, isWaiting, notifications }) {
    this.#engine = engine;
    this.#files = files;
    this.#sheet = sheet;
    this.#live = live;
    this.#isWaiting = isWaiting;
    this.#planner = planner;
    this.#position = position;
    this.#notifications = notifications;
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
    this.#openTapped();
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
    this.#save();
    this.show();
  }

  #save() {
    this.#files.write(SAVED, JSON.stringify(this.#wish)).catch((error) => console.warn('this trip was not saved:', error));
  }

  /** The places that were chosen lately, with this one on top if there is one. The Near me tab offers the same. */
  async recent(place = null) {
    await (this.#loaded ??= this.#load());
    if (place) {
      this.#wish.recent = withRecent(place, this.#wish.recent);
      this.#save();
    }
    return this.#wish.recent;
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

  /** Where the phone is: { place }, or { refused } if it may not or does not say. */
  async #whereAmI() {
    if (!this.#position.latest) this.#say('Finding your position…');
    const { lat, lon, refused } = await this.#position.find();
    return lat === undefined ? { refused } : { place: this.#planner.placeAt(lat, lon) };
  }

  // --- choosing a place ---

  async #choose(end) {
    if (!this.#engine.timetable) return;
    await (this.#loaded ??= this.#load());
    await this.#planner.prepare(Date.now() / 1000);
    const { from, to } = this.#trip;
    const other = end === 'from' ? to : from;
    const pick = (place) => {
      this.#sheet.close();
      if (same(place, other)) this.#change({ from: to, to: from }); // turned around
      else this.#change({ [end]: place, recent: place.codes ? withRecent(place, this.#wish.recent) : this.#wish.recent });
    };
    const first = [[HERE, 'where the phone is now']];
    if (other?.codes) first.push([other, 'turns the trip around']);
    first.push(...withDetails(this.#wish.recent.filter((one) => !same(one, other)), this.#planner));
    this.#sheet.open(end === 'from' ? 'From' : 'To', placeList(this.#planner, first, pick));
  }

  // --- answers ---

  #say(title, ...lines) {
    if (/^Where/.test(title)) {
      this.#fillForm({ missing: true });
      $('trip-back').hidden = true; // there is no way back from nowhere
    }
    this.#put([el('div', { class: 'card static' }, el('strong', {}, title), ...lines.map((line) => el('p', {}, line)))]);
  }

  /** Puts an answer below the trips that somebody wants to be told about. `shown` is the one of those that it is about, if any. */
  #put(parts, shown) {
    const node = $('trip-answer');
    fill(node, this.#notifications.rows(shown, (id) => this.openTapped(id)), ...parts);
    const said = [node.querySelector('.state, strong'), node.querySelector('.told')].flatMap((one) => one?.textContent ?? []).join('. ');
    if ($('trip-said').textContent !== said) $('trip-said').textContent = said; // the headline, and only when it changes
  }

  #showWays(from, to) {
    const now = Date.now() / 1000;
    const trip = this.#trip;
    const wanted = trip.when === 'by' ? this.#when() : {};
    const { day, walk, ways, late, unplanned } = this.#planner.ways(from, to, { now, ...wanted, live: this.#live() });
    if (walk !== null && walk < 60) return this.#say('That is right here', 'Less than a minute on foot.');
    const goal = trip.to.here ? 'your position' : nameOf(trip.to);
    const wish = { day, by: wanted.by, goal: trip.to.here ? 'your destination' : goal }; // the phone may be elsewhere by then
    const screen = this.#screenOf(day, {
      goal, wanted: trip.by, late, isForNow: trip.when === 'now' || late, notify: (way) => this.#notifications.partsFor(way, wish),
    });
    this.#latest = { ways, screen };
    if (this.#sheet.update()) return; // the rest once that is closed

    const [best, ...others] = ways;
    this.#fillForm({ missing: !best && walk === null });
    const parts = [];
    if (late && !best) parts.push(el('p', { class: 'note' }, `It is too late to be there by ${trip.by}.`));
    if (best) parts.push(bestCard(best, screen, this.#planner.days));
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
        el('ol', { class: 'line-list wide' }, ...others.map((way) => otherRow(way, best, screen, () => this.#openWay(keyOf(way))))),
      );
    }
    if (trip.to.codes) {
      parts.push(el('button', { class: 'onward', type: 'button', 'data-key': 'areas', 'aria-haspopup': 'dialog', onclick: () => this.#openAreas() },
        `Which neighbourhoods get to ${trip.to.name} fastest?`, onward()));
    }
    this.#put(parts, best && this.#notifications.entryOf(best, wish));
  }

  /**
   * What the screen says about a way besides the way itself. `isForNow` tells whether live delays matter, and `notify(way)` gives
   * what to show about a notification.
   */
  #screenOf(day, { isForNow, ...more }) {
    const now = Date.now() / 1000;
    const zero = dayStart(day);
    const today = day === serviceDay(now);
    return {
      ...more,
      zero,
      at: (seconds) => clock(zero + seconds),
      by: (seconds) => clock(zero + Math.ceil(seconds / 60) * 60), // arrivals are rounded up, so that nobody is there too late
      now: today ? now - zero : null,
      day: today ? 'today' : dayName(day).split(',')[0],
      live: !(isForNow && today) || this.#live().length ? 'here' : this.#isWaiting() ? 'coming' : 'missing',
      alerts: (way) => this.#alertsOf(way, zero),
      openAlert: (one) => this.#sheet.open(...alertSheet(one)),
    };
  }

  /** What GTT says about each ride of a way: a list for each. */
  #alertsOf(way, zero) {
    const rides = way.legs.map((leg) => ({ line: leg.line, stops: [leg.on.code, leg.off.code], at: zero + expected(likely(leg)) }));
    return this.#engine.alerts?.ofRides(rides, Date.now() / 1000) ?? rides.map(() => []);
  }

  /** Opens a sheet with one of the other ways. */
  #openWay(key) {
    this.#open(() => {
      const { ways, screen } = this.#latest;
      const way = ways.find((one) => keyOf(one) === key);
      return way && { way, screen, best: ways[0] };
    });
  }

  /** Opens a sheet with the trip of a notification, as soon as it has been worked out. */
  openTapped(id) {
    this.#tapped = id;
    this.#openTapped();
  }

  #openTapped() {
    const id = this.#tapped;
    if (!id) return;
    const { entry, way } = this.#notifications.find(id);
    if (way === undefined || (!way && this.#isWaiting())) return; // not worked out yet, or a late vehicle only seems to have left
    this.#tapped = null;
    if (!way) return this.#sheet.open(...this.#notifications.lostSheet(entry));
    this.#open(() => {
      const { entry, way } = this.#notifications.find(id);
      if (!way) return null;
      const { goal, by, day } = entry;
      return { way, best: way, screen: this.#screenOf(day, {
        goal, wanted: by === undefined ? null : clock(dayStart(day) + by), isForNow: true, notify: () => this.#notifications.partsOf(entry),
      }) };
    });
  }

  /**
   * Opens a sheet with a way, and keeps it up to date until its first vehicle has left. After that it stays as it is, and so it
   * does while `find()` has nothing: whoever has set out still needs to know where to change. Otherwise that gives
   * { way, screen, best }, with what #screenOf() says and the best of all ways.
   */
  #open(find) {
    let last = null; // how the way was when it was last worked out
    const now = () => {
      const time = Date.now() / 1000;
      const found = last?.leaves < time ? null : find();
      if (found) last = { ...found, at: time, leaves: found.screen.zero + expected(likely(found.way.legs[0])) };
      if (!last) return null;
      const { way, screen, best } = last;
      const news = found ? [walkText(way, screen), ...(isLastChance(way, best) ? [] : screen.notify(way)), liveText(screen)]
        : [el('p', { class: 'note' }, `This is how it looked at ${clock(last.at)}.`)];
      return [headOf(last), el('div', { class: 'way' }, ...news, roughText(way), legList(way, { ...screen, openAlert }))];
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

// --- names ---

const withRecent = (place, recent) => [place, ...recent.filter((one) => one.codes[0] !== place.codes[0])].slice(0, RECENT);

const nameIn = (place) => (place.here ? 'my position' : nameOf(place)); // within a sentence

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

/** When to set out, unless the walk is too short to be worth saying. */
function walkText(way, screen) {
  const walk = minutes(way.walks[0]);
  return walk > 1 ? el('p', {}, `About ${walk} min on foot, so leave ${screen.now !== null && way.setOut < screen.now + 60 ? 'now' : `by ${screen.at(way.setOut)}`}.`) : null;
}

/** What to say while there are no live delays. */
function liveText({ live }) {
  if (live === 'coming') return el('p', { class: 'meta' }, 'Getting the live delays…');
  return live === 'missing' ? el('p', { class: 'alert' }, 'No live delays just now. This is how it usually runs.') : null;
}

/** `days` is on how many this phone saw the lines run. */
function bestCard(way, screen, days) {
  const label = isRough(way) ? 'Best guess so far' : 'Best choice';
  const left = screen.now === null ? null : Math.floor((way.be - screen.now) / 60);
  const parts = [
    screen.late ? el('p', { class: 'alert' }, `Too late ${way.inTime < 0.1 ? 'for' : 'to count on'} ${screen.wanted}. This is the next best.`) : el('p', {}, label),
    el('div', { class: 'be' },
      el('div', { class: 'state' }, el('span', {}, 'Be at ', el('b', {}, way.legs[0].on.name), ' by'), ' ', el('span', { class: 'moment' }, screen.at(way.be))),
      el('span', { class: 'soon' }, left === null || left >= 60 ? screen.day : left < 1 ? 'now' : `in ${left} min`)),
  ];
  parts.push(walkText(way, screen), ...screen.notify(way));
  const isComing = screen.live === 'coming'; // then it says so in the last line, so that nothing jumps when they are here
  return el('div', { class: 'card static trip' }, ...parts, isComing ? null : liveText(screen), roughText(way), legList(way, screen),
    isComing ? el('p', { class: 'meta foot' }, 'Getting the live delays…') : footOf(way, days));
}

/** When a trip leaves, as far as anyone can tell: a vehicle on its way is as late or early as it is now. */
const expected = (trip) => trip.leaves + (trip.delay ?? 0);

/** Stops of the same name that are not the same: only their numbers tell them apart. */
const isOtherPole = (a, b) => a !== b && a.name === b.name;

function legList(way, screen) {
  const known = isKnown(way);
  const alerts = screen.alerts(way);
  const rows = way.legs.map((leg, n) => {
    const trip = likely(leg);
    const where = n ? `from ${leg.on.name}${isOtherPole(leg.on, way.legs[n - 1].off) ? `, stop ${leg.on.code}` : ''}` : way.legs.length > 1 ? `off at ${leg.off.name}` : 'no change';
    return el('li', {},
      linePill(leg),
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
    el('span', { class: 'pills' }, ...way.legs.map(linePill)),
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
