import { useState, useEffect, useRef } from "react";
import DartBoard from "./DartBoard";
import { dartLabel } from "@/lib/darts";
import { PlayerBadge, UndoIcon } from "./ui";
import { applyKillerDart, KILLER_CLIMB, killerRules, previewKillerVisit } from "@/lib/killer";
import { botFor, playerLabel } from "@/lib/bots";
import { pickKillerTarget, botThrow } from "@/lib/botStrategy";
import { useBotTurn } from "@/lib/useBotTurn";
import { botOnTheDay, turnMood } from "@/lib/botForm";
import { createRecorder, ensureRecorder, stamp, recordVisit, recordEvent, finishRecorder, stripDarts } from "@/lib/recorder";

export default function PlayKiller({ game, resume, onProgress, onFinish, onQuit, castActive, playerColors }) {
  const { players, config } = game;
  const numbers = config.numbers; // { [player]: number }
  const startLives = config.lives || 3;

  const blank = () => ({
    lives: players.reduce((o, u) => ((o[u] = startLives), o), {}),
    killer: players.reduce((o, u) => ((o[u] = false), o), {}),
    marks: players.reduce((o, u) => ((o[u] = 0), o), {}), // hits on their own number so far
    darts: players.reduce((o, u) => ((o[u] = 0), o), {}),
    log: players.reduce((o, u) => ((o[u] = []), o), {}),
    rec: createRecorder({ players, startedAt: game.startedAt }),
  });

  const [s, setS] = useState(() => ensureRecorder(resume?.s ?? blank(), { players, startedAt: game.startedAt }));
  const [turn, setTurn] = useState(() => resume?.turn ?? 0);
  const [turnDarts, setTurnDarts] = useState(() => resume?.turnDarts ?? []);
  const [mult, setMult] = useState(() => resume?.mult ?? 1);
  const [history, setHistory] = useState(() => resume?.history ?? []);
  const doneRef = useRef(false);
  const variant = killerRules(config);
  const rules = { players, numbers, hits: variant.id, startLives };

  useEffect(() => {
    onProgress && onProgress({ s, turn, turnDarts, mult, history });
  }, [s, turn, turnDarts, mult, history, onProgress]);

  // the throw order is fixed; eliminated players are skipped in place
  const cur = (() => {
    for (let k = 0; k < players.length; k++) {
      const u = players[(turn + k) % players.length];
      if (s.lives[u] > 0) return u;
    }
    return players[0];
  })();

  const addDart = (raw) => {
    if (turnDarts.length >= 3) return;
    const next = [...turnDarts, stamp(raw, game.startedAt)];
    setMult(1); // back to Single after every dart
    if (next.length === 3) return endTurn(next);
    setTurnDarts(next);
  };

  const endTurn = (darts = turnDarts) => {
    setHistory((h) => [...h, { s: JSON.parse(JSON.stringify(s)), turn }]);
    const ns = JSON.parse(JSON.stringify(s));

    ns.darts[cur] += darts.length;
    ns.log[cur] = [...ns.log[cur], ...stripDarts(darts)];
    const s0 = { l: ns.lives[cur], k: ns.killer[cur] };
    let ev = 0;

    for (const d of darts) {
      const events = applyKillerDart(ns, cur, d, rules);
      for (const e of events) recordEvent(ns.rec, { ...e, turn });
      if (events.length) ev++; // darts that did something
    }
    recordVisit(ns.rec, cur, { r: Math.floor(turn / players.length), s0, darts, out: { l: ns.lives[cur], k: ns.killer[cur], ev, ...(variant.need > 1 ? { m: ns.marks[cur] || 0 } : {}) } });

    setTurnDarts([]);
    setMult(1);

    const alive = players.filter((u) => ns.lives[u] > 0);
    if (alive.length <= 1) {
      const winner = alive[0] || cur;
      doneRef.current = true;
      const completedAt = new Date().toISOString();
      const perPlayer = {};
      players.forEach((u) => {
        perPlayer[u] = {
          dartsThrown: ns.darts[u],
          livesRemaining: ns.lives[u],
          isKiller: ns.killer[u],
          darts: ns.log[u],
          ...finishRecorder(ns.rec, u, completedAt),
        };
      });
      onFinish({
        id: game.id,
        gameType: "killer",
        config,
        players,
        winner,
        perPlayer,
        completedAt,
      });
      return;
    }

    setS(ns);
    // next player in the fixed order who is still alive
    let t = turn + 1;
    while (ns.lives[players[t % players.length]] <= 0) t++;
    setTurn(t);
  };

  const undo = () => {
    if (turnDarts.length > 0) {
      setTurnDarts((d) => d.slice(0, -1));
      return;
    }
    setHistory((h) => {
      if (!h.length) return h;
      const last = h[h.length - 1];
      setS(last.s);
      setTurn(last.turn);
      return h.slice(0, -1);
    });
  };

  // the visit in progress, applied: the header and the bot both need to
  // know what the darts already thrown this turn have done
  const live = previewKillerVisit(s, cur, turnDarts, rules);

  // a bot at the oche throws at its own number until it is a killer, then
  // at the weakest opponent's; it stops early once nobody is left to hit
  const bot = botOnTheDay(botFor(cur), game.id);
  useBotTurn({
    active: !!bot && !doneRef.current,
    key: `${turn}:${turnDarts.length}`,
    first: turnDarts.length === 0,
    throwOne: () => {
      const target = pickKillerTarget({ me: cur, players, numbers, lives: live.lives, killer: live.killer, hits: variant.id, startLives, mood: turnMood(cur, game.id, turn) });
      if (!target) return endTurn();
      const prey = players.find((u) => u !== cur && numbers[u] === target.n);
      const land = botThrow(bot, target, Math.random, { big: !!prey && live.lives[prey] <= target.mult });
      addDart({ n: land.n, mult: land.mult });
    },
  });
  const botLock = bot ? { opacity: 0.5, pointerEvents: "none" } : undefined;

  // lives have no ceiling in the progressive rules, so they show as a number
  const livesDisplay = (n) => {
    if (variant.progressive) return n;
    const full = Math.max(0, n);
    return Array.from({ length: startLives }, (_, i) => (i < full ? "/" : " ")).join("");
  };

  const goal = startLives + KILLER_CLIMB;
  const status = (u) => {
    if (live.lives[u] <= 0) return "out";
    if (live.killer[u]) return "KILLER";
    if (variant.progressive) return `killer at ${goal}`;
    return variant.need > 1 ? `${live.marks[u] || 0} of ${variant.need} hits` : "not killer";
  };
  const prompt = (() => {
    const n = numbers[cur];
    if (variant.progressive) return live.killer[cur] ? `killer · hit ${n} to add lives, or take an opponent's${variant.bull ? " · avoid the bull" : ""}` : `hit ${n} to add lives · ${Math.max(0, goal - live.lives[cur])} more to become a killer`;
    if (live.killer[cur]) return variant.ownNumber === "heal" && live.lives[cur] < startLives ? `killer · hit ${n} to win back a life` : "killer";
    return variant.need > 1 ? `hit ${n} to become a killer (${live.marks[cur] || 0} of ${variant.need})` : `become a killer (D${n})`;
  })();

  return (
    <div className="fade">
      <div className="between mb-12">
        <div className="display" style={{ fontSize: "calc(17px * var(--fs))" }}>
          Killer · {variant.name}
        </div>
        <button className="btn btn-danger" style={{ padding: "7px 12px" }} onClick={onQuit}>
          Quit
        </button>
      </div>

      {!castActive && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, calc(120px * var(--fs))), 1fr))",
            gap: 10,
            marginBottom: 12,
          }}
        >
          {players.map((u) => {
            const active = u === cur;
            const dead = live.lives[u] <= 0;
            return (
              <div
                key={u}
                className="card pad-sm"
                style={{
                  borderColor: active ? "var(--live)" : "var(--line)",
                  background: active ? "var(--live-soft)" : dead ? "var(--surface)" : "var(--surface)",
                  opacity: dead ? 0.45 : 1,
                }}
              >
                <div className="between">
                  <PlayerBadge username={u} color={playerColors?.[u]} size={20} />
                  {active && <span className="tag" style={{ color: "var(--accent)" }}>at the oche</span>}
                </div>
                <div className="between" style={{ marginTop: 4 }}>
                  <span className="tag">#{numbers[u]}</span>
                  <span
                    className="tag"
                    style={{ color: live.killer[u] ? "var(--red)" : "var(--muted)", fontWeight: 600 }}
                  >
                    {status(u)}
                  </span>
                </div>
                <div
                  className="num"
                  style={{
                    fontSize: "calc(28px * var(--fs))",
                    lineHeight: 1.1,
                    marginTop: 4,
                    letterSpacing: 4,
                    color: live.lives[u] <= 1 ? "var(--red)" : "var(--ink)",
                  }}
                >
                  {livesDisplay(live.lives[u])}
                </div>
                <div className="tag" style={{ marginTop: 4 }}>
                  {live.lives[u]} {live.lives[u] === 1 ? "life" : "lives"} · {s.darts[u]} darts
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card">
        <div className="between" style={{ marginBottom: 8 }}>
          <span className="tag">
            {playerLabel(cur)} — {prompt}
            {castActive ? ` · #${numbers[cur]}` : ""}
            {bot ? " · throwing…" : ""}
          </span>
        </div>

        <div className="flex-wrap" style={{ minHeight: 34, marginBottom: 8 }}>
          {turnDarts.length === 0 && <span className="tag">tap a multiplier, then a number</span>}
          {turnDarts.map((d, i) => (
            <span key={i} className="btn" style={{ padding: "5px 10px", fontSize: "calc(13px * var(--fs))" }}>
              {dartLabel(d)}
            </span>
          ))}
        </div>

        <div style={botLock}>
        <div className="row mb-12">
          {[1, 2, 3].map((m) => (
            <button
              key={m}
              className={`btn ${mult === m ? "btn-primary" : ""}`}
              style={{ flex: 1 }}
              onClick={() => setMult(m)}
            >
              {m === 1 ? "Single" : m === 2 ? "Double" : "Triple"}
            </button>
          ))}
        </div>

        <div className="grid-5">
          {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
            <button key={n} className="chip" style={{ fontSize: "calc(15px * var(--fs))", padding: "12px 0" }} onClick={() => addDart({ n, mult })}>
              {n}
            </button>
          ))}
        </div>

        <div className="grid-3 mt-12">
          <button className="chip" onClick={() => addDart({ n: 25, mult: 1 })}>25</button>
          <button className="chip" onClick={() => addDart({ n: 25, mult: 2 })}>Bull</button>
          <button className="chip" onClick={() => addDart({ n: 0, mult: 0 })}>Miss</button>
        </div>
        <button className="chip chip-undo" onClick={undo} disabled={!turnDarts.length && !history.length}>
          <UndoIcon /> Undo
        </button>

        <div className="row mt-12">
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => endTurn()}>
            End turn
          </button>
        </div>
        </div>

        {!castActive && (
          <div style={{ marginTop: 14 }}>
            <DartBoard highlight={[numbers[cur]]} hits={turnDarts} />
          </div>
        )}
      </div>
    </div>
  );
}
