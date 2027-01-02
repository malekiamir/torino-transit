# "Leave now" notification

Designed and built on 2 January 2027. Not tried on a real iPhone yet: see "To try on a real iPhone".

## Why

Trips works out when you have to leave, but only tells you while you look at it. Once the phone is in your pocket, it is easy to
miss the moment.

**Goal:** the iPhone tells you when to go, even if the app is closed.

## What it shows

Trips has a button under its advice. Here, someone asks on Wednesday evening how to get from a street near the Politecnico to
the stop XVIII Dicembre by 9:00 on Thursday 7 January:

```
Be at Politecnico by                          08:40
About 7 min on foot, so leave by 08:33.
[ Tell me when to leave ]
```

One tap sets the notification. The card then says, in place of the button:

```
Notification tomorrow at 08:28
[ 5 min before ]  [ Remove ]
```

At 8:28 this appears on the locked screen. It carries the name and icon of Scriptable, which sends it:

```
Leave by 08:33
10 to Centro from Politecnico, stop 670. Be there by 08:40.
Last checked on Wednesday at 22:00. Tap to check again.
```

If the app has seen the vehicle by then, the last line says how late it was, and when. The other ways in Trips have the same
button once you open them, except for those marked as a last chance.

## Rules

The figures come from a simulation of 1,200 random trips with a time to arrive by, on Tuesday 12 January. It uses GTT's timetable
and the app's own advice. Delays drift by the rule of thumb in `usual.js`, which goes by recordings from the Christmas holidays,
so a real rush hour may differ. Rule 3 rests on 600 other trips, which leave now.

1. **The time** is the one that Trips shows. It already leaves room for a vehicle that is early. So the notification can be
   trusted even if the app stays closed from the evening before: 95% of the people were in time, as with a later look.
2. **How long before.** 5 minutes before you have to leave. A menu changes that to 10, 15, 20 or 30, or to the last minute, and
   the app remembers it. If less time is left, the notification comes when you have to leave. For a trip that starts at a stop,
   the app does not know how far you walk to get there. Then it goes by when to be at the stop, so choose more minutes.
3. **When there is a button.** If you have at least 2 minutes left. So it is mostly for "Arrive by" and for the evening. With
   "Leave now" on a workday, 60% of the trips left less than 2 minutes between 7:00 and 20:00, and 22% after that.
4. **What it follows.** The lines and stops that you chose. With "Arrive by", it takes an earlier vehicle if yours runs too late.
   With "Leave now", it stays with the vehicle that you saw. If that way no longer works out, Trips says so, and the notification
   tells you to look for another way.
5. **When the time changes.** While the app is open, on any tab, each look also moves the notification. If it should have come
   already, it comes at once. Once the app is closed, the notification stays as it is. That costs little: half of the people
   waited less than 4.5 minutes at the stop, and less than 4.2 if they checked again 5 minutes before leaving.
6. **A tap** opens this trip in Trips, with the live delays of that moment. For 1 trip in 4, the time then changed by 2 minutes
   or more. If you have at least 3 minutes more than it said, the notification comes again. Only 1 vehicle in 3 could be seen
   live by then. The others had not started their trip, or were among the fifth that GTT never shows. If the vehicle has left,
   the app says so.
7. **More than one.** One for the morning and one for tonight, say. They stand at the top of Trips, each with a button to remove
   it, and go away once the vehicle has left.
8. **What is kept.** The line, the stops, the times and how long you walk. Not where you were, because the app promises not to
   save your position.
9. **What the iPhone has to allow.** Notifications from Scriptable. A Focus such as Do Not Disturb silences them, unless
   Scriptable is allowed in it, and the Scheduled Summary holds them back if Scriptable is part of it. Scriptable has no way to
   mark one as time-sensitive, which would get it through. The README says so, and the About tab what matters most.

## What it does not do

- It comes once. One for every workday needs saved trips, which are a feature of their own.
- While the app is closed, it does not hear of new alerts or of trips that GTT drops. A tap before you go shows the alerts.
- Near me has no button for it, and the widget stays as it is: see the last section.

## How it is built

| File | Change |
|---|---|
| `web/core/leave.js` (new) | The rules above: when the notification comes, what it follows, and when it comes again |
| `web/core/planner.js`, `advice.js` | Work out a chosen way once more, with the same lines and stops |
| `web/leave.js` (new) | The button, the menu, the list at the top of Trips, what the notification says, and the file that keeps it |
| `web/trips.js`, `app.js`, `style.css` | Where these appear, the update after each look, and what a tap on a notification opens |
| `web/format.js` | Words for the day, and menus that keep their choice while the page is drawn again |
| `scriptable/script.js` | Hands notifications to iOS, takes them back, and says which one was tapped. It only touches the app's own, because Scriptable keeps those of all scripts together |
| `dev.mjs` | Prints them, each with an address that plays a tap, to try the screens in a browser |
| `README.md` and the About tab | What it does, and what the iPhone has to allow |
| `tests/leave.test.js` (new), `planner.test.js`, `scriptable.test.js` | The rules, and a pretend Scriptable that takes notifications. The WebKit check sets, moves, taps and removes some |

The page asks for notifications in the same way as for files, so `bridge.js` stays as it is. The app fetches nothing new.
Working out one trip again takes about a millisecond on a Mac. What is kept is in a file of its own, which older versions of the
app ignore.

## How it was checked

- `npm test` has tests for each rule. To see whether they notice mistakes, the new code was broken in 65 ways, one at a time: the
  tests noticed 63. The other two are about the menu, and the WebKit check notices those.
- 962 ways on a workday were worked out again with GTT's real timetable and made-up vehicles. Every one came out as Trips shows
  it at that moment.
- In a browser with the same timetable, made-up vehicles and a clock set to other hours, in light and dark and on screens from
  320 to 430 points wide: the evening before, the next morning with a late tram, a tap in time and one that came after the tram
  had left, two trips at once, a trip that no longer works out, a refusal, and no connection.
- The WebKit check, which runs the finished script, passed on 2 January.

## To try on a real iPhone

Scriptable's documentation leaves three things open. A short test script shows them:

- whether iOS asks for permission by itself, and whether the script learns that the answer was no. The app is ready for both:
  if the notification was not taken, Trips says where to allow it.
- what a tap does while the app is still open in the background: start it again, or only bring it to the front. The app opens
  the trip either way.
- whether a notification also appears, with its sound, while Scriptable is on the screen. If it does not, the app has to say
  something itself while it is open. That is not built.

## Decided

1. **Only in Trips**, and not in Near me too. Near me does not work out when to leave yet, and a tap on a row already opens the
   map, so each row would need a second button. It can follow once this has worked on a real iPhone.
2. **5 minutes before you have to leave**, with a menu to change that, and not always at that very moment. Five minutes are
   enough to get your jacket and to check the live delay.
3. **The widget does not keep it up to date.** Other widgets for Scriptable do such things, so it is possible. But half of the
   vehicles start their trip less than 11 minutes before they get to the stop, so there is little to see earlier. A widget that
   looked every 15 minutes had seen 1 vehicle in 5 by its last look, and the wait at the stop was no shorter. That was the same
   when delays varied twice as much.
