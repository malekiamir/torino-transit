// Pretends to be Scriptable, on top of the few things stand-in.swift offers under the name `native`.

const call = (name, ...what) => new Promise((resolve, reject) => {
  native[name](...what, (error, value) => (error ? reject(new Error(error)) : resolve(value)));
});

class Data {
  constructor(base64) { this.base64 = base64; }
  static fromString = (text) => new Data(native.encode(text));
  toBase64String() { return this.base64; }
}

class Request {
  constructor(url) { this.url = url; }
  async load() {
    const { statusCode, headers, body } = await call('fetch', this.url, this.headers ?? {});
    this.response = { statusCode, headers };
    return new Data(body);
  }
}

const disk = {
  libraryDirectory: () => native.library,
  joinPath: (a, b) => `${a}/${b}`,
  fileExists: (path) => native.disk('exists', path, ''),
  createDirectory: (path) => native.disk('make', path, ''),
  listContents: (path) => native.disk('list', path, ''),
  read: (path) => new Data(native.disk('read', path, '')),
  readString: (path) => native.decode(native.disk('read', path, '')),
  write: (path, data) => native.disk('write', path, data.base64),
  writeString: (path, text) => native.disk('write', path, native.encode(text)),
  remove: (path) => native.disk('remove', path, ''),
};
const FileManager = { local: () => disk };

class WebView {
  loadHTML(html, base) { return call('load', html, base); }
  evaluateJavaScript(code, useCallback = false) {
    if (this.sliding) native.shrink(); // Scriptable can do that: the page works on, but the screen stays white
    return call('evaluate', code, useCallback);
  }
  present() {
    this.sliding = true;
    native.schedule(1000, () => (this.sliding = false));
    return call('present');
  }
}

class Alert {
  addAction(text) { this.action = text; }
  present() { return call('alert', this.title, this.message, this.action); }
}

const Timer = {
  schedule(ms, repeats, then) {
    const id = native.schedule(ms, then);
    return { invalidate: () => native.cancel(id) };
  },
};

class ListWidget {
  lines = [];
  addText(text) { this.lines.push(text); return {}; }
  addSpacer() {}
}
class Color { static dynamic = (light) => light; }
const Font = new Proxy({}, { get: () => () => ({}) });
const Location = { current: async () => ({ latitude: 45.0703, longitude: 7.6869, altitude: 240, horizontalAccuracy: 12 }) };
const Safari = { open: (url) => native.log(`opened in Safari: ${url}`) };
const URLScheme = { forRunningScript: () => 'scriptable:///run/Torino%20Transit' };
const args = { queryParameters: {} };

class Notification {
  static pending = new Map(); // what iOS has still to show
  static tapped = null;
  setTriggerDate(date) { this.date = date; }
  async schedule() {
    Notification.pending.set(this.identifier, this);
    native.log(`notification for ${this.date}: ${this.title} | ${this.body.replaceAll('\n', ' | ')}`);
  }
  static allPending = async () => [...Notification.pending.values()];
  static removePending = async (names) => names.forEach((name) => Notification.pending.delete(name));
  static removeDelivered = async () => {};
  static current = () => Notification.tapped;
  static resetCurrent = () => (Notification.tapped = null);
}
const Script = { setWidget: (widget) => native.log(`widget: ${widget.lines.join(' | ')}`), complete: () => {} };
globalThis.console = Object.fromEntries(['log', 'warn', 'error'].map((kind) => [kind, (...what) => native.log(`script ${kind}: ${what.join(' ')}`)]));
