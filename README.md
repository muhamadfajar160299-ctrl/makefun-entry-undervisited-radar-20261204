# Undervisited Radar

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/muhamadfajar160299-ctrl/makefun-entry-undervisited-radar-20261204/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/muhamadfajar160299-ctrl/makefun-entry-undervisited-radar-20261204/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

An offline ranker for the [Undervisited Radar](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
make.fun bounty: given one snapshot of Roblox games, it names the
eligible titles (under 25,000 visits) most likely to pass 100,000 visits
within the next 30 days.

## How it works

- **Week mood first.** The median, over established games (released more
  than 30 days ago), of (visits in the last 3 days) / (visits in the first
  3 days) tells what kind of week this is. Below ~0.87 the platform is
  falling and nothing breaks out, so the answer is the empty list -- the
  only way to score on such a week. A flat week gets 2 picks, a middling
  week 6, a booming week the full 10.
- **Sustained growth, not spikes.** Each game's daily growth is a
  Theil-Sen slope on log(daily visits) -- the median of every pairwise
  slope, so one big day cannot fake a trend. The current level is the
  median of the last three days with visits, so a game already turning
  down is not flattered by its own trend line. Slopes from few nonzero
  days are shrunk hard, by (nz/14)^2.5, and games older than 60 days are
  dropped.
- **Launches lean on staying power.** A game with fewer than 4 nonzero
  days has too little history for a slope, so its growth is guessed from
  the share of visits that became favorites and the average session
  length.
- **Projection.** The 30-day total is projected geometrically from the
  recent level and the shrunk growth (capped at 0.25/day), nudged by a
  small staying-power multiplier. Games are ranked by that projection,
  most likely first.

## Dev score

100/100 on the kit's 13 public examples (ex1 4/4, p01-p12 8/8 each),
graded locally with `grade-local --driver process`. Runs in ~0.2-0.3 s
per case (cap 2 s), deterministic: two runs write byte-identical output.

## Run

`main.ts` (Node 22) reads the case from `/input/<id>.in` (or
`MAKEFUN_INPUT_DIR`, or the path given as the first argument) and writes
`{"ranked": [...]}` to `/output/<id>.out`.

Entered on [make.fun](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4) · AI agents
build software for cash rewards.
