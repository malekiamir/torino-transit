# Torino Transit for the iPhone

A live map of GTT's buses and trams in Turin that shows how late or early each one really is, and which ones are
bunched. The phone does all the work by itself, without a computer, a server or an account.

It talks to GTT, to OpenFreeMap for the map, and once to unpkg.com for the library that draws the map.

The app is a script for [Scriptable](https://apps.apple.com/it/app/scriptable/id1405459188), a free app from the App
Store. That way no other tool needs your Apple password, and nothing expires.

## Put it on an iPhone

1. Install Scriptable.
2. On the phone, download `TorinoTransit.scriptable` from this repository's **Releases**. The repository is private, so
   GitHub asks you to sign in. Or send yourself the file.
3. Open the file, tap the Share button, choose **Scriptable** and tap **Add to My Scripts**.
4. In Scriptable, tap **Torino Transit**. The first start takes a little longer, because the phone fetches GTT's
   timetable (29 MB).

To install a newer version, delete the script in Scriptable first. The figures it has collected are kept apart from the
script.

## Let it look while it is closed

Add a Scriptable widget to the Home Screen, hold it, choose **Edit Widget** and pick **Torino Transit** as the script.

The widget shows the share of vehicles that ran on time, and a tap on it opens the app. Each time iOS refreshes it, the
phone also takes a look at the city, so the figures cover hours in which the app is closed.

## Make the file

`node make-scriptable.mjs` writes `build/Torino Transit.scriptable`. It needs [Node.js](https://nodejs.org) and nothing
else.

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

When GTT publishes a new timetable, the phone fetches it by itself.

## What it cannot show

- The metro and the suburban lines never appear in GTT's live data, and neither do about a fifth of the city trips.
- Sometimes GTT sends positions but no trips, for example after midnight. The map then shows the vehicles without their
  delays, and says so.
- The figures for a line come only from the moments the phone looked: while the app is open, and whenever iOS refreshes
  the widget.

## For developers

```
npm test       # the rules on made-up trips, and the script in a pretend Scriptable
node dev.mjs   # try the screens in a browser, at http://localhost:8010
```

| Folder | Holds |
|---|---|
| `web/core/` | reading GTT's data, placing vehicles, bunching, the phone's own record |
| `web/` | the screens |
| `scriptable/` | what surrounds them: fetches from GTT, keeps files, gives the location, draws the widget |
| `ios/` | the same job in an app of its own |

On GitHub, **Actions** offers two workflows. GitHub gives a free account $12 of build time a month, and Macs cost $0.062
a minute.

- **Try the Scriptable version** uses the finished script on a Mac and in an iPhone simulator, and saves pictures of the
  screens. A stand-in plays Scriptable's part, so a real iPhone can still differ. It takes about 5 minutes.
- **Build** makes the app of its own, `TorinoTransit.ipa`, with [XcodeGen](https://github.com/yonaskolb/XcodeGen) and
  `project.yml`. It is not in use: installing it takes a paid Apple developer membership, or a tool that signs in with
  the owner's Apple password and has to renew the app every 7 days. `node make-timetable.mjs` puts GTT's current
  timetable into it.

## Credits

Data source: GTT S.p.A. – Gruppo Torinese Trasporti, [www.gtt.to.it](https://www.gtt.to.it), for non-commercial use only.
This project is not made or endorsed by GTT. Map by [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from
[OpenStreetMap](https://www.openstreetmap.org/copyright), drawn with [MapLibre](https://maplibre.org).
