import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayStart } from '../web/core/clock.js';
import { canTell, choices, enter, follow, isAbout, withLead, workOut } from '../web/core/leave.js';
import { clock } from '../web/format.js';
import { messageOf, Notifications } from '../web/leave.js';
import { memory } from './helpers.js';

const DAY = '2027-01-14'; // a Thursday
const at = (hours, minutes, seconds = 0) => dayStart(DAY) + hours * 3600 + minutes * 60 + seconds;
const EVENING = at(-2, 0); // at ten on Wednesday
const seconds = (hours, minutes) => hours * 3600 + minutes * 60;

/** Line 10 from Politecnico, planned at 8:45: be there at 8:40, and it takes seven minutes to walk there, so leave at 8:33. */
const way = ({ be = seconds(8, 40), walk = 420, leaves = seconds(8, 45), delay = null, inTime = 0.95, on = 670, mode = 'tram' } = {}) => ({
  be, setOut: be - walk, walks: [walk, 30], inTime,
  legs: [{ route: '10U', direction: 0, line: '10', mode, basis: 'seen', on: { code: on, name: 'Politecnico', lat: 45.0624, lon: 7.6626 }, off: { code: 28, name: 'XVIII Dicembre' },
    trips: [{ id: 'T', heading: 'Centro, Piazza Statuto', leaves, odds: 1, delay }] }],
});
const BY = { id: 'a', day: DAY, by: seconds(9, 0), goal: 'XVIII Dicembre' };
const NOW = { id: 'b', day: DAY, by: undefined, goal: 'XVIII Dicembre' };
const entry = (more = {}, { trip = BY, ahead = 5, now = EVENING } = {}) => enter(way(more), trip, ahead, now);
const later = (minutes) => way({ be: seconds(8, 40 + minutes), leaves: seconds(8, 45), delay: 60 * minutes });

// --- when it comes ---

test('it comes so many minutes before one has to leave, or at that moment if there is less time', () => {
  assert.deepEqual([entry().leave, entry().at, entry().ahead], [seconds(8, 33), at(8, 28), 5]);
  const close = entry({}, { now: at(8, 28) });
  assert.deepEqual([close.at, close.ahead], [at(8, 33), 0]);
  assert.equal(entry({}, { now: at(8, 27, 59) }).at, at(8, 28));
});

test('by when one has to leave is cut to the minute, and a walk too short for the screen does not count', () => {
  assert.equal(entry({ walk: 425 }).leave, seconds(8, 32)); // 8:32:55
  assert.equal(entry({ walk: 90 }).leave, seconds(8, 38));
  assert.equal(entry({ walk: 89 }).leave, seconds(8, 40));
});

test('nobody needs to be told with less than two minutes left', () => {
  assert.deepEqual([at(8, 31), at(8, 31, 1), at(8, 33), EVENING].map((now) => canTell(way(), DAY, now)), [true, false, false, true]);
});

test('one can choose how long before, as long as that moment is ahead', () => {
  const possible = (now) => choices(entry(), now);
  assert.deepEqual([EVENING, at(8, 10), at(8, 23), at(8, 32)].map(possible), [[0, 5, 10, 15, 20, 30], [0, 5, 10, 15, 20], [0, 5], [0]]);
  assert.deepEqual([withLead(entry(), 20, EVENING).at, withLead(entry(), 20, at(8, 20)).at, withLead(entry(), 20, at(8, 34)).at], [at(8, 13), at(8, 33), at(8, 34)]);
  assert.equal(withLead({ ...entry(), told: seconds(8, 33) }, 0, at(8, 30)).told, null); // whoever asks is told once more
});

// --- what becomes of it ---

test('until it has come, it moves along with the time to leave', () => {
  const moved = follow(entry(), later(4), at(8, 0));
  assert.deepEqual([moved.leave, moved.at, moved.told, moved.delay, moved.checked], [seconds(8, 37), at(8, 32), null, 240, at(8, 0)]);
  assert.equal(follow(moved, later(-3), at(8, 10)).at, at(8, 25));
});

