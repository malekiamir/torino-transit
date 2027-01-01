// The live map: one marker per vehicle that moves along with it and points the way it goes, and a thick line joining the ones
// that are bunched up.
// Below them the path and stops of a line or a trip. Or, instead of the vehicles, how often they ran late or early in each
// area over the last weeks.

import { AttributionControl, GeolocateControl, LngLatBounds, Map as MapView, setWorkerUrl } from './vendor/maplibre-gl.mjs';
import { addressOf } from './address.js';
import { Motion } from './core/motion.js';
import { shortHeading } from './core/timetable.js';
import { apart, percent } from './format.js';
import { arrow, beak, beakAt, dot, pill } from './markers.js';

// MapLibre finds this file by itself only on pages that start with http, which the app's own do not. iOS can forget its
// address while the app is in the background.
const findWorker = () => document.hidden || setWorkerUrl(addressOf('vendor/maplibre-gl-worker.mjs'));
setWorkerUrl(addressOf('vendor/maplibre-gl-worker.mjs'));
document.addEventListener('visibilitychange', findWorker);

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const THEMES = {
  light: { early: '#257de0', late: '#ec4647', ontime: '#3a3a3a', none: '#ffffff', ring: '#ffffff', ink: '#191919', label: '#ffffff', quiet: '#666666', path: '#7a7a7a', passed: '#c6c6c6' },
  dark: { early: '#338ced', late: '#eb6263', ontime: '#d0d0d0', none: '#191919', ring: '#191919', ink: '#efefef', label: '#191919', quiet: '#9c9c9c', path: '#8a8a8a', passed: '#4a4a4a' },
};
const CENTRE = [7.6785, 45.0665];
const LABELS_FROM = 12; // below this zoom, markers shrink to arrows without a name
const HEADINGS_FROM = 14.5; // from this zoom on, there is room to say where vehicles go
const STOPS_FROM = 11;
const STOP_NAMES_FROM = 13;
const SHARES_FROM = 13; // from this zoom on, areas say their share in figures as well
const FRAMES = [66, 500]; // ms between two drawings of what moves
const PIXEL = 55_300; // metres in Turin that a pixel stands for at zoom 0; every further zoom halves that
const SPEED = 10; // metres per second
const FONT = ['Noto Sans Regular']; // the map behind has loaded it already
const collection = (features = []) => ({ type: 'FeatureCollection', features });
const point = ({ lat, lon }, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
// The same share always has the same colour, so that two maps can be compared. These are the shares from which the next
// colour starts; the colours are --late-1 to --late-5 in style.css. The two kinds differ, because many more vehicles run over
// a minute early than over five minutes late.
export const STEPS = { late: [0.05, 0.1, 0.2, 0.3], early: [0.15, 0.3, 0.45, 0.6] };
const AREA_STRENGTH = 0.78; // so that the streets below can still be seen
const shade = (kind, n) => getComputedStyle(document.documentElement).getPropertyValue(`--${kind}-${n}`).trim();

const darkMode = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (darkMode.matches ? 'dark' : 'light');
const calm = matchMedia('(prefers-reduced-motion: reduce)'); // then vehicles only move when there is news from GTT
const seconds = () => Date.now() / 1000;

export class LiveMap {
  #motion = new Motion();
  #frame = null; // when something has changed that is not drawn yet
  #later = null; // when the vehicles are drawn next
  #empty = new Set(); // sources with nothing in them
  #drawnPath = null;
  #drawnStops = null;
  #drawnAreas = null;
  #names = []; // the background's layers with names of streets and places
  #styled = false; // whether the background's style has come; without it nothing can be drawn
  #isUnseen = true; // whether nobody has looked at the map since the last picture
  #failed = []; // what could not be fetched of the background: null for the style, or [source, tile]

  /** `onChoose` is called with { vehicle: id }, { stop } or { area: id } for what was tapped, and with {} for nothing. */
  constructor(container, { onChoose, onBackground }) {
    this.onChoose = onChoose;
    this.live = null;
    this.path = null; // { parts, stops } from core/line.js
    this.areas = null; // { kind, cells } instead of the vehicles
    this.line = null; // the only one that is shown
    this.chosen = {}; // as onChoose gives it; a stop may come together with the vehicle whose path it is on, or be where it is awaited, `from`
    this.map = new MapView({
      container,
      style: STYLES[theme()],
      center: CENTRE,
      zoom: 12.6,
      minZoom: 9,
      fadeDuration: 0, // or every vehicle that has moved vanishes for a moment
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new GeolocateControl({ trackUserLocation: true }), 'top-right');
    this.map.addControl(new AttributionControl({ compact: true }), 'top-right');
    // The credit starts open; once the map has settled it folds into its button.
    this.map.once('idle', () => {
      const credit = this.map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      credit.classList.remove('maplibregl-compact-show');
      credit.removeAttribute('open');
    });
    this.map.on('style.load', () => {
      this.#styled = true;
      this.#addLayers();
      onBackground(true);
    });
    this.map.on('error', ({ error, sourceId, tile }) => {
      console.warn(error);
      if (tile) return void this.#failed.push([sourceId, tile.tileID.canonical]); // only a hole in the background
      if (this.#styled && !sourceId) return; // a picture, say
      this.#failed.push(null);
      onBackground(false);
    });
    this.map.on('click', (event) => this.#pick(event.point));
    this.map.on('zoomend', () => this.#draw());
    darkMode.addEventListener('change', () => this.#loadStyle());
    document.addEventListener('visibilitychange', () => (this.#isUnseen = true));
  }

  /** Fetches again what failed of the background, now that there is a connection. MapLibre itself does not. */
  mend() {
    const failed = this.#failed.splice(0);
    if (failed.includes(null)) return void this.#loadStyle();
    for (const [source, tile] of failed) this.map.refreshTiles(source, [tile]);
  }

  #loadStyle() {
    this.#styled = false;
    this.#failed = [];
    this.map.setStyle(STYLES[theme()], { diff: false });
  }

  /** Shows a new picture. The markers glide to their new places, or are there at once if the map was not on the screen. */
  show(live) {
    this.live = live;
    const isOpen = this.map.getContainer().clientWidth > 0;
    this.#motion.see(live, seconds(), { glides: isOpen && !this.#isUnseen && !calm.matches });
    this.#isUnseen = !isOpen;
    this.#draw();
  }

  /** Where the marker of a vehicle is by now, or will be a moment `later`: { lat, lon, course, along }, see core/motion.js. */
  whereIs(vehicle, later = 0) {
    return this.#motion.at(vehicle.id, seconds() + later);
  }

  /** The map has come back onto the screen. Meanwhile, nothing was drawn. */
  resize() {
    this.map.resize();
    this.#draw();
  }

  filterLine(line) {
    this.line = line;
    this.#draw();
  }

  /** Draws a path with its stops under the vehicles, or nothing for null. With `fit` the map shows all of it. */
  showPath(path, { fit = false } = {}) {
    this.path = path;
    this.#draw();
    if (path && fit) this.#fit(path.parts.flatMap((part) => part.points));
  }

  /** Shows areas instead of vehicles: `cells` from core/heat.js, and 'early' or 'late'. Without cells, vehicles again. */
  showAreas(cells, kind) {
    this.areas = cells ? { cells, kind } : null;
    this.#draw();
  }

  /**
   * Marks what is chosen, and with `zoom` goes there: to the middle of what the card leaves free, `covered` being its height. A
   * vehicle and the stop where it is awaited are both in sight then.
   */
  choose(chosen, { zoom = false, covered = 0 } = {}) {
    this.chosen = chosen;
    this.#draw();
    const spot = this.#spot();
    if (!spot || !zoom) return;
    if (chosen.from) this.#fit([spot, chosen.from].map(({ lat, lon }) => [lon, lat]), covered + 50);
    else this.map.flyTo({ center: [spot.lon, spot.lat], zoom: Math.max(15, this.map.getZoom()), offset: [0, -covered / 2] });
  }

  /** The chosen stop or vehicle. */
  #spot() {
    const vehicle = this.live?.vehicles.find((v) => v.id === this.chosen.vehicle);
    return this.chosen.stop ?? (vehicle && this.whereIs(vehicle));
  }

  /** Shows all these points, above what the card covers at the `bottom`. */
  #fit(points, bottom = 230) {
    if (!points.length) return;
    const bounds = new LngLatBounds();
    for (const point of points) bounds.extend(point);
    this.map.fitBounds(bounds, { padding: { top: 120, bottom, left: 50, right: 50 }, maxZoom: 15 });
  }

  #pick(point) {
    if (!this.map.getLayer('vehicle-dots')) return;
    const reach = 16; // fingers are less precise than the markers are small
    const box = [[point.x - reach, point.y - reach], [point.x + reach, point.y + reach]];
    if (this.areas) {
      const under = (where) => this.map.queryRenderedFeatures(where, { layers: ['areas'] })[0]?.properties.id;
      return this.onChoose({ area: under([point.x, point.y]) ?? under(box) });
    }
    const hits = this.map.queryRenderedFeatures(box, { layers: ['vehicle-dots', 'vehicle-pills', 'stops'] });
    const distance = (hit) => {
      const at = this.map.project(hit.geometry.coordinates);
      return Math.hypot(at.x - point.x, at.y - point.y);
    };
    hits.sort((a, b) => distance(a) - distance(b));
    const { id, stop } = hits[0]?.properties ?? {};
    this.onChoose(stop === undefined ? { vehicle: id } : { stop: this.path.stops.find((one) => one.stop.id === stop).stop });
  }

  /** Draws at the next frame, once for all that changes until then. */
  #draw() {
    this.#frame ??= requestAnimationFrame(() => {
      this.#frame = null;
      if (!this.map.getSource('vehicles') || !this.map.getContainer().clientWidth) return; // not ready yet, or another tab is open
      this.#drawAreas();
      this.#drawPath();
      this.#drawVehicles();
    });
  }

  /** Draws the vehicles, and again once the fastest ones have moved by about a pixel. */
  #drawVehicles() {
    clearTimeout(this.#later);
    const [spot, { stop, from: awaited }] = [this.#spot(), this.chosen];
    const marked = spot ? [point(spot, { size: stop ? 16 : 26 }), awaited && point(awaited, { size: 16 })] : [];
    this.#put('chosen', marked.filter(Boolean));
    if (this.areas) {
      for (const id of ['vehicles', 'headings', 'bunches']) this.#put(id, []);
      return;
    }
    if (!this.live) return;
    const zoom = this.map.getZoom();
    const [least, most] = FRAMES;
    if (!calm.matches) this.#later = setTimeout(() => this.#draw(), Math.min(most, Math.max(least, (1000 * PIXEL) / 2 ** zoom / SPEED)));

    const shown = this.live.vehicles.filter((v) => !this.line || v.line === this.line).map((v) => ({ ...v, ...this.whereIs(v) })).filter(this.#isNear());
    const colours = THEMES[theme()];
    const byId = new Map(shown.map((v) => [v.id, v]));
    const paired = new Set(this.live.bunches.flatMap((b) => b.ids));
    const focus = this.live.vehicles.find((v) => v.id === this.chosen.vehicle)?.line; // the others step back, so that its path can be seen
    const faded = (v) => Boolean(focus) && v.line !== focus;
    this.#put('vehicles', shown.flatMap((v, n) => this.#marker(v, n, { colours, pair: paired.has(v.id), faded: faded(v) })));
    const named = zoom < HEADINGS_FROM ? [] : shown.filter((v) => v.to && !faded(v));
    this.#put('headings', named.map((v) => point(v, { to: `To ${shortHeading(v.to)}` })));
    this.#put('bunches', this.live.bunches
      .filter((b) => b.ids.every((id) => byId.has(id)))
      .flatMap((b) => {
        const [from, to] = b.ids.map((id) => byId.get(id));
        const middle = { lat: (from.lat + to.lat) / 2, lon: (from.lon + to.lon) / 2 };
        return [
          { type: 'Feature', geometry: { type: 'LineString', coordinates: [[from.lon, from.lat], [to.lon, to.lat]] }, properties: {} },
          point(middle, { label: apart(b.gap) }),
        ];
      }));
    // A single line has few vehicles, so its labels fit at any zoom.
    const from = this.line ? 0 : LABELS_FROM;
    this.map.setLayerZoomRange('vehicle-pills', from, 24);
    this.map.setLayerZoomRange('vehicle-dots', 0, from);
  }

  /** Gives a source something new to draw. Every time takes a moment, also for nothing. */
  #put(id, features) {
    if (!features.length && this.#empty.has(id)) return;
    if (features.length) this.#empty.delete(id);
    else this.#empty.add(id);
    this.map.getSource(id).setData(collection(features));
  }

  /** Tells what is on the screen or less than half a screen away. The rest need not be drawn while everything moves. */
  #isNear() {
    if (calm.matches) return () => true;
    const bounds = this.map.getBounds();
    const [west, south, east, north] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    const [aside, above] = [(east - west) / 2, (north - south) / 2];
    return ({ lat, lon }) => lon > west - aside && lon < east + aside && lat > south - above && lat < north + above;
  }

  /** A vehicle as it is drawn: the pill with its line, and a beak below that points the way it goes. */
  #marker(v, n, { colours, pair, faded }) {
    const status = v.status ?? 'none';
    const [known, moves] = [status !== 'none', v.course !== undefined];
    const edge = known ? colours.ring : colours.quiet;
    const solid = { fill: known ? colours[status] : colours.quiet, edge: colours.ring };
    const image = (name, make) => {
      if (!this.map.hasImage(name)) this.map.addImage(name, ...make());
      return name;
    };
    const ink = !known ? colours.quiet : status === 'ontime' ? colours.label : '#ffffff';
    const marker = {
      id: v.id,
      icon: image(`${status}${pair ? ' paired' : ''} ${v.line}`, () => pill(v.line, { fill: colours[status], edge: pair ? colours.ink : edge, ink })),
      small: moves ? image(`arrow ${status}`, () => arrow(solid)) : image(`dot ${status}`, () => dot({ fill: colours[status], edge })),
      course: v.course ?? 0,
      turn: 0,
      aside: 0,
      ahead: 0,
      order: 1e4 * ((pair ? 4 : 0) + ['none', 'ontime', 'early', 'late'].indexOf(status)) + 2 * n + 1, // nothing comes between a pill and its beak
      strength: faded ? 0.25 : 1,
    };
    if (!moves) return [point(v, marker)];
    const tip = { beak: true, icon: image(`beak ${status}`, () => beak(solid)), turn: v.course, order: marker.order - 1, ...beakAt(v.line, v.course) };
    return [point(v, { ...marker, ...tip }), point(v, marker)];
  }

  #drawPath() {
    if (this.path === this.#drawnPath) return;
    this.#drawnPath = this.path;
    const { parts, stops } = this.path ?? { parts: [], stops: [] };
    // When letters take long to load, the map may finish an earlier drawing after a later one. So also hide what should be gone.
    for (const id of ['path-edge', 'path', 'stops', 'stop-names']) this.map.setLayoutProperty(id, 'visibility', this.path ? 'visible' : 'none');
    this.map.getSource('path').setData(collection(parts.map(({ points, passed = false }) => (
      { type: 'Feature', geometry: { type: 'LineString', coordinates: points }, properties: { passed } }))));
    const same = JSON.stringify(stops.map(({ stop, ...more }) => [stop.id, more]));
    if (same === this.#drawnStops) return; // the vehicle has only moved on towards the next one
    this.#drawnStops = same;
    this.map.getSource('stops').setData(collection(stops.map(({ stop, end, passed = false }) => point(stop, { stop: stop.id, end, passed }))));
    this.map.getSource('stop-names').setData(collection(
      stops.filter(({ named }) => named).map(({ stop, end, passed = false }) => point(stop, { name: stop.name, end, passed }))));
  }

  #drawAreas() {
    const { areas, chosen: { area } } = this;
    if (this.#drawnAreas?.areas === areas && this.#drawnAreas.area === area) return;
    this.#drawnAreas = { areas, area };
    const { cells = [], kind = 'late' } = areas ?? {};
    const share = (cell) => Math.round(100 * cell[kind]) / 100; // the colour goes by the figure that is written there
    const colours = THEMES[theme()];
    this.map.setPaintProperty('areas', 'fill-color', ['step', ['get', 'share'], shade(kind, 1), ...STEPS[kind].flatMap((from, n) => [from, shade(kind, n + 2)])]);
    // The dark background writes its names in a grey that nobody could read on a colour.
    if (theme() === 'dark') for (const { id, paint } of this.#names) this.map.setPaintProperty(id, 'text-color', this.areas ? colours.ink : paint['text-color']);
    this.map.getSource('areas').setData(collection(cells.map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [cell.corners] },
      properties: { id: cell.id, share: share(cell), chosen: cell.id === area },
    }))));
    this.map.getSource('area-shares').setData(collection(cells.map((cell) => {
      const middle = [0, 1].map((n) => (cell.corners[0][n] + cell.corners[3][n]) / 2); // opposite corners
      return { type: 'Feature', geometry: { type: 'Point', coordinates: middle }, properties: { label: percent(cell[kind]), share: share(cell) } };
    })));
  }

  #addLayers() {
    const { map } = this;
    const colours = THEMES[theme()];
    // Names have sources of their own, so that nothing else waits for letters to load.
    for (const id of ['areas', 'area-shares', 'path', 'stops', 'stop-names', 'bunches', 'vehicles', 'headings', 'chosen']) map.addSource(id, { type: 'geojson', data: collection() });

    const all = map.getStyle().layers;
    this.#names = all.filter((layer) => ['place', 'transportation_name'].includes(layer['source-layer']) && layer.paint?.['text-color']);
    const lastStreet = all.findLastIndex((layer) => layer['source-layer'] === 'transportation');
    const above = all.slice(lastStreet).find((layer) => layer.type === 'symbol')?.id; // areas cover the streets, but not their names
    map.addLayer({ id: 'areas', type: 'fill', source: 'areas', paint: { 'fill-antialias': false, 'fill-opacity': AREA_STRENGTH } }, above);
    map.addLayer({ id: 'area-edges', type: 'line', source: 'areas', paint: { 'line-color': colours.ring, 'line-width': 1.5 } }, above);
    map.addLayer({ id: 'area-chosen', type: 'line', source: 'areas', filter: ['==', ['get', 'chosen'], true], paint: { 'line-color': colours.ink, 'line-width': 3 } });

    map.addLayer({
      id: 'area-shares', type: 'symbol', source: 'area-shares', minzoom: SHARES_FROM,
      layout: { 'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': 13, 'symbol-sort-key': ['-', ['get', 'share']] },
      paint: { 'text-color': colours.ink, 'text-halo-color': colours.ring, 'text-halo-width': 1.25 },
    });

    const round = { 'line-cap': 'round', 'line-join': 'round' };
    const passed = (yes, no) => ['case', ['get', 'passed'], yes, no];
    const grow = (small, large) => ['interpolate', ['linear'], ['zoom'], 10, small, 16, large];
    map.addLayer({ id: 'path-edge', type: 'line', source: 'path', layout: round, paint: { 'line-color': colours.ring, 'line-width': grow(5, 10) } });
    map.addLayer({
      id: 'path', type: 'line', source: 'path', layout: { ...round, 'line-sort-key': passed(0, 1) },
      paint: { 'line-color': passed(colours.passed, colours.path), 'line-width': grow(2.5, 6) },
    });
    const isEnd = ['get', 'end'];
    map.addLayer({
      id: 'stops', type: 'circle', source: 'stops', filter: ['any', isEnd, ['>=', ['zoom'], STOPS_FROM]],
      layout: { 'circle-sort-key': ['case', isEnd, 1, 0] },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['case', isEnd, 4, 1.5], 16, ['case', isEnd, 8, 6]],
        'circle-color': colours.ring,
        'circle-stroke-color': passed(colours.passed, colours.ink),
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', isEnd, 2, 1], 16, ['case', isEnd, 3, 2]],
      },
    });
    map.addLayer({
      id: 'stop-names', type: 'symbol', source: 'stop-names', filter: ['any', isEnd, ['>=', ['zoom'], STOP_NAMES_FROM]],
      layout: {
        'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['case', isEnd, 14, 12.5], 'text-max-width': 8, 'symbol-sort-key': ['case', isEnd, 0, 1],
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.8, 'text-justify': 'auto',
      },
      paint: { 'text-color': passed(colours.quiet, colours.ink), 'text-halo-color': colours.ring, 'text-halo-width': 1.75 },
    });
    map.addLayer({ id: 'bunch-edge', type: 'line', source: 'bunches', layout: round, paint: { 'line-color': colours.ring, 'line-width': 11 } });
    map.addLayer({ id: 'bunch-link', type: 'line', source: 'bunches', layout: round, paint: { 'line-color': colours.ink, 'line-width': 7 } });
    map.addLayer({ id: 'chosen', type: 'circle', source: 'chosen', paint: { 'circle-radius': ['get', 'size'], 'circle-color': colours.ink, 'circle-opacity': 0.18 } });
    const onTop = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'order'] };
    const isPill = ['!', ['has', 'beak']];
    // The offset is a pair of numbers, but the properties of a marker cannot be lists.
    const ramp = (what, make) => ['interpolate', ['linear'], ['get', what], -99, make(-99), 99, make(99)];
    const offset = ramp('aside', (x) => ramp('ahead', (y) => ['literal', [x, -y]]));
    map.addLayer({
      id: 'vehicle-dots', type: 'symbol', source: 'vehicles', maxzoom: LABELS_FROM, filter: isPill,
      layout: { ...onTop, 'icon-image': ['get', 'small'], 'icon-rotate': ['get', 'course'] },
      paint: { 'icon-opacity': ['get', 'strength'] },
    });
    map.addLayer({
      id: 'vehicle-pills', type: 'symbol', source: 'vehicles', minzoom: LABELS_FROM,
      layout: { ...onTop, 'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'turn'], 'icon-offset': offset },
      paint: { 'icon-opacity': ['get', 'strength'] },
    });
    map.addLayer({
      id: 'headings', type: 'symbol', source: 'headings', minzoom: HEADINGS_FROM,
      layout: {
        'text-field': ['get', 'to'], 'text-font': FONT, 'text-size': 12, 'text-max-width': 9, 'text-justify': 'auto',
        'text-variable-anchor-offset': ['left', [2.9, 0], 'right', [-2.9, 0], 'top', [0, 1.9], 'bottom', [0, -1.9]],
      },
      paint: { 'text-color': colours.ink, 'text-halo-color': colours.ring, 'text-halo-width': 1.75 },
    });
    map.addLayer({
      id: 'bunch-label', type: 'symbol', source: 'bunches', minzoom: 13, filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 13,
        'text-anchor': 'left', 'text-offset': [2.3, 0], 'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': colours.ink, 'text-halo-color': colours.ring, 'text-halo-width': 2 },
    });
    this.#empty.clear();
    this.#drawnPath = this.#drawnStops = this.#drawnAreas = null;
    this.#draw();
  }
}
