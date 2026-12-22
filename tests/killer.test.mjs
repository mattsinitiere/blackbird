import { test } from "node:test";
import assert from "node:assert/strict";
import { applyKillerDart, killerRules, previewKillerVisit } from "../lib/killer.js";
import { pickKillerTarget, botThrow } from "../lib/botStrategy.js";
import { BOTS, BOT_GAMES } from "../lib/bots.js";
import { isRankedMatch } from "../lib/practice.js";
import { mulberry32 } from "../lib/simulator.js";
import { analyzeGame } from "../lib/gamestats/index.js";
import { computeCareer } from "../lib/gamestats/career.js";
import { computeRecords } from "../lib/gamestats/records.js";
import { gameTitle } from "../lib/summary.js";
import { rematchGame } from "../lib/games.js";
import { describeGame } from "../lib/aiSummary.js";

const players = ["Ann", "bot:jay", "Cat"];
const numbers = { Ann: 5, "bot:jay": 12, Cat: 18 };
const ctx = { players, numbers };
const fresh = (lives = 3) => ({
  lives: Object.fromEntries(players.map((u) => [u, lives])),
  killer: Object.fromEntries(players.map((u) => [u, false])),
});
const D = (n) => ({ n, mult: 2 });

test("killer rules: only doubles count, and only a killer can take lives", () => {
  const s = fresh();
  assert.deepEqual(applyKillerDart(s, "Ann", { n: 5, mult: 1 }, ctx), []);
  assert.deepEqual(applyKillerDart(s, "Ann", { n: 5, mult: 3 }, ctx), []);
  assert.deepEqual(applyKillerDart(s, "Ann", { n: 0, mult: 0 }, ctx), []);
  assert.deepEqual(applyKillerDart(s, "Ann", D(12), ctx), [], "not a killer yet: an opponent's double does nothing");
  assert.equal(s.lives["bot:jay"], 3);
  assert.deepEqual(applyKillerDart(s, "Ann", D(5), ctx), [{ t: "killer", by: "Ann" }]);
  assert.equal(s.killer.Ann, true);
  assert.deepEqual(applyKillerDart(s, "Ann", D(12), ctx), [{ t: "hit", by: "Ann", on: "bot:jay" }]);
  assert.equal(s.lives["bot:jay"], 2);
  assert.deepEqual(applyKillerDart(s, "Ann", D(7), ctx), [], "nobody's number");
});

test("killer rules: a killer's own double costs a life, and the last life eliminates", () => {
  const s = fresh(1);
  s.killer.Ann = true;
  assert.deepEqual(applyKillerDart(s, "Ann", D(18), ctx), [
    { t: "hit", by: "Ann", on: "Cat" },
    { t: "elim", by: "Ann", on: "Cat" },
  ]);
  assert.deepEqual(applyKillerDart(s, "Ann", D(18), ctx), [], "an eliminated player cannot be hit again");
  assert.deepEqual(applyKillerDart(s, "Ann", D(5), ctx), [
    { t: "self", by: "Ann" },
    { t: "elim", by: "Ann", on: "Ann" },
  ]);
  assert.deepEqual(applyKillerDart(s, "Ann", D(12), ctx), [], "out of lives: the rest of the visit is dead");
  assert.equal(s.lives["bot:jay"], 1);
});

test("previewKillerVisit applies the visit so far without touching the stored state", () => {
  const s = fresh();
  const live = previewKillerVisit(s, "Ann", [D(5), D(12)], ctx);
  assert.equal(live.killer.Ann, true);
  assert.equal(live.lives["bot:jay"], 2);
  assert.equal(s.killer.Ann, false);
  assert.equal(s.lives["bot:jay"], 3);
});

