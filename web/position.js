// Where the phone is. The tabs share one of these, so that nobody has to wait for the same answer twice.

const AGE = 60_000; // ms before asking again
export const ROUGH = 500; // metres that the phone may be off; more is of no use for finding a stop

export class Position {
  /** What the phone said last: { at, lat, lon, accuracy }, or { at, refused } if it may not or does not say. */
  latest = null;
  #asking = null;

  /** The same from the last minute. It asks again right away if there was no answer, or only a rough one. */
  async find() {
    if (this.latest?.accuracy <= ROUGH && Date.now() - this.latest.at < AGE) return this.latest;
    return (this.#asking ??= this.#ask().finally(() => (this.#asking = null)));
  }

  async #ask() {
    const found = await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords: { latitude, longitude, accuracy } }) => resolve({ lat: latitude, lon: longitude, accuracy }),
        ({ code }) => resolve({ refused: code === 1 }),
      );
    });
    return (this.latest = { at: Date.now(), ...found });
  }
}
