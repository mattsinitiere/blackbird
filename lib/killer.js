/**
 * Killer's rules, one dart at a time. Shared by the scorer (which applies
 * a whole visit when the turn ends), its live preview of the visit in
 * progress, and the bot that needs to know mid-visit whether it is a
 * killer yet. Pure: no React, no network.
 *
 * `config.hits` picks the rule set (see KILLER_RULES):
 *
 * Progressive Lives: every hit is worth its multiplier (single 1, double 2,
 * triple 3). Your own number always adds that many lives, with no maximum.
 * Reach three more than you started with and you are a killer: an opponent's
 * number then takes that many of theirs, killer or not. Drop below the lives
 * you started with and you stop being a killer until you climb back up.
 *
 * Bullseye Challenge: the same, plus a cost for a killer who hits the bull.
 * The outer bull halves their own lives (rounded down), the inner bull sends
 * them back to their starting lives but leaves them a killer.
 *
 * Doubles: only doubles count. Your own double makes you a killer at once;
 * after that it costs you a life, and an opponent's double takes one of
 * theirs.
 *
 * Three Hits (retired: no longer offered, kept so its games still read and
 * finish): three hits on your own number make you a killer, then each dart
 * takes one life or wins one back, up to the number you started with.
 *
 * A player with no lives left can do nothing more: the rest of their visit
 * is thrown away (a killer who knocks themselves out cannot take anyone
 * with them afterwards).
 */

/**
 * The rule sets, in setup order. `need` is how many hits on your own number
 * make you a killer, `worth` how many one dart is, and `ownNumber` what
 * your own number does to you afterwards. `aim` is where a bot
 * throws: `own` until it is a killer, `prey` after.
 */
export const KILLER_RULES = {
  progressive: { id: "progressive", name: "Progressive Lives", progressive: true, aim: { own: 3, prey: 3 } },
  bullseye: { id: "bullseye", name: "Bullseye Challenge", progressive: true, bull: true, aim: { own: 3, prey: 3 } },
  three: { id: "three", name: "Three Hits", retired: true, need: 3, worth: (mult) => mult, ownNumber: "heal", aim: { own: 3, prey: 1 } },
  doubles: { id: "doubles", name: "Doubles", need: 1, worth: (mult) => (mult === 2 ? 1 : 0), ownNumber: "hurt", aim: { own: 2, prey: 2 } },
};

/** Lives above the starting number that make a progressive player a killer. */
export const KILLER_CLIMB = 3;

/** The rules a game was played by. Games saved before variants existed are doubles. */
export function killerRules(config) {
  const id = config?.hits;
  return Object.hasOwn(KILLER_RULES, id ?? "") ? KILLER_RULES[id] : KILLER_RULES.doubles;
}

/**
 * Apply one dart thrown by `cur` to `state` ({ lives, killer, marks }, mutated in
 * place). Returns the events it caused, in order: `killer`, `self`,
 * `heal`, `hit` and `elim` ({ t, by, on? }), and in the progressive rules
 * also `gain`, `lost` (killer status), `green` and `red`, where `n` is the
 * number of lives that changed hands, an empty list when the dart changed nothing.
 */
