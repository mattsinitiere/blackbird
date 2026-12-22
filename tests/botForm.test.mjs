import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTS } from "../lib/bots.js";
import { botDelay, botOnTheDay, formFor, turnMood } from "../lib/botForm.js";
import { botThrow, pickKillerTarget, pickX01Target } from "../lib/botStrategy.js";
import { mulberry32 } from "../lib/simulator.js";

function legDarts(bot, rng) {
  let rem = 501;
  let n = 0;
  while (rem > 0 && n < 3000) {
    const start = rem;
    for (let k = 0; k < 3; k++) {
      const t = pickX01Target({ remaining: rem, doubleOut: true, checkout: bot.checkout }, rng);
      const d = botThrow(bot, t, rng, { big: t.n * t.mult === rem });
      n++;
      const left = rem - d.n * d.mult;
      if (left === 0 && d.mult === 2) { rem = 0; break; }
      if (left <= 1) { rem = start; break; }
      rem = left;
    }
  }
  return n;
}

test("the average shown for each bot is what it really averages over whole 501 legs", () => {
  const G = 1500;
  for (const bot of BOTS) {
    const rng = mulberry32(2026);
    let darts = 0;
    for (let g = 0; g < G; g++) darts += legDarts(botOnTheDay(bot, `leg${g}`), rng);
    const avg = (501 * 3 * G) / darts;
    assert.ok(Math.abs(avg - bot.avg) <= 2, `${bot.name}: plays ${avg.toFixed(1)}, shown ${bot.avg}`);
  }
});

test("form: the same game always gives the same day, different games differ, and swings are bounded", () => {
  const all = Array.from({ length: 2000 }, (_, i) => formFor("bot:jay", `g${i}`));
  assert.equal(formFor("bot:jay", "g1"), all[1]);
  assert.ok(new Set(all.map((x) => x.toFixed(4))).size > 500);
  assert.ok(Math.min(...all) >= 0.829 && Math.max(...all) <= 1.131);
  const mean = all.reduce((a, b) => a + b, 0) / all.length;
  assert.ok(Math.abs(mean - 0.98) < 0.01, `mean ${mean}`);
  assert.notEqual(formFor("bot:rook", "g1"), formFor("bot:jay", "g1"));
});

test("a bad day never turns a bot into the one below it", () => {
  const typical = (b, k) => b.sigma * (0.98 + k * 0.07);
  for (let i = 1; i < BOTS.length; i++) assert.ok(typical(BOTS[i], 1) < typical(BOTS[i - 1], 0), `${BOTS[i].name} on a poor day beats ${BOTS[i - 1].name}`);
});

test("Alter Ego keeps its fitted accuracy: no form, no nerves", () => {
  const ego = { id: "bot:alterego", sigma: 20 };
  assert.equal(botOnTheDay(ego, "g1"), ego);
  const a = botThrow(ego, { n: 20, mult: 3 }, mulberry32(3), { big: true });
  const b = botThrow(ego, { n: 20, mult: 3 }, mulberry32(3));
  assert.deepEqual(a, b);
  assert.equal(botOnTheDay(null, "g1"), null);
});

test("nerves: a big dart lands a little wider, less so up the ladder", () => {
  for (let i = 1; i < BOTS.length; i++) assert.ok(BOTS[i].nerves < BOTS[i - 1].nerves);
  const hits = (big) => {
    const rng = mulberry32(8);
    let h = 0;
    for (let i = 0; i < 40000; i++) {
      const d = botThrow(BOTS[3], { n: 16, mult: 2 }, rng, { big });
      if (d.n === 16 && d.mult === 2) h++;
    }
    return h;
  };
  const calm = hits(false);
  const tense = hits(true);
  assert.ok(tense < calm && tense > calm * 0.75, `${tense} of ${calm}`);
});

test("rhythm: a pause before the first dart, then uneven throws", () => {
  const rng = mulberry32(4);
  for (let i = 0; i < 200; i++) {
    const first = botDelay(true, rng);
    const next = botDelay(false, rng);
    assert.ok(first >= 1300 && first <= 2000);
    assert.ok(next >= 650 && next <= 1300);
  }
});

const killerAt = (lives, killer, mood, extra = {}) =>
  pickKillerTarget({ me: "b", players: ["a", "b"], numbers: { a: 4, b: 9 }, lives, killer, hits: "progressive", startLives: 3, mood, ...extra });

test("killer: the easy single finishes a player on one life", () => {
  assert.deepEqual(killerAt({ a: 1, b: 8 }, { a: false, b: true }, 0.9), { n: 4, mult: 1 });
  assert.deepEqual(killerAt({ a: 2, b: 8 }, { a: false, b: true }, 0.9), { n: 4, mult: 3 });
  assert.deepEqual(killerAt({ a: 1, b: 2 }, { a: false, b: true }, 0.9, { hits: "doubles" }), { n: 4, mult: 2 }, "doubles still needs the double");
});

test("killer: under threat a bot sometimes builds, and only then", () => {
  const both = { a: true, b: true };
  assert.deepEqual(killerAt({ a: 7, b: 4 }, both, 0.1), { n: 9, mult: 3 }, "in danger: builds");
  assert.deepEqual(killerAt({ a: 7, b: 4 }, both, 0.9), { n: 4, mult: 3 }, "or attacks anyway");
  assert.deepEqual(killerAt({ a: 7, b: 9 }, both, 0.1), { n: 4, mult: 3 }, "comfortable: attacks");
  assert.deepEqual(killerAt({ a: 5, b: 4 }, { a: false, b: true }, 0.1), { n: 4, mult: 3 }, "nobody can hurt it");
  assert.deepEqual(killerAt({ a: 3, b: 4 }, both, 0.1), { n: 4, mult: 3 }, "one triple wins: takes the shot");
  assert.equal(turnMood("bot:jay", "g", 4), turnMood("bot:jay", "g", 4), "one decision per turn");
  const built = Array.from({ length: 1000 }, (_, t) => turnMood("bot:jay", "g", t)).filter((m) => m < 0.6).length;
  assert.ok(built > 540 && built < 660, `${built} of 1000`);
});