test("killer bot: own double first, then the weakest living opponent", () => {
  const s = fresh();
  const pick = (st) => pickKillerTarget({ me: "bot:jay", players, numbers, lives: st.lives, killer: st.killer });
  assert.deepEqual(pick(s), { n: 12, mult: 2 });
  s.killer["bot:jay"] = true;
  assert.deepEqual(pick(s), { n: 5, mult: 2 }, "level on lives: first in the throw order");
  s.lives.Cat = 1;
  assert.deepEqual(pick(s), { n: 18, mult: 2 });
  s.lives.Cat = 0;
  assert.deepEqual(pick(s), { n: 5, mult: 2 }, "the eliminated are skipped");
  s.lives.Ann = 0;
  assert.equal(pick(s), null, "nobody left to hit");
  const out = fresh();
  out.lives["bot:jay"] = 0;
  assert.equal(pick(out), null, "a bot that is out throws nothing");
});

test("killer is a bot game, and a bot game is always practice", () => {
  assert.ok(BOT_GAMES.has("killer"));
  assert.equal(isRankedMatch({ gameType: "killer", players: ["Ann", "bot:jay"] }), false);
  assert.equal(isRankedMatch({ gameType: "killer", players: ["Ann", "Cat"] }), true);
});

// two bots play each other through the same rules the scorer uses; seats
// are "a" and "b" so a bot can play a mirror match against itself
function playOut(a, b, rng, lives = 3, hits = "doubles") {
  const ps = ["a", "b"];
  const nums = { a: 7, b: 16 };
  const by = { a, b };
  const s = { lives: { a: lives, b: lives }, killer: { a: false, b: false } };
  for (let turn = 0; turn < 20000; turn++) {
    const cur = ps[turn % 2];
    for (let d = 0; d < 3; d++) {
      const target = pickKillerTarget({ me: cur, players: ps, numbers: nums, lives: s.lives, killer: s.killer, hits });
      if (!target) break;
      applyKillerDart(s, cur, botThrow(by[cur], target, rng), { players: ps, numbers: nums, hits, maxLives: lives });
    }
    const alive = ps.filter((u) => s.lives[u] > 0);
    if (alive.length <= 1) return { winner: by[alive[0] || cur], turns: turn + 1 };
  }
  return { winner: null, turns: Infinity };
}

test("killer bot: every bot finishes a game, and the top bot beats the bottom one", () => {
  const rng = mulberry32(7);
  const rook = BOTS[0];
  const top = BOTS[BOTS.length - 1];
  for (const bot of BOTS) assert.ok(playOut(bot, bot, rng).winner, `${bot.name} finishes a mirror match`);
  let topWins = 0;
  for (let i = 0; i < 40; i++) if (playOut(i % 2 ? rook : top, i % 2 ? top : rook, rng).winner === top) topWins++;
  assert.ok(topWins >= 38, `Blackbird should beat Rook nearly every time (won ${topWins}/40)`);
});

// ---------- rule sets ----------

test("killer rules: a missing or unknown setting plays doubles, so old games keep their rules", () => {
  assert.equal(killerRules(undefined).id, "doubles");
  assert.equal(killerRules({ lives: 3 }).id, "doubles");
  assert.equal(killerRules({ hits: "toString" }).id, "doubles");
  assert.equal(killerRules({ hits: "three" }).id, "three");
});

const three = { ...ctx, hits: "three", maxLives: 3 };
const throwAll = (s, u, darts) => darts.flatMap(([n, mult]) => applyKillerDart(s, u, { n, mult }, three).map((e) => e.t));

test("three hits: any mix adding up to three makes a killer, and nothing less does", () => {
  for (const mix of [[1, 1, 1], [3], [1, 2], [2, 1], [2, 2], [1, 3], [1, 1, 3]]) {
    const s = fresh();
    mix.slice(0, -1).forEach((m) => assert.deepEqual(throwAll(s, "Ann", [[5, m]]), []));
    assert.equal(s.killer.Ann, false, `${mix} not before the last dart`);
    assert.deepEqual(throwAll(s, "Ann", [[5, mix.at(-1)]]), ["killer"], String(mix));
    assert.equal(s.marks.Ann, 3, "never shows more than 3");
  }
});

