// The way a trip takes along the streets. GTT draws one for every order of stops.

import { direction, distance, flat, nearest, turn } from './place.js';

export const STEPS = 100_000; // to a degree, so that each is about a metre
const AROUND = 12; // metres before and after a spot that tell the direction there; GTT rounds its points to a metre
const COME = 10; // metres that a vehicle would have come along its path, which weigh as much as one that it is off it
const GONE_BACK = 3; // the same for metres that it would have gone back
const WRONG_WAY = 30; // metres off the path that weigh as much as going the other way there
const WAVER = 25; // metres before a stop where a vehicle that has passed it may still seem to be

/**
 * Points as a short text. Every one is written as the steps north and east from the one before, in letters that hold five
 * bits each. Others call this an encoded polyline. pack() wants [steps north, steps east], and unpack() gives { lat, lon }.
 */
export function pack(points) {
  const letters = [];
  let before = [0, 0];
  for (const point of points) {
    for (const n of [0, 1]) {
      const by = point[n] - before[n];
      let left = by < 0 ? -2 * by - 1 : 2 * by;
      for (; left > 31; left >>= 5) letters.push(95 + (left & 31));
      letters.push(63 + left);
    }
    before = point;
  }
  return String.fromCharCode(...letters);
}

export function unpack(text) {
  const points = [];
  const steps = [0, 0];
  let [n, value, shift] = [0, 0, 0];
  for (let at = 0; at < text.length; at++) {
    const bits = text.charCodeAt(at) - 63;
    value |= (bits & 31) << shift;
    shift += 5;
    if (bits > 31) continue; // more to come
    steps[n] += value % 2 ? -(value + 1) / 2 : value / 2;
    if (n) points.push({ lat: steps[0] / STEPS, lon: steps[1] / STEPS });
    [n, value, shift] = [1 - n, 0, 0];
  }
  return points;
}

/** A path with the stops on it. Spots along it are told by how many metres they are from its start. */
export class Path {
  #far = [0]; // of each point

  constructor(points, stops) {
    this.points = points.map((point) => ({ ...point, ...flat(point) }));
    for (let n = 1; n < points.length; n++) {
      this.#far.push(this.#far[n - 1] + distance(this.points[n - 1], this.points[n]));
    }
    this.length = this.#far.at(-1);
    this.stops = this.#find(stops); // where each stop is
  }

  /**
   * Paths cross themselves and go along the same street twice, so the nearest spot may be the wrong one. This finds the spots
   * that are nearest to all stops together while keeping their order.
   */
  #find(stops) {
    const pieces = this.points.length - 1;
    const choices = [];
    let before = new Float64Array(pieces); // how far off the stops so far are, squared, if the last of them is on this piece
    for (const stop of stops) {
      const total = new Float64Array(pieces);
      const choice = new Uint16Array(pieces); // the best piece for the stop before
      for (let piece = 0, best = 0; piece < pieces; piece++) {
        if (before[piece] < before[best]) best = piece;
        choice[piece] = best;
        total[piece] = before[best] + nearest(stop, this.points[piece], this.points[piece + 1]).off ** 2;
      }
      choices.push(choice);
      before = total;
    }
    const found = [];
    let piece = before.indexOf(Math.min(...before));
    for (let n = stops.length - 1; n >= 0; n--) {
      found[n] = this.#far[piece] + nearest(stops[n], this.points[piece], this.points[piece + 1]).along;
      piece = choices[n][piece];
    }
    return found.map((spot, n) => Math.max(spot, ...found.slice(0, n))); // two stops on one piece can be the wrong way round
  }

  /** The spot nearest to a vehicle between two stops, and how many metres the vehicle is `off` it. */
  near(point, leg) {
    const [from, to] = [this.stops[leg], this.stops[leg + 1]];
    let best = { off: Infinity };
    for (let n = 0; n < this.points.length - 1; n++) {
      if (this.#far[n + 1] < from || this.#far[n] > to) continue;
      const { off, along } = nearest(point, this.points[n], this.points[n + 1]);
      if (off < best.off) best = { off, at: Math.min(to, Math.max(from, this.#far[n] + along)) };
    }
    return best;
  }

  /**
   * Where a vehicle is that was `at` a spot on a `leg` shortly before, and goes some way by its `compass`. Paths go along some
   * streets twice, and then the nearest spot can be the wrong one. So how far the vehicle would have come counts a little too,
   * and in which direction. For place(), this also tells how far `along` the leg that is, as metres and as a `share`, and the
   * `course` there. Null if it is more than `limit` metres off.
   */
  onward(point, { at: was, leg: before, compass }, limit) {
    const [first, last] = [this.stops[0], this.stops.at(-1)];
    let best = { cost: limit };
    for (let n = 0; n < this.points.length - 1; n++) {
      if (this.#far[n + 1] < was - COME * limit || this.#far[n] > was + COME * limit) continue;
      const { off, along } = nearest(point, this.points[n], this.points[n + 1]);
      const at = Math.min(last, Math.max(first, this.#far[n] + along));
      const isWrongWay = turn(compass, direction(this.points[n], this.points[n + 1])) > 100;
      const cost = off + (at < was ? (was - at) / GONE_BACK : (at - was) / COME) + (isWrongWay ? WRONG_WAY : 0);
      if (cost <= best.cost) best = { cost, off, at };
    }
    const { at, off } = best;
    if (at === undefined) return null;
    const passed = this.stops.findLastIndex((stop, n) => stop <= at + (n <= before ? WAVER : 0));
    const leg = Math.min(passed, this.stops.length - 2);
    const along = Math.max(0, at - this.stops[leg]);
    const share = Math.min(1, along / (this.stops[leg + 1] - this.stops[leg] || 1));
    return { at, off, leg, along, share, course: this.course(at) };
  }

  /** Which way the path goes at a spot, in degrees clockwise from north. */
  course(at) {
    return direction(this.spot(at - AROUND), this.spot(at + AROUND));
  }

  /** The points between two spots, as [lon, lat]. */
  part(from = 0, to = this.length) {
    const between = this.points.filter((_, n) => this.#far[n] > from && this.#far[n] < to);
    return [this.spot(from), ...between, this.spot(to)].map(({ lat, lon }) => [lon, lat]);
  }

  /** The place so many metres along, on the globe and on the flat plane: { lat, lon, x, y }. */
  spot(at) {
    let [n, last] = [1, this.points.length - 1];
    while (n < last) { // the map asks for thousands of these a second, so it does not go through all points
      const middle = (n + last) >> 1;
      if (this.#far[middle] < at) n = middle + 1;
      else last = middle;
    }
    const [a, b] = [this.points[n - 1], this.points[n]];
    const share = Math.min(1, Math.max(0, (at - this.#far[n - 1]) / (this.#far[n] - this.#far[n - 1] || 1)));
    const mix = (what) => a[what] + share * (b[what] - a[what]);
    return { x: mix('x'), y: mix('y'), lat: mix('lat'), lon: mix('lon') };
  }
}
