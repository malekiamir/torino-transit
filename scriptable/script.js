// Torino Transit: how late or early GTT's buses and trams in Turin really are.
//
// Run it to open the app. As a widget on the Home Screen it also looks at the city whenever iOS refreshes it, so the app
// learns about the hours in which it is closed.
//
// make-scriptable.mjs made this file. Everything happens on the phone. The app talks to GTT (live positions and the
// timetable), to openfreemap.org (the map) and once to unpkg.com (the library that draws the map), and to nobody else.

const PAGE = '{{page}}';

const HOME = 'https://torino-transit.invalid/'; // no such address exists, but a page without one may not do much
const FEEDS = 'https://percorsieorari.gtt.to.it/das_gtfsrt';
const GTT = {
  vehicle_position: `${FEEDS}/vehicle_position.aspx`,
  trip_update: `${FEEDS}/trip_update.aspx`,
  timetable: 'https://www.gtt.to.it/open_data/gtt_gtfs.zip',
};
const MOST_LOOKS = 300; // how many a widget leaves for the app to go through: about a week's worth
const PIECE = 2 ** 21; // characters of base64 given to the page at a time; each four stand for three bytes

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

/** Answers what the page asks for: gtt/<feed>, location, or saved/<file>. */
async function answer({ address, method, body }) {
  const [place, name] = address.split('/');
  if (place === 'gtt') return fromGTT(name, { onlyVersion: method === 'HEAD' });
  if (place === 'location') return position();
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

/** Waits for a promise, but not for more than `ms`. */
function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = Timer.schedule(ms, false, () => reject(new Error('the page does not answer')));
  });
  return Promise.race([promise, late]).finally(() => timer.invalidate());
}

/** Shows the page until it is closed, and grants its wishes. See bridge.js for the other side. */
async function show() {
  const web = new WebView();
  web.shouldAllowRequest = ({ url }) => {
    if (!/^https?:/.test(url) || url.startsWith(HOME)) return true;
    Safari.open(url);
    return false;
  };
  let loaded = 0;
  const load = async () => {
    if (Date.now() - loaded < 20_000) throw new Error('The page keeps stopping.');
    await web.loadHTML(PAGE, HOME);
    loaded = Date.now();
  };
  await load();
  let closed = false;
  const closing = web.present(true).then(() => (closed = true));

  const news = []; // answers on their way to the page, as code that delivers them
  let busy = 0;
  let misses = 0;
  const grant = async ({ id, ...wish }) => {
    busy++;
    const { status, data, version = '' } = await answer(wish).catch((error) => (console.warn(`${wish.address}: ${error}`), { status: 502 }));
    const text = data?.toBase64String() ?? '';
    for (let at = 0; at < text.length; at += PIECE) news.push(`scriptable.piece(${id}, "${text.slice(at, at + PIECE)}");`);
    news.push(`scriptable.done(${id}, ${status}, ${JSON.stringify(version)});`);
    busy--;
  };

  while (!closed) {
    const patience = news.length > 1 ? 0 : busy ? 50 : 10_000;
    try {
      const listen = web.evaluateJavaScript(`${news.shift() ?? ''} scriptable.next(completion, ${patience}); 0`, true);
      const wishes = await within(patience + 5000, Promise.race([listen, closing]));
      if (closed) break;
      misses = 0;
      for (const wish of JSON.parse(wishes)) {
        const granted = grant(wish);
        if (wish.address.startsWith('saved/')) await granted; // files take no time, so the answer can go right away
      }
    } catch {
      // The page may just have slept along with the phone. But iOS also ends pages in the background to save memory.
      const page = await within(5000, web.evaluateJavaScript('typeof scriptable')).catch(() => 'gone');
      if (closed || (page === 'object' && ++misses < 5)) continue;
      misses = news.length = 0;
      await load();
    }
  }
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

/** What the app has counted over the last four weeks. See web/core/history.js. */
function counted() {
  let [seen, off] = [0, 0];
  const days = disk.listContents(folder).filter((name) => name.startsWith('seen-')).sort().slice(-28);
  for (const day of days) {
    try {
      const { lines } = JSON.parse(disk.readString(saved(day)));
      for (const [all, early, late] of Object.values(lines).flatMap(Object.values)) {
        seen += all;
        off += early + late;
      }
    } catch {} // damaged; the app skips it as well
  }
  return seen && { onTime: `${Math.round((100 * (seen - off)) / seen)}%`, days: days.length };
}

function widget(looked) {
  const quiet = Color.dynamic(new Color('#666666'), new Color('#9c9c9c'));
  const shown = new ListWidget();
  shown.url = URLScheme.forRunningScript();
  shown.refreshAfterDate = new Date(Date.now() + 15 * 60_000);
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
    write(figures.onTime, Font.boldSystemFont(40));
    write(`on time, ${figures.days === 1 ? 'on 1 day' : `over ${figures.days} days`}`, Font.systemFont(13));
  } else {
    write('Tap to open the app', Font.semiboldSystemFont(15));
  }
  shown.addSpacer();
  write(looked ? `Looked at ${time}` : `No connection at ${time}`, Font.systemFont(11), quiet);
  return shown;
}

if (config.runsInWidget) {
  const looked = await look().then(() => true, () => false);
  Script.setWidget(widget(looked));
} else if (config.runsWithSiri) {
  await look();
} else {
  await show();
}
Script.complete();
