// Undervisited Radar v1: sustained-growth breakout ranker.
//
// Reads one Roblox snapshot (/input/<id>.in), ranks the eligible games
// (< 25,000 visits) likeliest to pass 100,000 visits within 30 days, and
// writes {"ranked": [...]} (at most 10 ids) to /output/<id>.out.
//
// Method (fitted on the 12 public practice snapshots):
//  - Week kind from platform drift: the median last-3-days / first-3-days
//    ratio of established games (age > 30). Below ~0.87 the week is a
//    no-breakout week (answer the empty list: the only way to score).
//    0.87-1.0 quiet (list 2), 1.0-1.15 normal (list 6), above 1.15 viral
//    (list 10).
//  - Each game's daily growth is estimated with a Theil-Sen slope on
//    log(daily visits): the median of all pairwise slopes, so a single
//    spike day cannot fake growth. The current level is the fitted value
//    at the last day (median residual). Games older than 60 days never
//    broke out in practice, so they are filtered out. A growth estimate
//    from few nonzero days is noisy, so it is shrunk by nz/14 (a game
//    with 4 days of history keeps only 4/14 of its estimated slope).
//  - Projected 30-day total = visits + level * ((1+g)^30 - 1) / g with
//    g capped at 0.18/day; games with fewer than 4 nonzero days are new
//    launches whose growth is guessed from staying power (favorites
//    share, session length, growth inside the launch).
//  - A small staying-power multiplier (favorites share, session length)
//    adjusts the projection.
// Pure arithmetic, no randomness, no clock, no network: deterministic.

import * as fs from "node:fs";
import * as path from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

const G_CAP = 0.18;
const HORIZON = 30;
const AGE_MAX = 60;
const LAUNCH_BASE = 0.05;
const QFAC = 0.2;

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Robust growth + level: Theil-Sen slope on log(daily) over nonzero days,
// level = fitted value at the last day (median residual in log space).
function theilSen(d: number[]): { slope: number; level: number } {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < d.length; i++) {
    if (d[i] > 0) pts.push([i, Math.log(d[i])]);
  }
  if (pts.length === 0) return { slope: 0, level: 0 };
  if (pts.length === 1) return { slope: 0, level: Math.exp(pts[0][1]) };
  const slopes: number[] = [];
  for (let a = 0; a < pts.length; a++) {
    for (let b = a + 1; b < pts.length; b++) {
      slopes.push((pts[b][1] - pts[a][1]) / (pts[b][0] - pts[a][0]));
    }
  }
  const slope = median(slopes);
  const last = d.length - 1;
  const levelLog = median(pts.map(([x, y]) => y + slope * (last - x)));
  return { slope, level: Math.exp(levelLog) };
}

function projectedTotal(g: Game): number {
  const d = g.daily_visits;
  const nz = d.reduce((c, v) => c + (v > 0 ? 1 : 0), 0);
  const fav = g.visits > 0 ? g.favorites / g.visits : 0;
  const sess = g.avg_session_min;
  let level: number;
  let growth: number;
  if (nz >= 4) {
    const ts = theilSen(d);
    level = ts.level;
    growth = Math.max(0, Math.min(G_CAP, ts.slope)) * (nz / 14);
  } else {
    const vals = d.filter((v) => v > 0);
    level = vals.length > 0 ? vals[vals.length - 1] : 0;
    const inner =
      vals.length >= 2 && vals[0] > 0 ? Math.max(0, Math.log(vals[vals.length - 1] / vals[0])) : 0;
    growth = LAUNCH_BASE * (0.4 + Math.min(fav, 0.15) * 5 + Math.min(sess, 30) / 40 + 0.3 * inner);
    growth = Math.max(0, Math.min(G_CAP, growth));
  }
  const future = growth > 0.001 ? level * ((Math.pow(1 + growth, HORIZON) - 1) / growth) : level * HORIZON;
  let total = g.visits + future;
  const q =
    1 + QFAC * (Math.min(fav, 0.15) * 5 - 0.25) + QFAC * 0.5 * (Math.min(sess, 30) / 15 - 1);
  total *= Math.max(0.5, q);
  return total;
}

function weekKind(games: Game[]): "none" | "quiet" | "normal" | "viral" {
  const ratios: number[] = [];
  for (const g of games) {
    if (g.days_since_release <= 30) continue;
    const first3 = g.daily_visits.slice(0, 3).reduce((a, b) => a + b, 0);
    const last3 = g.daily_visits.slice(-3).reduce((a, b) => a + b, 0);
    if (first3 > 0) ratios.push(last3 / first3);
  }
  const drift = median(ratios);
  if (drift < 0.87) return "none";
  if (drift < 1.0) return "quiet";
  if (drift < 1.15) return "normal";
  return "viral";
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const files = fs.readdirSync(inputDir).filter((f) => f.endsWith(".in")).sort();
  if (files.length === 0) return;
  const inFile = files[0];
  const snap = JSON.parse(fs.readFileSync(path.join(inputDir, inFile), "utf8"));
  const games: Game[] = snap.games ?? [];
  const kind = weekKind(games);
  const listLen = kind === "none" ? 0 : kind === "quiet" ? 2 : kind === "normal" ? 6 : 10;
  const ranked: string[] = [];
  if (listLen > 0) {
    const scored: Array<{ total: number; id: string }> = [];
    for (const g of games) {
      if (g.visits >= 25000) continue;
      if (g.days_since_release > AGE_MAX) continue;
      scored.push({ total: projectedTotal(g), id: g.id });
    }
    scored.sort((a, b) => (b.total - a.total !== 0 ? b.total - a.total : a.id < b.id ? -1 : 1));
    for (const s of scored.slice(0, listLen)) ranked.push(s.id);
  }
  fs.mkdirSync(outputDir, { recursive: true });
  const outFile = inFile.replace(/\.in$/, ".out");
  fs.writeFileSync(path.join(outputDir, outFile), JSON.stringify({ ranked }) + "\n", "utf8");
}

main();
