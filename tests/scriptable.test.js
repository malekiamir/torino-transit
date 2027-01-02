import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makePage, makeScript } from '../make-scriptable.mjs';

const AsyncFunction = (async () => {}).constructor;
const SCRIPT = await makeScript('the page');
const BRIDGE = await readFile(join(import.meta.dirname, '../scriptable/bridge.js'), 'utf8');
Uint8Array.fromBase64 ??= (text) => new Uint8Array(Buffer.from(text, 'base64')); // the phone has it, Node 24 not yet

class Data {
  constructor(bytes) { this.bytes = Buffer.from(bytes); }
  static fromString = (text) => new Data(text);
  toBase64String() { return this.bytes.toString('base64'); }
}

// Here a second takes 10 ms, for the page as well as for the script.
const quick = (then, ms) => setTimeout(then, ms / 100);

/**
 * Runs the script in a pretend Scriptable until `page` is through. `page` plays the app's code on the web page, `gtt` says
 * what GTT answers, by the end of the address, and `files` is what the phone keeps.
 */
async function scriptable({ page = async () => {}, sizes = [], gtt = {}, files = new Map(), config = { runsInApp: true }, location, now, notifications = {} }) {
  const { query, tapped: current = null, others = [], allowed = true, address = 'scriptable:///run/Torino%20Transit' } = notifications;
  const seen = { files, asked: [], opened: [], said: [], loads: 0, calls: 0, atOnce: 0, late: 0, widget: null, completed: false };
  let window, view, close;
  class WebView {
    async loadHTML(html, address) {
      assert.equal(html, 'the page');
      assert.equal(new URL(address).protocol, 'https:');
      window = { fetch: async (address) => `network ${address}`, view: this };
      view = this;
      this.gone = this.asleep = false;
      const [width, height] = sizes[seen.loads] ?? [430, 932];
      new Function('window', 'setTimeout', 'requestAnimationFrame', 'innerWidth', 'innerHeight', BRIDGE)(
        window, quick, (then) => quick(then, 16), width, height);
      seen.atOnce = seen.late = 0;
      if (++seen.loads > 1) return void seen.again?.(window);
      seen.page = new Promise((resolve, reject) => setImmediate(() => page(window, seen).then(resolve, reject)));
    }
    evaluateJavaScript(code, useCallback) {
      assert.ok(!this.sliding, 'nothing may run in the page while it slides in: that can leave the screen white');
      seen.calls++;
      if (!useCallback) {
        seen.late = 1;
        return Promise.resolve(this.gone ? 'undefined' : new Function('scriptable', `return ${code}`)(window.scriptable));
      }
      assert.ok(++seen.atOnce <= 1 + seen.late, 'one evaluation at a time, apart from one that is late');
      const load = seen.loads;
      seen.waiting = true;
      return new Promise((resolve) => {
        const completion = (value) => this.gone || this.asleep || resolve(value);
        new Function('window', 'scriptable', 'completion', code)(window, window.scriptable, completion);
      }).finally(() => {
        seen.waiting = false;
        if (load === seen.loads) seen.atOnce--;
      });
    }
    present(full) {
      assert.equal(full, true);
      this.sliding = true;
      quick(() => (this.sliding = false), 1200);
      return new Promise((resolve) => (close = resolve)).then(() => (this.sliding = false));
    }
  }
  class Alert {
    addAction() {}
    async present() { seen.said.push(`${this.title} ${this.message}`); }
  }
  class Request {
    constructor(url) { this.url = url; }
    async load() {
      const name = this.url.split('/').pop();
      seen.asked.push(this.headers.Range ? `${name} ${this.headers.Range}` : name);
      const { status = 200, body = '', headers = {}, wait } = await gtt[name]();
      if (wait) await wait;
      this.response = { statusCode: this.headers.Range ? 206 : status, headers };
      return new Data(body);
    }
  }
  const known = (path) => { if (!files.has(path)) throw new Error(`no file ${path}`); return files.get(path); };
  const disk = {
    libraryDirectory: () => 'library', joinPath: (a, b) => (a === 'library' ? 'folder' : b),
    fileExists: (path) => path === 'folder' || files.has(path), listContents: () => [...files.keys()],
    read: (path) => new Data(known(path)), readString: (path) => String(known(path)),
    write: (path, data) => files.set(path, data.bytes), writeString: (path, text) => files.set(path, text),
    remove: (path) => (known(path), files.delete(path)),
  };
  class ListWidget {
    lines = [];
    addText(text) { this.lines.push(text); return {}; }
    addSpacer() {}
  }
  const phone = { pending: [...others], shown: [], current }; // what iOS has of the notifications of all scripts
  seen.phone = phone;
  class Notification {
    setTriggerDate(date) { this.date = date; }
    async schedule() {
      if (allowed === 'no') throw new Error('Notifications are not allowed for this application');
      if (allowed === 'no, but silent') return;
      phone.pending = phone.pending.filter((one) => one.identifier !== this.identifier);
      (this.date ? phone.pending : phone.shown).push(this);
    }
    static allPending = async () => phone.pending;
    static removePending = (names) => (phone.pending = phone.pending.filter((one) => !names.includes(one.identifier)));
    static removeDelivered = (names) => (phone.shown = phone.shown.filter((one) => !names.includes(one.identifier)));
    static current = () => phone.current;
    static resetCurrent = () => (phone.current = null);
  }
  const Color = class { static dynamic = () => new Color(); };
  const Font = new Proxy({}, { get: () => () => ({}) });
  const globals = {
    Timer: { schedule: (ms, _, then) => ({ timer: quick(then, ms), invalidate() { clearTimeout(this.timer); } }) },
    Data, WebView, Alert, Request, ListWidget, Color, Font, FileManager: { local: () => disk },
    Location: { current: async () => location() }, Safari: { open: (url) => seen.opened.push(url) },
    URLScheme: { forRunningScript: () => address }, config, args: { queryParameters: query ?? {} }, Notification,
    Script: { setWidget: (widget) => (seen.widget = widget), complete: () => (seen.completed = true) },
    Date: now ? class extends Date { constructor(...what) { super(...(what.length ? what : [now])); } static now = () => now.getTime(); } : Date,
    console: { warn: (text) => (seen.warnings ??= []).push(text), error: (text) => (seen.warnings ??= []).push(text) },
  };
  const script = new AsyncFunction(...Object.keys(globals), SCRIPT)(...Object.values(globals));
  await Promise.race([script, new Promise((resolve) => setImmediate(resolve))]);
  try {
    if (seen.page) await Promise.race([seen.page, script]);
  } finally {
    close?.(); // also if the page found something wrong, because otherwise the script would go on forever
  }
  await script;
  await new Promise((resolve) => setImmediate(resolve));
  if (view && !view.gone) assert.ok(!seen.waiting, 'nothing waits for the page any more once it is closed');
  return seen;
}

