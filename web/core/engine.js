// The app's data, all worked out on the phone: reads GTT's feeds, keeps the timetable current, and notes what it sees.

import { Alerts } from './alerts.js';
import { Board } from './board.js';
import { dayNumber, dayOf, serviceDay } from './clock.js';
import { readAlerts, readPositions, readTrips } from './feed.js';
import { History } from './history.js';
import { Timetable } from './timetable.js';

const FEEDS = ['vehicle_position', 'trip_update'];
const TOO_MANY_UNKNOWN = 0.01; // share of trips missing from the timetable before looking for a new one
const WEEK = 7; // days; an older timetable may be outdated, because GTT corrects the calendar, and the metro, which is never seen live
const TRY_AGAIN = 3600; // seconds between looks for a new timetable
const SOONER = 600; // the same after a download that broke off. Doubles each time, because it may always take 30 MB for nothing
const HEAR_EVERY = 600; // seconds between questions for the alerts. They seldom change, and GTT always sends all of them, about 150 KB
const HEAR_AGAIN = 60; // the same after one that failed
const SAVED_TIMETABLE = 'timetable.json';
const AT_ONCE = 20; // earlier looks to read together, because every trip to the phone's files takes a moment

export class Engine {
  #files;
  #get;
  #convert;
  #board = null;
  #checked = 0; // when we last looked for a new timetable
  #pause = SOONER;
  #latest = 0; // when we last had GTT's latest one for sure
  #held = null; // what #latest was when earlier looks turned out to need a newer one
  #isAsking = false; // whether there is a new timetable
  #hearAt = 0; // when to ask for the alerts again
  updating = false; // while it comes, which takes a while
  alerts = null; // what GTT says about its lines and stops, once it has said so

  /**
   * `get(address, options)` fetches something, `files` keeps things on the phone, and `convert(version)` downloads
   * GTT's timetable and gives its stored form as text.
   */
  constructor({ get, files, convert }) {
    this.#get = get;
    this.#files = files;
    this.#convert = convert;
    this.history = new History(files);
  }

  get timetable() {
    return this.#board?.timetable;
  }

