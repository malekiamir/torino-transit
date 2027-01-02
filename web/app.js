// Starts the app: looks at the city while it is on screen, and wires up the tabs, sheets and vehicle card.

import './location.js';
import { addressOf } from './address.js';
import { alertCount, alertSheet, allAlerts, lineAlerts } from './alerts.js';
import { serviceDay } from './core/clock.js';
import { Engine } from './core/engine.js';
import { areasSeen } from './core/heat.js';
import { kindsOf, lineDrawing, tripDrawing, waysOf } from './core/line.js';
import { Planner } from './core/planner.js';
import { files } from './files.js';
import { ago, apart, byLine, clock, cross, dayTime, delayText, el, fill, modeName, number, onDay, onward, percent, span } from './format.js';
import { ENOUGH, hourChart } from './hours.js';
import { Notifications } from './leave.js';
import { endsOf, renderLines } from './lines.js';
import { LiveMap, STEPS } from './map.js';
import { Near } from './near.js';
import { Position } from './position.js';
import { lineCard, stopCard, stopList, stopsAhead } from './stations.js';
import { Trips } from './trips.js';

const LOOK_EVERY = 20_000;
const FOLLOW_EVERY = 2000; // ms from one answer to the next question where the vehicles are; each has news every 14 seconds
const FOLLOW_LIMIT = 5000; // ms to wait for such an answer, because the next one tells more
const OLD_AFTER = 120; // seconds without news from GTT before saying so
const WARN_BEFORE = 2 * 86_400; // seconds before the app has to be renewed

const $ = (id) => document.getElementById(id);
const state = { live: null, online: true, mapProblem: false, show: 'now', cells: [], days: 0, sort: 'number', view: 'map', expires: null };
state.chosen = {}; // on the map: a vehicle's id, one of the timetable's stops, or an area's id

const map = new LiveMap($('map'), {
  onChoose: ({ stop, ...other }) => choose(stop ? { ...state.chosen, stop } : other), // a stop belongs to the path that is shown
  onBackground: (loaded) => {
    state.mapProblem = !loaded;
    renderNotice();
  },
});

// --- looking at the city ---

async function get(address, options) {
  const reply = await fetch(address, { cache: 'no-store', signal: AbortSignal.timeout(20_000), ...options });
  if (!reply.ok) throw new Error(`${address}: ${reply.status}`);
  return reply;
}

/** Downloads GTT's timetable and gives its stored form as text. */
async function convert(version) {
  renderNotice();
  const zip = await (await get('gtt/timetable', { signal: AbortSignal.timeout(300_000) })).arrayBuffer();
  const worker = new Worker(addressOf('core/convert-worker.js'), { type: 'module' });
  const done = new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.text ? resolve(data.text) : reject(new Error(data.error)));
    worker.onerror = (event) => reject(new Error(event.message ?? 'the converter did not start'));
  });
  worker.postMessage({ zip, version }, [zip]);
  return done.finally(() => worker.terminate());
}

const engine = new Engine({ get, files, convert });
const planner = new Planner(engine);
let started = null;
const start = () => (started ??= engine.start().then(() => {
  const { value } = document.querySelector('input[name="show"]:checked'); // somebody may have tapped there meanwhile
  if (value !== state.show) showOnMap({ show: value });
  render(); // what needs no live data can be seen at once
  notifications.update().then((isAny) => isAny && render());
}).catch((error) => {
  started = null; // the next look tries again
  throw error;
}));

let looking = null;
const refresh = () => (looking ??= look().finally(() => (looking = null)));

async function look() {
  try {
    await start();
    await engine.catchUp();
    showLive(await engine.look());
    map.mend();
  } catch (error) {
    console.warn(error);
    state.online = false;
  }
  state.isWaiting = false;
  renderNotice();
  const moved = notifications.update();
  if (state.view === 'trips') await moved; // or the two would tell different times there for a moment
  render();
  openTapped();
  engine.hear().then((isNews) => isNews && render());
}

function showLive(live) {
  state.live = live;
  state.online = true;
  map.show(live);
  showPath();
}