const json = (value) => ({ body: JSON.stringify(value) });

test('the page keeps files on the phone, and only there', async () => {
  const { files, completed } = await scriptable({
    files: new Map([['seen-1.json', '{"looks": 1}']]),
    page: async ({ fetch }) => {
      assert.deepEqual(await (await fetch('saved/')).json(), ['seen-1.json']);
      assert.deepEqual(await (await fetch('saved/seen-1.json')).json(), { looks: 1 });
      assert.ok((await fetch('saved/seen-2.json', { method: 'PUT', body: 'Città "42"\n' })).ok);
      assert.equal(await (await fetch('saved/seen-2.json')).text(), 'Città "42"\n');
      assert.ok((await fetch('saved/seen-1.json', { method: 'DELETE' })).ok);
      assert.equal((await fetch('saved/seen-1.json')).status, 404);
      assert.equal((await fetch('saved/..', { method: 'DELETE' })).status, 400);
      assert.equal((await fetch('timetable.json')).status, 404); // built into the iPhone app only
      assert.equal(await fetch('https://tiles.example/style'), 'network https://tiles.example/style');
    },
  });
  assert.deepEqual([...files.keys()], ['seen-2.json']);
  assert.ok(completed);
});

test("passes GTT's feeds through unharmed, also big ones, and tells the timetable's version without fetching it", async () => {
  const big = Buffer.alloc(4_000_001, (n) => n); // more than two pieces
  big.forEach((_, n) => (big[n] = (n * 31) % 256));
  const { asked } = await scriptable({
    gtt: {
      'vehicle_position.aspx': async () => ({ body: Uint8Array.of(0, 255, 10, 128) }),
      'alerts.aspx': async () => ({ body: 'sospesa' }),
      'gtt_gtfs.zip': async () => ({ body: big, headers: { Etag: '"v7"' } }), // iOS writes ETag like this
    },
    page: async ({ fetch }) => {
      assert.deepEqual([...new Uint8Array(await (await fetch('gtt/vehicle_position')).arrayBuffer())], [0, 255, 10, 128]);
      assert.equal(await (await fetch('gtt/alerts')).text(), 'sospesa');
      assert.equal((await fetch('gtt/timetable', { method: 'HEAD' })).headers.get('ETag'), '"v7"');
      assert.ok(big.equals(Buffer.from(await (await fetch('gtt/timetable')).arrayBuffer())));
    },
  });
  assert.deepEqual(asked, ['vehicle_position.aspx', 'alerts.aspx', 'gtt_gtfs.zip bytes=0-0', 'gtt_gtfs.zip']);
});

