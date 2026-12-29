// Keeps small files on the phone. The iPhone app writes them; in a browser on a computer, dev.mjs stands in for it.

const iphone = window.webkit?.messageHandlers?.files;

async function change(method, name, body) {
  if (iphone) return iphone.postMessage({ method, name, body });
  const reply = await fetch(`saved/${name}`, { method, body });
  if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
}

const get = (name) => fetch(`saved/${name}`, { cache: 'no-store' });

export const files = {
  list: async () => (await get('')).json(),
  /** The text of a file, or null if there is none. */
  read: async (name) => {
    const reply = await get(name);
    if (reply.status === 404) return null;
    if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
    return reply.text();
  },
  bytes: async (name) => new Uint8Array(await (await get(name)).arrayBuffer()),
  write: (name, text) => change('PUT', name, text),
  remove: (name) => change('DELETE', name),
};