let turn = 0; // the number of the latest follow(); it ends those before it
/** Between the looks, asks again and again where the vehicles are by now, as long as they are on the screen. */
async function follow() {
  const mine = ++turn;
  const isWanted = () => mine === turn && !document.hidden && state.view === 'map' && state.show === 'now';
  while (isWanted()) {
    await new Promise((resolve) => setTimeout(resolve, FOLLOW_EVERY));
    if (!isWanted() || looking) continue;
    try {
      const live = state.live && state.online ? await engine.follow({ signal: AbortSignal.timeout(FOLLOW_LIMIT) }) : null;
      if (!live) {
        await refresh(); // the last look failed, or it was before GTT's new timetable came
        continue;
      }
      showLive(live);
      renderNotice();
      if (sheet.open) updateSheet();
      else renderCard();
    } catch (error) {
      console.warn('no new positions:', error); // the next look finds out whether there still is a connection
    }
  }
}

/** Brings everything up to date. Behind an open sheet nothing changes until it closes, so that the focus can go back there. */
function render() {
  if (state.view === 'trips') trips.show();
  if (sheet.open) return void updateSheet();
  if (state.view === 'near') near.show();
  renderCard();
  renderBunchButton();
  if (engine.timetable) renderFigures();
}

/** The vehicles, as long as their positions are fresh. */
const onTheMap = () => (state.online && state.live && Date.now() / 1000 - state.live.at < OLD_AFTER ? state.live.vehicles : []);

let timer;
function wake() {
  clearInterval(timer);
  if (document.hidden) return void engine.history.release();
  if (started) engine.history.load().catch((error) => console.warn('the record was not read again:', error));
  state.isWaiting = !onTheMap().length; // until the first look has an answer or fails
  renderNotice();
  if (state.view === 'trips') trips.show(); // GTT may take a while to answer, and what is there may be old
  if (state.view === 'near' && !sheet.open) near.show();
  looking?.then(refresh); // this look has slept along with the phone, so it may well fail now
  refresh();
  timer = setInterval(refresh, LOOK_EVERY);
  follow();
}
document.addEventListener('visibilitychange', wake);
wake();

get('app.json')
  .then((reply) => reply.json())
  .then(({ expires }) => {
    state.expires = expires;
    renderNotice();
    renderSeen();
  })
  .catch(() => {}); // not running as an iPhone app

// --- notices ---

