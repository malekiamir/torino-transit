// Choosing a place: where the phone is, or stops of the same name that stand together, as core/stops.js has them.

import { byLine, el } from './format.js';

export const HERE = { here: true };
const CITY = 'Torino';

/** What to keep of a place, { name, town, codes }, to find it again in a later timetable. */
export const saved = ({ name, town, stops }) => ({ name, town, codes: stops.map((stop) => stop.code) });
export const same = (a, b) => Boolean(a && b && ((a.here && b.here) || (a.codes && b.codes && a.codes[0] === b.codes[0])));

export function nameOf(place) {
  if (place.here) return 'My position';
  return place.town && place.town !== CITY ? `${place.name}, ${place.town}` : place.name;
}

/** The lines that stop there, and the street when another place has the same name. */
function detailsOf(place, twice = false) {
  const lines = [...place.lines].sort(byLine).join(', ');
  return twice && place.about ? `${place.about}: ${lines}` : lines;
}

/** Places that were kept, for placeList(). What GTT has given up is left out. */
export const withDetails = (kept, planner) => kept.flatMap(({ codes }) => {
  const place = planner.placeWith(codes);
  return place ? [[saved(place), detailsOf(place)]] : [];
});

/**
 * A field to look up stops by their name or number. Below it are the ones that were found, or else the `first` ones,
 * [[place, details]]. `pick` is called with the one that was tapped.
 */
export function placeList(planner, first, pick) {
  const list = el('ul', { class: 'bunch-list stops' });
  const option = (place, details) => el('li', {}, el('button', { type: 'button', onclick: () => pick(place) },
    el('span', {}, el('strong', {}, nameOf(place)), el('small', {}, details))));
  const show = () => {
    const text = field.value.trim();
    if (!text) return void list.replaceChildren(...first.map(([place, details]) => option(place, details)));
    const found = planner.search(text);
    const twice = (place) => found.some((one) => one !== place && one.name === place.name && one.town === place.town);
    list.replaceChildren(...found.map((place) => option(saved(place), detailsOf(place, twice(place)))));
    if (!found.length) list.append(el('li', { class: 'note' }, 'No stop is called that.'));
  };
  const field = el('input', {
    class: 'field', type: 'search', placeholder: 'Stop name or number', 'aria-label': 'Stop name or number',
    autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', oninput: show,
  });
  show();
  return el('div', {}, field, list);
}
