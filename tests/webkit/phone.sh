#!/bin/bash
# Runs the finished Scriptable script in the iPhone simulator on a Mac and takes pictures. Give it an output folder.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1" && out=$(cd "$1" && pwd)
app="$out/../StandIn.app" id=app.torinotransit.standin

# The user's iPhone first, and one that surely exists second.
runtime=com.apple.CoreSimulator.SimRuntime.iOS-27-2
phone=$(xcrun simctl create Trial "iPhone 14 Pro Max" $runtime || xcrun simctl create Trial "iPhone 17" $runtime) || exit 1
xcrun simctl boot "$phone" &

rm -rf "$app" && mkdir -p "$app"
xcrun -sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -target arm64-apple-ios26.0-simulator \
  -module-name StandIn "$here/phone.swift" -o "$app/StandIn" 2>&1 | grep -A6 'error:' && exit 1
cp "$here/phone.plist" "$app/Info.plist"
cp "$here/stand-in.js" "$here/../../build/Torino Transit.js" "$app"
codesign --force --sign - "$app" || exit 1

wait
xcrun simctl bootstatus "$phone" -b | tail -1
xcrun simctl list devices booted | grep -A3 iOS
xcrun simctl install "$phone" "$app" || exit 1

for variant in control as-is shown-first layout as-is-map control-again; do
  log="$out/$variant.txt"
  SIMCTL_CHILD_VARIANT=$variant xcrun simctl launch --terminate-running-process --stderr="$log" "$phone" $id > /dev/null
  shots=5 pictures=""
  [[ $variant == control* ]] && shots=2
  [[ $variant == as-is ]] && shots=9 # the first start fetches the timetable
  for shot in $(seq $shots); do
    sleep 2
    xcrun simctl io "$phone" screenshot --type=jpeg "$out/$variant-$shot.jpg" 2> /dev/null
    pictures+="$(date -u +%T) picture $shot, "
  done
  echo "== $variant: $pictures"; cut -c 1-420 "$log"
done
cp ~/Library/Logs/DiagnosticReports/*.ips "$out/" 2> /dev/null
perl -e 'alarm 60; exec @ARGV' xcrun simctl spawn "$phone" log show --last 6m --style compact \
  --predicate 'subsystem == "com.apple.WebKit"' 2> /dev/null | tail -n 6000 > "$out/webkit.log"
xcrun simctl shutdown "$phone"