test('it comes at once when it should have come already', () => {
  const late = follow(entry(), later(-4), at(8, 26)); // leave by 8:29, so 8:24 would have been right
  assert.deepEqual([late.at, late.told], [at(8, 26), null]);
  const next = follow(late, later(-4), at(8, 26, 20));
  assert.deepEqual([next.at, next.told], [at(8, 26), seconds(8, 29)]); // and not again at the next look
});

test('once it has come, it comes again only if there are three minutes more', () => {
  const told = follow(entry(), way(), at(8, 28));
  assert.deepEqual([told.told, told.at], [seconds(8, 33), at(8, 28)]);
  const [two, three] = [follow(told, later(2), at(8, 29)), follow(told, later(3), at(8, 29))];
  assert.deepEqual([two.at, two.told, two.leave], [at(8, 28), seconds(8, 33), seconds(8, 35)]);
  assert.deepEqual([three.at, three.told], [at(8, 31), null]);
  assert.equal(follow(two, later(3), at(8, 30)).at, at(8, 31)); // three more than it said, not than the look before
  assert.equal(follow(told, later(3), at(8, 31)).at, at(8, 28)); // whoever looks at 8:31 knows
  assert.equal(follow(told, later(-5), at(8, 29)).at, at(8, 28));
});

test('it is over when the vehicle has left, and until somebody has been told, a way may come back', () => {
  const lost = follow(entry(), null, at(8, 0));
  assert.deepEqual([lost.isLost, lost.at], [true, at(8, 28)]);
  assert.deepEqual([follow(lost, way(), at(8, 1)).isLost, follow(lost, null, at(8, 29))], [false, null]);
  assert.equal(follow(follow(entry(), way(), at(8, 30)), null, at(8, 46)), null);
});

test('whoever leaves now counts on the vehicle they have seen', () => {
  const [now, by] = [NOW, BY].map((trip) => follow(entry({}, { trip, now: at(8, 0) }), way({ leaves: seconds(8, 52) }), at(8, 10)));
  assert.deepEqual([now.leaves, by.leaves], [seconds(8, 45), seconds(8, 52)]);
});

test('once somebody has been told, a later vehicle does not take the place of the one that has left', () => {
  const asked = [];
  const planner = { again: ({ by }) => (asked.push(by), by === undefined ? null : way({ leaves: seconds(8, 52) })) }; // the 8:45 has left
  assert.equal(workOut(entry(), planner, { now: at(8, 47), live: [] }), null);
  assert.ok(workOut(entry(), planner, { now: at(8, 20), live: [] }));
  assert.deepEqual(asked, [undefined, BY.by]);
});

test('knows the way it is about, also from some steps away, but not that of another day, time or stop', () => {
  const one = entry();
  const isMine = (more, trip = BY) => isAbout(one, way(more), trip);
  assert.deepEqual([isMine(), isMine({ walk: 340 }), isMine({ leaves: seconds(8, 37) })], [true, true, true]);
  assert.deepEqual([isMine({ walk: 320 }), isMine({ on: 671 }), isMine({}, { ...BY, day: '2027-01-15' }), isMine({}, { ...BY, by: seconds(13, 0) }), isMine({}, NOW)], Array(5).fill(false));
  const told = follow(one, way(), at(8, 30));
  assert.deepEqual([isAbout(told, way(), BY), isAbout(told, way({ leaves: seconds(8, 52) }), BY)], [true, false]);
  const now = entry({}, { trip: NOW });
  assert.deepEqual([isAbout(now, way(), NOW), isAbout(now, way({ leaves: seconds(8, 52) }), NOW)], [true, false]);
});

// --- what it says ---

