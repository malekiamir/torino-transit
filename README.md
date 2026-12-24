# Torino Transit for the iPhone

A live map of GTT's buses and trams in Turin that shows how late or early each one really is, and which ones are
bunched. The app does all the work on the phone. It needs no computer, server or account, and talks only to GTT and to
OpenFreeMap, which draws the map.

## Renew it every week

Apple stops an app installed with a free Apple Account after 7 days. The app warns you two days ahead.

1. Connect the iPhone to the computer and open iloader.
2. Choose **Import IPA** and pick `TorinoTransit.ipa`.

Use the same Apple Account every time, and don't delete the app first. Then the figures it has collected stay.

If signing in fails with error -29004, click **Reset Anisette State** under Settings in iloader, restart iloader and
sign in again.

## Build it

On GitHub, open **Actions**, choose **Build** and click **Run workflow**. A minute later the finished run offers a
download called `TorinoTransit`, which holds the app.

Tick the box to have it tried in Apple's simulator too. That takes about 6 minutes more. It cannot show the map: GitHub's
Macs are virtual, and their graphics driver crashes when the map draws.

GitHub gives a free account $12 of build time a month, and Macs cost $0.062 a minute.

## How delays are worked out

GTT says where each vehicle is and which trip it drives. The app finds that place on the trip's route, between two
stops, and looks up when the timetable wanted the vehicle there. GTT's own arrival estimates are not used, because they
run on with the clock even while a vehicle stands still.

On one evening's recordings, a single look gave the same delay as following the vehicle the whole way: within a minute
for 92% of the vehicles, and within two minutes for 99%.

| Shown as | Means |
|---|---|
| Early | more than 1 minute ahead of the timetable |
| On time | up to 5 minutes late |
| Late | more than 5 minutes late |
| Bunched | less than a quarter of the planned gap behind the one in front, and at most 3 minutes |

The timetable is built into the app. When GTT publishes a new one, the phone fetches it by itself (29 MB).

## What it cannot show

- The metro and the suburban lines never appear in GTT's live data, and neither do about a fifth of the city trips.
- The figures for a line come only from the moments the phone looked: while the app is open, and now and then in the
  background, when iOS allows it.

## For developers

```
npm test                  # the rules, on made-up trips
node make-timetable.mjs   # put GTT's current timetable into the app
node dev.mjs              # try the screens in a browser, at http://localhost:8010
```

| Folder | Holds |
|---|---|
| `web/core/` | reading GTT's data, placing vehicles, bunching, the phone's own record |
| `web/` | the screens |
| `ios/` | the app around them: fetches from GTT, keeps files, gives the location, looks in the background |

`project.yml` describes the Xcode project, which [XcodeGen](https://github.com/yonaskolb/XcodeGen) makes during the
build. `ios/try.sh` uses the app in the simulator.

## Credits

Data source: GTT S.p.A. – Gruppo Torinese Trasporti, [www.gtt.to.it](https://www.gtt.to.it), for non-commercial use only.
This project is not made or endorsed by GTT. Map by [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from
[OpenStreetMap](https://www.openstreetmap.org/copyright), drawn with [MapLibre](https://maplibre.org).
