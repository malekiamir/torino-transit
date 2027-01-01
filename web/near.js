// The Near me tab: what one can still catch on foot, from the stops around the phone or around a stop that was looked up.
// core/planner.js has the rules, and docs/stops-near-me.md the reasons for them.

import { alertRows, alertSheet } from './alerts.js';
import { distance } from './core/place.js';
import { shortHeading } from './core/timetable.js';
import { clock, down, el, fill, minutes, onward } from './format.js';
import { HERE, nameOf, placeList, withDetails } from './places.js';
import { ROUGH } from './position.js';
import { departurePill, departureState } from './stations.js';

const MOVED = 50; // metres; the phone is often that far off, so until it says more, the stops keep their order
const FORGET = 300_000; // ms after which the last position says nothing any more about where the phone is

const $ = (id) => document.getElementById(id);

export class Near {
  #engine;
  #planner;
  #position;
  #recent;
  #sheet;
  #live;
  #isWaiting;
  #openMap;
  #chosen = null; // a stop that was looked up, { name, town, codes }; otherwise it goes by where the phone is
  #here = null; // where that was when the stops were last put in order
  #turn = 0; // the number of the latest show(); it ends those before it

  /**
   * `position` comes from position.js. `recent(place)` gives the places that were chosen lately, with this one on top if there
   * is one. `sheet`, `live()` and `isWaiting()` are the same as for the Trips tab. `openMap` is called with { stop, line, vehicle }
   * for a departure that was tapped, and with { stop } for a stop.
   */
  constructor({ engine, planner, position, recent, sheet, live, isWaiting, openMap }) {
    this.#engine = engine;
    this.#planner = planner;
    this.#position = position;
    this.#recent = recent;
    this.#sheet = sheet;
    this.#live = live;
    this.#isWaiting = isWaiting;
    this.#openMap = openMap;
    $('near-title').addEventListener('click', ({ target }) => target.closest('button') && this.#choose());
  }

  /** Makes the list anew: when the tab opens, and after every look at the city. */
  async show() {
    const turn = ++this.#turn;
    fill($('near-title'), el('button', { type: 'button', 'aria-haspopup': 'dialog' }, this.#chosen ? `Near ${nameOf(this.#chosen)}` : 'Near me', down()));
    if (!this.#engine.timetable) return this.#say('The app is still starting up', "This list needs GTT's timetable.");
    if (this.#chosen) {
      const place = this.#planner.placeWith(this.#chosen.codes);
      return place ? this.#list(place) : this.#say('This stop is gone', 'It is not in GTT’s new timetable. Choose another one at the top.');
    }
    const { latest } = this.#position;
    if (this.#here && Date.now() - latest.at < FORGET) {
      this.#list(this.#here); // the phone may need some seconds to find out where it is, and until then the last place will do
    } else if (this.#here || !latest) {
      this.#here = null;
      this.#note('Finding your position…');
      fill($('near-list'));
    }
    const { lat, lon, accuracy, refused } = await this.#position.find();
    if (turn !== this.#turn) return;
    if (lat === undefined || accuracy > ROUGH) {
      this.#here = null;
      return this.#say('Where are you?', `${whyNot({ accuracy, refused })} Or choose a stop at the top.`);
    }
    const place = this.#planner.placeAt(lat, lon);
    if (this.#here && distance(place, this.#here) < MOVED) return;
    this.#here = place;
    this.#list(place);
  }

  #list(place) {
    const now = Date.now() / 1000;
    const live = this.#live();
    const { alerts } = this.#engine;
    const about = (stop) => alerts?.ofStop(stop.code, now) ?? [];
    const { stops, within, later } = this.#planner.nearby(place, { now, live, isDoubtful: (stop) => about(stop).length > 0 });
    if (!stops.length) {
      return within ? this.#say('Nothing leaves around here any more today', 'The first ones in the morning appear from 1:00 at night.')
        : this.#say('There is no stop around here', 'The app looks for stops within 1,200 metres. Choose another place at the top.');
    }
    const rides = stops.flatMap(({ stop, next }) => next.map(({ line, at }) => ({ line, stops: [stop.code], at })));
    const told = alerts?.ofRides(rides, now) ?? [];
    const openAlert = (one) => this.#sheet.open(...alertSheet(one));
    const parts = stops.flatMap(({ stop, walk, next }) => [
      el('h2', {}, el('button', { type: 'button', 'data-key': `stop ${stop.id}`, onclick: () => this.#openMap({ stop }) },
        el('span', {}, nameOf(stop), el('span', { class: 'meta' }, `Stop ${stop.code}, ${Math.max(1, minutes(walk))} min on foot`)), onward())),
      alertRows(about(stop), openAlert),
      el('ol', { class: 'line-list' }, ...next.map((one) => el('li', {},
        this.#departure(stop, one, now),
        alertRows((told.shift() ?? []).filter(({ kind }) => kind !== 'stop'), openAlert)))),
    ]);
    this.#note(later ? 'Nothing leaves in the next hour. This comes later:'
      : live.length ? 'What you can still catch on foot'
        : this.#isWaiting() ? 'Getting the live delays…' : 'No live delays just now. These are the planned times.');
    fill($('near-list'), ...parts);
  }

  #departure(stop, one, now) {
    const where = shortHeading(one.heading);
    const wait = Math.floor((one.at - now) / 60);
    return el('button', { type: 'button', 'data-key': `${stop.id} ${one.line} ${where}`, onclick: () => this.#openMap({ stop, line: one.line, vehicle: one.vehicle }) },
      departurePill(one),
      el('div', {}, el('span', { class: 'ends' }, `To ${where}`), el('span', { class: 'meta' }, ...departureState(one))),
      el('span', { class: 'figure' }, wait < 1 ? 'now' : wait < 60 ? `${wait} min` : clock(one.at), el('small', {}, one.then ? `then ${clock(one.then)}` : 'the last one')));
  }

  /** What the list is about, or what it waits for. */
  #note(text) {
    if ($('near-note').textContent !== text) $('near-note').textContent = text; // or VoiceOver would read it again
  }

  /** Says why there is no list. */
  #say(title, text) {
    this.#note('');
    fill($('near-list'), el('div', { class: 'card static', role: 'status' }, el('strong', {}, title), el('p', {}, text)));
  }

  async #choose() {
    if (!this.#engine.timetable) return;
    const pick = (place) => {
      this.#chosen = place.here ? null : place;
      if (this.#chosen) this.#recent(place);
      fill($('near-list'));
      $('near-view').scrollTop = 0;
      this.#sheet.close(); // which makes the list anew
    };
    const first = [[HERE, 'where the phone is now'], ...withDetails(await this.#recent(), this.#planner)];
    this.#sheet.open('Near which stop?', placeList(this.#planner, first, pick));
  }
}

/** Why the app does not know where the phone is. */
function whyNot({ accuracy, refused }) {
  if (accuracy > ROUGH) return `The phone only knows within ${Math.ceil(accuracy / 1000)} km where it is. If it stays like that, allow the “Precise Location” in the iPhone’s settings.`;
  return refused ? 'The app may not know your position. Allow it in the iPhone’s settings.' : 'The phone does not know your position yet. The app keeps asking.';
}
