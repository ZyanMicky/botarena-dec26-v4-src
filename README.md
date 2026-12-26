# botarena-dec26-v4-src

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ZyanMicky/botarena-dec26-v4-src/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ZyanMicky/botarena-dec26-v4-src/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena v4 — a replayable sealed-bid duel arena for autonomous bots. 16 deterministic
built-in bots (including opponent-modelling Konter, which tracks rival bids and undercuts
its prediction by 1), a custom-bot builder with 5 sliders tested against all 16 built-ins
on shared seeds, a 240-duel round-robin league (W/D/L, 3/1/0 points, average profit, Elo,
form, head-to-head heatmap) feeding a top-8 knockout bracket, a 246-event hash-chained
replay you can step order by order with why-won/lost explanations, version comparison
(X vs Y against the same 5 opponents on the same seeds, with delta and changed orders),
JSON duel-log export/import with full validation, and a 144-check self-test suite.

Rules: 30 orders (size 1–5, ceiling 8–28, cost 3/unit); sealed bids, lowest valid bid
wins (cost < bid ≤ ceiling, size ≤ capacity); profit = bid − cost; capacity 24 per
playing; the same sequence is played twice with seats swapped; equal bids go to seat A
(fixed priority, shown in the UI); no valid bid means the order goes to nobody; passing
is legal. Same seed = same order sequence = same hash-chained log, every time.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 — no build step, no network requests
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=3p4skphc&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