  /** Opens the timetable and the record of what this phone has seen. */
  async start() {
    const builtIn = async () => (await this.#get('timetable.json')).text();
    for (const read of [() => this.#files.read(SAVED_TIMETABLE), builtIn]) {
      try {
        if (!this.timetable) this.#use(await read());
      } catch {} // not there, or damaged
    }
    if (!this.timetable) await this.#download();
    await this.history.load();
  }

  /** Looks at the city once: { at, vehicles, bunches }. */
  async look() {
    const [positions, trips] = await Promise.all(FEEDS.map((feed) => this.#fetch(feed)));
    const reports = readTrips(trips);
    const picture = this.#board.look(readPositions(positions), reports);
    await this.#note(picture);
    if (this.#isOld(picture.at) || this.#misses(reports)) this.update(picture.at); // carries on in the background
    return picture;
  }

  /** Only asks where the vehicles of the last look are by now, which is quick. Nothing of it goes into the record. */
  async follow(options) {
    return this.#board.follow(readPositions(await this.#fetch(FEEDS[0], options)));
  }

  /**
   * Asks for GTT's alerts, if it is time to, and tells whether they have come. Nothing else needs them, so nobody has to wait for
   * this, and it never fails.
   */
  async hear(now = Date.now() / 1000) {
    if (!this.timetable || now < this.#hearAt) return false;
    this.#hearAt = now + HEAR_AGAIN;
    try {
      this.alerts = new Alerts(readAlerts(await this.#fetch('alerts')), this.timetable, this.alerts);
      this.#hearAt = now + HEAR_EVERY;
      return true;
    } catch (error) {
      console.warn('no alerts:', error);
      return false;
    }
  }

  async #fetch(feed, options) {
    return new Uint8Array(await (await this.#get(`gtt/${feed}`, options)).arrayBuffer());
  }

  /** Whether the timetable is from more than a week ago, or ends in less than one. */
  #isOld(now) {
    const today = dayNumber(serviceDay(now));
    return today - this.timetable.from > WEEK || !this.timetable.covers(dayOf(today + WEEK)); // it starts the day before GTT made it
  }

  /** Whether the timetable lacks too many of these trips. */
  #misses(reports) {
    return reports.filter(({ trip }) => !this.timetable.has(trip)).length > reports.length * TOO_MANY_UNKNOWN;
  }

  figures() {
    return this.history.figures(this.timetable.routes);
  }

  /** Looks for a new timetable, at most once an hour. */
  async update(now) {
    if (this.#isAsking || now - this.#checked < TRY_AGAIN) return;
    await this.#download(now).catch((error) => { // the old one knows most trips
      console.warn('no new timetable:', error);
      if (this.#checked !== now) return; // there was no connection at all, so the next look tries again
      this.#checked -= TRY_AGAIN - this.#pause;
      this.#pause = Math.min(TRY_AGAIN, 2 * this.#pause);
    });
  }

  /** Gets GTT's current timetable, unless it is the one we have. */
  async #download(now = Date.now() / 1000) {
    this.#isAsking = true;
    try {
      const version = (await this.#get('gtt/timetable', { method: 'HEAD' })).headers.get('ETag');
      this.#checked = now; // not before, or a moment without a connection would cost an hour
      if (version !== this.timetable?.version) {
        this.updating = true;
        const text = await this.#convert(version);
        this.#use(text);
        await this.#files.write(SAVED_TIMETABLE, text);
      }
      this.#latest = Date.now() / 1000;
    } finally {
      this.#isAsking = this.updating = false;
    }
  }

  #use(text) {
    this.#board = new Board(new Timetable(JSON.parse(text)));
  }

  /** Adds a look to the record. The map does not need that, so it carries on if the phone cannot save. */
  async #note(picture) {
    try {
      await this.history.add(picture);
      await this.history.save();
    } catch (error) {
      console.warn('this look was not saved:', error);
    }
  }

  /**
   * Goes through the feeds that iOS let the closed app fetch now and then, kept as look-<time>-<feed>. From the first one whose
   * trips the timetable does not know, they wait for GTT's new one. That will not know the trips before any more, so those
   * looks do not wait.
   */
  async catchUp() {
    if (this.#held === this.#latest) return;
    const waiting = (await this.#files.list()).filter((name) => name.startsWith('look-')).sort();
    const times = [...new Set(waiting.map(timeOf))];
    try {
      for (let n = 0; n < times.length; n += AT_ONCE) {
        const some = times.slice(n, n + AT_ONCE);
        const looks = await Promise.all(some.map((time) => this.#earlier(time)));
        const strange = looks.findIndex((look) => look?.positions.at > this.#latest && this.#misses(look.reports));
        if (strange >= 0) some.length = looks.length = strange;
        for (const look of looks) {
          const picture = look && this.#pictureOf(look);
          if (picture) await this.history.add(picture);
        }
        await this.history.save();
        await Promise.all(waiting.filter((name) => some.includes(timeOf(name))).map((name) => this.#files.remove(name)));
        if (strange < 0) continue;
        this.#held = this.#latest;
        this.update(Date.now() / 1000); // carries on in the background
        return;
      }
    } catch (error) {
      console.warn('kept the earlier looks for next time:', error);
    }
  }

  /** The feeds of an earlier look: { positions, reports }, or null if they are damaged. */
  async #earlier(time) {
    try {
      const [positions, trips] = await Promise.all(FEEDS.map((feed) => this.#files.bytes(`look-${time}-${feed}`)));
      return { positions: readPositions(positions), reports: readTrips(trips) };
    } catch (error) {
      console.warn('skipped an earlier look:', error);
      return null;
    }
  }

  /** What an earlier look shows, or null if it makes no sense. */
  #pictureOf({ positions, reports }) {
    try {
      return this.#board.look(positions, reports);
    } catch (error) {
      console.warn('skipped a strange look:', error);
      return null;
    }
  }
}

const timeOf = (name) => name.split('-')[1];
