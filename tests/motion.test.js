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

test('a marker goes on along its path, first as planned and then as fast as the vehicle last went', () => {
  const { look, follow, marker } = street();
  look([150, 750]);
  near(marker(150).metres, 750);
  near(marker(160).metres, 800); // 300 metres a minute
  near(marker(160).course, 90);
  follow([160, 780]);
  near(marker(170).metres, 810); // it did 30 metres in ten seconds
  follow([163, 782]); // too soon after the last one to tell a speed, so the one before counts
  near(marker(173).metres, 782 + (10 * 32) / 13);
  follow([170, 782]);
  near(marker(180).metres, 782); // it stands
});

test('a marker waits at the next stop, and nowhere when there has been no news for half a minute', () => {
  const { look, marker } = street();
  look([150, 840]);
  near(marker(155).metres, 865);
  near(marker(170).metres, 900);
  const slow = street();
  slow.look([150, 610]);
  slow.follow([160, 620]);
  near(slow.marker(190).metres, 650);
  near(slow.marker(250).metres, 650);
});

test('a marker glides to where it should be, without a jump', () => {
  const { look, follow, marker } = street({ glides: true });
  look([150, 610]);
  near(marker(160).metres, 660);
  follow([160, 700, 20]); // further on than thought, and a little beside the path
  near(marker(160).metres, 660);
  near(marker(160).aside, 0);
  const speed = 9; // 90 metres in ten seconds
  near(marker(160 + 1.5).metres, 700 + 1.5 * speed - 40 / Math.E);
  near(marker(160 + 1.5).aside, 20 * (1 - 1 / Math.E));
  near(marker(170).metres, 790);
  near(marker(170).aside, 20);
});

test('a marker that went too far waits for its vehicle, and comes back slowly if that stands', () => {
  const { look, follow, marker } = street({ glides: true });
  look([150, 640]);
  near(marker(170).metres, 740);
  follow([170, 700]); // 3 metres per second, not 5 as planned
  near(marker(170).metres, 740);
  near(marker(176).metres, 700 + 40 * Math.exp(-6 / 30));
  near(marker(190).metres, 700 + 20 * 3); // the vehicle has come by
  follow([190, 700]);
  near(marker(190).metres, 760);
  near(marker(220).metres, 700 + 60 / Math.E);
  near(marker(400).metres, 700);
});

test('without gliding, a marker is where it should be at once', () => {
  const { look, follow, marker } = street();
  look([150, 610]);
  follow([160, 700]);
  near(marker(160).metres, 700);
});

test('a vehicle without a trip moves from one place to the next, and one that is far off jumps', () => {
  const { look, follow, marker } = street({ glides: true, trip: null });
  look([150, 610]);
  near(marker(170).metres, 610); // nobody knows its path
  assert.equal(marker(170).along, undefined);
  follow([170, 700]);
  near(marker(170).metres, 610);
  near(marker(171.5).metres, 700 - 90 / Math.E);
  near(marker(185).metres, 700);
  follow([190, 1200]);
  near(marker(190).metres, 1200);
});

test('a position that cannot be right says nothing about the speed', () => {
  const { look, follow, marker } = street();
  look([150, 640]);
  follow([160, 1510]);
  near(marker(170).metres, 1510 + 10 * 5); // as planned, not 87 metres per second
});

test('where a path ends at its start, a marker takes the short way there and not the whole round', () => {
  const city = timetable();
  const [path, trip] = [city.path(2), city.trip('L')];
  const motion = new Motion();
  const see = (time, metres, leg) => {
    const v = { id: '2', fix: TEN + time, path, along: metres, leg, trip, ...round(path.spot(metres)) };
    motion.see({ at: TEN + time, vehicles: [v] }, TEN + time);
  };
  see(1190, path.stops[3] - 20, 2);
  near(motion.at('2', TEN + 1200).along, path.stops[3]);
  see(1200, 30, 0);
  near(motion.at('2', TEN + 1205).along, 30 + 5 * 5);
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
  near(marker(148).metres, 630 + 8 * 5);
  follow([150, 680]);
  follow([160, 730], 6);
  near(marker(166).metres, 730 + 6 * 5);
});
