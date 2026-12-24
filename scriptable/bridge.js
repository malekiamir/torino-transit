// The page's line to the Scriptable script around it. make-scriptable.mjs puts this in front of the app's own code.
//
// The page cannot call the script. So the script keeps asking what the page wishes for, and brings along the answers to
// earlier wishes: see show() in script.js.

const wishes = []; // not handed over yet
const waiting = new Map(); // id -> { pieces, resolve }
let last = Date.now(); // so that ids stay unique when the page has to be loaded again
let handOver = () => {};

function ask(address, { method = 'GET', body, signal } = {}) {
  const id = ++last;
  wishes.push({ id, address, method, body });
  queueMicrotask(() => handOver()); // wishes made together travel together
  return new Promise((resolve, reject) => {
    waiting.set(id, { pieces: [], resolve });
    signal?.addEventListener('abort', () => reject(signal.reason));
  });
}

// The page's own addresses, such as gtt/trip_update and saved/timetable.json, go to the script.
const network = window.fetch;
window.fetch = (address, options) =>
  (typeof address === 'string' && !address.includes(':') ? ask(address, options) : network(address, options));

let follower = 0; // the number of the latest follow(); a higher one ends those before it
async function follow() {
  const me = ++follower;
  while (me === follower) {
    const reply = await ask('location');
    if (reply.ok) {
      const { latitude, longitude, accuracy } = await reply.json();
      window.locationFound(latitude, longitude, accuracy);
    } else {
      window.locationFailed(reply.status === 403);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

window.scriptable = {
  /** The script is listening. It wants to hear back as soon as there is a wish, and in `patience` ms at the latest. */
  next(tell, patience) {
    const timer = setTimeout(() => handOver(), wishes.length ? 0 : patience);
    handOver = () => {
      handOver = () => {};
      clearTimeout(timer);
      tell(JSON.stringify(wishes.splice(0)));
    };
  },

  /** Nobody will listen any more. */
  stop: () => handOver(),

  /** Tells how big the page is, once it gets to draw: nobody can see it before that. */
  look: (tell) => requestAnimationFrame(() => tell(`${innerWidth} x ${innerHeight}`)),

  /** A piece of the answer to a wish, in base64. */
  piece: (id, text) => waiting.get(id)?.pieces.push(Uint8Array.fromBase64(text)),

  /** The answer is complete. */
  done(id, status, version) {
    const wish = waiting.get(id);
    waiting.delete(id);
    wish?.resolve(new Response(new Blob(wish.pieces), { status, headers: { ETag: version } }));
  },

  /** What web/location.js uses. */
  location: { postMessage: (wanted) => (wanted ? follow() : follower++) },
};
