// Downloads and converts GTT's timetable away from the screen's thread, because it takes a few seconds.

import { convert } from './timetable.js';

onmessage = async ({ data: { address, version } }) => {
  try {
    const reply = await fetch(address);
    if (!reply.ok) throw new Error(`timetable: ${reply.status}`);
    const stored = await convert(new Uint8Array(await reply.arrayBuffer()), version);
    postMessage({ text: JSON.stringify(stored) });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