test('many small files travel together, because every call into the page takes a moment', async () => {
  const many = new Map(Array.from({ length: 200 }, (_, n) => [`look-${n}`, `content ${n}`]));
  const { calls } = await scriptable({
    files: many,
    page: async ({ fetch }) => {
      const texts = await Promise.all([...many.keys()].map(async (name) => (await fetch(`saved/${name}`)).text()));
      assert.deepEqual(texts, [...many.values()]);
    },
  });
  assert.ok(calls < 20, `${calls} calls`);
});

test('a slow answer holds up nothing else, and giving up on it is possible', async () => {
  let release;
  const wait = new Promise((resolve) => (release = resolve));
  await scriptable({
    gtt: { 'trip_update.aspx': async () => ({ wait, body: 'late' }) },
    page: async ({ fetch }) => {
      const slow = fetch('gtt/trip_update');
      await assert.rejects(fetch('gtt/trip_update', { signal: AbortSignal.timeout(5) }), { name: 'TimeoutError' });
      assert.ok((await fetch('saved/')).ok);
      release();
      assert.equal(await (await slow).text(), 'late');
    },
  });
});

test('no connection, or an error at GTT, is a failed answer and not the end', async () => {
  await scriptable({
    gtt: {
      'trip_update.aspx': async () => { throw new Error('offline'); },
      'vehicle_position.aspx': async () => ({ status: 503 }),
    },
    page: async ({ fetch }) => {
      const replies = await Promise.all([fetch('gtt/trip_update'), fetch('gtt/vehicle_position'), fetch('saved/')]);
      assert.deepEqual(replies.map((reply) => reply.status), [502, 502, 200]);
    },
  });
});

test('gives the position while it is wanted, and says when it is not allowed', async () => {
  let asked = 0;
  await scriptable({
    location: () => (asked++, { latitude: 45.07, longitude: 7.68, horizontalAccuracy: 12, altitude: 240 }),
    page: async (window) => {
      const found = new Promise((resolve) => (window.locationFound = (...place) => resolve(place)));
      window.scriptable.location.postMessage(true);
      assert.deepEqual(await found, [45.07, 7.68, 12]);
      window.scriptable.location.postMessage(false);
    },
  });
  assert.equal(asked, 1);
  for (const [message, denied] of [['The operation could not be completed. (kCLErrorDomain error 1.)', true], ['Timed out', false]]) {
    await scriptable({
      location: () => { throw new Error(message); },
      page: async (window) => {
        const failed = new Promise((resolve) => (window.locationFailed = resolve));
        window.scriptable.location.postMessage(true);
        assert.equal(await failed, denied);
        window.scriptable.location.postMessage(false);
      },
    });
  }
});

const OTHER = { identifier: 'of-another-script' };
const message = (at, title = 'Leave by 08:33') => ({ method: 'PUT', body: JSON.stringify({ title, body: '10 to Centro', at }) });

test('hands notifications to iOS, replaces and takes back its own, and leaves those of other scripts alone', async () => {
  const soon = Math.round(Date.now() / 1000) + 600;
  await scriptable({
    notifications: { others: [OTHER] },
    page: async ({ fetch }, { phone }) => {
      assert.ok((await fetch('notification/a1', message(soon))).ok);
      assert.ok((await fetch('notification/b2', message(soon))).ok);
      assert.ok((await fetch('notification/a1', message(soon + 60, 'Leave by 08:34'))).ok);
      const [, b, a] = phone.pending;
      assert.deepEqual([phone.pending.length, a.title, a.body, a.date.getTime() / 1000, a.sound], [3, 'Leave by 08:34', '10 to Centro', soon + 60, 'default']);
      assert.deepEqual([a, b].map((one) => one.openURL), ['scriptable:///run/Torino%20Transit?notification=a1', 'scriptable:///run/Torino%20Transit?notification=b2']);
      assert.ok((await fetch('notification/late', message(soon - 3600))).ok); // that moment has passed, so it comes at once
      assert.deepEqual(phone.shown.map((one) => one.title), ['Leave by 08:33']);
      for (const name of ['a1', 'b2', 'late', 'unknown']) assert.ok((await fetch(`notification/${name}`, { method: 'DELETE' })).ok);
      assert.deepEqual([phone.pending, phone.shown], [[OTHER], []]);
    },
  });
  await scriptable({
    notifications: { address: 'scriptable:///run?scriptName=Torino%20Transit' }, // as older versions of Scriptable write it
    page: async ({ fetch }, { phone }) => {
      await fetch('notification/a1', message(soon));
      assert.equal(phone.pending[0].openURL, 'scriptable:///run?scriptName=Torino%20Transit&notification=a1');
    },
  });
});