function renderNotice() {
  const { live, expires } = state;
  const now = Date.now() / 1000;
  let text = '';
  if (state.show !== 'now') text = noticeOnAreas();
  else if (!live && engine.updating) text = "Getting GTT's timetable, about 30 MB. Only the first start takes this long.";
  else if (!state.online) text = live ? `No connection. Showing ${clock(live.at)}.` : "Can't reach GTT. Check the phone's connection.";
  else if (!live) text = 'Starting up…';
  else if (now - live.at > OLD_AFTER) text = `${state.isWaiting ? 'Asking GTT again…' : "GTT's live feed has stopped."} Showing ${clock(live.at)}.`;
  else if (!live.vehicles.length) text = 'No buses or trams are reporting right now.';
  else if (engine.updating) text = "Getting GTT's new timetable…";
  else if (!live.vehicles.some((v) => v.to)) text = 'GTT only sends positions right now, so delays are unknown.'; // seen after midnight
  else if (state.mapProblem) text = "The map background didn't load. Check the phone's connection.";
  else if (expires && expires - now < WARN_BEFORE) text = `This app stops working on ${dayTime(expires)}. Renew it from your computer.`;
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function noticeOnAreas() {
  if (!state.cells.length) return 'Not enough seen yet. An area appears after 30 sightings.';
  return state.mapProblem ? "The map background didn't load. Check the phone's connection." : '';
}

// --- what is chosen on the map ---

function choose(chosen = {}, { zoom = false } = {}) {
  state.chosen = chosen;
  renderCard();
  map.choose(chosen, { zoom, covered: $('card').offsetHeight });
  showPath();
}

const chosenVehicle = () => state.live?.vehicles.find((one) => one.id === state.chosen.vehicle);

let lookedUp = {};
/** What the timetable says about a line: { route, ways, drawing }. It keeps the last one, because this takes a moment. */
function lineOf(line) {
  const { timetable } = engine;
  const day = serviceDay(Date.now() / 1000);
  if (lookedUp.timetable !== timetable || lookedUp.line !== line || lookedUp.day !== day) {
    const ways = waysOf(timetable, line, day);
    const route = [...timetable.routes.values()].find((one) => one.line === line);
    lookedUp = { timetable, line, day, route, ways, drawing: lineDrawing(timetable, ways) };
  }
  return lookedUp;
}

/** Draws the path of the chosen vehicle's trip, or else of the chosen line, or else the chosen stop alone. */
function showPath(options) {
  const v = chosenVehicle();
  const line = v?.line ?? map.line;
  const { stop } = state.chosen;
  map.showPath((v && tripDrawing(engine.timetable, v, map.whereIs(v, 1).along))
    ?? (line ? lineOf(line).drawing : stop ? { parts: [], stops: [{ stop, end: true, named: true }] } : null), options);
}

/** The card at the bottom tells about the chosen stop, vehicle or area, or else about the chosen line. */
function renderCard() {
  const { stop, vehicle, area } = state.chosen;
  const now = Date.now() / 1000;
  const v = chosenVehicle();
  const cell = state.cells.find((one) => one.id === area);
  let [parts, close] = [null, () => choose()];
  if (stop) {
    const departures = planner.departures(stop, { now, live: onTheMap() });
    [parts, close] = [stopCard(stop, departures, engine.alerts?.ofStop(stop.code, now) ?? [], openAlert), () => choose({ vehicle })];
  } else if (v) parts = vehicleCard(v);
  else if (cell) parts = areaCard(cell);
  else if (map.line && state.show === 'now' && engine.timetable) [parts, close] = [chosenLineCard(), () => showOnMap({ line: null })];
  $('card').hidden = !parts;
  $('key').hidden = Boolean(stop || v || cell); // not for the card of a line: its areas are one tap away
  if (parts) fill($('card'), el('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: close }, cross()), ...parts);
}

function chosenLineCard() {
  const { route, ways, drawing } = lineOf(map.line);
  const live = state.live?.vehicles.filter((one) => one.line === map.line).length ?? 0;
  const stopsOf = ({ pattern }) => engine.timetable.pattern(pattern);
  const alerts = engine.alerts?.ofLine(route.line, drawing.stops.map(({ stop }) => stop.code), Date.now() / 1000) ?? [];
  return lineCard(route, drawing.stops, live, alerts, {
    openStops: () => openSheet(`Line ${route.line}`, stopList(ways, stopsOf, goTo)),
    openAlerts: () => openSheet(...lineAlerts(route.line, alerts, engine.alerts.at)),
    openAlert,
  });
}

const openAlert = (one) => openSheet(...alertSheet(one));

/** Shows a stop from a list on the map. */
function goTo(stop) {
  sheet.close();
  choose({ ...state.chosen, stop }, { zoom: true });
}

/**
 * Shows on the map what leaves from a stop: the vehicle on its path to there, as long as somebody sees it, and otherwise the stop
 * alone.
 */
function goToDeparture({ stop, line, vehicle }) {
  const isSeen = Boolean(vehicle) && onTheMap().some((v) => v.id === vehicle);
  openView('map');
  showOnMap({ show: 'now', line: !line || line === map.line ? map.line : null });
  choose(isSeen ? { vehicle, from: stop } : { stop }, { zoom: true });
}

function vehicleCard(v) {
  const mode = modeName[v.mode] ?? 'Vehicle';
  const parts = [
    el('div', { class: 'card-head' }, el('span', { class: 'pill' }, v.line), el('strong', {}, v.to ? `To ${v.to}` : mode)),
    el('div', { class: 'state' }, el('i', { class: `dot ${v.status ?? 'none'}` }), headline(v)),
  ];
  if (v.next) {
    const wait = Math.round((v.eta - state.live.at) / 60);
    parts.push(el('p', {}, `Next stop: ${v.next}, ${wait < 1 ? 'arriving now' : `in about ${wait} min`}`));
  }
  parts.push(el('p', {}, `${mode} ${v.id}, seen ${ago(v.fix)}`));
  const pair = state.live.bunches.find((b) => b.ids.includes(v.id));
  if (pair) parts.push(el('p', { class: 'alert' }, `${pairText(pair, v.id, mode)} Planned gap: ${span(pair.planned)}.`));
  parts.push(el('div', { class: 'actions' },
    v.trip || v.leaves ? el('button', { type: 'button', 'aria-haspopup': 'dialog', onclick: openStopsAhead }, 'Stops ahead') : null,
    map.line ? null : el('button', { type: 'button', onclick: () => showOnMap({ line: v.line }) }, `Only line ${v.line}`)));
  return parts;
}

function openStopsAhead() {
  const { vehicle } = state.chosen;
  const now = () => {
    const v = state.live.vehicles.find((one) => one.id === vehicle);
    return v?.given && [`To ${v.to}`, stopsAhead(v, goTo)];
  };
  const shown = now(); // the card may have been drawn a while ago
  if (shown) openSheet(...shown, now);
}

function headline(v) {
  if (v.leaves) return `Waiting, ${v.leaves < state.live.at ? 'was due out' : 'leaves'} at ${clock(v.leaves)}`;
  if (v.delay != null) return delayText(v.delay);
  return v.to ? 'No delay known' : 'No trip known';
}

function pairText({ ids: [follower, leader], gap }, id, mode) {
  if (gap < 30) return `Running together with ${mode.toLowerCase()} ${id === follower ? leader : follower}.`;
  if (id === follower) return `Only ${span(gap)} behind ${mode.toLowerCase()} ${leader}.`;
  return `${mode} ${follower} is only ${span(gap)} behind.`;
}

function areaCard(cell) {
  const other = state.show === 'late' ? 'early' : 'late';
  return [
    el('div', { class: 'card-head' }, el('strong', {}, `Around ${cell.name}`)),
    el('div', { class: 'state' }, el('i', { class: `dot ${state.show}` }), `${percent(cell[state.show])} ${state.show}`),
    el('p', {}, `${percent(cell[other])} ${other}, ${percent(1 - cell.early - cell.late)} on time`),
    el('p', {}, `${number(cell.seen)} sightings. This is how they ran when they passed, not where they lost or gained the time.`),
  ];
}

// --- sheets ---

const sheet = $('sheet');
let again = null; // gives what the open sheet should show by now, [title, content], or nothing once that is over

function openSheet(title, content, later = null) {
  const isUpdate = sheet.open && later === again;
  again = later;
  $('sheet-title').textContent = title;
  if (sheet.open) fill($('sheet-body'), content);
  else {
    $('sheet-body').replaceChildren(content);
    sheet.showModal();
  }
  if (!isUpdate) $('sheet-body').scrollTop = 0; // it is still where the last one was left
}

/** Brings an open sheet up to date, if it is one that changes. Tells whether it is. */
function updateSheet() {
  if (!sheet.open || !again) return false;
  const now = again();
  if (now) openSheet(...now, again);
  else sheet.close(); // the vehicle has arrived, say
  return true;
}

$('close-sheet').addEventListener('click', () => sheet.close());
sheet.addEventListener('close', render);
sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());

for (const radio of document.querySelectorAll('input[name="show"]')) radio.addEventListener('change', () => engine.timetable && showOnMap({ show: radio.value }));

$('pick-line').addEventListener('click', () => {
  if (!engine.timetable) return;
  const details = new Map(); // line -> what to say about it
  if (state.show === 'now') {
    const counts = Map.groupBy(state.live?.vehicles ?? [], (v) => v.line);
    for (const [line, vehicles] of counts) details.set(line, `${vehicles.length} live`);
  } else {
    for (const line of engine.figures().lines) if (line.seen >= ENOUGH) details.set(line.line, `${percent(line[state.show])} ${state.show}`);
  }
  const option = (label, detail, chosen, kind, choice) =>
    el('button', { type: 'button', 'aria-pressed': String(chosen), class: kind, onclick: () => (sheet.close(), showOnMap(choice)) }, label, detail ? el('small', {}, detail) : null);
  const lineOption = (line) => option(line, details.get(line), map.line === line, '', { line });
  // The rest have no vehicle to show, but a path and stops. The metro and the lines in town come before the suburban ones.
  const rest = state.show === 'now' ? [...engine.timetable.routes.values()].filter((route) => !details.has(route.line)) : [];
  const isShort = state.show !== 'now' && engine.figures().lines.some((line) => line.seen < ENOUGH);
  rest.sort((a, b) => (b.mode === 'metro') - (a.mode === 'metro') || a.suburban - b.suburban || byLine(a.line, b.line));
  openSheet('Which line?', el('div', {},
    el('div', { class: 'line-grid' }, option('All lines', null, !map.line, 'wide', { line: null }), ...[...details.keys()].sort(byLine).map(lineOption)),
    rest.length ? el('p', { class: 'note' }, 'No vehicle on the map now, only the path and stops:') : null,
    isShort ? el('p', { class: 'note' }, `The other lines have not been seen ${ENOUGH} times yet.`) : null,
    rest.length ? el('div', { class: 'line-grid' }, ...rest.map(({ line }) => lineOption(line))) : null));
});

/** Vehicles as they run now, or areas by how often vehicles ran late or early there; of all lines, or of one. */
async function showOnMap({ show = state.show, line = map.line }) {
  const another = line && line !== map.line;
  state.show = show;
  state.cells = [];
  $('picked-line').textContent = line ? `Line ${line}` : 'All lines';
  document.querySelector(`input[name="show"][value="${show}"]`).checked = true;
  map.filterLine(line);
  choose();
  if (another) showPath({ fit: true });
  if (show === 'now') {
    map.showAreas(null);
    follow();
  } else {
    const { routes } = engine.timetable;
    const wanted = line && new Set([...routes.values()].filter((route) => route.line === line).map((route) => route.id));
    const days = await engine.history.sightings();
    const cells = areasSeen(days, engine.timetable, wanted, ENOUGH);
    if (state.show !== show || map.line !== line) return; // something else was chosen meanwhile
    state.cells = cells;
    state.days = days.filter(({ lines }) => Object.keys(lines).length).length;
    map.showAreas(cells, show);
  }
  $('marker-colours').hidden = show !== 'now';
  $('often').hidden = show === 'now';
  $('often-what').textContent = `How many ran over ${show === 'early' ? '1 min early' : '5 min late'}, seen on ${state.days < 20 ? 'only ' : ''}${state.days} ${state.days === 1 ? 'day' : 'days'}`;
  $('often-steps').replaceChildren(...(show === 'now' ? [] : [...STEPS[show], null]).map((to, n) => {
    const box = el('i', {});
    box.style.background = `var(--${show}-${n + 1})`;
    return el('li', {}, box, to && el('span', {}, percent(to)));
  }));
  renderBunchButton();
  renderNotice();
}

const shownBunches = () => (state.show === 'now' ? state.live?.bunches ?? [] : []).filter((b) => !map.line || b.line === map.line);

function renderBunchButton() {
  const count = shownBunches().length;
  const button = $('show-bunches');
  button.hidden = !count;
  button.textContent = `${count} ${count === 1 ? 'pair' : 'pairs'} bunched`;
}

$('show-bunches').addEventListener('click', () => {
  const rows = shownBunches().map((b) =>
    el('li', {}, el('button', {
      type: 'button',
      onclick: () => {
        sheet.close();
        choose({ vehicle: b.ids[0] }, { zoom: true });
      },
    },
    el('span', { class: 'pill' }, b.line),
    el('span', {}, el('strong', {}, `${apart(b.gap)}, not ${span(b.planned)} as planned`), el('small', {}, `To ${b.to}`)))));
  openSheet('Running too close together', el('ul', { class: 'bunch-list' }, ...rows));
});

// --- near me and trips ---

const shared = {
  engine, planner, position: new Position(), live: onTheMap, isWaiting: () => state.isWaiting,
  sheet: { open: openSheet, update: updateSheet, close: () => sheet.close() },
};
const notifications = new Notifications({ ...shared, files, onChange: () => state.view === 'trips' && trips.show() });
const trips = new Trips({ ...shared, files, notifications });
const near = new Near({ ...shared, recent: (place) => trips.recent(place), openMap: goToDeparture });

// --- lines and about ---

/** Opens the figures by hour of a line, or of all together. */
function openHours(line) {
  const toMap = (show) => () => {
    sheet.close();
    openView('map');
    showOnMap({ show, line: line?.line ?? null });
  };
  const planned = line ? kindsOf(engine.timetable, line.line, serviceDay(Date.now() / 1000)) : undefined;
  openSheet(line ? `Line ${line.line}` : 'All lines', el('div', {},
    line ? el('p', {}, endsOf(line)) : null,
    hourChart(engine.history.byHour(line?.id), planned),
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: toMap('late') }, line ? 'Where it runs late' : 'Where they run late'),
      el('button', { type: 'button', onclick: toMap('now') }, 'On the map now'))));
}