test("three hits: progress carries over turns, and other numbers do nothing until then", () => {
  const s = fresh();
  assert.deepEqual(throwAll(s, "Ann", [[5, 1], [12, 3], [0, 0]]), []);
  assert.deepEqual(throwAll(s, "Cat", [[5, 3], [18, 2], [25, 2]]), [], "someone else on Ann's number does not help Ann");
  assert.deepEqual([s.marks.Ann, s.marks.Cat, s.lives["bot:jay"], s.lives.Ann], [1, 2, 3, 3]);
  assert.deepEqual(throwAll(s, "Ann", [[5, 1], [5, 1], [12, 1]]), ["killer", "hit"], "a killer mid-turn can go straight after someone");
});

test("three hits: a killer wins back one life per hit on their own number, never past the start", () => {
  const s = fresh();
  s.lives.Ann = 1;
  assert.deepEqual(throwAll(s, "Ann", [[5, 2]]), [], "still earning it: no life yet");
  assert.deepEqual(throwAll(s, "Ann", [[5, 3], [5, 3]]), ["killer", "heal"], "the dart that makes you a killer does not also heal");
  assert.equal(s.lives.Ann, 2, "a triple is still one life");
  assert.deepEqual(throwAll(s, "Ann", [[5, 1], [5, 1]]), ["heal"]);
  assert.equal(s.lives.Ann, 3);
  s.lives.Ann = 0;
  assert.deepEqual(throwAll(s, "Ann", [[5, 1]]), [], "out is out");
});

test("three hits: a killer takes one life per hit, and full lives stay full", () => {
  const s = fresh();
  throwAll(s, "Ann", [[5, 3]]);
  assert.deepEqual(throwAll(s, "Ann", [[5, 1], [5, 2], [5, 3]]), []);
  assert.equal(s.lives.Ann, 3);
  assert.deepEqual(throwAll(s, "Ann", [[12, 1], [12, 2], [12, 3]]), ["hit", "hit", "hit", "elim"]);
  assert.deepEqual(throwAll(s, "Ann", [[12, 1]]), [], "already out");
});

test("previewKillerVisit counts hits without touching the stored state", () => {
  const s = { ...fresh(), marks: { Ann: 1 } };
  assert.equal(previewKillerVisit(s, "Ann", [{ n: 5, mult: 1 }], three).marks.Ann, 2);
  assert.equal(s.marks.Ann, 1);
});

test("three hits bot: its own triple first, then the big single of its prey", () => {
  const s = fresh();
  const pick = () => pickKillerTarget({ me: "bot:jay", players, numbers, lives: s.lives, killer: s.killer, hits: "three" });
  assert.deepEqual(pick(), { n: 12, mult: 3 });
  s.killer["bot:jay"] = true;
  assert.deepEqual(pick(), { n: 5, mult: 1 });
  s.lives["bot:jay"] = 1;
  assert.deepEqual(pick(), { n: 12, mult: 1 }, "last life and behind: win one back");
  s.lives.Ann = 1;
  assert.deepEqual(pick(), { n: 5, mult: 1 }, "or finish it when it can");
});

test("every bot finishes a game under every rule set, and Three Hits is quicker", () => {
  const median = {};
  for (const hits of ["three", "doubles"]) {
    const rng = mulberry32(11);
    const turns = [];
    for (const bot of BOTS) for (let i = 0; i < 15; i++) {
      const r = playOut(bot, bot, rng, 3, hits);
      assert.ok(r.winner, `${bot.name} finishes on ${hits}`);
      turns.push(r.turns);
    }
    median[hits] = turns.sort((a, b) => a - b)[turns.length >> 1];
  }
  assert.ok(median.three < median.doubles, JSON.stringify(median));
});

