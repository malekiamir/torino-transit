// Torino Transit: how late or early GTT's buses and trams in Turin really are.
//
// Run it to open the app. As a widget on the Home Screen it also looks at the city whenever iOS refreshes it, so the app
// learns about the hours in which it is closed.
//
// make-scriptable.mjs made this file. Everything happens on the phone. The app talks to GTT (live positions, alerts and the
// timetable), to openfreemap.org (the map) and once to unpkg.com (the library that draws the map), and to nobody else.

const PAGE = '{{page}}';

const HOME = 'https://torino-transit.invalid/'; // no such address exists, but a page without one may not do much
const FEEDS = 'https://percorsieorari.gtt.to.it/das_gtfsrt';
const GTT = {
  vehicle_position: `${FEEDS}/vehicle_position.aspx`,
  trip_update: `${FEEDS}/trip_update.aspx`,
  alerts: `${FEEDS}/alerts.aspx`,
  timetable: 'https://www.gtt.to.it/open_data/gtt_gtfs.zip',
};
const GOING = 'gtt/vehicle_position'; // once the page asks for this, it has its timetable and works
const MOST_LOOKS = 300; // how many a widget leaves for the app to go through: 4 to 7 days' worth
const WIDGET_TIME = 10_000; // ms; iOS ends a widget that takes too long, and nobody knows exactly when
const PIECE = 2 ** 21; // characters of base64 given to the page at a time; each four stand for three bytes
const SLIDING = 1500; // ms in which the page slides onto the screen, with some to spare
const MARK = 'torino-transit-'; // begins the names of this app's notifications, because Scriptable keeps those of all scripts together

const disk = FileManager.local();
const folder = disk.joinPath(disk.libraryDirectory(), 'torino-transit');
if (!disk.fileExists(folder)) disk.createDirectory(folder);
const saved = (name) => disk.joinPath(folder, name);

// --- what the page cannot do by itself ---

/** Fetches one of GTT's files, or only its version. */
async function fromGTT(name, { onlyVersion = false } = {}) {
  const request = new Request(GTT[name]);
  request.timeoutInterval = 15; // seconds without a single byte; iOS gives a widget little time
  request.headers = { 'Cache-Control': 'no-cache', ...(onlyVersion && { Range: 'bytes=0-0' }) };
  const data = await request.load();
  const { statusCode, headers } = request.response;
  if (![200, 206].includes(statusCode)) throw new Error(`GTT answered ${statusCode}`);
  const version = Object.entries(headers).find(([key]) => key.toLowerCase() === 'etag')?.[1];
  return { status: 200, data, version };
}

async function position() {
  try {
    const { latitude, longitude, horizontalAccuracy } = await Location.current();
    return { status: 200, data: Data.fromString(JSON.stringify({ latitude, longitude, accuracy: horizontalAccuracy })) };
  } catch (error) {
    return { status: /denied|authori[sz]ed|permission|kCLErrorDomain error 1\b/i.test(error) ? 403 : 502 };
  }
}

let opener = args.queryParameters?.notification ?? null; // the notification that started this script, if it was one
/** The notification that was tapped last, once. It may also have brought back a script that was still running. */
function tapped() {
  const current = Notification.current()?.identifier;
  const name = opener ?? (current?.startsWith(MARK) ? current.slice(MARK.length) : null);
  opener = null;
  if (current?.startsWith(MARK)) Notification.resetCurrent();
  return { status: 200, data: Data.fromString(JSON.stringify(name)) };
}

/** Hands a notification to iOS, which shows it at `at`, in epoch seconds, or at once if that has passed. It replaces one of the same name. */
async function notify(name, { title, body, at }) {
  const address = URLScheme.forRunningScript();
  const one = new Notification();
  Object.assign(one, {
    identifier: MARK + name, title, body, sound: 'default', threadIdentifier: 'torino-transit',
    openURL: `${address}${address.includes('?') ? '&' : '?'}notification=${name}`,
  });
  const isLater = at * 1000 > Date.now() + 1000;
  if (isLater) one.setTriggerDate(new Date(at * 1000));
  try {
    await one.schedule();
  } catch (error) {
    console.warn(`no notification: ${error}`);
    return { status: 403 };
  }
  // If notifications are not allowed, its absence from this list may be the only sign.
  const isTaken = !isLater || (await Notification.allPending()).some(({ identifier }) => identifier === one.identifier);
  return { status: isTaken ? 200 : 403 };
}

