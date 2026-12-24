// On the phone, the position comes from the shell around the page: the iPhone app or Scriptable. A web page would have to
// ask for it again at every start, in the name of an address nobody knows.

const shell = window.webkit?.messageHandlers?.location ?? window.scriptable?.location;

if (shell) {
  const watchers = new Map();
  let last = 0;
  // The shell calls these two.
  window.locationFound = (latitude, longitude, accuracy) => {
    const coords = { latitude, longitude, accuracy, heading: null, speed: null, altitude: null, altitudeAccuracy: null };
    for (const { found } of watchers.values()) found({ coords, timestamp: Date.now() });
  };
  window.locationFailed = (denied) => {
    const error = { code: denied ? 1 : 2, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' };
    for (const { failed } of watchers.values()) failed?.(error);
  };
  const geolocation = {
    watchPosition(found, failed) {
      watchers.set(++last, { found, failed });
      shell.postMessage(true);
      return last;
    },
    clearWatch(id) {
      watchers.delete(id);
      if (!watchers.size) shell.postMessage(false);
    },
    getCurrentPosition(found, failed) {
      const id = geolocation.watchPosition(
        (position) => (geolocation.clearWatch(id), found(position)),
        (error) => (geolocation.clearWatch(id), failed?.(error)),
      );
    },
  };
  Object.defineProperty(navigator, 'geolocation', { value: geolocation });
  Object.defineProperty(navigator, 'permissions', { value: undefined }); // it only knows about web pages
}