export function applyKillerDart(state, cur, dart, { players, numbers, hits, startLives = 3 }) {
  const events = [];
  const rules = killerRules({ hits });
  if (rules.progressive) return applyProgressiveDart(state, cur, dart, { players, numbers, startLives, bull: rules.bull });
  const worth = dart && dart.n !== 0 ? rules.worth(dart.mult) : 0;
  if (!worth) return events;
  if (state.lives[cur] <= 0) return events;

  if (dart.n === numbers[cur]) {
    if (!state.killer[cur]) {
      // games started before hits were counted have no `marks` yet
      state.marks = { ...state.marks, [cur]: Math.min(rules.need, (state.marks?.[cur] || 0) + worth) };
      if (state.marks[cur] < rules.need) return events;
      state.killer[cur] = true;
      events.push({ t: "killer", by: cur });
      return events;
    }
    if (rules.ownNumber === "heal") {
      if (state.lives[cur] >= startLives) return events;
      state.lives[cur] += 1;
      events.push({ t: "heal", by: cur });
      return events;
    }
    state.lives[cur] = Math.max(0, state.lives[cur] - 1);
    events.push({ t: "self", by: cur });
    if (state.lives[cur] === 0) events.push({ t: "elim", by: cur, on: cur });
    return events;
  }

  if (!state.killer[cur]) return events;
  const victim = players.find((u) => u !== cur && numbers[u] === dart.n);
  if (!victim || state.lives[victim] <= 0) return events;
  state.lives[victim] = Math.max(0, state.lives[victim] - 1);
  events.push({ t: "hit", by: cur, on: victim });
  if (state.lives[victim] === 0) events.push({ t: "elim", by: cur, on: victim });
  return events;
}

function applyProgressiveDart(state, cur, dart, { players, numbers, startLives, bull }) {
  const events = [];
  if (!dart || dart.n === 0 || state.lives[cur] <= 0) return events;
  // the last player standing has won: what is left of the visit is thrown away
  if (!players.some((u) => u !== cur && state.lives[u] > 0)) return events;
  const dropCheck = (u) => {
    if (!state.killer[u] || state.lives[u] >= startLives) return;
    state.killer[u] = false;
    events.push({ t: "lost", by: u });
  };

  if (dart.n === 25) {
    if (!bull || !state.killer[cur]) return events;
    const before = state.lives[cur];
    state.lives[cur] = dart.mult === 2 ? startLives : Math.floor(before / 2);
    events.push({ t: dart.mult === 2 ? "red" : "green", by: cur, n: before - state.lives[cur] });
    dropCheck(cur);
    return events;
  }

  if (dart.n === numbers[cur]) {
    state.lives[cur] += dart.mult;
    events.push({ t: "gain", by: cur, n: dart.mult });
    if (!state.killer[cur] && state.lives[cur] >= startLives + KILLER_CLIMB) {
      state.killer[cur] = true;
      events.push({ t: "killer", by: cur });
    }
    return events;
  }

  if (!state.killer[cur]) return events;
  const victim = players.find((u) => u !== cur && numbers[u] === dart.n);
  if (!victim || state.lives[victim] <= 0) return events;
  const taken = Math.min(dart.mult, state.lives[victim]);
  state.lives[victim] -= taken;
  events.push({ t: "hit", by: cur, on: victim, n: taken });
  if (state.lives[victim] === 0) {
    state.killer[victim] = false;
    events.push({ t: "elim", by: cur, on: victim });
  } else dropCheck(victim);
  return events;
}

/**
 * Where the game stands part-way through a visit: `state` with `darts`
 * applied, on a copy. Returns { lives, killer, marks }.
 */
export function previewKillerVisit(state, cur, darts, ctx) {
  const next = { lives: { ...state.lives }, killer: { ...state.killer }, marks: { ...state.marks } };
  for (const d of darts || []) applyKillerDart(next, cur, d, ctx);
  return next;
}

/**
 * How many darts it took to become a killer the first time, or null if it
 * never happened. `visits` is the player's own visits, in order: opponents
 * can knock a progressive player back between turns, so each visit starts
 * from the lives recorded for it.
 */
export function dartsToKiller(visits, number, config) {
  const rules = killerRules(config);
  const goal = (config?.lives || 3) + KILLER_CLIMB;
  let thrown = 0;
  let hits = 0;
  for (const v of visits) {
    let lives = v.s0?.l ?? 0;
    for (const d of v.darts || []) {
      thrown++;
      if (d?.n !== number) continue;
      if (rules.progressive) {
        lives += d.mult;
        if (lives >= goal) return thrown;
      } else {
        hits += rules.worth(d.mult);
        if (hits >= rules.need) return thrown;
      }
    }
  }
  return null;
}