test('says so when iOS does not take a notification, whether or not Scriptable does', async () => {
  for (const allowed of ['no', 'no, but silent']) {
    await scriptable({
      notifications: { allowed },
      page: async ({ fetch }) => assert.equal((await fetch('notification/a1', message(Date.now() / 1000 + 600))).status, 403),
    });
  }
});

test('tells once which notification was tapped, if it is one of its own', async () => {
  const ask = async (notifications) => {
    const told = [];
    const { phone } = await scriptable({ notifications, page: async ({ fetch }) => { for (let n = 0; n < 2; n++) told.push(await (await fetch('notification/tapped')).json()); } });
    return [...told, phone.current];
  };
  const own = { identifier: 'torino-transit-a1' };
  assert.deepEqual(await ask({ query: { notification: 'a1' }, tapped: own }), ['a1', null, null]); // the tap has started the script
  assert.deepEqual(await ask({ tapped: own }), ['a1', null, null]); // it has brought back a script that was still running
  assert.deepEqual(await ask({ tapped: OTHER }), [null, null, OTHER]);
  assert.deepEqual(await ask({}), [null, null, null]);
});

test('links open in Safari instead of replacing the app', async () => {
  const { opened } = await scriptable({
    page: async ({ view }) => {
      assert.equal(view.shouldAllowRequest({ url: 'https://torino-transit.invalid/' }), true);
      assert.equal(view.shouldAllowRequest({ url: 'about:blank' }), true);
      assert.equal(view.shouldAllowRequest({ url: 'https://www.gtt.to.it/' }), false);
    },
  });
  assert.deepEqual(opened, ['https://www.gtt.to.it/']);
});

test('a page that cannot be seen is loaded once more, and if that does not help, the script says so', async () => {
  const works = ({ fetch }, resolve, reject) => fetch('saved/').then((reply) => (assert.ok(reply.ok), resolve())).catch(reject);
  for (const [sizes, message] of [[[[0, 0]], undefined], [[[0, 0], [430, 0]], /Is the page empty\? .*\(430 x 0\)/]]) {
    const { loads, said } = await scriptable({
      sizes,
      page: (_, seen) => new Promise((resolve, reject) => (seen.again = (page) => works(page, resolve, reject))),
    });
    assert.deepEqual([loads, said.length], [2, message ? 1 : 0]);
    if (message) assert.match(said[0], message);
  }
});

test('loads the page again when iOS has ended it, and explains itself when that happens at once again', async () => {
  const end = async ({ fetch, view }) => (await fetch('saved/'), (view.gone = true));
  const { loads, said } = await scriptable({
    page: (page, seen) => new Promise((resolve, reject) => {
      seen.again = ({ fetch }) => fetch('saved/').then((reply) => (assert.ok(reply.ok), resolve())).catch(reject);
      end(page);
    }),
  });
  assert.deepEqual([loads, said], [2, []]);

  const stopped = await scriptable({
    page: (page, seen) => new Promise((resolve) => {
      seen.said.push = resolve;
      seen.again = end;
      end(page);
    }).then((text) => assert.match(text, /had to stop/)),
  });
  assert.deepEqual([stopped.loads, stopped.completed], [2, true]); // every try may cost a download of 29 MB
});

test('a page that works may be ended any number of times', async () => {
  const { loads } = await scriptable({
    gtt: feeds,
    page: (page, seen) => new Promise((resolve, reject) => {
      seen.said.push = () => reject(new Error('gave up'));
      seen.again = async ({ fetch, view }) => {
        await fetch('gtt/vehicle_position');
        if (seen.loads === 5) resolve();
        view.gone = true;
      };
      seen.again(page);
    }),
  });
  assert.equal(loads, 5);
});

test('gives up on a page that is there but refuses to listen, instead of asking forever', async () => {
  const refuse = ({ scriptable: line }) => (line.next = () => { throw new Error('no'); });
  const { loads } = await scriptable({
    page: (page, seen) => new Promise((resolve) => {
      seen.said.push = resolve;
      seen.again = refuse;
      refuse(page);
    }),
  });
  assert.equal(loads, 2);
});