test('says by when to leave, where to go, and what that rests on', () => {
  const say = (one) => { const { title, body } = messageOf(one); return [title, ...body.split('\n')]; };
  assert.deepEqual(say(entry()), ['Leave by 08:33', '10 to Centro from Politecnico, stop 670. Be there by 08:40.', 'Last checked on Wednesday at 22:00. Tap to check again.']);
  assert.equal(say(entry({}, { now: at(8, 2) }))[2], 'Last checked at 08:02. Tap to check again.');
  assert.equal(say(follow(entry(), later(4), at(8, 20)))[2], '4 min late at 08:20. Tap to check again.');
  assert.equal(say(follow(entry(), way({ delay: 20 }), at(8, 20)))[2], 'On time at 08:20. Tap to check again.');
  assert.equal(say(entry({ inTime: 0.6 }))[2], 'You may not be in time for 09:00. Tap to check again.');
  assert.deepEqual(say(entry({ walk: 30 })).slice(0, 2), ['Be at Politecnico by 08:40', '10 to Centro, stop 670.']);
  assert.equal(say(entry({ mode: 'metro' }))[1], '10 to Centro from Politecnico. Be there by 08:40.');
  assert.deepEqual([entry({}, { ahead: 0 }), entry({ walk: 30 }, { ahead: 0 }), follow(entry(), later(-7), at(8, 27))].map((one) => say(one)[0]), ['Leave now', 'Be at Politecnico now', 'Leave now']);
  assert.deepEqual(say(follow(entry(), null, at(8, 0))), ['Look for another way', '10 from Politecnico, stop 670 no longer works out as planned.']);
});

// --- keeping and sending it ---

/** The app's side of notifications with a made-up phone. `phone.way` is how every trip is worked out. */
function phone(t, { files = memory(), now = EVENING } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: now * 1000 });
  const made = { files, way: way(), isWaiting: false, isAllowed: true, asked: [], changes: 0 };
  t.mock.method(globalThis, 'fetch', async (address, { method = 'GET', body } = {}) => {
    made.asked.push([method, address.split('/')[1], body && JSON.parse(body)]);
    return new Response(address.endsWith('tapped') ? '"a"' : null, { status: made.isAllowed ? 200 : 403 });
  });
  made.start = () => new Notifications({
    engine: { timetable: {} }, planner: { prepare: async () => {}, again: () => made.way }, files, sheet: { close: () => {} }, live: () => [],
    isWaiting: () => made.isWaiting, onChange: () => made.changes++,
  });
  made.kept = () => JSON.parse(files.kept.get('leave.json') ?? '{"list":[]}').list;
  made.sent = () => made.asked.splice(0).map(([method, , message]) => (message ? `${clock(message.at)} ${message.title}` : method));
  made.go = (when) => t.mock.timers.setTime(when * 1000);
  return made;
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('sets a notification, keeps the trip without the place where somebody was, and follows it', async (t) => {
  const made = phone(t);
  const app = made.start();
  await app.set(way(), { day: DAY, by: BY.by, goal: 'XVIII Dicembre' });
  await settled();
  assert.deepEqual(made.sent(), ['08:28 Leave by 08:33']);
  assert.doesNotMatch(JSON.stringify(made.kept()), /lat|lon|45\.|7\.6/);
  await app.update();
  await settled();
  assert.deepEqual(made.sent(), []); // nothing has changed
  made.go(at(8, 0));
  made.way = later(4);
  await app.update();
  await settled();
  assert.deepEqual([made.sent(), made.kept()[0].at], [['08:32 Leave by 08:37'], at(8, 32)]);
  made.go(at(8, 50));
  made.way = null;
  await app.update();
  await settled();
  assert.deepEqual([made.sent(), made.kept(), app.entryOf(way(), BY)], [['DELETE'], [], undefined]); // it need not stay on the locked screen either
});

test('tells a trip that is over from one that has not been worked out yet, for whoever taps its notification', async (t) => {
  const page = pretendPage(t);
  const made = phone(t);
  await made.start().set(way(), BY);
  await settled();
  const [{ id }] = made.kept();
  const app = made.start();
  assert.deepEqual(app.find(id), { entry: undefined, way: undefined }); // nothing has been read so far
  await app.update();
  assert.deepEqual([app.find(id).entry.id, app.find(id).way], [id, made.way]);
  made.go(at(8, 50));
  made.way = null;
  await app.update();
  await settled();
  assert.deepEqual([made.kept(), app.find(id)], [[], { entry: undefined, way: null }]);
  assert.equal(app.find('dropped by a second page').way, null);
  const [title, content] = app.lostSheet();
  assert.equal(`${title}. ${page(content)}`, 'This one has left. The vehicle of that notification has left, as far as the app knows. If you are not on it, please look for another way.');
});

