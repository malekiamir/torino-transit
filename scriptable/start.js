// Gets the page ready in Scriptable. make-scriptable.mjs puts this between bridge.js and the app's own code.

/**
 * A file of MapLibre, which draws the map. It is too big to carry along, so the browser fetches it once and keeps it. It
 * refuses a file that differs in any way from the one this app was made with.
 */
async function library(file, tries = 3) {
  const address = `https://unpkg.com/maplibre-gl@${MAPLIBRE.version}/dist/${file}`;
  try {
    return await (await fetch(address, { integrity: MAPLIBRE[file] })).blob();
  } catch (error) {
    if (tries === 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1500)); // unpkg.com has hiccups, and nothing works without these files
    return library(file, tries - 1);
  }
}
const [code, worker, look] = await Promise.all(['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'].map((file) => library(file)));

const maplibre = await import(URL.createObjectURL(code));
const style = document.createElement('style');
style.textContent = await look.text();
document.head.prepend(style);

// The code of the workers. Its address is made when it is asked for, because iOS can forget earlier ones in the background.
const workers = {
  'vendor/maplibre-gl-worker.mjs': await worker.text(),
  'core/convert-worker.js': document.getElementById('convert-worker').textContent,
};
window.scriptable.addressOf = (file) => URL.createObjectURL(new Blob([workers[file]], { type: 'text/javascript' }));

document.getElementById('while-closed').textContent = 'and whenever iOS refreshes its widget, if you have one on your Home Screen';