test('a page that only slept along with the phone carries on where it was', async () => {
  const { loads } = await scriptable({
    page: async ({ view, fetch }) => {
      assert.ok((await fetch('saved/')).ok);
      view.asleep = true;
      await new Promise((resolve) => setTimeout(resolve, 170)); // longer than the script waits for an answer
      view.asleep = false;
      assert.ok((await fetch('saved/')).ok);
    },
  });
  assert.equal(loads, 1);
});

const feeds = { 'vehicle_position.aspx': async () => ({ body: 'positions' }), 'trip_update.aspx': async () => ({ body: 'trips' }) };
const names = (files) => [...files.keys()].map((name) => name.replace(/\d{10}/, 'time'));

test('the widget looks at the city, keeps what it saw for the app, and shows the share on time', async () => {
  const kept = new Map([['widget.json', '{"onTime":0.7512,"days":3}']]);
  const { files, widget, completed } = await scriptable({ gtt: feeds, files: kept, config: { runsInWidget: true } });
  assert.deepEqual(names(files).slice(1), ['look-time-vehicle_position', 'look-time-trip_update']);
  assert.deepEqual(widget.lines.slice(1, 3), ['75%', 'on time, over 3 days']);
  assert.match(widget.lines[3], /^Looked at \d\d:\d\d$/);
  assert.ok(widget.url && widget.refreshAfterDate > new Date() && completed);
});

test('the widget does not wait for a slow GTT longer than iOS lets it', async () => {
  const never = { ...feeds, 'trip_update.aspx': () => new Promise(() => {}) };
  const { files, widget, completed } = await scriptable({ gtt: never, config: { runsInWidget: true } });
  assert.deepEqual([files.size, completed], [0, true]);
  assert.match(widget.lines.at(-1), /^No connection at/);
});

test('the widget saves its looks for the hours in which something runs', async () => {
  const next = async (hour, minute) => {
    const { widget } = await scriptable({ gtt: feeds, config: { runsInWidget: true }, now: new Date(2027, 0, 12, hour, minute) });
    return `${widget.refreshAfterDate.getHours()}:${String(widget.refreshAfterDate.getMinutes()).padStart(2, '0')}`;
  };
  assert.deepEqual(await Promise.all([[0, 30], [0, 50], [3, 0], [4, 20], [23, 50]].map((time) => next(...time))), ['0:45', '4:30', '4:30', '4:35', '0:05']);
});

test('started by Siri or a shortcut it only takes a look, because nothing can be shown', async () => {
  const { files, loads, widget, completed } = await scriptable({ gtt: feeds, config: { runsWithSiri: true } });
  assert.deepEqual([names(files), loads, widget, completed], [['look-time-vehicle_position', 'look-time-trip_update'], 0, null, true]);
});

test('a widget without a connection leaves nothing half done, and shows itself all the same', async () => {
  const gtt = { ...feeds, 'trip_update.aspx': async () => { throw new Error('offline'); } };
  const { files, widget } = await scriptable({ gtt, config: { runsInWidget: true } });
  assert.equal(files.size, 0);
  assert.equal(widget.lines[1], 'Tap to open the app');
  assert.match(widget.lines[2], /^No connection at/);
});

test('looks nobody goes through do not pile up: the oldest make way', async () => {
  const old = Array.from({ length: 300 }, (_, n) => `look-${1_700_000_000 + n}`).flatMap((look) => [`${look}-vehicle_position`, `${look}-trip_update`]);
  const { files } = await scriptable({ gtt: feeds, files: new Map(old.map((name) => [name, ''])), config: { runsInWidget: true } });
  assert.equal(files.size, 600);
  assert.ok(!files.has('look-1700000000-trip_update') && files.has('look-1700000001-vehicle_position'));
});

test('the finished script is whole: every part of it can be read as code', async () => {
  const page = await makePage();
  new AsyncFunction(await makeScript(page));
  const unpacked = new Function(`return ${(await makeScript(page)).match(/^const PAGE = (`[\s\S]*?[^\\]`);$/m)[1]}`)();
  assert.equal(unpacked, page);
  const parts = [...page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(parts.length, 2);
  for (const [, code] of parts) new Function(code);
  const withoutLinks = page.replace(/<a href="https:[^>]+>/g, ''); // those open in Safari, and only when someone taps them
  assert.deepEqual([...new Set(withoutLinks.match(/https:\/\/(?!www\.gtt)[\w.-]+/g))].sort(), ['https://tiles.openfreemap.org', 'https://unpkg.com']);
});