async function takeBack(name) {
  await Notification.removePending([MARK + name]);
  await Notification.removeDelivered([MARK + name]);
  return { status: 200 };
}

/** Answers what the page asks for: gtt/<feed>, location, notification/<name>, or saved/<file>. */
async function answer({ address, method, body }) {
  const [place, name] = address.split('/');
  if (place === 'gtt') return fromGTT(name, { onlyVersion: method === 'HEAD' });
  if (place === 'location') return position();
  if (place === 'notification') {
    if (name === 'tapped') return tapped();
    return method === 'DELETE' ? takeBack(name) : notify(name, JSON.parse(body));
  }
  if (place !== 'saved') return { status: 404 };
  if (!name) return { status: 200, data: Data.fromString(JSON.stringify(disk.listContents(folder))) };
  if (!/^\w[\w.-]*$/.test(name)) return { status: 400 };
  if (method === 'PUT') disk.writeString(saved(name), body);
  else if (!disk.fileExists(saved(name))) return { status: 404 };
  else if (method === 'DELETE') disk.remove(saved(name));
  else return { status: 200, data: disk.read(saved(name)) };
  return { status: 200 };
}

// --- the app ---

const LATE = new Error('the page does not answer');

/** Waits for a promise, but not for more than `ms`. */
function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = Timer.schedule(ms, false, () => reject(LATE));
  });
  return Promise.race([promise, late]).finally(() => timer.invalidate());
}

/** Says something in a box of its own, which can be seen even when the page cannot. */
async function say(title, message) {
  const alert = new Alert();
  alert.title = title;
  alert.message = message;
  alert.addAction('OK');
  await alert.present();
}

/** Shows the page until it is closed, and grants its wishes. See bridge.js for the other side. */
async function show() {
  const web = new WebView();
  web.shouldAllowRequest = ({ url }) => {
    if (!/^https?:/.test(url) || url.startsWith(HOME)) return true;
    Safari.open(url);
    return false;
  };
  // Scriptable does not always say when a page has loaded, at least once the web view is on screen. So don't count on it.
  const load = () => within(5000, web.loadHTML(PAGE, HOME)).catch(() => {});
  await load();
  let closed = false;
  let hasClosed = () => {}; // ends the wait for the page's next wishes
  const closing = web.present(true).then(() => {
    closed = true;
    hasClosed();
  });

  // Nothing may run in the page while it slides in. Scriptable can shrink it to nothing then: the app works, but the
  // screen stays white. So wait, and then make sure that there is something to see.
  for (let tries = 1; !closed; tries++) {
    await within(SLIDING, closing).catch(() => {});
    if (closed) break;
    const look = web.evaluateJavaScript('scriptable.look(completion); 0', true);
    const size = await within(4000, Promise.race([look, closing])).catch(String);
    if (closed || /^[1-9]\d* x [1-9]/.test(size)) break;
    if (tries === 2) {
      await say('Is the page empty?', `Then close it and start Torino Transit again. (${size})`);
      break;
    }
    await load();
  }

  const news = []; // answers on their way to the page, as code that delivers them
  let busy = 0;
  let listening = null; // what the page will say next
  let misses = 0; // how often in a row it was late
  let failures = 0; // how often in a row it was ended before it got to the live positions
  const grant = async ({ id, ...wish }) => {
    busy++;
    const { status, data, version = '' } = await answer(wish).catch((error) => (console.warn(`${wish.address}: ${error}`), { status: 502 }));
    const text = data?.toBase64String() ?? '';
    for (let at = 0; at < text.length; at += PIECE) news.push(`scriptable.piece(${id}, "${text.slice(at, at + PIECE)}");`);
    news.push(`scriptable.done(${id}, ${status}, ${JSON.stringify(version)});`);
    busy--;
  };
  /** As many answers as fit into one piece. Every call into the page takes a moment, and a week of looks has 600 files. */
  const nextNews = () => {
    let code = news.shift() ?? '';
    while (news.length && code.length + news[0].length <= PIECE) code += news.shift();
    return code;
  };

  let patience = 0;
  while (!closed) {
    if (!listening) {
      const code = nextNews();
      patience = news.length ? 0 : busy ? 50 : 4000;
      listening = web.evaluateJavaScript(`${code} scriptable.next(completion, ${patience}); 0`, true);
    }
    try {
      const wishes = await within(patience + 3000, new Promise((resolve, reject) => {
        hasClosed = resolve; // no Promise.race() with `closing`, which would keep all that the page ever said in memory
        listening.then(resolve, reject);
      }));
      if (closed) break;
      listening = null;
      misses = 0;
      for (const wish of JSON.parse(wishes)) {
        if (wish.address === GOING) failures = 0;
        const granted = grant(wish);
        if (wish.address.startsWith('saved/')) await granted; // files take no time, so the answer can go right away
      }
    } catch (error) {
      if (error !== LATE || misses) listening = null; // the first time, the answer may still come
      // The page may just have slept along with the phone. But iOS also ends pages to save memory, and they turn white.
      const page = await within(5000, web.evaluateJavaScript('typeof scriptable')).catch(() => 'gone');
      if (closed || (page === 'object' && ++misses < 5)) continue;
      if (++failures === 2) { // a third try would only download the timetable again
        await say('Torino Transit had to stop', 'The iPhone ended it twice in a row, usually because it ran short of '
          + 'memory. Close it and a few other apps, then start it again.');
        return closing;
      }
      misses = news.length = 0;
      listening = null;
      await load();
    }
  }
  web.evaluateJavaScript('scriptable.stop(); 0').catch(() => {}); // or Scriptable may think that the script still runs
}

