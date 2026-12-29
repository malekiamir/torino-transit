#!/bin/bash
# Uses the app in the iPhone simulator on a Mac, and keeps pictures of it. Give it the built app and an output folder.
# GitHub's Macs are virtual, and their graphics driver crashes when the map draws. So there the pictures stay white or
# lack the map, and only the written results count.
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

failed=0
try() { # name, what the result has to contain, script to run in the page
  local log="$out/$1.txt"
  SIMCTL_CHILD_TRY="$3" xcrun simctl launch --terminate-running-process --stderr="$log" "$phone" "$id" > /dev/null
  for _ in $(seq 90); do grep -q ^DONE "$log" 2> /dev/null && break; sleep 1; done
  xcrun simctl io "$phone" screenshot "$out/$1.png" 2> /dev/null
  echo "== $1"; cat "$log"
  # The map's style causes a few harmless warnings, which do not say "error".
  if ! grep -Eq "^DONE .*$2" "$log" || grep -Eqi "^PAGE.*error" "$log"; then echo "FAILED: $1"; failed=1; fi
}

# Helpers for the scripts below. The notice stays up until there is something to show.
wait='const $ = (s) => document.querySelector(s); const sleep = (s) => new Promise((go) => setTimeout(go, s * 1000));
const until = async (done) => { for (let n = 0; n < 60 && !done(); n++) await sleep(0.5); };
const from = Date.now(); await until(() => $("#notice").hidden); const took = Date.now() - from;
const saved = async () => (await (await fetch("saved/")).json()).join(", ");'

try timetable '[0-9]{5} trips' "const from = Date.now(); const worker = new Worker('core/convert-worker.js', { type: 'module' });
  const zip = await (await fetch('gtt/timetable')).arrayBuffer(); worker.postMessage({ zip, version: 'trial' }, [zip]);
  const { text, error } = await new Promise((done) => { worker.onmessage = (event) => done(event.data); worker.onerror = (event) => done({ error: event.message }); });
  return error ?? \`\${Object.keys(JSON.parse(text).trips).length} trips converted in \${Date.now() - from} ms\`;"
try start 'notice: none, secure: true' "$wait
  return \`live after \${took} ms, notice: \${\$('#notice').textContent || 'none'}, secure: \${isSecureContext}\`;"
try lines '[0-9]' "$wait \$('[data-view=lines]').click(); await sleep(1);
  return \`\${\$('#lines-note').textContent} \${document.querySelectorAll('#line-list li').length} lines\`;"
try location 'blue dot: true' "$wait await until(() => \$('.maplibregl-ctrl-geolocate')); \$('.maplibregl-ctrl-geolocate').click(); await sleep(6);
  return \`blue dot: \${!!\$('.maplibregl-user-location-dot')}\`;"
export SIMCTL_CHILD_LOOK=1 # look once as if in the background, then see whether the next start has counted it
try background 'look-.*vehicle_position' "return (await (await fetch('saved/')).json()).join(', ');"
unset SIMCTL_CHILD_LOOK
try about 'files: .*seen-[0-9-]*.json' "$wait \$('[data-view=about]').click(); await sleep(1);
  return \`\${\$('#seen').innerText.replaceAll('\\n', ' ')} files: \${await saved()}\`;"
xcrun simctl ui "$phone" appearance dark
try dark 'dark' "$wait await sleep(6); return 'dark';"
exit $failed
