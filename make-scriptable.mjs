// Puts the whole app into one script for Scriptable, a free app that runs JavaScript on the iPhone: node make-scriptable.mjs
// Opening build/Torino Transit.scriptable on the phone adds it. The .js file holds the same script as plain text.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

const NAME = 'Torino Transit';
const ICON = { color: 'deep-blue', glyph: 'bus' };
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:", // the page is a single file, and Scriptable evaluates code in it
  "style-src 'unsafe-inline'",
  'worker-src blob:',
  'img-src data: blob: https://tiles.openfreemap.org',
  'connect-src https://unpkg.com https://tiles.openfreemap.org',
  "base-uri 'none'",
].join('; ');

const read = (file) => readFile(join(import.meta.dirname, file), 'utf8');

/** Joins a module and everything it imports into one plain script, because the page has no files to import from. */
export async function bundle(entry) {
  const names = new Map(); // file -> the constant that holds what it exports
  const parts = [];
  const add = async (file) => {
    if (file.startsWith('web/vendor/maplibre-gl')) return 'maplibre'; // see scriptable/start.js
    if (names.has(file)) return names.get(file);
    const name = `$${file.replace(/^web\/|\.js$/g, '').replace(/\W/g, '_')}`;
    names.set(file, name);
    let code = await read(file);
    for (const [line, wanted, path] of code.matchAll(/^import (?:\{ (.+) \} from )?'(\..+)';$/gm)) {
      const from = await add(posix.join(posix.dirname(file), path));
      code = code.replace(line, () => (wanted ? `const { ${wanted.replaceAll(' as ', ': ')} } = ${from};` : ''));
    }
    const exports = [];
    code = code.replace(/^export ((?:async )?function|class|const) (\w+)/gm, (_, kind, what) => {
      exports.push(what);
      return `${kind} ${what}`;
    });
    if (/^(import|export)\b|import\.meta|<\/script/m.test(code)) throw new Error(`${file}: cannot be joined`);
    parts.push(`// --- ${file} ---\n\nconst ${name} = (() => {\n${code}\nreturn { ${exports.join(', ')} };\n})();\n`);
    return name;
  };
  await add(entry);
  return parts.join('\n');
}

/** What the page needs to know about the map library to fetch exactly the files in web/vendor/. */
async function mapLibrary() {
  const about = { version: (await read('web/vendor/maplibre-gl.mjs')).match(/maplibre-gl-js\/blob\/v([\d.]+)\//)[1] };
  for (const file of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) {
    const content = await readFile(join(import.meta.dirname, 'web/vendor', file));
    about[file] = `sha384-${createHash('sha384').update(content).digest('base64')}`;
  }
  return about;
}

export async function makePage() {
  const app = `
  <script type="text/plain" id="convert-worker">
${await bundle('web/core/convert-worker.js')}</script>
  <script>
(async () => {
'use strict';
const MAPLIBRE = ${JSON.stringify(await mapLibrary(), null, 2)};

${await read('scriptable/bridge.js')}
${await read('scriptable/start.js')}
${await bundle('web/app.js')}
})().catch((error) => {
  console.error(error);
  document.getElementById('notice').textContent = "The map didn't load. Check the phone's connection, then open the app again.";
});
  </script>`;
  const style = await read('web/style.css');
  const page = (await read('web/index.html'))
    .replace(/(Content-Security-Policy" content=")[^"]+/, (_, start) => start + POLICY)
    .replace(/^ *<link .+\n/gm, '')
    .replace('</head>', () => `  <style>\n${style}  </style>\n</head>`)
    .replace(/ *<script type="module" src="app\.js"><\/script>/, () => app);
  const outside = page.match(/<[^>]+ (?:src|href)="(?!https:)[^"]*"/); // a single page has no files next to it
  if (outside || !page.includes(POLICY) || !page.includes(app)) throw new Error(`index.html has changed: ${outside ?? 'a part is missing'}`);
  return page;
}

export async function makeScript(page) {
  const text = `\`${page.replace(/[\\`]|\$\{/g, '\\$&')}\``;
  return (await read('scriptable/script.js')).replace("'{{page}}'", () => text);
}

if (process.argv[1] === import.meta.filename) {
  const script = await makeScript(await makePage());
  const header = [
    '// Variables used by Scriptable.',
    '// These must be at the very top of the file. Do not edit.',
    `// icon-color: ${ICON.color}; icon-glyph: ${ICON.glyph};`,
  ].join('\n');
  const build = join(import.meta.dirname, 'build');
  await mkdir(build, { recursive: true });
  await writeFile(join(build, `${NAME}.js`), `${header}\n\n${script}`);
  await writeFile(join(build, `${NAME}.scriptable`), JSON.stringify(
    { always_run_in_app: false, icon: ICON, name: NAME, script, share_sheet_inputs: [] }, null, 2));
  console.log(`build/${NAME}.scriptable, ${Math.round(script.length / 1000)} KB`);
}
