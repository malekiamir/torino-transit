// Draws the map's markers, as pictures: whichever marker is on top then hides all of the one below.

const SCALE = 3; // pixels for each point on the screen
const HEIGHT = 24;
const EDGE = 2;
const FONT = '700 12.5px system-ui, -apple-system, "Segoe UI", sans-serif';
const BEAK = { width: 18, height: 12, out: 3.5 }; // `out` is how far its middle is from the edge of the marker

function picture(width, height, draw) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width * SCALE, height * SCALE];
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.scale(SCALE, SCALE);
  pen.lineJoin = 'round';
  draw(pen);
  return [pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: SCALE }];
}

const ruler = document.createElement('canvas').getContext('2d');
const widths = new Map();
function widthOf(name) {
  if (!widths.has(name)) {
    ruler.font = FONT;
    widths.set(name, Math.max(HEIGHT + 2, Math.ceil(ruler.measureText(name).width) + 14));
  }
  return widths.get(name);
}

/** A rounded marker with the line's name on it. */
export function pill(name, { fill, edge, ink }) {
  const width = widthOf(name);
  return picture(width, HEIGHT, (pen) => {
    for (const [colour, inset] of [[edge, 0], [fill, EDGE]]) {
      pen.fillStyle = colour;
      pen.beginPath();
      pen.roundRect(inset, inset, width - 2 * inset, HEIGHT - 2 * inset, HEIGHT / 2 - inset);
      pen.fill();
    }
    pen.font = FONT;
    pen.fillStyle = ink;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(name, width / 2, HEIGHT / 2 + 0.5);
  });
}

/** A shape given by its corners, with an edge around it. */
function shape(pen, corners, fill, edge) {
  pen.beginPath();
  for (const [x, y] of corners) pen.lineTo(x, y);
  pen.closePath();
  pen.strokeStyle = edge;
  pen.lineWidth = 2 * EDGE;
  pen.stroke();
  pen.fillStyle = fill;
  pen.strokeStyle = fill;
  pen.lineWidth = 1; // rounds the corners
  pen.stroke();
  pen.fill();
}

/** The tip that sticks out from under a marker and shows which way the vehicle goes. It points up; the map turns it. */
export const beak = ({ fill, edge }) => picture(BEAK.width, BEAK.height, (pen) => {
  const [middle, base] = [BEAK.width / 2, BEAK.height - 1];
  shape(pen, [[middle, 3], [middle + 6, base], [middle - 6, base]], fill, edge);
});

/** How far from the middle of the marker the beak goes, in the direction it points and to the right of that. */
export function beakAt(name, course) {
  const [across, up] = [widthOf(name) / 2, HEIGHT / 2];
  const [sin, cos] = [Math.sin((course * Math.PI) / 180), Math.cos((course * Math.PI) / 180)];
  return { ahead: across * sin * sin + up * cos * cos + BEAK.out, aside: (across - up) * sin * cos }; // on an ellipse around the marker
}

/** For when the map is too small for names: an arrow that points up, or a dot if nobody knows which way the vehicle goes. */
export const arrow = ({ fill, edge }) => picture(18, 20, (pen) => shape(pen, [[9, 3.5], [14, 15.5], [9, 12.5], [4, 15.5]], fill, edge));
export const dot = ({ fill, edge }) => picture(14, 14, (pen) => {
  for (const [colour, radius] of [[edge, 6.5], [fill, 5]]) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(7, 7, radius, 0, 2 * Math.PI);
    pen.fill();
  }
});