function renderFigures() {
  if (state.view === 'lines') {
    renderLines(engine.figures(), state.sort, openHours);
    renderAlertButton();
  }
  if (state.view === 'about') renderSeen();
}

function renderAlertButton() {
  const alerts = engine.alerts?.all(Date.now() / 1000) ?? [];
  $('show-alerts').hidden = !alerts.length;
  if (alerts.length) fill($('show-alerts'), alertCount(alerts), onward());
}
$('show-alerts').addEventListener('click', () => openSheet(...allAlerts(engine.alerts)));

for (const radio of document.querySelectorAll('input[name="sort"]')) {
  radio.addEventListener('change', () => {
    state.sort = radio.value;
    renderFigures();
  });
}

async function renderSeen() {
  const { looks, network, since } = engine.timetable ? engine.figures() : {};
  const { hours, gap } = looks ? (await engine.history.watch(Date.now() / 1000)) ?? {} : {};
  $('seen').replaceChildren(
    el('strong', {}, looks ? `${number(network.seen)} sightings` : 'Nothing counted yet'),
    el('p', {}, looks ? `Since ${onDay(since)}, by this phone alone.` : 'The app starts as soon as it sees vehicles with a known delay.'),
    gap ? el('p', {}, `It noted delays in ${hours} of the last 24 hours. The longest gap was ${gap < 5400 ? span(gap) : `${Math.round(gap / 3600)} hours`}.`) : '',
    state.expires ? el('p', {}, `The app works until ${dayTime(state.expires)}. Renew it from your computer before then.`) : '',
  );
}

