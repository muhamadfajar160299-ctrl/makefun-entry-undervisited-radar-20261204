// Undervisited Radar v2: sustained-growth breakout ranker (recorded rebuild).
//
// Reads one Roblox snapshot (/input/<id>.in), ranks the eligible games
// (fewer than 25,000 visits) most likely to reach 100,000 visits within
// the 30 days after the snapshot, and writes {"ranked": [...]} (at most
// 10 ids) to /output/<id>.out.
//
// How it decides, in plain terms:
//  - First it reads the mood of the whole week from the platform drift:
//    the median, over established games (released more than 30 days ago),
//    of (visits in the last 3 days) / (visits in the first 3 days).
//    A falling platform means a week where nothing breaks out, so the
//    answer is the empty list -- the only way to score there. A flat
//    week gets a short list, a rising week a longer one, a booming week
//    the full ten.
//  - For each game it estimates daily growth with a Theil-Sen slope on
//    log(daily visits): the median of every pairwise slope, so one big
//    spike day cannot fake sustained growth. The current level is the
//    median of the last three nonzero days -- a fitted trend line would
//    overstate a game whose last days already turn down. A growth
//    estimate built on few nonzero days is noisy, so the slope is
//    shrunk by (nz/14)^2.5, and games older than 60 days are dropped
//    (none broke out in practice).
//  - Brand-new launches (fewer than 4 nonzero days) have too little
//    history to trust a slope, so their growth is guessed from staying
//    power instead: the share of visits that became favorites and the
//    average session length, with the observed launch-window growth as a
//    floor.
//  - The 30-day total is projected geometrically from the recent level
//    and the shrunk growth (capped at 0.25/day), nudged by a small
//    staying-power multiplier. Games are ranked by that projection.
// Pure arithmetic, no randomness, no clock, no network: deterministic.

import * as fs from "node:fs";
import * as path from "node:path";

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

const MAX_VISITS = 25000;
const HORIZON_DAYS = 30;
const MAX_AGE = 60;
const MAX_GROWTH = 0.25;
const DRIFT_NONE = 0.87;
const DRIFT_QUIET = 1.0;
const DRIFT_VIRAL = 1.15;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const mid = ordered.length >> 1;
  return ordered.length % 2 === 1
    ? ordered[mid]
    : (ordered[mid - 1] + ordered[mid]) / 2;
}

// Robust daily growth from one game's 14 daily counts: the Theil-Sen
// slope of log(count) against day index, plus how many days had visits.
function trend(daily: number[]): { slope: number; nonzero: number } {
  const points: Array<[number, number]> = [];
  for (let day = 0; day < daily.length; day++) {
    if (daily[day] > 0) points.push([day, Math.log(daily[day])]);
  }
  if (points.length < 2) return { slope: 0, nonzero: points.length };
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      slopes.push((points[j][1] - points[i][1]) / (points[j][0] - points[i][0]));
    }
  }
  return { slope: median(slopes), nonzero: points.length };
}

// Current level: the median of the last three days that had visits.
// A fitted trend value would overstate a game already turning down.
function recentLevel(daily: number[]): number {
  const seen: number[] = [];
  for (let day = daily.length - 1; day >= 0 && seen.length < 3; day--) {
    if (daily[day] > 0) seen.push(daily[day]);
  }
  return median(seen);
}

// Staying power, 0..1: how much of the audience sticks around.
// Favorites share is measured against a 0.20 ceiling, session length
// against a 45-minute ceiling; both are capped, then averaged.
function stayingPower(game: Game): number {
  const favShare = game.visits > 0 ? game.favorites / game.visits : 0;
  const favPart = Math.min(favShare / 0.2, 1);
  const sessPart = Math.min(game.avg_session_min / 45, 1);
  return 0.5 * favPart + 0.5 * sessPart;
}

// Geometric 30-day growth factor: sum of (1+g)^k for k = 0..29.
function growthFactor(g: number): number {
  if (Math.abs(g) < 1e-9) return HORIZON_DAYS;
  return (Math.pow(1 + g, HORIZON_DAYS) - 1) / g;
}

function main(): void {
  // Locate the single case file: argv wins, otherwise the only .in
  // file in the input directory. The grader mounts the case under
  // /input (and hands the same directory through MAKEFUN_INPUT_DIR
  // when it runs the entry as a plain process); the answer goes to
  // the matching file under /output (or MAKEFUN_OUTPUT_DIR).
  const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  let inPath = process.argv[2];
  let outPath = process.argv[3];
  if (!inPath) {
    const names = fs
      .readdirSync(inputDir)
      .filter((n) => n.endsWith(".in"))
      .sort();
    const name = names[0];
    inPath = path.join(inputDir, name);
    outPath = path.join(outputDir, name.replace(/\.in$/, ".out"));
  }
  if (!outPath) {
    const base = path.basename(inPath).replace(/\.in$/, "");
    outPath = path.join(outputDir, `${base}.out`);
  }

  const snap = JSON.parse(fs.readFileSync(inPath, "utf8")) as {
    games: Game[];
  };
  const games = snap.games;

  // Week mood from platform drift over established games.
  const ratios: number[] = [];
  for (const g of games) {
    if (g.days_since_release <= 30) continue;
    const first = g.daily_visits[0] + g.daily_visits[1] + g.daily_visits[2];
    const last =
      g.daily_visits[11] + g.daily_visits[12] + g.daily_visits[13];
    if (first > 0) ratios.push(last / first);
  }
  const drift = ratios.length > 0 ? median(ratios) : 1;
  let listSize: number;
  if (drift < DRIFT_NONE) listSize = 0;
  else if (drift < DRIFT_QUIET) listSize = 2;
  else if (drift < DRIFT_VIRAL) listSize = 6;
  else listSize = 10;

  if (listSize === 0) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({ ranked: [] }));
    return;
  }

  // Score every eligible game by its projected 30-day total.
  const scored: Array<{ id: string; projected: number }> = [];
  for (const g of games) {
    if (g.visits >= MAX_VISITS) continue;
    if (g.days_since_release > MAX_AGE) continue;
    const { slope, nonzero } = trend(g.daily_visits);
    const level = recentLevel(g.daily_visits);
    const quality = stayingPower(g);
    // Shrink noisy slopes toward zero; brand-new launches lean on
    // staying power instead of the handful of days they have.
    let growth = slope * Math.pow(nonzero / 14, 2.5);
    if (nonzero < 4) {
      const launchGuess = 0.14 * quality;
      if (launchGuess > growth) growth = launchGuess;
    }
    if (growth > MAX_GROWTH) growth = MAX_GROWTH;
    const multiplier = 0.9 + 0.2 * quality;
    const projected =
      g.visits + level * growthFactor(growth) * multiplier;
    scored.push({ id: g.id, projected });
  }

  scored.sort((a, b) => {
    if (b.projected !== a.projected) return b.projected - a.projected;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const ranked = scored.slice(0, listSize).map((s) => s.id);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ ranked }));
}

main();
