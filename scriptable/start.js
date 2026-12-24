// Gets the page ready in Scriptable. make-scriptable.mjs puts this between bridge.js and the app's own code.

/**
 * A file of MapLibre, which draws the map. It is too big to carry along, so the browser fetches it once and keeps it. It
 * refuses a file that differs in any way from the one this app was made with.
 */
async function library(file) {
  const address = `https://unpkg.com/maplibre-gl@${MAPLIBRE.version}/dist/${file}`;
  return (await fetch(address, { integrity: MAPLIBRE[file] })).blob();
}
const [code, worker, look] = await Promise.all(['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'].map(library));

const maplibre = await import(URL.createObjectURL(code));
const style = document.createElement('style');
style.textContent = await look.text();
document.head.prepend(style);

const converter = new Blob([document.getElementById('convert-worker').textContent], { type: 'text/javascript' });
window.scriptable.files = {
  'vendor/maplibre-gl-worker.mjs': URL.createObjectURL(worker),
  'core/convert-worker.js': URL.createObjectURL(converter),
};

document.getElementById('while-closed').textContent = 'and whenever iOS refreshes its widget, if you have one on your Home Screen';