// --- tabs ---

function openView(view) {
  state.view = view;
  document.querySelector('.tabs [aria-current]').removeAttribute('aria-current');
  document.querySelector(`.tabs [data-view="${view}"]`).setAttribute('aria-current', 'page');
  for (const one of ['map', 'near', 'trips', 'lines', 'about']) $(`${one}-view`).hidden = one !== view;
  if (view === 'map') {
    map.resize();
    follow();
  }
  if (view === 'near') near.show();
  if (view === 'trips') trips.show();
  if (engine.timetable) renderFigures();
}

// The app opens with the tab that was used last. About is not one to come back to.
const LAST_TAB = 'last-tab.json'; // not tab.json as up to 1.4: if that names a tab they do not have, none of theirs works any more
let isTouched = false;
for (const tab of document.querySelectorAll('.tabs button')) {
  tab.addEventListener('click', () => {
    const { view } = tab.dataset;
    isTouched = true;
    openView(view);
    if (view !== 'about') files.write(LAST_TAB, JSON.stringify(view)).catch((error) => console.warn('this tab was not remembered:', error));
  });
}
files.read(LAST_TAB).then((text) => {
  const view = text && JSON.parse(text);
  const isKnown = Boolean(document.querySelector(`.tabs [data-view="${view}"]`)); // a later version may have more of them
  if (isKnown && !isTouched) openView(view);
}).catch((error) => console.warn('no earlier tab:', error));

/** Opens the trip of a notification that was tapped. That may have started the app, or only have brought it back. */
async function openTapped() {
  const id = await notifications.tapped();
  if (!id) return;
  isTouched = true;
  openView('trips');
  trips.openTapped(id);
}
document.addEventListener('visibilitychange', () => document.hidden || openTapped());
openTapped();
