# Service alerts

Designed and built on 31 December 2026.

## Why

GTT publishes its alerts about detours, closed stops and suspended lines as a live feed, which the app did not read. So some of
its advice was wrong: all 21 stops that the alerts called closed or moved on 31 December were still in GTT's timetable. For a
trip from Porta Nuova to Strada Superga N.90, the app said to get off at stop 2686, which had been closed since 11 May.

**Goal:** whoever is about to use a line or a stop sees what GTT says about it, without having to look for it.

## What it shows

| Where | Which alerts |
|---|---|
| Trips, under each ride | New ones about its line, and every one about the stops where you get on or off |
| Map, card of a stop | Every one about that stop |
| Map, card of a line | The two newest of the new ones. If there are more, a button opens them all: **Alerts (3)** |
| Lines tab, at the top | **Alerts: 11 new, 111 older**. Opens the whole list: new ones, city lines, stops, suburban lines |

Each place shows GTT's headline. A tap opens the full text. Trips looks like this, and its list of other ways says "1 alert":

```
Be at Porta Nuova by 07:24

68    To Borgata Rosa, off at Sassi-Superga      07:29
79/   To Baldissero, from Sassi Cap              08:10
      Stop alert, posted 11 May                      >
      Fermata n. 2686 Strada Superga n.90
      temporaneamente sospesa
      Usually at Strada Superga N.90             08:13
```

## Rules

The figures come from the alerts of 31 December, 123 or 124 through the day.

1. **Stop or line.** An alert that lists a single stop is about that stop (21 alerts). The others list no stops, or 15 and more,
   and are about their lines.
2. **Which stop.** The number on the sign is taken from the headline, which was right 21 times out of 21. The feed itself uses
   GTT's internal numbers. The app does not keep those, and adding them would make every phone fetch the timetable again.
3. **New** means posted in the last 7 days. 39 of the 141 city lines have an alert, but only 5 have a new one. If Trips showed
   them all, people would soon stop reading them.
4. **Labels** come from the headline: Stop, Detour, Suspended, Trips cancelled, or else Notice. GTT's own categories do not
   help: 13 of the 69 alerts it calls detours are not.
5. **The same twice.** GTT posts some alerts once for each line. Those with the same words are shown as one, with all the lines.
6. **The end.** GTT takes an alert out of the feed as soon as its end time has passed. The app keeps what it has seen before for
   one more hour and says "over since 15:45". That is when the alert about line 54 ended, but the line was suspended until 16:08.
7. **Later rides.** For a ride on another day, an alert counts if it has not ended by then. 66 of the 123 say "fino a nuove
   comunicazioni", until further notice. These count for every day, because the end that the feed gives them means nothing: for 8
   of them it was the same evening. That is also why the app never says "until".
8. **Lifts.** The alert about the metro's lifts was posted again on 31 December, only to say that all of them work. Trips leaves
   it out as long as it says so.
9. **Language.** GTT writes in Italian only, and the app shows that text as it is. It is marked as Italian, so that VoiceOver
   reads it properly, and it can be selected for the iPhone's own translation.
10. **No answer from GTT.** The app never claims that there are no alerts. The list says how old it is.

## What it does not do

- It does not change the advice. GTT gives the real times only in words, and "sospesa" does not always mean closed: stop 750,
  Croce Rossa, has only moved by 50 metres.
- It sends no notifications, and the widget stays as it is. Both can use the same rules later.

## How it is built

| File | Change |
|---|---|
| `web/core/feed.js` | Reads the alerts feed |
| `web/core/alerts.js` (new) | The rules above |
| `web/core/engine.js` | Fetches the alerts after the first look, then every 10 minutes, or 1 minute after a failure. Nothing waits for them |
| `web/alerts.js` (new) | The rows, the full text and the lists |
| `web/app.js`, `trips.js`, `stations.js`, `index.html`, `style.css` | The places where alerts show |
| `web/map.js` | A chosen stop goes to the middle of what its card leaves free, because an alert makes the card taller |
| `scriptable/script.js`, `dev.mjs`, `ios/GTT.swift` | The address of the feed |
| `README.md` and the About tab | What the alerts are. "GTT does not say when a trip is dropped" is corrected |
| `tests/alerts.test.js` (new) | Every rule, with real headlines |

The feed takes 147 KB each time, because GTT neither compresses it nor says whether it has changed. By day, that adds about 1.5%
to what an open map uses.

## How it was checked

- `npm test` has a test for every rule, with GTT's own headlines.
- With GTT's live feed in a browser, the trip from Porta Nuova to Strada Superga N.90 shows the alert about stop 2686.
- When only the alerts cannot be fetched, the map and Trips work as before.

## Decided

1. **Alerts do not change the advice.** Avoiding "closed" stops would also avoid those that have only moved.
2. **An alert is new for 7 days.** With 30, Trips would show more old detours that regular riders know.
3. **The whole list opens at the top of the Lines tab.** The top of the map already holds the line picker, the bunched pairs and
   the notice.
