#!/bin/bash
# Uses the app in the iPhone simulator on a Mac, and keeps pictures of it. Give it the built app and an output folder.
set -euo pipefail
app=$1 id=app.torinotransit
mkdir -p "$2"
out=$(cd "$2" && pwd)

phone=$(xcrun simctl create Trial "iPhone 17")
trap 'xcrun simctl shutdown "$phone"; xcrun simctl delete "$phone"' EXIT
xcrun simctl boot "$phone"
xcrun simctl bootstatus "$phone" -b > /dev/null
xcrun simctl install "$phone" "$app"
xcrun simctl privacy "$phone" grant location "$id"
xcrun simctl location "$phone" set 45.0665,7.6785

try() { # name, script to run in the page
  local log="$out/$1.txt"
  SIMCTL_CHILD_TRY="$2" xcrun simctl launch --terminate-running-process --stderr="$log" "$phone" "$id" > /dev/null
  for _ in $(seq 90); do grep -q ^DONE "$log" 2> /dev/null && break; sleep 1; done
  xcrun simctl io "$phone" screenshot "$out/$1.png" 2> /dev/null
  echo "== $1"; cat "$log"
}

# Helpers for the scripts below.
wait='const $ = (s) => document.querySelector(s); const sleep = (s) => new Promise((go) => setTimeout(go, s * 1000));
const live = async () => { for (let n = 0; n < 60 && !$("#notice").hidden; n++) await sleep(0.5); };'

try map "$wait const from = Date.now(); await live(); const took = Date.now() - from; await sleep(8);
  return \`live after \${took} ms, notice: \${\$('#notice').textContent || 'none'}, secure: \${isSecureContext}\`;"
try lines "$wait await live(); \$('[data-view=lines]').click(); await sleep(1); return \$('#lines-note').textContent;"
try location "$wait await live(); \$('.maplibregl-ctrl-geolocate').click(); await sleep(6);
  return \`blue dot: \${!!\$('.maplibregl-user-location-dot')}\`;"
try timetable "const from = Date.now(); const worker = new Worker('core/convert-worker.js', { type: 'module' });
  worker.postMessage({ address: new URL('gtt/timetable', document.baseURI).href, version: 'trial' });
  const { text, error } = await new Promise((done) => { worker.onmessage = (event) => done(event.data); worker.onerror = (event) => done({ error: event.message }); });
  return error ?? \`\${Object.keys(JSON.parse(text).trips).length} trips converted in \${Date.now() - from} ms\`;"
export SIMCTL_CHILD_LOOK=1 # fetch once as if in the background, then see whether the next start goes through it
try background "return (await (await fetch('saved/')).json()).join(', ');"
unset SIMCTL_CHILD_LOOK
try about "$wait await live(); \$('[data-view=about]').click(); await sleep(1);
  return \`\${\$('#seen').innerText} | files: \${(await (await fetch('saved/')).json()).join(', ')}\`;"
xcrun simctl ui "$phone" appearance dark
try dark "$wait await live(); await sleep(6); return 'dark';"
