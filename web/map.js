// The live map: one marker per vehicle, and a thick line joining the ones that are bunched up.

import { AttributionControl, GeolocateControl, LngLatBounds, Map as MapView, setWorkerUrl } from './vendor/maplibre-gl.mjs';
import { addressOf } from './address.js';
import { apart } from './format.js';

// MapLibre finds this file by itself only on pages that start with http, which the app's own do not.
setWorkerUrl(addressOf('vendor/maplibre-gl-worker.mjs'));

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const THEMES = {
  light: { early: '#257de0', late: '#ec4647', ontime: '#555555', none: '#ffffff', ring: '#ffffff', ink: '#191919', label: '#ffffff', quiet: '#666666' },
  dark: { early: '#338ced', late: '#eb6263', ontime: '#d0d0d0', none: '#191919', ring: '#191919', ink: '#efefef', label: '#191919', quiet: '#9c9c9c' },
};
const CENTRE = [7.6785, 45.0665];
const LABELS_FROM = 12; // below this zoom, markers shrink to dots
const EMPTY = { type: 'FeatureCollection', features: [] };

const darkMode = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (darkMode.matches ? 'dark' : 'light');

export class LiveMap {
  constructor(container, { onSelect, onBackground }) {
    this.onSelect = onSelect;
    this.live = null;
    this.line = null;
    this.selected = null;
    this.map = new MapView({
      container,
      style: STYLES[theme()],
      center: CENTRE,
      zoom: 12.6,
      minZoom: 9,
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
    let styled = false;
    this.map.on('style.load', () => {
      styled = true;
      this.#addLayers();
      onBackground(true);
    });
    this.map.on('error', ({ error }) => {
      console.warn(error);
      if (!styled) onBackground(false); // a missing tile is harmless, a missing style means no map at all
    });
    this.map.on('click', (event) => this.#pick(event.point));
    darkMode.addEventListener('change', () => this.map.setStyle(STYLES[theme()], { diff: false }));
  }

  show(live) {
    this.live = live;
    this.#draw();
  }

  filterLine(line) {
    this.line = line;
    this.#draw();
    if (line) this.#fit(this.live.vehicles.filter((v) => v.line === line));
  }

  select(id, { zoom = false } = {}) {
    this.selected = id;
    this.#draw();
    const vehicle = this.live?.vehicles.find((v) => v.id === id);
    if (vehicle && zoom) this.map.flyTo({ center: [vehicle.lon, vehicle.lat], zoom: Math.max(15, this.map.getZoom()) });
  }

  #fit(vehicles) {
    if (!vehicles.length) return;
    const bounds = new LngLatBounds();
    for (const v of vehicles) bounds.extend([v.lon, v.lat]);
    this.map.fitBounds(bounds, { padding: { top: 120, bottom: 90, left: 50, right: 50 }, maxZoom: 15 });
  }

  #pick(point) {
    if (!this.map.getLayer('vehicle-dots')) return;
    const reach = 16; // fingers are less precise than the markers are small
    const box = [[point.x - reach, point.y - reach], [point.x + reach, point.y + reach]];
    const hits = this.map.queryRenderedFeatures(box, { layers: ['vehicle-dots', 'vehicle-pills'] });
    const distance = (hit) => {
      const at = this.map.project(hit.geometry.coordinates);
      return Math.hypot(at.x - point.x, at.y - point.y);
    };
    hits.sort((a, b) => distance(a) - distance(b));
    this.onSelect(hits[0]?.properties.id ?? null);
  }

  #draw() {
    const vehicles = this.map.getSource('vehicles');
    if (!vehicles || !this.live) return;
    const shown = this.live.vehicles.filter((v) => !this.line || v.line === this.line);
    const colours = THEMES[theme()];
    const byId = new Map(this.live.vehicles.map((v) => [v.id, v]));
    const paired = new Set(this.live.bunches.flatMap((b) => b.ids));
    vehicles.setData({
      type: 'FeatureCollection',
      features: shown.map((v) => {
        const status = v.status ?? 'none';
        const pair = paired.has(v.id);
        const edge = status === 'none' ? colours.quiet : colours.ring;
        const icon = `${status}${pair ? ' paired' : ''} ${v.line}`;
        if (!this.map.hasImage(icon)) {
          const ink = status === 'none' ? colours.quiet : status === 'ontime' ? colours.label : '#ffffff';
          this.map.addImage(icon, ...pill(v.line, colours[status], pair ? colours.ink : edge, ink));
        }
        const order = (pair ? 4 : 0) + ['none', 'ontime', 'early', 'late'].indexOf(status);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [v.lon, v.lat] },
          properties: { id: v.id, icon, order, edge, fill: colours[status] },
        };
      }),
    });
    this.map.getSource('bunches').setData({
      type: 'FeatureCollection',
      features: this.live.bunches
        .filter((b) => (!this.line || b.line === this.line) && b.ids.every((id) => byId.has(id)))
        .flatMap((b) => {
          const [from, to] = b.ids.map((id) => [byId.get(id).lon, byId.get(id).lat]);
          const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
          return [
            { type: 'Feature', geometry: { type: 'LineString', coordinates: [from, to] }, properties: {} },
            { type: 'Feature', geometry: { type: 'Point', coordinates: middle }, properties: { label: apart(b.gap) } },
          ];
        }),
    });
    const chosen = byId.get(this.selected);
    this.map.getSource('selected').setData(
      chosen ? { type: 'Feature', geometry: { type: 'Point', coordinates: [chosen.lon, chosen.lat] }, properties: {} } : EMPTY,
    );
    // A single line has few vehicles, so its labels fit at any zoom.
    const from = this.line ? 0 : LABELS_FROM;
    this.map.setLayerZoomRange('vehicle-pills', from, 24);
    this.map.setLayerZoomRange('vehicle-dots', 0, from);
  }

  #addLayers() {
    const { map } = this;
    const colours = THEMES[theme()];
    for (const id of ['bunches', 'vehicles', 'selected']) map.addSource(id, { type: 'geojson', data: EMPTY });

    const round = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'bunch-edge', type: 'line', source: 'bunches', layout: round, paint: { 'line-color': colours.ring, 'line-width': 11 } });
    map.addLayer({ id: 'bunch-link', type: 'line', source: 'bunches', layout: round, paint: { 'line-color': colours.ink, 'line-width': 7 } });
    map.addLayer({ id: 'selected', type: 'circle', source: 'selected', paint: { 'circle-radius': 26, 'circle-color': colours.ink, 'circle-opacity': 0.18 } });
    map.addLayer({
      id: 'vehicle-dots', type: 'circle', source: 'vehicles', maxzoom: LABELS_FROM,
      layout: { 'circle-sort-key': ['get', 'order'] },
      paint: { 'circle-radius': 5, 'circle-color': ['get', 'fill'], 'circle-stroke-width': 1.5, 'circle-stroke-color': ['get', 'edge'] },
    });
    map.addLayer({
      id: 'vehicle-pills', type: 'symbol', source: 'vehicles', minzoom: LABELS_FROM,
      layout: {
        'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'symbol-sort-key': ['get', 'order'],
      },
    });
    map.addLayer({
      id: 'bunch-label', type: 'symbol', source: 'bunches', minzoom: 13, filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 13,
        'text-anchor': 'left', 'text-offset': [2.3, 0], 'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': colours.ink, 'text-halo-color': colours.ring, 'text-halo-width': 2 },
    });
    this.#draw();
  }
}

/** A rounded marker with the line's name on it, as one picture: whichever marker is on top hides all of the one below. */
function pill(name, fill, edge, ink) {
  const [height, scale] = [24, 3];
  const font = '700 12.5px system-ui, -apple-system, "Segoe UI", sans-serif';
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.font = font;
  const width = Math.max(26, Math.ceil(pen.measureText(name).width) + 14);
  canvas.width = width * scale; // this also resets the pen
  canvas.height = height * scale;
  pen.scale(scale, scale);
  for (const [colour, inset] of [[edge, 0], [fill, 2]]) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.roundRect(inset, inset, width - 2 * inset, height - 2 * inset, height / 2 - inset);
    pen.fill();
  }
  pen.font = font;
  pen.fillStyle = ink;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(name, width / 2, height / 2 + 0.5);
  return [pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: scale }];
}
