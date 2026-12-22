/**
 * Killer's rules, one dart at a time. Shared by the scorer (which applies
 * a whole visit when the turn ends), its live preview of the visit in
 * progress, and the bot that needs to know mid-visit whether it is a
 * killer yet. Pure: no React, no network.
 *
 * `config.hits` picks the rule set (see KILLER_RULES):
 *
 * Three Hits: any bed counts. Hit your own number three times to become a
 * killer; a single is one hit, a double two, a triple three, and hits carry
 * over between turns. After that any dart in another living player's number
 * takes one life, and any dart in your own number wins one back, never past
 * the number you started with (`maxLives`).
 *
 * Doubles: only doubles count. Your own double makes you a killer at once;
 * after that it costs you a life, and an opponent's double takes one of
 * theirs.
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
  three: { id: "three", name: "Three Hits", need: 3, worth: (mult) => mult, ownNumber: "heal", aim: { own: 3, prey: 1 } },
  doubles: { id: "doubles", name: "Doubles", need: 1, worth: (mult) => (mult === 2 ? 1 : 0), ownNumber: "hurt", aim: { own: 2, prey: 2 } },
};

/** The rules a game was played by. Games saved before variants existed are doubles. */
export function killerRules(config) {
  const id = config?.hits;
  return Object.hasOwn(KILLER_RULES, id ?? "") ? KILLER_RULES[id] : KILLER_RULES.doubles;
}

/**
 * Apply one dart thrown by `cur` to `state` ({ lives, killer, marks }, mutated in
 * place). Returns the events it caused, in order: `killer`, `self`,
 * `heal`, `hit` and `elim` ({ t, by, on? }), an empty list when the dart changed nothing.
 */
export function applyKillerDart(state, cur, dart, { players, numbers, hits, maxLives = Infinity }) {
  const events = [];
  const rules = killerRules({ hits });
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
      if (state.lives[cur] >= maxLives) return events;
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
 * How many darts it took to become a killer on `number`, or null if it
 * never happened. `darts` is every dart the player threw, in order.
 */
export function dartsToKiller(darts, number, config) {
  const rules = killerRules(config);
  let hits = 0;
  for (let i = 0; i < darts.length; i++) {
    if (darts[i]?.n !== number) continue;
    hits += rules.worth(darts[i].mult);
    if (hits >= rules.need) return i + 1;
  }
  return null;
}