// --- the widget ---

/** Fetches both feeds and leaves them for the app, which goes through them when it is next opened. */
async function look() {
  const time = Math.round(Date.now() / 1000);
  const feeds = ['vehicle_position', 'trip_update'];
  const found = await Promise.all(feeds.map((feed) => fromGTT(feed)));
  feeds.forEach((feed, n) => disk.write(saved(`look-${time}-${feed}`), found[n].data));
  const looks = disk.listContents(folder).filter((name) => name.startsWith('look-')).sort();
  for (const name of looks.slice(0, -2 * MOST_LOOKS)) disk.remove(saved(name));
}

/** What the app has counted: { onTime, days }. It leaves that in a file of its own, because iOS gives
 *  a widget too little memory to go through everything. See web/core/history.js. */
function counted() {
  try {
    return JSON.parse(disk.readString(saved('widget.json')));
  } catch {
    return null; // the app has not counted anything yet
  }
}

/** In 15 minutes. But iOS grants a widget only 40 to 70 looks a day, so none are spent on the hours when hardly anything runs. */
function nextLook() {
  const next = new Date(Date.now() + 15 * 60_000);
  const hour = next.getHours() + next.getMinutes() / 60;
  if (hour > 1 && hour < 4.5) next.setHours(4, 30, 0, 0);
  return next;
}

function widget(looked) {
  const quiet = Color.dynamic(new Color('#666666'), new Color('#9c9c9c'));
  const shown = new ListWidget();
  shown.url = URLScheme.forRunningScript();
  shown.refreshAfterDate = nextLook();
  const write = (text, font, colour) => {
    const line = shown.addText(text);
    line.font = font;
    line.minimumScaleFactor = 0.7;
    if (colour) line.textColor = colour;
  };
  const figures = counted();
  const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  write('Torino Transit', Font.semiboldSystemFont(13), quiet);
  shown.addSpacer();
  if (figures) {
    write(`${Math.round(100 * figures.onTime)}%`, Font.boldSystemFont(40));
    write(`on time, ${figures.days === 1 ? 'on 1 day' : `over ${figures.days} days`}`, Font.systemFont(13));
  } else {
    write('Tap to open the app', Font.semiboldSystemFont(15));
  }
  shown.addSpacer();
  write(looked ? `Looked at ${time}` : `No connection at ${time}`, Font.systemFont(11), quiet);
  return shown;
}

if (config.runsInWidget) {
  const looked = await within(WIDGET_TIME, look()).then(() => true, () => false);
  Script.setWidget(widget(looked));
} else if (config.runsInApp || config.runsFromHomeScreen) {
  await show();
} else {
  await look(); // started by Siri or a shortcut, where nothing can be shown
}
Script.complete();
