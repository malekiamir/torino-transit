// The app's data, all worked out on the phone: reads GTT's feeds, keeps the timetable current, and notes what it sees.

import { Board } from './board.js';
import { readPositions, readTrips } from './feed.js';
import { History } from './history.js';
import { Timetable } from './timetable.js';

const FEEDS = ['vehicle_position', 'trip_update'];
const TOO_MANY_UNKNOWN = 0.1; // share of trips missing from the timetable before looking for a new one
const TRY_AGAIN = 3600; // seconds between looks for a new timetable
const SAVED_TIMETABLE = 'timetable.json';

export class Engine {
  #files;
  #get;
  #convert;
  #board = null;
  #checked = 0; // when we last looked for a new timetable
  updating = false;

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
    const [positions, trips] = await Promise.all(
      FEEDS.map(async (feed) => new Uint8Array(await (await this.#get(`gtt/${feed}`)).arrayBuffer())),
    );
    const reports = readTrips(trips);
    const picture = await this.#take(readPositions(positions), reports);
    const unknown = reports.filter(({ trip }) => !this.timetable.has(trip)).length;
    if (unknown > reports.length * TOO_MANY_UNKNOWN) this.update(picture.at); // carries on in the background
    return picture;
  }

  figures() {
    return this.history.figures(this.timetable.routes);
  }

  /** Looks for a new timetable, at most once an hour. */
  async update(now) {
    if (this.updating || now - this.#checked < TRY_AGAIN) return;
    this.#checked = now;
    await this.#download().catch((error) => console.warn('no new timetable:', error)); // the old one knows most trips
  }

  /** Gets GTT's current timetable, unless it is the one we have. */
  async #download() {
    this.updating = true;
    try {
      const version = (await this.#get('gtt/timetable', { method: 'HEAD' })).headers.get('ETag');
      if (version === this.timetable?.version) return;
      const text = await this.#convert(version);
      this.#use(text);
      await this.#files.write(SAVED_TIMETABLE, text);
    } finally {
      this.updating = false;
    }
  }

  #use(text) {
    this.#board = new Board(new Timetable(JSON.parse(text)));
  }

  async #take(positions, reports) {
    const picture = this.#board.look(positions, reports);
    await this.history.add(picture);
    return picture;
  }

  /** Goes through the feeds that iOS let the closed app fetch now and then, kept as look-<time>-<feed>. */
  async catchUp() {
    const waiting = (await this.#files.list()).filter((name) => name.startsWith('look-')).sort();
    for (const time of new Set(waiting.map((name) => name.split('-')[1]))) {
      try {
        const [positions, trips] = await Promise.all(FEEDS.map((feed) => this.#files.bytes(`look-${time}-${feed}`)));
        await this.#take(readPositions(positions), readTrips(trips));
      } catch (error) {
        console.warn('skipped an earlier look:', error);
      }
    }
    await Promise.all(waiting.map((name) => this.#files.remove(name)));
  }
}
