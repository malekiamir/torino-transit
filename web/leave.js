// "Tell me when to leave": keeps the trips that somebody wants to be told about, moves their notifications after every look at
// the city, and draws what Trips shows of them. core/leave.js has the rules.

import { SURE } from './core/advice.js';
import { dayStart } from './core/clock.js';
import { canTell, choices, enter, follow, isAbout, USUAL, withLead, workOut } from './core/leave.js';
import { shortHeading } from './core/timetable.js';
import { clock, cross, dayWord, delayShown, delayText, el, linePill, onward, whenText } from './format.js';

const FILE = 'leave.json';
const DUE = 5; // seconds before a notification comes in which it is left alone, or it could come twice
const PATIENCE = 20_000; // ms for the phone to take it

export class Notifications {
  #engine;
  #planner;
  #files;
  #sheet;
  #live;
  #isWaiting;
  #onChange;
  #kept = { ahead: USUAL, list: [] }; // what the file has: the minutes chosen last, and the entries
  #isRead = false; // whether the file has been read
  #ways = new Map(); // id of an entry -> its way as last worked out, or null
  #sent = new Map(); // id of an entry -> its notification as the phone has it
  #isPossible = false; // whether anybody takes notifications: Scriptable does, the app of its own does not
  #isSetting = false; // whether one is on its way, and iOS may be asking if that is allowed
  #isRefused = false; // whether the phone did not take the last one
  #last = Promise.resolve(); // the latest change to the file, because they go one after the other

  /** `onChange` is called when Trips has something new to show. The others are the same as for the Trips tab. */
  constructor({ engine, planner, files, sheet, live, isWaiting, onChange }) {
    this.#engine = engine;
    this.#planner = planner;
    this.#files = files;
    this.#sheet = sheet;
    this.#live = live;
    this.#isWaiting = isWaiting;
    this.#onChange = onChange;
  }

  /** The id of the entry whose notification was tapped to open the app. It is told once, and otherwise it is null. */
  async tapped() {
    try {
      const reply = await fetch('notification/tapped', { cache: 'no-store' });
      this.#isPossible = reply.ok;
      return reply.ok ? await reply.json() : null;
    } catch (error) {
      console.warn('no word about notifications:', error);
      return null;
    }
  }