test('remembers how long before, for the next one as well', async (t) => {
  const made = phone(t);
  const app = made.start();
  await app.set(way(), BY);
  const { id } = app.entryOf(way(), BY);
  app.choose(id, 30);
  await settled();
  assert.deepEqual(made.sent(), ['08:28 Leave by 08:33', '08:03 Leave by 08:33']);
  app.remove(id);
  await settled();
  assert.deepEqual([made.sent(), made.kept()], [['DELETE'], []]);
  const again = made.start();
  await again.update();
  await again.set(way(), BY);
  assert.deepEqual(made.sent(), ['08:03 Leave by 08:33']);
});

test('what is due within seconds stays as it is, or it could come twice, unless it has to come later', async (t) => {
  const made = phone(t);
  const app = made.start();
  await app.set(way(), BY);
  await settled();
  made.sent();
  const look = async (when, found) => {
    made.go(when);
    made.way = found;
    await app.update();
    await settled();
    return made.sent();
  };
  assert.deepEqual(await look(at(8, 27, 50), way({ delay: 20 })), ['08:28 Leave by 08:33']); // it says now that the tram is on time
  assert.deepEqual(await look(at(8, 27, 56), way({ delay: 70 })), []);
  assert.deepEqual(await look(at(8, 27, 57), later(4)), ['08:32 Leave by 08:37']);
});

test('keeps nothing that the phone did not take', async (t) => {
  const made = phone(t);
  made.isAllowed = false;
  const app = made.start();
  await app.set(way(), BY);
  await settled();
  assert.deepEqual([made.kept(), app.entryOf(way(), BY), made.changes], [[], undefined, 1]);
});

test('before the first look, a late vehicle that seems to have left is not given up', async (t) => {
  const made = phone(t);
  const app = made.start();
  await app.set(way(), BY);
  await settled();
  const { id } = app.entryOf(way(), BY);
  made.go(at(8, 47));
  [made.way, made.isWaiting] = [null, true];
  const opened = made.start();
  assert.equal(await opened.tapped(), 'a');
  assert.equal(await opened.update(), true);
  await settled();
  assert.deepEqual([opened.find(id).way, made.kept().length], [null, 1]);
  [made.way, made.isWaiting] = [later(4), false];
  await opened.update();
  await settled();
  assert.deepEqual([Boolean(opened.find(id).way), made.kept().length], [true, 1]);
});

test('what has come while the app was closed is not sent again, whatever else changes', async (t) => {
  const made = phone(t);
  const before = made.start();
  await before.set(way(), BY);
  await settled();
  made.go(at(8, 30));
  made.sent();
  const app = made.start();
  await app.set(way({ leaves: seconds(8, 52), be: seconds(8, 47) }), NOW); // leave by 8:40
  await settled();
  assert.deepEqual([made.sent(), made.kept().length], [['08:35 Leave by 08:40'], 2]);
});

test('a second page of the app, started by a tap, and the first one do not undo what the other did', async (t) => {
  const made = phone(t);
  const first = made.start();
  await first.set(way(), BY);
  await settled();
  const second = made.start();
  await second.update();
  second.remove(second.entryOf(way(), BY).id);
  await settled();
  made.sent();
  await first.update();
  await settled();
  assert.deepEqual([made.sent(), made.kept(), first.entryOf(way(), BY)], [[], [], undefined]);
});

test('a damaged file is as good as none', async (t) => {
  const made = phone(t, { files: memory({ 'leave.json': '{"ahead":' }) });
  t.mock.method(console, 'warn', () => {});
  const app = made.start();
  assert.equal(await app.update(), false);
  await app.set(way(), BY);
  await settled();
  assert.equal(made.kept().length, 1);
});

