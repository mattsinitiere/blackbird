import { baseAnalysis, quality, flattenVisits, perDartBasics, hasTimes, storedVisits, pct, isMiss } from "./common.js";
import { dartsToKiller, killerRules } from "../killer.js";

/**
 * Killer analyzer. v2 rows carry the whole-game event log (who became a
 * killer, who hit whom, eliminations); legacy rows know only the totals.
 */
export function analyzeKiller(pp, config, { username, winner } = {}) {
  const stored = storedVisits(pp);
  const legacy = !stored;
  const visits = stored || [];
  const events = Array.isArray(pp?.events) ? pp.events : [];
  const darts = flattenVisits(visits);
  const myNumber = config?.numbers?.[username] ?? null;
  const rules = killerRules(config);
  const notes = [];
  if (legacy) notes.push("turn boundaries and events were not recorded before stats v2");

  const dartsToBecomeKiller = myNumber != null ? dartsToKiller(visits, myNumber, config) : null;
  const mine = events.filter((e) => e.by === username);
  const onMe = events.filter((e) => e.on === username);
  const elim = onMe.find((e) => e.t === "elim");
  // progressive hits move several lives at once and say so in `n`
  const lives = (list, ...types) => list.filter((e) => types.includes(e.t)).reduce((t, e) => t + (e.n ?? 1), 0);
  const doubles = darts.filter((d) => !isMiss(d) && d.mult === 2).length;
  const metrics = {
    livesRemaining: pp?.livesRemaining ?? null,
    isKiller: pp?.isKiller ?? null,
    number: myNumber,
    hits: rules.id,
    dartsToBecomeKiller,
    kills: events.length ? mine.filter((e) => e.t === "elim").length : null,
    livesTaken: events.length ? lives(mine, "hit") : null,
    livesLost: events.length ? lives(onMe, "hit") + lives(mine, "self", "green", "red") : null,
    selfHits: events.length ? mine.filter((e) => e.t === "self").length : null,
    livesAdded: events.length && rules.id !== "doubles" ? lives(mine, "gain", "heal") : null,
    livesLostToBull: events.length && rules.bull ? lives(mine, "green", "red") : null,
    eliminatedBy: elim ? elim.by : null,
    survivedTurns: visits.length || null,
    doubleHitRate: darts.length ? pct(doubles, darts.length) : null,
    missPct: darts.length ? pct(darts.filter(isMiss).length, darts.length) : null,
  };
  const rounds = visits.map((v) => ({ r: v.r, label: `Turn ${v.i + 1}`, livesBefore: v.s0?.l ?? null, livesAfter: v.out?.l ?? null, killer: v.out?.k ?? null, events: v.out?.ev ?? 0 }));
  return baseAnalysis({
    gameType: "killer",
    pp,
    username,
    winner,
    quality: quality({ legacy, hasVisits: visits.length > 0, hasMisses: visits.length > 0, exactLanding: true, hasTimes: hasTimes(visits), partial: !!pp?.partial, notes }),
    visits,
    rounds,
    totals: { dartsThrown: darts.length || pp?.dartsThrown || 0, turns: visits.length, durationMs: pp?.durationMs ?? null },
    perDart: perDartBasics(darts, { exactLanding: true }),
    metrics,
    seriesOut: { lives: rounds.map((r, i) => ({ x: i + 1, y: r.livesAfter })) },
  });
}
