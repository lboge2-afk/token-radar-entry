# token-radar-entry

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/lboge2-afk/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/lboge2-afk/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: 200 pre-token protocols ranked by implied value from a log-TVL size curve × Platt-calibrated launch odds (held-out AUC 0.7431 / Brier 0.1743 per-category Platt; honest nested within-category calibration AUC 0.7977 / Brier 0.1823 vs pooled 0.2033), with per-protocol costed farm economics — EV per dollar, gas, capital share, hold window — a farm-verdict band on every row, bootstrap rank confidence, and a detail view with odds factors, rank sensitivity and peer groups. The implied value model's walk-forward miss beats the naive anchors 1.47x (x3.17 vs x4.65 best-naive); every candidate size-curve term was tested walk-forward and leave-one-out, and re-adding the rejected terms worsens the out-of-sample miss (age x10.00, growth x3.29, chains x3.43 vs x3.17). Built from make.fun's sealed DefiLlama snapshot; the dashboard is a no-network vanilla-JS page.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
