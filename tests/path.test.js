import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pack, Path, unpack } from '../web/core/path.js';
import { flat, round } from '../web/core/place.js';

/** A point so many metres east and north of a corner of the city. */
const spot = (east, north) => {
  const corner = flat({ lat: 45.07, lon: 7.6 });
  const where = { x: corner.x + east, y: corner.y + north };
  return { ...round(where), ...where };
};
const near = (a, b, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('points come back as they were packed', () => {
  assert.equal(pack([[3850000, -12020000], [4070000, -12095000], [4325200, -12645300]]), '_p~iF~ps|U_ulLnnqC_mqNvxq`@'); // the example everyone uses
  const points = [[4507654, 767048], [4507654, 767048], [4507650, 767063], [4412345, 780001], [-1, 0]];
  assert.deepEqual(unpack(pack(points)).map(({ lat, lon }) => [Math.round(lat * 1e5), Math.round(lon * 1e5)]), points);
  assert.deepEqual(unpack(''), []);
});

test('finds the stops on a path, a little beside it, and which way it goes there', () => {
  const path = new Path([spot(0, 0), spot(500, 0), spot(500, 400)], [spot(0, 8), spot(300, -10), spot(495, 390)]);
  near(path.length, 900);
  [0, 300, 890].forEach((metres, n) => near(path.stops[n], metres));
  near(path.course(200), 90);
  near(path.course(700), 0);
  near(path.course(500), 45); // in the middle of the bend
  assert.deepEqual([path.course(0), path.course(900)].map(Math.round), [90, 0]); // also at both ends
});

test('tells the place so many metres along, and stays on the path', () => {
  const path = new Path([spot(0, 0), spot(500, 0), spot(500, 0), spot(500, 400), spot(100, 400)], [spot(0, 0), spot(100, 400)]);
  const at = (metres) => {
    const [found, start] = [path.spot(metres), spot(0, 0)];
    assert.ok(Math.abs(found.lat - round(found).lat) < 1e-7 && Math.abs(found.lon - round(found).lon) < 1e-7);
    return [found.x - start.x, found.y - start.y].map(Math.round);
  };
  assert.deepEqual([-20, 0, 250, 500, 700, 900, 1100, 1300, 1400].map(at),
    [[0, 0], [0, 0], [250, 0], [500, 0], [500, 200], [500, 400], [300, 400], [100, 400], [100, 400]]);
});

test('goes up a street and back down without mixing up the two', () => {
  const path = new Path([spot(0, 0), spot(0, 600), spot(4, 600), spot(4, 0)], [spot(0, 0), spot(0, 300), spot(2, 600), spot(4, 300), spot(4, 0)]);
  [0, 300, 602, 904, 1204].forEach((metres, n) => near(path.stops[n], metres, 3));
  const vehicle = spot(3, 200); // nearer to the way down
  near(path.near(vehicle, 0).at, 200);
  near(path.near(vehicle, 3).at, 1004);
  near(path.course(path.near(vehicle, 0).at), 0);
  near(path.course(path.near(vehicle, 3).at), 180);
});

test('a circle that ends where it starts has its first stop at the start and its last at the end', () => {
  const corners = [spot(0, 0), spot(300, 0), spot(300, 300), spot(0, 300), spot(0, 0)];
  const path = new Path(corners, [corners[0], corners[1], corners[3], corners[4]]);
  [0, 300, 900, 1200].forEach((metres, n) => near(path.stops[n], metres));
});

test('a vehicle is between its two stops, and it shows when it is off the path', () => {
  const path = new Path([spot(0, 0), spot(1000, 0)], [spot(0, 0), spot(500, 0), spot(1000, 0)]);
  const { at, off } = path.near(spot(700, 90), 0);
  near(at, 500); // no further than the next stop
  near(off, 90);
  near(path.near(spot(700, 90), 1).at, 700);
});

test('looks for a vehicle near where it was, and on the side of the street that goes its way', () => {
  const path = new Path([spot(0, 0), spot(0, 600), spot(4, 600), spot(4, 0)], [spot(0, 0), spot(0, 300), spot(2, 600), spot(4, 300), spot(4, 0)]);
  const at = (point, was, leg, compass) => path.onward(point, { at: was, leg, compass }, 60);
  const up = at(spot(3, 200), 180, 0); // nearer to the way down
  [[up.at, 200], [up.off, 3], [up.along, 200], [up.share, 200 / 300], [up.course, 0]].forEach(([is, should]) => near(is, should, 0.02));
  assert.equal(up.leg, 0);
  near(at(spot(1, 200), 990, 3).at, 1004);
  near(at(spot(2, 560), 590, 1, 180).at, 644); // it has turned round at the end
  near(at(spot(2, 560), 590, 1, 0).at, 560); // or it has not
  assert.equal(at(spot(80, 200), 180, 0), null); // off the path
  assert.equal(at(spot(3, 100), 400, 1), null); // it can neither have gone back so far nor have come round so soon
  assert.deepEqual([at(spot(0, 290), 310, 1).leg, at(spot(0, 260), 310, 1).leg], [1, 0]); // the GPS wavers by some metres at a stop
  assert.equal(at(spot(4, -30), 1190, 3).leg, 3); // past the last stop
});

test('cuts out a part of the path', () => {
  const path = new Path([spot(0, 0), spot(500, 0), spot(500, 400)], [spot(0, 0), spot(500, 400)]);
  const metres = (part) => part.map(([lon, lat]) => flat({ lat, lon })).map(({ x, y }) => [Math.round(x - spot(0, 0).x), Math.round(y - spot(0, 0).y)]);
  assert.deepEqual(metres(path.part()), [[0, 0], [500, 0], [500, 400]]);
  assert.deepEqual(metres(path.part(400, 700)), [[400, 0], [500, 0], [500, 200]]);
  assert.deepEqual(metres(path.part(0, 0)), [[0, 0], [0, 0]]);
});

test('stops that share one point, or lie the wrong way round, do no harm', () => {
  const same = new Path([spot(0, 0), spot(400, 0)], [spot(0, 0), spot(200, 0), spot(200, 0), spot(190, 5), spot(400, 0)]);
  [0, 200, 200, 200, 400].forEach((metres, n) => near(same.stops[n], metres));
  near(same.near(spot(210, 0), 1).at, 200);
});
