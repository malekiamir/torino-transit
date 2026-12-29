// How far every part of the city is from one place, by public transport as it really runs.

import { firstFrom } from './plan.js';

const RIDES = 3; // at most, so two changes
const CHANGE_WALK = 300; // metres between two stops at a change, or to a better stop before the first ride
const CHANGE_TIME = 60; // seconds to spare at a change, on top of the walk
const ON_FOOT = 1500; // metres that one would rather walk than ride

/**
 * How long before each of these moments (in seconds from the start of the day) one has to be at a stop to get to `place` in
 * time, on average. That includes waiting, because nobody can choose when a bus comes. Gives stop -> seconds; stops from
 * which there is no way in time are left out. `expect(course, n)` gives what to count on at a course's n-th stop, in seconds:
 * { early: how far ahead of time to be there, 0 or less, late: how late to get there }.
 */
export function timesTo(plan, stops, place, moments, expect = () => ({ early: 0, late: 0 })) {
  const courses = plan.courses.filter((course) => !course.suburban).map((course) => ({ ...course, expected: course.stops.map((_, n) => expect(course, n)) }));
  const links = new Map();
  for (const course of courses) for (const stop of course.stops) if (!links.has(stop)) links.set(stop, stops.near(stop, CHANGE_WALK));
  const each = moments.map((moment) => ({ moment, latest: latestTo(courses, links, stops.near(place, ON_FOOT), moment) }));
  const found = new Map();
  for (const [stop, nearby] of links) {
    let total = 0;
    for (const { moment, latest } of each) {
      let last = -Infinity; // at the other side of the street, say, where the trams go the right way
      for (const { stop: other, walk } of nearby) last = Math.max(last, (latest.get(other) ?? -Infinity) - walk);
      total += moment - last;
    }
    if (total < Infinity) found.set(stop, total / moments.length);
  }
  return found;
}

/** The latest moment to be at every stop and still get there by `moment`. Works backwards, one ride at a time. */
export function latestTo(courses, links, nearby, moment) {
  const latest = new Map(nearby.map(({ stop, walk }) => [stop, moment - walk])); // on foot
  let deadlines = new Map(latest); // when to have got off at a stop, to go on from there
  for (let ride = 1; ride <= RIDES && deadlines.size; ride++) {
    const boarded = new Map(); // stop -> the last departure from it that is of use and better than what we had
    for (const course of courses) {
      let trip = -1; // the last trip that gets one there, from the stops after this one
      for (let n = course.stops.length - 1; n >= 0; n--) {
        const stop = course.stops[n];
        if (trip >= 0) {
          const time = course.trips[trip].start + course.trips[trip].times[n] + course.expected[n].early;
          if (time > (latest.get(stop) ?? -Infinity)) {
            latest.set(stop, time);
            boarded.set(stop, time);
          }
        }
        const deadline = deadlines.get(stop);
        if (deadline !== undefined) trip = Math.max(trip, firstFrom(course, n, deadline - course.expected[n].late + 1) - 1);
      }
    }
    deadlines = new Map();
    for (const [stop, time] of boarded) {
      for (const { stop: other, walk } of links.get(stop)) {
        const deadline = time - walk - CHANGE_TIME;
        if (deadline > (deadlines.get(other) ?? -Infinity)) deadlines.set(other, deadline);
      }
    }
  }
  return latest;
}
