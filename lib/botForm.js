import { gaussian, mulberry32 } from "./simulator.js";

/**
 * What makes a ladder bot feel less like a machine: good and bad days, a
 * mind made up once per turn, and an uneven rhythm. Form and mood come from
 * the game's id, so a refresh or an undo never re-rolls them. Pure.
 */

/** One standard deviation of a bot's day-to-day accuracy, and the most it can swing. */
const FORM_SPREAD = 0.07;
const FORM_LIMIT = 0.15;
/** A touch steadier than the fitted scatter, to pay back what nerves cost over a game. */
const FORM_CENTER = 0.98;

/** A well-mixed 32-bit number from a string (FNV-1a). */
function seedFrom(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Multiplier on the bot's scatter for one game: lower is a better day. */
export function formFor(botId, gameId) {
  const swing = gaussian(mulberry32(seedFrom(`form:${botId}:${gameId}`))) * FORM_SPREAD;
  return FORM_CENTER + Math.max(-FORM_LIMIT, Math.min(FORM_LIMIT, swing));
}

/**
 * The bot as it plays in this game. Alter Ego is left alone: its accuracy
 * is fitted to the player it copies (lib/alterEgo.js).
 */
export function botOnTheDay(bot, gameId) {
  if (!bot || !bot.nerves) return bot;
  return { ...bot, sigma: bot.sigma * formFor(bot.id, gameId) };
}

/** A number in [0, 1) fixed for one bot's turn in one game. */
export function turnMood(botId, gameId, turn) {
  return mulberry32(seedFrom(`mood:${botId}:${gameId}:${turn}`))();
}

/** Milliseconds before a bot's next dart: a walk to the oche, then an uneven rhythm. */
export function botDelay(first, rng = Math.random) {
  return Math.round(first ? 1300 + rng() * 700 : 650 + rng() * 650);
}