// ---------- analytics per rule set ----------

const M = { n: 0, mult: 0 };
const game = (id, hits, first, { won = true } = {}) => ({
  gameId: id, username: "Ann", gameType: "killer", opponents: ["Cat"], winner: won ? "Ann" : "Cat", result: won ? "win" : "loss",
  completedAt: `2026-12-0${id}T00:00:00Z`,
  config: { numbers: { Ann: 5, Cat: 18 }, lives: 3, ...(hits ? { hits } : {}) },
  stats: {
    v: 2, dartsThrown: 3, livesRemaining: won ? 3 : 0, isKiller: true,
    visits: [{ i: 0, r: 0, s0: { l: 3, k: false }, darts: first, out: { l: 3, k: true, ev: 1 } }],
    events: [{ t: "killer", by: "Ann", turn: 0 }],
  },
});
const rows = [
  game(1, undefined, [{ n: 5, mult: 1 }, M, { n: 5, mult: 2 }]), // old row: the single must not count
  game(2, "three", [{ n: 5, mult: 3 }, M, M]),
  game(3, "three", [{ n: 5, mult: 1 }, M, { n: 5, mult: 2 }], { won: false }),
  game(4, "three", [{ n: 5, mult: 2 }, M, M], { won: false }), // two hits: never a killer
];

test("darts to become a killer follow the game's own rules", () => {
  assert.deepEqual(rows.map((r) => analyzeGame(r).metrics.dartsToBecomeKiller), [3, 1, 3, null]);
  assert.deepEqual(rows.map((r) => analyzeGame(r).metrics.hits), ["doubles", "three", "three", "three"]);
});

test("lives won back are counted per game and over a career", () => {
  const r = game(5, "three", [{ n: 5, mult: 3 }, { n: 5, mult: 1 }, M]);
  r.stats.events.push({ t: "hit", by: "Cat", on: "Ann", turn: 1 }, { t: "heal", by: "Ann", turn: 2 }, { t: "heal", by: "Cat", turn: 3 });
  const a = analyzeGame(r).metrics;
  assert.deepEqual([a.livesWonBack, a.livesLost, a.selfHits], [1, 1, 0]);
  assert.equal(analyzeGame(rows[0]).metrics.livesWonBack, null, "doubles has no such thing");
  assert.equal(computeCareer({ results: [...rows, r], practice: [] }, "Ann").killer.livesWonBack, 1);
});

test("career and records keep the rule sets apart", () => {
  const c = computeCareer({ results: rows, practice: [] }, "Ann").killer;
  assert.equal(c.games, 4);
  assert.deepEqual(Object.keys(c.byRule).sort(), ["doubles", "three"]);
  assert.deepEqual([c.byRule.three.games, c.byRule.three.wins, c.byRule.three.avgDartsToKiller], [3, 1, 2]);
  assert.equal(c.byRule.doubles.avgDartsToKiller, 3);
  assert.deepEqual(c.series.dartsToKiller.three.map((p) => p.y), [1, 3]);
  assert.equal(c.doubleHitRate, 33.3, "from the doubles game alone");
  const rec = Object.fromEntries(computeRecords({ results: rows, practice: [] }).map((r) => [r.id, r.value]));
  assert.equal(rec.killer_fastest, 3);
  assert.equal(rec.killer_fastest_three, 1);
});

test("titles name the rule set, a rematch keeps it, and old games read as before", () => {
  assert.equal(gameTitle("killer", { lives: 3 }), "Killer · 3 lives");
  assert.equal(gameTitle("killer", { lives: 5, hits: "three" }), "Killer · Three Hits · 5 lives");
  const again = rematchGame({ id: "x", gameType: "killer", players: ["Ann", "Cat"], config: { numbers, lives: 3, hits: "three" } });
  assert.equal(again.config.hits, "three");
  assert.equal(describeGame(rows[1], "Ann").killerRules, "three");
});
