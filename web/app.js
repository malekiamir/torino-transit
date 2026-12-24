// Starts the app: looks at the city while it is on screen, and wires up the tabs, sheets and vehicle card.

import './location.js';
import { addressOf } from './address.js';
import { Engine } from './core/engine.js';
import { files } from './files.js';
import { apart, byLine, clock, dayTime, delayText, el, modeName, number, onDay, span } from './format.js';
import { renderLines } from './lines.js';
import { LiveMap } from './map.js';

const LOOK_EVERY = 20_000;
const OLD_AFTER = 120; // seconds without news from GTT before saying so
const WARN_BEFORE = 2 * 86_400; // seconds before the app has to be renewed

const $ = (id) => document.getElementById(id);
const state = { live: null, online: true, mapProblem: false, selected: null, sort: 'number', view: 'map', expires: null };

const map = new LiveMap($('map'), {
  onSelect: select,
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
let started = null;
const start = () => (started ??= engine.start().catch((error) => {
  started = null; // the next look tries again
  throw error;
}));

let looking = null;
const refresh = () => (looking ??= look().finally(() => (looking = null)));

async function look() {
  try {
    await start();
    await engine.catchUp();
    state.live = await engine.look();
    state.online = true;
    map.show(state.live);
    renderVehicle();
    renderBunchButton();
    renderFigures();
  } catch (error) {
    console.warn(error);
    state.online = false;
  }
  renderNotice();
}

let timer;
function wake() {
  clearInterval(timer);
  if (document.hidden) return;
  refresh();
  timer = setInterval(refresh, LOOK_EVERY);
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
  if (!live && engine.updating) text = "Getting GTT's timetable, about 30 MB. Only the first start takes this long.";
  else if (!state.online) text = live ? `No connection. Showing ${clock(live.at)}.` : "Can't reach GTT. Check the phone's connection.";
  else if (!live) text = 'Starting up…';
  else if (now - live.at > OLD_AFTER) text = `GTT's live feed has stopped. Showing ${clock(live.at)}.`;
  else if (!live.vehicles.length) text = 'No buses or trams are reporting right now.';
  else if (!live.vehicles.some((v) => v.to)) text = 'GTT only sends positions right now, so delays are unknown.'; // seen after midnight
  else if (state.mapProblem) text = "The map background didn't load. Check the phone's connection.";
  else if (engine.updating) text = "Getting GTT's new timetable…";
  else if (expires && expires - now < WARN_BEFORE) text = `This app stops working on ${dayTime(expires)}. Renew it from your computer.`;
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

// --- vehicle card ---

function select(id) {
  state.selected = id;
  map.select(id);
  renderVehicle();
}

function renderVehicle() {
  const card = $('vehicle');
  const v = state.live?.vehicles.find((candidate) => candidate.id === state.selected);
  card.hidden = !v;
  if (!v) return;
  const mode = modeName[v.mode] ?? 'Vehicle';
  const parts = [
    el('div', { class: 'card-head' }, el('span', { class: 'pill' }, v.line), el('strong', {}, v.to ? `To ${v.to}` : mode)),
    el('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => select(null) }, cross()),
    el('div', { class: 'state' }, el('i', { class: `dot ${v.status ?? 'none'}` }), headline(v)),
  ];
  if (v.next) {
    const wait = Math.round((v.eta - state.live.at) / 60);
    parts.push(el('p', {}, `Next stop: ${v.next}, ${wait < 1 ? 'arriving now' : `in about ${wait} min`}`));
  }
  parts.push(el('p', {}, `${mode} ${v.id}, position from ${clock(v.fix)}`));
  const pair = state.live.bunches.find((b) => b.ids.includes(v.id));
  if (pair) parts.push(el('p', { class: 'alert' }, `${pairText(pair, v.id, mode)} Planned gap: ${span(pair.planned)}.`));
  card.replaceChildren(...parts);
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

const cross = () => $('close-sheet').firstElementChild.cloneNode(true);

// --- sheets ---

const sheet = $('sheet');
function openSheet(title, content) {
  $('sheet-title').textContent = title;
  $('sheet-body').replaceChildren(content);
  sheet.showModal();
}
$('close-sheet').addEventListener('click', () => sheet.close());
sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());

$('pick-line').addEventListener('click', () => {
  const counts = new Map();
  for (const v of state.live?.vehicles ?? []) counts.set(v.line, (counts.get(v.line) ?? 0) + 1);
  const choose = (line) => () => {
    $('picked-line').textContent = line ? `Line ${line}` : 'All lines';
    select(null);
    map.filterLine(line);
    renderBunchButton();
    sheet.close();
  };
  const option = (label, count, line) =>
    el('button', { type: 'button', 'aria-pressed': String(map.line === line), class: line ? '' : 'wide', onclick: choose(line) },
      label, line ? el('small', {}, `${count} live`) : null);
  openSheet('Choose a line', el('div', { class: 'line-grid' },
    option('All lines', 0, null),
    ...[...counts.keys()].sort(byLine).map((line) => option(line, counts.get(line), line))));
});

const shownBunches = () => (state.live?.bunches ?? []).filter((b) => !map.line || b.line === map.line);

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
        state.selected = b.ids[0];
        map.select(b.ids[0], { zoom: true });
        renderVehicle();
      },
    },
    el('span', { class: 'pill' }, b.line),
    el('span', {}, el('strong', {}, `${apart(b.gap)}, not ${span(b.planned)} as planned`), el('small', {}, `To ${b.to}`)))));
  openSheet('Running too close together', el('ul', { class: 'bunch-list' }, ...rows));
});

// --- lines and about ---

function renderFigures() {
  if (state.view === 'lines') renderLines(engine.figures(), state.sort);
  if (state.view === 'about') renderSeen();
}

for (const radio of document.querySelectorAll('input[name="sort"]')) {
  radio.addEventListener('change', () => {
    state.sort = radio.value;
    renderFigures();
  });
}

function renderSeen() {
  const { looks, network, since } = engine.timetable ? engine.figures() : {};
  $('seen').replaceChildren(
    el('strong', {}, looks ? `${number(network.seen)} sightings in ${number(looks)} ${looks === 1 ? 'look' : 'looks'}` : 'Nothing counted yet'),
    el('p', {}, looks ? `Since ${onDay(since)}, by this phone alone.` : 'The app starts as soon as it sees vehicles with a known delay.'),
    state.expires ? el('p', {}, `The app works until ${dayTime(state.expires)}. Renew it from your computer before then.`) : '',
  );
}

// --- tabs ---

for (const tab of document.querySelectorAll('.tabs button')) {
  tab.addEventListener('click', () => {
    state.view = tab.dataset.view;
    document.querySelector('.tabs [aria-current]').removeAttribute('aria-current');
    tab.setAttribute('aria-current', 'page');
    for (const view of ['map', 'lines', 'about']) $(`${view}-view`).hidden = view !== state.view;
    if (state.view === 'map') map.map.resize();
    if (engine.timetable) renderFigures();
  });
}
