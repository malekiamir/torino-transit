/** Where one of the app's own files is. In Scriptable the whole app is a single page, which carries its files along. */
export const addressOf = (file) => window.scriptable?.addressOf(file) ?? new URL(file, document.baseURI).href;
