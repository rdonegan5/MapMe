// Starred stops decide how the trip starts and ends (pure functions, state is { stars: [text…], loop }).
//
//   no stars            → any start and end (MapMe picks)
//   one star            → start there, end anywhere           ("Start")
//   one star + swipe    → round trip back to it                ("Round trip")
//   two stars           → start at the first, end at the second ("Start" / "End"); swipe either to swap
//   a third star        → replaces the end
//   unstarring the start of two → the end becomes the start

export const emptyStars = () => ({ stars: [], loop: false });

export function toggleStar(state, text) {
  const stars = state.stars.filter((t) => t !== text);
  if (stars.length < state.stars.length) return { stars, loop: stars.length === 1 && state.loop && stars[0] === state.stars[0] };
  if (stars.length >= 2) stars[1] = text;
  else stars.push(text);
  return { stars, loop: stars.length === 1 ? state.loop : false };
}

/** Swipe on a stop: swaps start/end, or turns a single start into a round trip and back. Unstarred stops: no change. */
export function swipe(state, text) {
  if (!state.stars.includes(text)) return state;
  if (state.stars.length === 2) return { stars: [state.stars[1], state.stars[0]], loop: false };
  return { stars: state.stars.slice(), loop: !state.loop };
}

/** text → 'start' | 'end' | 'loop' */
export function roles(state) {
  const r = new Map();
  if (state.stars[0]) r.set(state.stars[0], state.stars.length === 1 && state.loop ? 'loop' : 'start');
  if (state.stars[1]) r.set(state.stars[1], 'end');
  return r;
}

/** Solver options for the stops in `texts` order. */
export function solveOptions(state, texts) {
  const start = state.stars[0] ? texts.indexOf(state.stars[0]) : -1;
  const end = state.stars[1] ? texts.indexOf(state.stars[1]) : -1;
  if (start < 0) return {};
  if (state.stars.length === 1 && state.loop) return { start, roundTrip: true };
  return end >= 0 ? { start, end } : { start };
}

/** The share-link word for this set-up. */
export function shapeName(state) {
  if (!state.stars.length) return 'free';
  if (state.stars.length === 2) return 'startEnd';
  return state.loop ? 'loop' : 'start';
}

/** From a share link: stops arrive with the start first and the end last. */
export function fromShape(shape, texts) {
  if (!texts.length || shape === 'free') return emptyStars();
  if (shape === 'startEnd' && texts.length > 1) return { stars: [texts[0], texts.at(-1)], loop: false };
  return { stars: [texts[0]], loop: shape === 'loop' };
}

/** Drop stars for stops that are gone; follow a renamed stop. */
export function keepExisting(state, texts) {
  const stars = state.stars.filter((t) => texts.includes(t));
  return { stars, loop: stars.length === 1 && state.loop };
}
export function rename(state, from, to) {
  return { stars: state.stars.map((t) => (t === from ? to : t)), loop: state.loop };
}