// --- what Trips shows of it ---

/** As much of a web page as that needs. As text, buttons stand in [], and menus in {} with what is chosen first. */
class Piece {
  children = [];
  constructor(name) { this.localName = name; }
  setAttribute() {}
  append(...children) { this.children.push(...children); }
  toString() {
    const words = this.children.join(' ').trim();
    return { button: `[${words}]`, select: `{${this.value}: ${this.children.join(', ')}}` }[this.localName] ?? words;
  }
  press(words) {
    if (this.localName === 'button' && `${this}` === `[${words}]`) this.onclick();
    for (const child of this.children) child.press?.(words);
  }
}
function pretendPage(t) {
  const make = (name) => new Piece(name);
  globalThis.document = { createElement: make, createElementNS: (_, name) => make(name), getElementById: () => ({ firstElementChild: { cloneNode: () => '×' } }) };
  t.after(() => delete globalThis.document);
  return (...parts) => {
    const all = make('div');
    all.append(...parts.flat().filter(Boolean));
    return all;
  };
}

test('offers it where the phone can do that and there is time, and then says when it comes', async (t) => {
  const page = pretendPage(t);
  const made = phone(t);
  const app = made.start();
  const shown = () => page(app.partsFor(way(), BY));
  assert.equal(`${shown()}`, ''); // nobody has said yet that it can
  await app.tapped();
  assert.equal(`${shown()}`, '[Tell me when to leave]');
  const twice = shown();
  twice.press('Tell me when to leave');
  twice.press('Tell me when to leave');
  await settled();
  assert.equal(made.kept().length, 1);
  assert.equal(`${shown()}`, 'Notification tomorrow at 08:28 {5: At the last minute, 5 min before, 10 min before, 15 min before, 20 min before, 30 min before} [Remove]');
  made.go(at(8, 27));
  assert.equal(`${shown()}`, 'Notification at 08:28 {5: At the last minute, 5 min before} [Remove]');
  made.go(at(8, 28));
  assert.equal(`${shown()}`, 'The notification came at 08:28 [Remove]');
  made.go(at(8, 32));
  shown().press('Remove');
  assert.equal(`${shown()}`, ''); // one has to go by now
});

test('says that the phone did not take one, until it does', async (t) => {
  const page = pretendPage(t);
  const made = phone(t);
  const app = made.start();
  await app.tapped();
  const shown = () => page(app.partsFor(way(), BY));
  made.isAllowed = false;
  shown().press('Tell me when to leave');
  await settled();
  assert.match(`${shown()}`, /^The iPhone did not take the notification\. .+ \[Tell me when to leave\]$/);
  made.isAllowed = true;
  shown().press('Tell me when to leave');
  await settled();
  assert.match(`${shown()}`, /^Notification tomorrow/);
});

test('the top of Trips has the others, the next one first, and each can be opened and removed', async (t) => {
  const page = pretendPage(t);
  const made = phone(t);
  const app = made.start();
  await app.set(way(), BY);
  made.go(EVENING + 1);
  await app.set(way({ be: seconds(7, 40), leaves: seconds(7, 45), walk: 0 }), { ...BY, by: seconds(8, 0) });
  await settled();
  const opened = [];
  const shown = (one) => page(app.rows(one, (id) => opened.push(id)));
  const first = '[10 Be at Politecnico tomorrow by 07:40 To Centro  Notification at 07:35] [×]';
  const second = '[10 Leave tomorrow by 08:33 To Centro from Politecnico  Notification at 08:28] [×]';
  assert.equal(`${shown()}`, `${first} ${second}`);
  const [late, early] = made.kept();
  assert.equal(`${shown(early)}`, second);
  shown(early).press(second.slice(1, second.indexOf(']')));
  assert.deepEqual(opened, [late.id]);
  made.way = null;
  await app.update();
  assert.equal(`${shown(early)}`, '[10 This no longer works out To Centro from Politecnico  Notification tomorrow at 08:28] [×]');
  shown(early).press('×');
  assert.equal(shown(early).children.length, 0);
});
