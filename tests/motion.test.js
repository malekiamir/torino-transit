import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Board } from '../web/core/board.js';
import { Motion } from '../web/core/motion.js';
import { flat, round } from '../web/core/place.js';
import { along, fix, report, TEN, timetable } from './helpers.js';

/** Vehicle 1 on the ten o'clock trip along the street of line 4, where the stops are 300 metres and planned 60 seconds apart. */
function street({ glides = false, trip = 'A', clock = 0 } = {}) {
  const board = new Board(timetable());
  const motion = new Motion();
  const seen = ([time, metres, aside = 0]) => ({ at: TEN + time, fixes: [fix('1U', TEN + time, along(metres / 300, aside))] });
  const see = (picture, time) => motion.see(picture, TEN + time + clock, { glides });
  return {
    /** The full look, of a vehicle that was seen at this moment so many metres along the street, and shown some seconds later. */
    look: (spot, later = 0) => see(board.look(seen(spot), trip ? [report('1U', trip)] : []), spot[0] + later),
    follow: (spot, later = 0) => see(board.follow(seen(spot)), spot[0] + later),
    /** How many metres along the street the marker is, and how many beside it. */
    marker: (time) => {
      const spot = motion.at('1', TEN + time + clock);
      const [here, start] = [flat(spot), flat(along(0))];
      return { ...spot, metres: here.x - start.x, aside: here.y - start.y };
    },
  };
}
const near = (a, b, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('a marker goes on along its path as fast as the vehicle last went, and after 15 seconds as planned', () => {
  const { look, follow, marker } = street();
  look([150, 750]); // nobody knows yet how fast it goes, so it goes as planned: 300 metres in 40 seconds, and then 20 at the stop
  near(marker(150).metres, 750);
  near(marker(160).metres, 825);
  near(marker(160).course, 90);
  follow([160, 780]);
  near(marker(170).metres, 810); // it did 30 metres in ten seconds
  near(marker(175).metres, 825);
  near(marker(179).metres, 855);
  follow([163, 782]); // too soon after the last one to tell a speed, so the one before counts
  near(marker(173).metres, 782 + (10 * 32) / 13);
  follow([170, 782]);
  near(marker(185).metres, 782); // it stands
  near(marker(193).metres, 842);
});

test('a marker waits 20 seconds at every stop, and for good when there has been no news for two minutes', () => {
  const { look, marker } = street();
  look([150, 840]);
  for (const [time, metres] of [[154, 870], [158, 900], [178, 900], [198, 1050], [218, 1200], [238, 1200], [270, 1440], [271, 1440], [900, 1440]]) near(marker(time).metres, metres);
  const fast = street();
  fast.look([150, 700]);
  fast.follow([160, 850]);
  for (const [time, metres] of [[163, 895], [164, 900], [183, 900], [193, 972]]) near(fast.marker(time).metres, metres, 3); // no faster past a stop
});

test('a marker that is behind catches up within seconds, without a leap', () => {
  const { look, follow, marker } = street({ glides: true });
  look([150, 610]);
  near(marker(160).metres, 685);
  follow([160, 740, 20]); // further on than thought, and a little beside the path
  near(marker(160).metres, 685);
  near(marker(160).aside, 0);
  const speed = 13; // 130 metres in ten seconds
  near(marker(162.5).metres, 740 + 2.5 * speed - 55 / 2);
  near(marker(165).metres, 740 + 5 * speed);
  near(marker(161).aside, 10);
  near(marker(170).aside, 20);
  follow([190, 1200]);
  near(marker(190).metres, 900); // it still waits at the stop
  near(marker(200).metres, 900 + 10 * (460 / 30 + 15)); // 15 metres per second faster than its vehicle, however far behind
});

test('a marker that went too far waits for its vehicle, and never goes back', () => {
  const { look, follow, marker } = street({ glides: true });
  look([150, 640]);
  near(marker(170).metres, 790);
  follow([170, 700]); // 3 metres per second, not 7.5
  for (const time of [170, 175, 185, 190]) near(marker(time).metres, 790);
  near(marker(200).metres, 700 + 15 * 3 + 15 * 7.5); // the vehicle has come by
  follow([200, 700]);
  for (const time of [200, 215, 220]) near(marker(time).metres, 857.5);
  const seen = [];
  for (const [time, metres] of [[214, 700], [228, 690], [242, 705], [256, 800], [270, 930]]) {
    follow([time, metres]);
    for (let later = 0; later < 14; later++) seen.push(marker(time + later).metres);
  }
  assert.ok(seen.every((metres, n) => !n || (metres >= seen[n - 1] - 0.01 && metres <= seen[n - 1] + 25)), seen.map(Math.round).join());
});

test('without gliding, a marker is where it should be at once', () => {
  const { look, follow, marker } = street();
  look([150, 610]);
  follow([160, 700]);
  near(marker(160).metres, 700);
});

test('a vehicle without a trip moves from one place to the next as fast as it went there, and one that is far off jumps', () => {
  const { look, follow, marker } = street({ glides: true, trip: null });
  look([150, 610]);
  near(marker(170).metres, 610); // nobody knows its path
  assert.equal(marker(170).along, undefined);
  follow([164, 750]);
  near(marker(164).metres, 610);
  near(marker(171).metres, 680);
  near(marker(185).metres, 750);
  follow([190, 1200]);
  near(marker(190).metres, 1200);
});

test('a position that cannot be right says nothing about the speed', () => {
  const { look, follow, marker } = street();
  look([150, 640]);
  follow([160, 1510]);
  near(marker(170).metres, 1510 + 10 * 7.5); // as planned, not 87 metres per second
});

/** Shows vehicles on a path as core/board.js would describe them, once their trip is over also without it. */
function onPath(path, trip) {
  const motion = new Motion();
  return {
    see: (time, metres, leg) => {
      const spot = { id: '2', fix: TEN + time, ...round(path.spot(metres)) };
      const v = leg === undefined ? { ...spot, path: null, along: null, course: 7 } : { ...spot, path, along: metres, leg, trip };
      motion.see({ at: TEN + time, vehicles: [v] }, TEN + time);
    },
    at: (time) => motion.at('2', TEN + time),
    metres: (time) => path.near(flat(motion.at('2', TEN + time)), path.stops.length - 2).at,
  };
}

test('where a path ends at its start, a marker takes the short way there and not the whole round', () => {
  const city = timetable();
  const [path, trip] = [city.path(2), city.trip('L')];
  const { see, at } = onPath(path, trip);
  see(1190, path.stops[3] - 20, 2);
  near(at(1200).along, path.stops[3]);
  see(1200, 30, 0);
  near(at(1205).along, 30 + 5 * (1500 / 280));
});

test('at the end of a trip the marker is not pulled back to its vehicle, but waits for it at the last stop', () => {
  const city = timetable();
  const { see, at, metres } = onPath(city.path(0), city.trip('A'));
  see(570, 2820, 9);
  near(at(590).along, 2970);
  see(590, 2870); // near enough to the last stop for the trip to be over
  near(metres(590), 2970);
  assert.deepEqual([at(590).along, at(590).course], [undefined, 7]); // the path is not that of its trip any more
  near(metres(640), 2970); // and does not go on by itself
  see(604, 2990);
  near(metres(620), 2990);
  see(700, 2900); // it goes away
  near(metres(730), 2900);
});

test('a phone whose clock is wrong shows the same after a few answers', () => {
  for (const clock of [-300, 0, 2, 7200]) {
    const { look, follow, marker } = street({ clock });
    look([110, 660]);
    for (const time of [120, 130, 140, 150]) follow([time, 660 + 3 * (time - 110)]);
    near(marker(160).metres, 810, 3 * 2.1); // two seconds may also be the way from GTT
  }
});

test('markers that glide stay on the map when the clock turns out to be an hour fast', () => {
  const { look, follow, marker } = street({ clock: 3600, glides: true });
  look([110, 660]);
  for (const time of [120, 130, 140, 150]) {
    follow([time, 660 + 3 * (time - 110)]);
    marker(time + 1);
  }
  near(marker(155).metres, 795, 15);
  follow([160, 810]);
  near(marker(170).metres, 840, 10);
});

test('an answer that is slow to come is no reason to doubt the clock', () => {
  const { look, follow, marker } = street();
  look([140, 630], 8);
  near(marker(148).metres, 630 + 8 * 7.5);
  follow([150, 680]);
  follow([160, 730], 6);
  near(marker(166).metres, 730 + 6 * 5);
});

test('while GTT sends the same answer again and again, the markers go on', () => {
  const { look, follow, marker } = street({ glides: true });
  look([150, 610]);
  follow([160, 670]);
  const seen = [];
  for (let later = 2; later < 40; later += 2) {
    follow([160, 670], later);
    seen.push(marker(160 + later).metres);
  }
  assert.ok(seen.every((metres, n) => !n || metres >= seen[n - 1]), seen.map(Math.round).join());
  near(seen.at(-1), 900);
});
