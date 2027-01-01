# Stops near me

Designed and built on 1 January 2027.

## Why

Someone in the street wants to know what leaves around them, and how soon. The app knew that, but it took many steps to find
out: choose a line, find the nearest stop on its path, tap it, and do the same for the next line. Nor could you look up a stop
by its name, or by the number on its sign, to see what leaves there.

**Goal:** open the app and see at once what you can still catch nearby, live delays included.

## What it shows

A new tab, **Near me**, between Map and Trips. Near the Politecnico, on 1 January at 18:41, it begins like this:

```
Politecnico
Stop 670, 1 min on foot
10     To Centro                               5 min
       6 min early, 4 stops away          then 19:08
33     To Val Salice                          10 min
       2 min early, 10 stops away         then 19:14
58/    To Centro                              20 min
       planned                            then 19:23

Politecnico
Stop 376, 1 min on foot
10     To Mirafiori Sud                        2 min
       planned                            then 19:00
58/    To Città Giardino                       7 min
       On time, 8 stops away              then 19:11
33     To Collegno                            14 min
       On time, 11 stops away             then 19:20
```

- A tap on a departure shows its vehicle on the map, with its path and your stop. If the vehicle is not seen live, the map shows
  the stop.
- A tap on a stop opens its card on the map.
- A tap on the title looks around another stop, found by its name or by the number on its sign. When the app starts again, the
  tab goes by your position.

## Rules

The figures come from GTT's timetable and alerts, at 1,500 random spots in Turin. Those of rule 2 are for a workday at 8:00, the
others for the evening of 1 January, a holiday.

1. **Which stops.** Those within 500 metres, as in Trips. If nothing leaves there within an hour, those within 1,200 metres, and
   if that is not enough either, what leaves later. At 21:30, 6% of the spots had nothing within 500 metres, and 2% nothing
   within 1,200.
2. **Each trip once.** A trip appears only at the nearest stop where you can get on. All trips of a line to the same place share
   one row there, which gives the next one and the one after. A typical spot has 19 stops around it, which would fill 32 rows.
   With this rule there are 13 rows at 8 stops, and at most 55 rows instead of 136.
3. **Only what you can catch.** A departure is left out if you would be more than a minute late for it. That minute is there
   because people run, and because the position can be some metres off. The walk is worked out as in Trips.
4. **Order.** The nearest stop comes first, and at each stop what leaves first. An error of 30 metres in the position would
   change the first five rows at 50% of the spots. So the stops keep their order until you have moved by 50 metres, or a row
   might jump away just when you tap it.
5. **Times.** Each row says in how many minutes the next one leaves, and when the one after does. As in the card of a stop, it
   also says how late the vehicle is and how many stops away. If nobody has seen it, the row says "planned" and the line's
   number is hollow. At 18:41, 57% of what left within 15 minutes had been seen.
6. **Alerts.** The same as in Trips: every alert about these stops, and new ones about these lines. 70% of the spots had none,
   and none had more than two. If a stop has an alert of its own, its trips also appear at the next one, because the first may
   be closed. That happened at 2% of the spots.
7. **Your position.** The app asks for it when the tab opens, and then once a minute. Trips uses the same answer. It stays on
   the phone and is not saved. If the iPhone gives none, or one that may be over 500 metres off, the tab says so, and what to
   change in the settings.
8. **No connection.** The list goes on with the planned times and says so.

Rule 2 is not the one of the design, which went by the direction that GTT gives every trip. GTT mixes the two up for lines 36N
and 83, and for other lines the second time in a row would sometimes have been that of a trip to another place, in 1 to 3% of
all rows. The list is as long either way.

## What it does not do

- It does not tell you when to leave. That notification is a feature of its own, and could start from a row of this list.
- The widget stays as it is. iOS decides when a widget is renewed, so the times in it would often be old.
- The map does not show the stops around you.

## How it is built

| File | Change |
|---|---|
| `web/core/planner.js` | The rules above, next to what the card of a stop uses |
| `web/near.js` (new) | The tab |
| `web/position.js`, `web/places.js` (new) | Where the phone is, and choosing a stop by its name. Both moved out of `trips.js`, so that the two tabs share them |
| `web/app.js`, `index.html`, `style.css` | The fifth tab, and what a tap shows on the map |
| `web/map.js` | Marks a vehicle together with the stop where it is awaited, and keeps both above the card |
| `web/stations.js` | In the card of a stop, the number of a line is hollow too if nobody has seen the vehicle |
| `README.md` and the About tab | What the tab does |
| `tests/planner.test.js`, `tests/position.test.js` (new) | The rules. The WebKit check also opens the tab and taps a departure |

The part in Scriptable stays as it is, because it already gave the position to Trips. The app fetches nothing that it did not
fetch before, and no phone has to get the timetable again. Working out a list takes less than a millisecond on a Mac.

## How it was checked

- `npm test` has a test for each of the rules 1 to 3, for the live delays, for stops that may be closed, and for how often the
  phone is asked for its position.
- With GTT's live data in a browser, in light and dark and on screens from 320 to 430 points wide: the list, another stop, and
  taps on stops and departures while the map showed another line or the areas.
- Also with a position that was refused, came late, was 3 km off or lay in Milan, without GTT, and at 2:30 at night.
- The WebKit check, which runs the finished script, passed on 1 January.
- Not tried yet: a real iPhone, and how long it needs to find its position.

## Decided

1. **A tab of its own**, and not a button on the map. The app starts with the tab that was used last, so whoever uses this one
   every day has it at once. And the top of the map is full already.
2. **By stop, the nearest first**, and not everything by time. You walk to one stop and wait there, and by time the rows would
   change places every minute.
3. **Around any stop, not only around you.** That also helps those who do not share their position.
