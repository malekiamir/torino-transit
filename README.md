# Torino Transit for the iPhone

A live map of GTT's buses and trams in Turin. They move as they do in the streets, and each one shows which way it goes and
how late or early it really is. The app also lists what leaves near you. It learns how the lines usually run, tells you when to
be at the stop, and sends a notification when you have to leave. The phone does all the work by itself, without a computer, a
server or an account.

It talks to GTT, to OpenFreeMap for the map, and once to unpkg.com for the library that draws the map.

The app is a script for [Scriptable](https://apps.apple.com/it/app/scriptable/id1405459188), a free app from the App
Store.

## Put it on an iPhone

1. Install Scriptable.
2. On the phone, download `TorinoTransit.scriptable` from this repository's **Releases**. Safari keeps it under Downloads.
3. Open the file, tap the Share button, choose **Scriptable** and tap **Add to My Scripts**. The file itself may look
   white; that is only its preview.
4. In Scriptable, start **Torino Transit** with the small play symbol next to its name. A tap on the name can do the same:
   see **Script Tap Action** in Scriptable's settings. The first start takes a little longer, because the phone fetches
   GTT's timetable (29 MB).

To install a newer version, delete the script in Scriptable first. The figures it has collected are kept apart from the
script.

## Let it look while it is closed

Add a Scriptable widget to the Home Screen, hold it, choose **Edit Widget** and pick **Torino Transit** as the script.

The widget shows the share of vehicles that ran on time, and a tap on it opens the app. Each time iOS refreshes it, the
phone also takes a look at the city, so the figures cover hours in which the app is closed.

iOS grants a widget 40 to 70 refreshes a day if it is seen often, so put it on the first page of the Home Screen. The
**About** tab tells in how many of the last 24 hours the phone has noted delays. It is never all 24, because the widget rests
from 1:00 to 4:30.

## What the map shows

- Every marker moves along with its vehicle, and its tip points the way that goes. The colour tells whether it is early, on
  time or late.
- Tap a vehicle to see the path of its trip, and the stops ahead with the times it will be there.
- The button at the top shows one line alone, with its path and all its stops. That also works for the metro and the suburban
  lines, whose vehicles GTT never shows.
- Tap a stop on a path to see what leaves there next, live delays included, and how many stops away each vehicle is.
- **Often late** and **Often early** show how often vehicles ran late or early in each part of the city, for all lines or for
  one.
- An open map takes about 1 MB of data a minute by day, and less in the evening.

## What leaves near you

**Near me** lists what you can still catch on foot: the nearest stop first, and at each stop what leaves first.

- Each row tells in how many minutes the next one leaves, and when the one after does. It also says how late the vehicle is and
  how many stops away. If the line's number is hollow, nobody has seen the vehicle yet, and the time is the planned one.
- Tap a departure to see its vehicle and your stop on the map. Tap a stop to open its card there.
- Tap the title to look around another stop. You can find it by its name, or by the number on its sign.

The app looks for stops within 500 metres, and within 1,200 if nothing leaves there in the next hour. Every trip appears only at
the nearest stop where you can get on, or a line would come up again at each stop around you. What you would miss by more than a
minute is left out. Your position stays on the phone and is not saved.

## When to leave

**Trips** works out when you have to leave. Tap **Tell me when to leave** there, and the iPhone tells you, even if the app is
closed.

- The notification comes 5 minutes before you have to leave. A menu changes that, and the app remembers it. If the app does not
  know how far you walk, because your trip starts at a stop, it goes by when to be there. Then choose more minutes.
- While the app is open, the notification moves along with the live delays. Once the app is closed, it stays as it is. Tap it to
  check again: if you have 3 minutes more by then, it comes once more.
- With **Arrive by**, it takes another vehicle of the same lines if yours runs too late. With **Leave now**, it stays with the
  vehicle you saw.
- There can be several. They stand at the top of Trips, and each goes away once its vehicle has left.

The notifications come from Scriptable, so the iPhone has to allow those: see **Notifications** in its settings. Two things can
still hold them back: a Focus such as Do Not Disturb, unless you allow Scriptable in it, and the Scheduled Summary, if Scriptable
is part of it. While the app is closed, they do not hear of new alerts or of trips that GTT drops.

The app keeps the trip and how long you walk, but not where you are.

## What GTT announces

GTT posts alerts about detours, closed stops and suspended lines, in Italian only. The app reads them every ten minutes and
shows them where they matter:

- **Trips** shows under each ride what GTT says about the stops where you get on and off, and what it posted about the line in
  the last 7 days. **Near me** does the same for the stops and lines around you.
- The card of a stop shows all alerts about it. The card of a line shows the two newest from the last 7 days, and if there are
  more, a button opens them all.
- The **Lines** tab opens the whole list, which was over 120 alerts long on 31 December 2026.

Alerts do not change the advice. GTT gives the real times only in words, and a stop that it calls suspended may just have moved
by 50 metres. So read the alert before you set out: tap it for the full text.

## What it learns

Each time the phone looks, it notes for every vehicle the line, the stop it has passed and its exact delay, about 200 KB a
day. From the last 28 days on which it looked it works out:

- how punctual every line is, by hour and kind of day
- where in the city vehicles run late or early
- when to be at the stop for a trip, how likely you are to catch the change, and by when you are there 9 times out of 10
- which neighbourhoods get to a place, such as your work, fastest

Fair figures take about four weeks. A line that was not seen often enough around the wanted hour is judged by the others,
and the app says so. Until the phone has seen an hour at all, it goes by a rule of thumb from two recorded evenings and calls
the result a guess, unless the vehicles are already on their way. Workdays in the Christmas holidays are a kind of day of
their own, because the streets are empty then.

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

GTT drops a trip from its feed a minute before the planned end, however late it is. The app goes on following the vehicles
it has seen before. After a break it leaves those near the end of their trips out of the figures for 12 minutes, because the
late ones would be missing: on a recorded evening, 2% of those it saw there were late, and in truth 6%.

The marker's tip follows the path of the trip, which is part of GTT's timetable. On two recorded evenings that was right to
within 30 degrees for 87% of the vehicles under way, and the heading that GTT sends for 78%. For a vehicle without a trip the
app goes by how it last moved.

The phone fetches a new timetable by itself when vehicles drive trips it does not know. If the one it has is more than a week
old or about to end, it asks GTT once an hour whether there is another.

## How live the map is

The map asks GTT for new positions two seconds after each answer. More often would hardly help: every vehicle reports about
every 14 seconds, and what arrives is 8 to 16 seconds old. So the marker goes on along the path of its trip: for 15 seconds as
fast as the vehicle last went, then as planned, and it waits 20 seconds at every stop. If it is behind, it catches up within
seconds, and if it went too far, it waits for the vehicle. When GTT is silent, it goes on for two minutes and then stands.

On half an hour recorded on 31 December 2026, half of the markers were less than 41 metres from their vehicle, and 9 out of 10
less than 120. In version 1.3 half were less than 34 metres off, but a marker went back along its path 23 times an hour, by 10
metres or more, and leapt by over 50 metres in one second 36 times an hour. Now it does the first about once in three days, and
the second about once in five hours, mostly after GTT was silent. The distances count the vehicles on the path of a known trip,
about 3 out of 4. The others only glide to each new position.

Which trip a vehicle is on, and how late it runs, is worked out anew every 20 seconds.

## How a trip is worked out

The app looks for ways with one change at most. It plays each one through 361 times. Every vehicle gets a delay that was
really seen on its line, around that stop and hour and on the same kind of day, or its live delay if it is on its way. You
always take the first vehicle that comes. The advice is the latest minute to be at the stop that still gets you there in
time 9 times out of 10, and also early enough for the vehicle it names if that leaves ahead of time.

It never tells you to come after the planned time because a line is usually late. Walks are guessed from the distance.

In a simulated city, where every delay is known, people who followed the advice were in time 95% of the time. With the
timetable alone it was about half of the time. Two evenings of the Christmas holidays were recorded and then played with
made-up passengers: 94% of them were in time, and 96% caught the vehicle that the app had named. A rush hour has not been
tried yet.

## What it cannot show

- The metro and the suburban lines never appear in GTT's live data, and neither do about a fifth of the city trips.
- Sometimes GTT sends positions but no trips, for example after midnight. The map then shows the vehicles without their
  delays, and says so.
- The figures for a line come only from the moments the phone looked: while the app is open, and whenever iOS refreshes
  the widget.
- GTT announces only some of the trips it drops, and only in words. So the advice assumes that every planned trip runs, and
  Trips shows new alerts about the line.
- The metro counts as punctual. GTT's timetable of 24 December 2026 left it out from Tuesday to Thursday once the holidays were
  over, and that of 29 December had it again. If it goes missing once more, the app uses the metro times of the nearest day of
  the same kind.

## For developers

```
npm test       # the rules on made-up trips, and the script in a pretend Scriptable
node dev.mjs   # try the screens in a browser, at http://localhost:8010
```

| Folder | Holds |
|---|---|
| `web/core/` | reading GTT's data, placing and moving vehicles, paths and directions, bunching, the phone's own record, what leaves nearby, finding and judging trips, when to leave for one, which alerts matter |
| `web/` | the screens |
| `scriptable/` | what surrounds them: fetches from GTT, keeps files, gives the location, hands over notifications, draws the widget |
| `ios/` | the same job in an app of its own |

On GitHub, **Actions** offers two workflows. Both run on Macs, whose minutes cost build time in a private copy.

- **Try the Scriptable version** uses the finished script on a Mac and in an iPhone simulator, and saves pictures of the
  screens. A stand-in plays Scriptable's part, so a real iPhone can still differ. It takes about 10 minutes.
- **Build** makes the app of its own, `TorinoTransit.ipa`, with [XcodeGen](https://github.com/yonaskolb/XcodeGen) and
  `project.yml`. It is not in use: installing it takes a paid Apple developer membership, or a tool that signs in with
  the owner's Apple password and has to renew the app every 7 days. `node make-timetable.mjs` puts GTT's current
  timetable into it.

## Credits

Data source: GTT S.p.A. – Gruppo Torinese Trasporti, [www.gtt.to.it](https://www.gtt.to.it), for non-commercial use only.
This project is not made or endorsed by GTT. Map by [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from
[OpenStreetMap](https://www.openstreetmap.org/copyright), drawn with [MapLibre](https://maplibre.org). Neighbourhoods:
Città di Torino, [quartieri](https://aperto.comune.torino.it/dataset/quartieri),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), simplified with `make-neighbourhoods.mjs`.