  /**
   * An entry and its way, { entry, way }. The way is undefined as long as it has not been worked out, and null if it no longer
   * works out. It is null without an entry if that is over.
   */
  find(id) {
    const entry = this.#kept.list.find((one) => one.id === id);
    return { entry, way: entry || !this.#isRead ? this.#ways.get(id) : null };
  }

  /**
   * Works out every entry again after a look, and then moves the notifications. Before the first look it only does the first part,
   * because without live delays it might say that a late vehicle has left. Tells whether there are any entries.
   */
  async update() {
    try {
      await this.#last;
      this.#kept = await this.#read();
      this.#isRead = true;
      if (!this.#kept.list.length || !this.#engine.timetable) return false;
      const now = Date.now() / 1000;
      await this.#planner.prepare(now);
      for (const entry of this.#kept.list) this.#ways.set(entry.id, workOut(entry, this.#planner, { now, live: this.#live() }));
      if (!this.#isWaiting()) this.#change(now, (entry) => (this.#ways.has(entry.id) ? follow(entry, this.#ways.get(entry.id), now) : entry));
    } catch (error) {
      console.warn('the notifications stay as they are:', error);
    }
    return true;
  }

  async #read() {
    const text = await this.#files.read(FILE);
    try {
      return { ahead: USUAL, list: [], ...JSON.parse(text) };
    } catch (error) {
      console.warn(`skipped the damaged ${FILE}:`, error);
      return { ahead: USUAL, list: [] };
    }
  }

  /**
   * Changes the entries, `how(entry)` giving each one anew or null, and adds `more`: at once on the screen, and then in the file
   * and on the phone. That starts from the file again, because a tap on a notification can start a second page of the app.
   */
  #change(now, how, { ahead, more = [] } = {}) {
    const change = (kept) => ({ ahead: ahead ?? kept.ahead, list: [...kept.list.map(how).filter(Boolean), ...more] });
    this.#kept = change(this.#kept);
    this.#last = this.#last.then(async () => {
      const shown = JSON.stringify([this.#kept, this.#isRefused]);
      const before = await this.#read();
      this.#kept = change(before);
      await this.#files.write(FILE, JSON.stringify(this.#kept));
      const signal = AbortSignal.timeout(PATIENCE);
      for (const { id } of before.list) if (!this.find(id).entry) await fetch(`notification/${id}`, { method: 'DELETE', signal });
      for (const entry of this.#kept.list) if (entry.at >= now) await this.#send(entry, { signal }); // the others have come
      if (JSON.stringify([this.#kept, this.#isRefused]) !== shown) this.#onChange();
    }).catch((error) => console.warn('the notifications were not changed:', error));
  }

  /** Hands a notification to the phone, unless it has the same one. Tells whether it took it. */
  async #send(entry, options) {
    const message = messageOf(entry);
    const before = this.#sent.get(entry.id);
    const isDue = before?.at === message.at && message.at - Date.now() / 1000 < DUE;
    if (isDue || JSON.stringify(before) === JSON.stringify(message)) return true;
    const { ok } = await fetch(`notification/${entry.id}`, { method: 'PUT', body: JSON.stringify(message), ...options });
    this.#isRefused = !ok;
    if (ok) this.#sent.set(entry.id, message);
    return ok;
  }

  /** Sets a notification for a way of a trip, { day, by, goal }. The phone may ask first whether that is allowed. */
  async set(way, trip) {
    if (this.#isSetting) return;
    this.#isSetting = true;
    const now = Date.now() / 1000;
    const entry = enter(way, { ...trip, id: Date.now().toString(36) }, this.#kept.ahead, now);
    const isSet = await this.#send(entry).catch(() => false); // however long somebody thinks about whether to allow it
    this.#isSetting = false;
    this.#ways.set(entry.id, way);
    if (isSet) this.#change(now, (one) => one, { more: [entry] });
    this.#onChange();
  }

  /** Changes how many minutes before one has to leave it comes, for this entry and for those to come. */
  choose(id, ahead) {
    const now = Date.now() / 1000;
    this.#change(now, (entry) => (entry.id === id ? withLead(entry, ahead, now) : entry), { ahead });
    this.#onChange();
  }

  remove(id) {
    this.#change(Date.now() / 1000, (entry) => (entry.id === id ? null : entry));
    this.#sheet.close(); // if one is open, it is about this entry
    this.#onChange();
  }

  // --- on the screen ---

  /** The entry about a way of a trip, { day, by }, if there is one. */
  entryOf(way, trip) {
    return this.#kept.list.find((one) => isAbout(one, way, trip));
  }

  /** What to show below the advice for a way of a trip, { day, by, goal }: a button, or when the notification comes. */
  partsFor(way, trip) {
    const entry = this.entryOf(way, trip);
    if (entry) return this.partsOf(entry);
    if (!this.#isPossible || !canTell(way, trip.day, Date.now() / 1000)) return [];
    return [this.#refusal(), el('div', { class: 'actions' },
      el('button', { type: 'button', 'data-key': 'tell me', onclick: () => this.set(way, trip) }, 'Tell me when to leave'))];
  }

  /** The same for an entry. */
  partsOf(entry) {
    const now = Date.now() / 1000;
    const possible = entry.at > now && !entry.isLost ? choices(entry, now) : [];
    const menu = el('select', { class: 'field', 'aria-label': 'How long before you have to leave', onchange: ({ target }) => this.choose(entry.id, Number(target.value)) },
      ...possible.map((ahead) => el('option', { value: ahead }, ahead ? `${ahead} min before` : 'At the last minute')));
    menu.value = entry.ahead;
    return [el('p', { class: 'told' }, comesText(entry, now)), this.#refusal(), el('div', { class: 'actions' },
      possible.length > 1 ? menu : null,
      el('button', { type: 'button', 'data-key': 'remove', onclick: () => this.remove(entry.id) }, 'Remove'))];
  }

  #refusal() {
    return this.#isRefused ? el('p', { class: 'alert' }, 'The iPhone did not take the notification. Check in its settings, under Notifications, that Scriptable may send some.') : null;
  }

  /** All entries but the one that is on the screen anyway, for the top of Trips. `open` is called with the id of the one that was tapped. */
  rows(shown, open) {
    const now = Date.now() / 1000;
    const list = this.#kept.list.filter((entry) => entry.id !== shown?.id).sort((a, b) => a.at - b.at);
    if (!list.length) return null;
    return el('div', { class: 'card static told-list' }, this.#refusal(), el('ol', { class: 'line-list' }, ...list.map((entry) => el('li', {},
      el('button', { type: 'button', 'data-key': `open ${entry.id}`, 'aria-haspopup': 'dialog', onclick: () => open(entry.id) },
        linePill(entry),
        el('div', {}, el('span', { class: 'ends' }, titleOf(entry, now)), el('span', { class: 'meta' }, whereOf(entry), el('br'), comesText(entry, now, entry.isLost ? now : leavesAt(entry)))),
        onward()),
      el('button', { type: 'button', class: 'close', 'aria-label': `Remove the notification ${whenText(entry.at, now)}`, onclick: () => this.remove(entry.id) }, cross())))));
  }

  /** What a sheet shows about an entry whose way no longer works out, or without one if the entry is over: [title, content]. */
  lostSheet(entry) {
    if (!entry) return ['This one has left', el('p', {}, 'The vehicle of that notification has left, as far as the app knows. If you are not on it, please look for another way.')];
    return [titleOf(entry), el('div', {},
      el('p', {}, `Line ${entry.line} from ${entry.stop} does not get you there as planned any more. It may have left early, or GTT has changed its timetable. Please look for another way.`),
      ...this.partsOf(entry))];
  }
}

// --- in words ---

/** Whether the walk to the stop is long enough to be worth saying. Otherwise one has to leave when one has to be there. */
const isWalk = ({ leave, be }) => leave < Math.floor(be / 60) * 60;

const leavesAt = ({ day, leave }) => dayStart(day) + leave;

/** 'Leave by 08:33' or 'Leave tomorrow by 08:33' */
function titleOf(entry, now) {
  if (entry.isLost) return 'This no longer works out';
  const word = dayWord(leavesAt(entry), now);
  return `${isWalk(entry) ? 'Leave' : `Be at ${entry.stop}`}${word && ` ${word}`} by ${clock(leavesAt(entry))}`;
}

const whereOf = (entry) => `To ${shortHeading(entry.heading)}${isWalk(entry) ? ` from ${entry.stop}` : ''}`;

/** When the notification comes or came. Its day is only worth saying if it is not that of `near`. */
const comesText = ({ at }, now, near = now) => (at > now ? `Notification ${whenText(at, near)}` : `The notification came at ${clock(at)}`);

/** The notification for an entry: { title, body, at }. Scriptable's name stands above it. */
export function messageOf(entry) {
  const { day, by, line, mode, stop, legs, leave, be, leaves, delay, heading, inTime, isLost, checked, at } = entry;
  const zero = dayStart(day);
  const pole = mode === 'metro' ? '' : `, stop ${legs[0].on}`;
  if (isLost) return { title: 'Look for another way', body: `${line} from ${stop}${pole} no longer works out as planned.`, at };
  const isNow = at >= zero + leave;
  const where = isWalk(entry) ? ` from ${stop}${pole}. Be there by ${clock(zero + be)}.` : `${pole}.`;
  const seen = by !== undefined && inTime < SURE ? `You may not be in time for ${clock(zero + by)}.`
    : delay === null ? `Last checked ${whenText(checked, at)}.` : `${delayText(delayShown(leaves, leaves + delay))} ${whenText(checked, at)}.`;
  return {
    title: isWalk(entry) ? `Leave ${isNow ? 'now' : `by ${clock(zero + leave)}`}` : `Be at ${stop} ${isNow ? 'now' : `by ${clock(zero + be)}`}`,
    body: `${line} to ${shortHeading(heading)}${where}\n${seen} Tap to check again.`,
    at,
  };
}
