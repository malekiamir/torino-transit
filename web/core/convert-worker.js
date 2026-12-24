// Converts GTT's timetable away from the screen's thread, because it takes a few seconds.

import { convert } from './timetable.js';

onmessage = async ({ data: { zip, version } }) => {
  try {
    postMessage({ text: JSON.stringify(await convert(new Uint8Array(zip), version)) });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
