// The token radar's model, v2: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist and adds the highest-expected-value
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol
// is pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed
// into the ranked board.
//
// Two statistical pieces, both fit on the snapshot itself and both validated on held-out rows
// (RECON section 4):
//
//   1. A size curve. log(mcap/tvl) regressed on log(tvl) across the live-token protocols by
//      Huber-robust least squares (small protocols trade at far higher mcap/TVL multiples than
//      whales, so the curve is steeply negative). The curve predicts each pre-token protocol's
//      implied market cap from its live peers' pricing, with a Huber prediction interval per row.
//
//   2. Launch odds. A hand-rolled L2 logistic regression over snapshot-derived features - log10 TVL,
//      the category residual (how far a protocol's log10 TVL sits from its category's median: value
//      relative to peers, not absolute size), 7-day change, age and its missingness, chain
//      count/breadth, name structure, one-hot category and major-chain flags - trained on the whole
//      snapshot (label: has a token already; the
//      pre-token protocols are the negatives). The raw score
//      is mapped to a calibrated probability by Platt scaling fit on held-out out-of-fold scores, so
//      the board's odds average to the snapshot's own 416/758 base rate. Held-out quality is group
//      5-fold CV by category - each fold refits scaler, logistic and calibrator without the held-out
//      categories - reported as per-fold and pooled AUC and Brier in the dashboard's calibration strip.
//
// The board ranks on expected value: size-curve value x calibrated odds, rounded. 200 bootstrap refits
// of the curve give each row a 90% rank range; a +/-10% TVL sensitivity re-check shows which ranks are
// stable to the input itself. Every row also carries its farm verdict, computed from the farm plan's
// own arithmetic - gas per transaction on the protocol's first chain, the transactions the hold
// window needs, capital and its share of the pool, weekly hours, and expected value per dollar
// farmed - so the verdict is dollars and hours, never adjectives. No protocol name is ever
// special-cased: the same functions score every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's tunables, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  huber_delta: number;
  winsor_pct: number;
  bootstrap_runs: number;
  bootstrap_ci: number;
  sensitivity_pct: number;
  odds_lambda: number;
  odds_iters: number;
  odds_lr: number;
  odds_logit_clip: number;
  farm_engagement_multiple: number;
  farm_setup_minutes: number;
  farm_weekly_minutes: number;
}

export const MODEL: ModelConstants = {
  huber_delta: 1.345,
  winsor_pct: 1,
  bootstrap_runs: 200,
  bootstrap_ci: 90,
  sensitivity_pct: 10,
  odds_lambda: 0.002,
  odds_iters: 4000,
  odds_lr: 0.5,
  odds_logit_clip: 6,
  farm_engagement_multiple: 8,
  farm_setup_minutes: 30,
  farm_weekly_minutes: 40,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4';

/** How many rows the board carries at least: inside the gate's 100..4000, above the watchlist's 40. */
export const BOARD_MIN_ROWS = 200;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/**
 * One row's farm verdict, in dollars and hours: what the plan costs to run, what share of the pool
 * one farmer is, and the expected value per dollar farmed (the engagement multiple x implied value
 * over TVL). The verdict band is farm now at 2x or better, skip under 1x - below the capital the
 * position locks - and marginal between.
 */
export interface FarmVerdict {
  verdict: 'farm now' | 'marginal' | 'skip';
  reason: string;
  gas_usd: number;
  tx_count: number;
  capital_usd: number;
  tvl_share_pct: number;
  hold_days: number;
  hours_per_week: number;
  ev_per_dollar: number;
}

/** Verdict bands, in EV per dollar farmed: farm now at/above twice the capital locked, skip below 1x. */
export const FARM_NOW_MIN = 2;
export const FARM_SKIP_BELOW = 1;
/** A position below this share of the pool's TVL is dust: it cannot move the airdrop's needle. */
export const FARM_DUST_SHARE = 0.001;

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  name_excluded: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    size_curve_value: number;
    log_ratio_fitted: number;
    log_ratio_lo: number;
    log_ratio_hi: number;
    odds: number;
    odds_score_z: number;
    odds_contributions: { feature: string; contribution: number; value: number }[];
    rank_low: number;
    rank_high: number;
    rank_stability: string;
    rank_low_sens: number;
    rank_high_sens: number;
  };
  farm_steps: string[];
  farm_verdict: FarmVerdict;
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  size_curve_value: number;
  odds: number;
  odds_score_z: number;
  odds_contributions: { feature: string; contribution: number; value: number }[];
  rank_low: number;
  rank_high: number;
  rank_stability: string;
  name_excluded: boolean;
  farm_verdict: FarmVerdict;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/**
 * The launch-odds model at full precision, shipped beside the curve so the page recomputes each row's
 * odds exactly: feature names in order, the standardizer's mean/sd, the L2 logistic weights, and the
 * Platt calibration a,b that maps a clipped logit score to the calibrated probability.
 */
export interface OddsModelSpec {
  features: string[];
  scaler_mu: number[];
  scaler_sd: number[];
  weights: number[];
  platt_a: number;
  platt_b: number;
  logit_clip: number;
  cat_median_log_tvl: { [category: string]: number };
}

/** A group 5-fold CV fold's held-out read: AUC and Brier on the calibrated out-of-fold odds. */
export interface OddsFold {
  fold: number;
  n: number;
  positives: number;
  auc: number;
  brier: number;
}

/** The fit's own summary, attached to the radar object and shown in the dashboard. */
export interface FitStats {
  slope: number;
  intercept: number;
  n_fit: number;
  r_squared: number;
  loo_spearman: number;
  odds_auc: number;
  odds_brier: number;
  odds_auc_folds: number[];
  odds_brier_folds: number[];
  odds_base_rate: number;
  odds_cal_mean: number;
  protocols_seen: number;
  watchlist_count: number;
  early_pre_token: number;
  already_trading: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  stats: FitStats;
  /** The curve's full-precision coefficients: the page recomputes implied values exactly, not from the rounded stats. */
  curve: { slope: number; intercept: number };
  /** The launch-odds model at full precision: the page recomputes every row's odds exactly. */
  odds_model: OddsModelSpec;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Natural log, guarded: the fits never see log(0). */
function ln(x: number): number {
  return Math.log(Math.max(x, 1e-12));
}

/** The mean of a slice. */
function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** The p-th percentile (0..100), linear interpolation on the sorted copy. */
function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const at = (p / 100) * (s.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  if (lo === hi) return s[lo]!;
  return s[lo]! + (s[hi]! - s[lo]!) * (at - lo);
}

/** Spearman rank correlation of two equal-length slices; 0 when too short to rank. */
function spearman(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3 || n !== ys.length) return 0;
  const rank = (v: number[]): number[] => {
    const order = v.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
    const r = new Array<number>(n).fill(0);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && order[j + 1]!.x === order[i]!.x) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[order[k]!.i] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const mx = mean(rx);
  const my = mean(ry);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i]! - mx) * (ry[i]! - my);
    dx += (rx[i]! - mx) ** 2;
    dy += (ry[i]! - my) ** 2;
  }
  const den = Math.sqrt(dx * dy);
  return den === 0 ? 0 : num / den;
}

/** The fitted size curve and its 90% log-band half-width. */
export interface SizeCurve {
  slope: number;
  intercept: number;
  sigma: number;
  n: number;
  band: number;
  winsor_lo: number;
  winsor_hi: number;
  r_squared: number;
}

/** One live protocol's curve point. */
interface CurvePoint {
  logTvl: number;
  logRatio: number;
}

/**
 * Huber-OLS (IRLS with Huber weights on a weighted-OLS core) of log(mcap/tvl) on log(tvl), over
 * live-token protocols with mcap_usd > 0 (the guard drops autofinance's mcap of -1) and tvl > 0.
 * The log ratios are winsorized at the 1st/99th percentile so one mispriced token cannot drag the
 * line; sigma is the residual scale behind the per-row prediction intervals.
 */
export function fitSizeCurve(protocols: SnapshotProtocol[], winsorPct: number, huberDelta: number): SizeCurve | null {
  const points: CurvePoint[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    if (!(p.tvl_usd > 0)) continue;
    points.push({ logTvl: ln(p.tvl_usd), logRatio: ln(p.mcap_usd / p.tvl_usd) });
  }
  if (points.length < 10) return null;
  const ratios = points.map((q) => q.logRatio);
  const wLo = percentile(ratios, winsorPct);
  const wHi = percentile(ratios, 100 - winsorPct);
  const xs = points.map((q) => q.logTvl);
  const ys = points.map((q) => Math.min(wHi, Math.max(wLo, q.logRatio)));

  // OLS once, then Huber IRLS to the robust line.
  let beta = ols(xs, ys);
  if (beta === null) return null;
  for (let iter = 0; iter < 50; iter++) {
    const residuals = xs.map((x, i) => ys[i]! - (beta!.intercept + beta!.slope * x));
    const scale = Math.max(1e-9, 1.4826 * medianAbsDeviation(residuals));
    const w = residuals.map((r) => huberWeight(r / scale, huberDelta));
    const next = olsWeighted(xs, ys, w);
    if (next === null) break;
    const moved = Math.abs(next.slope - beta.slope) + Math.abs(next.intercept - beta.intercept);
    beta = next;
    if (moved < 1e-10) break;
  }

  const residuals = xs.map((x, i) => ys[i]! - (beta.intercept + beta.slope * x));
  const sse = residuals.reduce((a, r) => a + r * r, 0);
  const my = mean(ys);
  const sst = ys.reduce((a, y) => a + (y - my) ** 2, 0);
  const sigma = Math.sqrt(sse / Math.max(1, xs.length - 2));
  const band = 1.645 * sigma; // the normal approximation's 90% two-sided cut
  return {
    slope: beta.slope,
    intercept: beta.intercept,
    sigma,
    n: xs.length,
    band,
    winsor_lo: wLo,
    winsor_hi: wHi,
    r_squared: sst > 0 ? 1 - sse / sst : 0,
  };
}

/** Plain OLS on one regressor; null when the points cannot identify a line. */
function ols(xs: number[], ys: number[]): { slope: number; intercept: number } | null {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

/** Weighted OLS (the IRLS core); null when the weights carry no leverage. */
function olsWeighted(xs: number[], ys: number[], w: number[]): { slope: number; intercept: number } | null {
  let sw = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < xs.length; i++) {
    sw += w[i]!;
    mx += w[i]! * xs[i]!;
    my += w[i]! * ys[i]!;
  }
  if (sw === 0) return null;
  mx /= sw;
  my /= sw;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += w[i]! * (xs[i]! - mx) * (ys[i]! - my);
    sxx += w[i]! * (xs[i]! - mx) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

/** The median absolute deviation about the median - the robust scale behind the Huber weights. */
function medianAbsDeviation(xs: number[]): number {
  if (xs.length === 0) return 0;
  const med = percentile(xs, 50);
  return percentile(xs.map((x) => Math.abs(x - med)), 50);
}

/** Huber's linear threshold: |u| <= delta is quadratic, beyond it linear. */
function huberWeight(residual: number, delta: number): number {
  const a = Math.abs(residual);
  return a <= delta ? 1 : delta / a;
}

/** A protocol's implied mcap under the curve, with its 90% log band. */
export function curveValue(curve: SizeCurve, tvl: number): { value: number; fitted: number; lo: number; hi: number } {
  const logTvl = ln(Math.max(tvl, 1));
  const fitted = curve.intercept + curve.slope * logTvl;
  return {
    value: Math.exp(fitted) * tvl,
    fitted,
    lo: fitted - curve.band,
    hi: fitted + curve.band,
  };
}

/** The launch-odds feature vector: one protocol, snapshot-derived features only. */
export interface OddsFactor {
  odds: number;
  scoreZ: number;
  contributions: { feature: string; contribution: number; value: number }[];
}

const MAJOR_CHAINS = ['Ethereum', 'Arbitrum', 'Binance', 'Base', 'Solana', 'Avalanche', 'Polygon', 'Optimism'];
/** A name ending in a release number reads as a sub-pool: more likely pre-token bookkeeping. */
const NAME_VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A wrapped or staked receipt is another protocol's position, not a fresh project. */
const NAME_WRAPPER = /\b(wrapped|staked|staking)\b/i;
/** A braced suffix marks a specific pool of a parent protocol. */
const NAME_BRACKET = /\{[^}]*\}/;
/** The one-hot categories: the snapshot's most common names, ties broken alphabetically. */
const ODDS_KEEP_CATEGORIES = 16;

/** The 36 features in their fixed order: 12 numeric/flags, 16 category one-hots, 8 chain flags. */
function oddsFeatureNames(categories: string[]): string[] {
  return [
    'log10_tvl',
    'cat_resid',
    'change_7d_clip',
    'age_k_days',
    'age_missing',
    'chain_count',
    'chain_major',
    'eth_only',
    'name_versioned',
    'name_wrapper',
    'name_bracket',
    'name_has_digit',
    ...categories.map((c) => `cat:${c}`),
    ...MAJOR_CHAINS.map((c) => `chain:${c}`),
  ];
}

/**
 * The category-residual feature: log10 TVL minus the median log10 TVL of the protocol's own
 * category, at the standard /10 scale. It prices a protocol against its category's peers - a $40M
 * Dex is large among DEXes, tiny among L1s - which raw log10 TVL cannot say. Category medians come
 * from the whole snapshot (not the training fold only): the median is a distribution constant, not
 * a label, so it leaks nothing about which protocols launched.
 */
function categoryMedianLogTvl(protocols: SnapshotProtocol[]): Map<string, number> {
  const buckets = new Map<string, number[]>();
  for (const p of protocols) {
    const c = p.category ?? 'Other';
    const xs = buckets.get(c);
    if (xs === undefined) buckets.set(c, [Math.log10(Math.max(p.tvl_usd, 1))]);
    else xs.push(Math.log10(Math.max(p.tvl_usd, 1)));
  }
  const medians = new Map<string, number>();
  for (const [c, xs] of buckets) medians.set(c, percentile(xs, 50));
  return medians;
}

/** One protocol's feature values, in oddsFeatureNames order. */
function oddsFeatures(p: SnapshotProtocol, asOf: string, categories: string[], catMedian: Map<string, number>): number[] {
  const age = ageDays(asOf, p.listed_at);
  const change = finite(p.change_7d, 0);
  const resid = Math.log10(Math.max(p.tvl_usd, 1)) - (catMedian.get(p.category ?? 'Other') ?? 0);
  return [
    Math.log10(Math.max(p.tvl_usd, 1)) / 10,
    resid / 10,
    Math.max(-50, Math.min(100, change)) / 100,
    (age ?? 730) / 5000,
    age === null ? 1 : 0,
    Math.min(p.chains.length, 8) / 8,
    p.chains.filter((c) => MAJOR_CHAINS.includes(c)).length / 8,
    p.chains.length === 1 && p.chains[0] === 'Ethereum' ? 1 : 0,
    NAME_VERSIONED.test(p.name) ? 1 : 0,
    NAME_WRAPPER.test(p.name) ? 1 : 0,
    NAME_BRACKET.test(p.name) ? 1 : 0,
    /\d/.test(p.name) ? 1 : 0,
    ...categories.map((c) => ((p.category ?? 'Other') === c ? 1 : 0)),
    ...MAJOR_CHAINS.map((c) => (p.chains.includes(c) ? 1 : 0)),
  ];
}

/** The one-hot category list: the snapshot's most common category names, ties alphabetical. */
function topCategoryNames(protocols: SnapshotProtocol[]): string[] {
  const counts = new Map<string, number>();
  for (const p of protocols) {
    const c = p.category ?? 'Other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, ODDS_KEEP_CATEGORIES)
    .map(([c]) => c);
}

/**
 * Deterministic group folds: categories ordered by size (ties alphabetical), dealt round-robin into
 * five folds so every protocol of one category sits in the same fold.
 */
function categoryFolds(protocols: SnapshotProtocol[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of protocols) {
    const c = p.category ?? 'Other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const cats = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([c]) => c);
  const foldOf = new Map<string, number>();
  cats.forEach((c, i) => foldOf.set(c, i % 5));
  return foldOf;
}

/** Feature means and standard deviations, so every weight lives in comparable units. */
function fitScaler(rows: number[][]): { mu: number[]; sd: number[] } {
  const d = rows[0]!.length;
  const mu = new Array<number>(d).fill(0);
  const sd = new Array<number>(d).fill(0);
  for (const r of rows) for (let j = 0; j < d; j++) mu[j]! += r[j]! / rows.length;
  for (const r of rows) for (let j = 0; j < d; j++) sd[j]! += (r[j]! - mu[j]!) ** 2 / rows.length;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]!) || 1;
  return { mu, sd };
}

/**
 * L2-regularized logistic regression by full-batch gradient descent, no intercept (the Platt bias
 * term plays that role). Plain, dependency-free, and deterministic: a fixed iteration count on a
 * convex objective.
 */
function fitLogistic(X: number[][], y: number[], lambda: number, iters: number, lr: number): number[] {
  const n = X.length;
  const d = X[0]!.length;
  const w = new Array<number>(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < n; i++) {
      let z = 0;
      const xi = X[i]!;
      for (let j = 0; j < d; j++) z += w[j]! * xi[j]!;
      const e = 1 / (1 + Math.exp(-z)) - y[i]!;
      for (let j = 0; j < d; j++) g[j]! += e * xi[j]!;
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (g[j]! / n + lambda * w[j]!);
  }
  return w;
}

/** The model's raw logit score for one standardized feature row. */
function rawScore(spec: OddsModelSpec, xs: number[]): number {
  let z = 0;
  for (let j = 0; j < xs.length; j++) z += spec.weights[j]! * xs[j]!;
  return z;
}

/** The logit of a probability in (0,1). */
function logitOf(p: number): number {
  return Math.log(p / (1 - p));
}

/** A logit kept inside +/- clip: the calibration never sees runaway scores. */
function clipLogit(z: number, clip: number): number {
  return Math.max(-clip, Math.min(clip, z));
}

/** The Platt map: a scaled, shifted logistic over the clipped score. */
function plattApply(a: number, b: number, z: number): number {
  return 1 / (1 + Math.exp(-(a * z + b)));
}

/**
 * Platt scaling fit by gradient descent on log-loss against smoothed targets (Platt's own
 * regularization: (n+ + 1)/(n+ + 2) and 1/(n- + 2)), with a held above zero so the map stays
 * monotone. Two numbers ship - a and b - so the page reproduces the calibration exactly.
 */
function fitPlatt(z: number[], y: number[]): { a: number; b: number } {
  const n = z.length;
  const nPos = y.reduce((s, v) => s + v, 0);
  const nNeg = n - nPos;
  const hiTarget = (nPos + 1) / (nPos + 2);
  const loTarget = 1 / (nNeg + 2);
  let a = 1;
  let b = -1;
  const lr = 0.5;
  for (let it = 0; it < 20000; it++) {
    let ga = 0;
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const p = plattApply(a, b, z[i]!);
      const e = p - (y[i]! === 1 ? hiTarget : loTarget);
      ga += e * z[i]!;
      gb += e;
    }
    a = Math.max(1e-6, a - lr * (ga / n + 1e-4 * a));
    b -= lr * (gb / n);
  }
  return { a, b };
}

/** AUC by pairwise concordance of positives over negatives: 1 is a perfect separator, 0.5 a coin flip. */
function aucOf(scores: number[], labels: number[]): number {
  let concordant = 0;
  let pairs = 0;
  for (let i = 0; i < scores.length; i++) {
    if (labels[i] !== 1) continue;
    for (let j = 0; j < scores.length; j++) {
      if (labels[j] !== 0) continue;
      pairs += 1;
      if (scores[i]! > scores[j]!) concordant += 1;
      else if (scores[i] === scores[j]) concordant += 0.5;
    }
  }
  return pairs === 0 ? 0.5 : concordant / pairs;
}

/** Brier score: the mean squared error of probabilities against 0/1 labels; a coin flip scores 0.25. */
function brierOf(ps: number[], labels: number[]): number {
  return mean(ps.map((p, i) => (p - labels[i]!) ** 2));
}

/**
 * Group 5-fold CV by category over the whole snapshot. Pass 1: each fold refits the scaler and the
 * logistic on the other categories' protocols and scores the held-out fold, filling the out-of-fold
 * pool. Pass 2: each fold's Platt map fits on that completed pool - every score in it comes from a
 * model that never saw the fold - so no fold calibrates itself. Returns the out-of-fold scores, the
 * nested calibrated probabilities, the per-fold reads, and the full-pool Platt map that ships.
 */
function crossValidateOdds(
  protocols: SnapshotProtocol[],
  asOf: string,
  categories: string[],
  model: ModelConstants,
  catMedian: Map<string, number>,
): { oof: number[]; nested: number[]; platt: { a: number; b: number }; folds: OddsFold[] } {
  const foldOf = categoryFolds(protocols);
  const labels = protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const feats = protocols.map((p) => oddsFeatures(p, asOf, categories, catMedian));
  const foldsOf = [0, 1, 2, 3, 4].map((k) => {
    const train: number[] = [];
    const test: number[] = [];
    for (let i = 0; i < protocols.length; i++) (foldOf.get(protocols[i]!.category ?? 'Other') === k ? test : train).push(i);
    return { train, test };
  });
  // Pass 1: out-of-fold scores from per-fold scaler + logistic refits.
  const oof: number[] = new Array(protocols.length).fill(0);
  for (const { train, test } of foldsOf) {
    if (train.length === 0 || test.length === 0) continue;
    const scaler = fitScaler(train.map((i) => feats[i]!));
    const w = fitLogistic(
      train.map((i) => feats[i]!.map((v, j) => (v - scaler.mu[j]!) / scaler.sd[j]!)),
      train.map((i) => labels[i]!),
      model.odds_lambda,
      model.odds_iters,
      model.odds_lr,
    );
    const foldSpec: OddsModelSpec = {
      features: oddsFeatureNames(categories),
      scaler_mu: scaler.mu,
      scaler_sd: scaler.sd,
      weights: w,
      platt_a: 1,
      platt_b: 0,
      logit_clip: model.odds_logit_clip,
      cat_median_log_tvl: {},
    };
    for (const i of test) oof[i] = clipLogit(rawScore(foldSpec, feats[i]!.map((v, j) => (v - scaler.mu[j]!) / scaler.sd[j]!)), model.odds_logit_clip);
  }
  // Pass 2: nested per-fold Platt maps, each fit on the completed out-of-fold pool, so a fold's
  // calibration reads only scores from outside it. This is the honest calibrated read.
  const nested: number[] = new Array(protocols.length).fill(0.5);
  const folds: OddsFold[] = [];
  for (const { fold, train, test } of foldsOf) {
    if (train.length === 0 || test.length === 0) continue;
    const { a, b } = fitPlatt(train.map((i) => oof[i]!), train.map((i) => labels[i]!));
    const cal = test.map((i) => plattApply(a, b, oof[i]!));
    test.forEach((i, j) => { nested[i] = cal[j]!; });
    folds.push({
      fold,
      n: test.length,
      positives: test.reduce((s, i) => s + labels[i]!, 0),
      auc: round4(aucOf(cal, test.map((i) => labels[i]!))),
      brier: round4(brierOf(cal, test.map((i) => labels[i]!))),
    });
  }
  const platt = fitPlatt(oof, labels);
  return { oof, nested, platt, folds };
}

/**
 * The launch-odds model over the whole snapshot: an L2 logistic score standardized over all 758
 * protocols, mapped to a calibrated probability by the Platt map fit on the out-of-fold scores.
 * Built once, then queried per protocol so every row of the board gets its odds from the same fit.
 */
export class OddsModel {
  private asOf: string;
  private categories: string[];
  private catMedian: Map<string, number>;
  readonly spec: OddsModelSpec;
  readonly cv: { nested: number[]; folds: OddsFold[]; auc: number; brier: number; baseRate: number };

  constructor(protocols: SnapshotProtocol[], asOf: string, model: ModelConstants) {
    this.asOf = asOf;
    this.categories = topCategoryNames(protocols);
    const categories = this.categories;
    const catMedian = categoryMedianLogTvl(protocols);
    this.catMedian = catMedian;
    const feats = protocols.map((p) => oddsFeatures(p, asOf, categories, catMedian));
    const scaler = fitScaler(feats);
    const labels = protocols.map((p) => (isPreToken(p) ? 0 : 1));
    const weights = fitLogistic(
      feats.map((x) => x.map((v, j) => (v - scaler.mu[j]!) / scaler.sd[j]!)),
      labels,
      model.odds_lambda,
      model.odds_iters,
      model.odds_lr,
    );
    const cv = crossValidateOdds(protocols, asOf, categories, model, catMedian);
    this.spec = {
      features: oddsFeatureNames(categories),
      scaler_mu: scaler.mu,
      scaler_sd: scaler.sd,
      weights,
      platt_a: cv.platt.a,
      platt_b: cv.platt.b,
      logit_clip: model.odds_logit_clip,
      cat_median_log_tvl: Object.fromEntries(catMedian),
    };
    this.cv = {
      nested: cv.nested,
      folds: cv.folds,
      auc: round4(aucOf(cv.nested, labels)),
      brier: round4(brierOf(cv.nested, labels)),
      baseRate: round4(mean(labels)),
    };
  }

  /** One protocol's launch odds: the calibrated probability, its raw score, and where that came from. */
  factor(p: SnapshotProtocol): OddsFactor {
    const x = oddsFeatures(p, this.asOf, this.categories, this.catMedian);
    const xs = x.map((v, j) => (v - this.spec.scaler_mu[j]!) / this.spec.scaler_sd[j]!);
    const z = clipLogit(rawScore(this.spec, xs), this.spec.logit_clip);
    const contributions = this.spec.features
      .map((feature, j) => ({ feature, contribution: xs[j]! * this.spec.weights[j]!, value: x[j]! }))
      .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
      .map((c) => ({ feature: c.feature, contribution: round4(c.contribution), value: round4(c.value) }));
    return { odds: plattApply(this.spec.platt_a, this.spec.platt_b, z), scoreZ: round4(z), contributions };
  }
}

/**
 * One protocol scored under one curve: the size-curve value, its 90% log band, the launch-odds
 * factors, and the expected value the board ranks on - round(size_curve_value x odds). A protocol
 * that may never launch a token is worth less than one that will, and the board prices that in.
 */
interface Scored {
  p: SnapshotProtocol;
  age: number | null;
  sizeValue: number;
  logFitted: number;
  logLo: number;
  logHi: number;
  of: OddsFactor;
  expected: number;
}

function scoreOne(p: SnapshotProtocol, curve: SizeCurve, odds: OddsModel, asOf: string): Scored {
  const cv = curveValue(curve, p.tvl_usd);
  const of = odds.factor(p);
  return {
    p,
    age: ageDays(asOf, p.listed_at),
    sizeValue: cv.value,
    logFitted: cv.fitted,
    logLo: cv.lo,
    logHi: cv.hi,
    of,
    expected: Math.max(1, Math.round(cv.value * of.odds)),
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whole-word product wrappers: a wrapped or staked receipt is another protocol's position. */
const WRAPPER = /\b(wrapped|staked|staking)\b/i;

/** Categories whose protocols cannot launch a farmable token of their own. */
const CATEGORY_BLACKLIST = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/**
 * Whether a protocol is one the board may rank: pre-token, not an exchange or a bridge (they never
 * launch farmable tokens), not a liquid-staking receipt, not a wrapped/staked/staking product and
 * not a versioned pool. Re-derived from the index itself: the snapshot carries no parentProtocol.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && CATEGORY_BLACKLIST.has(p.category)) return false;
  if (WRAPPER.test(p.name)) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

/**
 * True when a protocol fails only the name heuristics - a version suffix or a wrapper word - while
 * passing every structural check. The board's backfill admits these, highest expected value first,
 * when the strict pool cannot fill the board's 200-row minimum; the category blacklist never bends.
 */
export function isNameExcludedOnly(p: SnapshotProtocol): boolean {
  if (p.category !== null && CATEGORY_BLACKLIST.has(p.category)) return false;
  if (WRAPPER.test(p.name) || VERSIONED.test(p.name)) return true;
  return false;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The board's rows, strongest first, with ranks 1..n: the watchlist floor plus the highest-expected-
 * value rankable pre-token protocols below the watchlist floor, capped so the board stays inside the
 * gate's row window. Ranks on expected value, not TVL.
 */
function buildBoardCore(snapshot: Snapshot, model: ModelConstants): { board: BoardRow[]; curve: SizeCurve; odds: OddsModel } {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  // The size curve over the live set, and its 200 bootstrap refits for the rank ranges.
  const curve = fitSizeCurve(snapshot.protocols, model.winsor_pct, model.huber_delta) ?? FALLBACK_CURVE;
  const bootstrap = bootstrapCurves(snapshot.protocols, model.bootstrap_runs, model.winsor_pct, model.huber_delta);

  // The early radar: every rankable pre-token protocol outside the watchlist, ranked by expected
  // value under the full-sample curve and odds, capped so the whole board stays inside the gate's
  // window. No TVL floor: a big pre-token protocol above the watchlist's floor is exactly the
  // high-expected-value target the radar exists to surface.
  const odds = new OddsModel(snapshot.protocols, snapshot.as_of, model);
  const pool = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .map((p) => scoreOne(p, curve, odds, snapshot.as_of));
  pool.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const early = pool.slice(0, Math.max(0, BOARD_MIN_ROWS - chosen.size));
  for (const s of early) chosen.set(s.p.slug, s.p);

  // Backfill, only when the strict pool cannot fill the board's minimum: admit the highest-expected-
  // value protocols the name heuristics (version suffix, wrapper word) excluded, never the structural
  // category blacklist. Heuristics bend before structure does, and the rows carry the flag.
  const backfillSlugs = new Set<string>();
  if (chosen.size < BOARD_MIN_ROWS) {
    const spare = snapshot.protocols
      .filter((p) => !chosen.has(p.slug) && isPreToken(p) && isNameExcludedOnly(p))
      .map((p) => scoreOne(p, curve, odds, snapshot.as_of));
    spare.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
    for (const s of spare.slice(0, BOARD_MIN_ROWS - chosen.size)) {
      chosen.set(s.p.slug, s.p);
      backfillSlugs.add(s.p.slug);
    }
  }

  // Score the whole board once under the point curve and the full-sample odds.
  const scored = [...chosen.values()].map((p) => scoreOne(p, curve, odds, snapshot.as_of));

  // Bootstrap rank ranges: refit the curve, rescore every row at its own TVL, and record each row's
  // rank across the refits. The sensitivity pass rescores at TVL +/-10% under the same refits, so a
  // row whose rank moves when the input moves reads as unstable even inside a tight bootstrap CI.
  const rankRuns: number[][] = scored.map(() => []);
  const sensRuns: number[][] = scored.map(() => []);
  for (const b of bootstrap) {
    const evs = scored.map((s, i) => ({ i, ev: curveValue(b, s.p.tvl_usd).value * s.of.odds }));
    evs.sort((a, b2) => b2.ev - a.ev || a.i - b2.i);
    evs.forEach((r, pos) => rankRuns[r.i]!.push(pos + 1));
    const evsSens = scored.map((s, i) => {
      const up = curveValue(b, s.p.tvl_usd * (1 + model.sensitivity_pct / 100)).value * s.of.odds;
      const down = curveValue(b, s.p.tvl_usd * (1 - model.sensitivity_pct / 100)).value * s.of.odds;
      return { i, ev: (up + down) / 2 };
    });
    evsSens.sort((a, b2) => b2.ev - a.ev || a.i - b2.i);
    evsSens.forEach((r, pos) => sensRuns[r.i]!.push(pos + 1));
  }
  const zLo = (100 - model.bootstrap_ci) / 2;
  const zHi = 100 - zLo;

  const withRanks = scored.map((s, i) => {
    const lo = rankRuns[i]!.length > 0 ? percentile(rankRuns[i]!, zLo) : i + 1;
    const hi = rankRuns[i]!.length > 0 ? percentile(rankRuns[i]!, zHi) : i + 1;
    const sensLo = sensRuns[i]!.length > 0 ? percentile(sensRuns[i]!, zLo) : i + 1;
    const sensHi = sensRuns[i]!.length > 0 ? percentile(sensRuns[i]!, zHi) : i + 1;
    const rankLo = Math.max(1, Math.floor(lo));
    const rankHi = Math.max(rankLo, Math.ceil(hi));
    // The sensitivity label spans the bootstrap band and the +/-10% TVL band together: a row is only
    // "stable" when both agree the rank holds.
    const sensLoAll = Math.max(1, Math.floor(Math.min(lo, sensLo)));
    const sensHiAll = Math.ceil(Math.max(hi, sensHi));
    const spread = sensHiAll - sensLoAll;
    const stability = spread <= 5 ? 'stable' : spread <= 20 ? 'movable' : 'volatile';
    const label = `${rankLo}-${rankHi} (${model.bootstrap_ci}% CI), ${stability} to +/-${model.sensitivity_pct}% TVL`;
    return { ...s, rankLo, rankHi, rankLoSens: sensLoAll, rankHiSens: sensHiAll, label };
  });

  withRanks.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board: BoardRow[] = withRanks.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    name_excluded: backfillSlugs.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.expected,
    model: {
      size_curve_value: s.sizeValue,
      log_ratio_fitted: round4(s.logFitted),
      log_ratio_lo: round4(s.logLo),
      log_ratio_hi: round4(s.logHi),
      odds: s.of.odds,
      odds_score_z: s.of.scoreZ,
      odds_contributions: s.of.contributions,
      rank_low: s.rankLo,
      rank_high: s.rankHi,
      rank_stability: s.label,
      rank_low_sens: s.rankLoSens,
      rank_high_sens: s.rankHiSens,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
    farm_verdict: farmVerdict(s.p, s.age, s.expected, model),
  }));
  return { board, curve, odds };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas per routine transaction on a chain, in dollars: the protocol's first chain decides. */
const GAS_PER_TX: { test: RegExp; tx: number }[] = [
  { test: /^solana$/i, tx: 0.01 },
  { test: /^sui$|^aptos$/i, tx: 0.05 },
  { test: /^binance$|^bnb/i, tx: 0.15 },
  { test: /^avalanche$/i, tx: 0.25 },
  { test: /^tron$/i, tx: 0.3 },
  { test: /^bitcoin/i, tx: 2 },
  { test: /^ethereum$/i, tx: 6 },
];
const GAS_DEFAULT_TX = 0.2;

function gasPerTx(chains: string[]): number {
  const chain = chains.length > 0 ? chains[0]! : '';
  for (const g of GAS_PER_TX) if (g.test.test(chain)) return g.tx;
  return GAS_DEFAULT_TX;
}

/** `$2.20` under $10, `$66` at and above. */
function money(n: number): string {
  return n >= 10 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`;
}

/** A TVL share in percent, trimmed: 4.4 prints as 4.4, 0.00022 as 0.00022, 5.4e-6 as 0.0000054. */
function sharePct(share: number): string {
  if (share >= 0.01) return String(Number(share.toFixed(2)));
  if (share <= 0) return '0';
  return String(Number(share.toPrecision(2)));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * One protocol's farm verdict, computed from the plan's own arithmetic: capitalFor's position, the
 * chain's gas, one setup transaction plus one weekly action over the hold window, ten one-off
 * minutes plus half an hour a week, and expected value per dollar farmed at the engagement multiple.
 * Every number in the reason is derived here; nothing is an adjective.
 */
export function farmVerdict(p: SnapshotProtocol, age: number | null, impliedValue: number, model: ModelConstants): FarmVerdict {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const perTx = gasPerTx(p.chains);
  const txCount = Math.min(12, 2 + Math.ceil(hold / 7));
  const gas = round2(txCount * perTx);
  // Time from the plan's own steps: the one-off minutes (wallet, setup, log) amortized over the hold
  // window, plus the weekly minutes (action, points check, watching the position).
  const hoursPerWeek = round2((model.farm_setup_minutes * (7 / hold) + model.farm_weekly_minutes) / 60);
  const tvl = Math.max(p.tvl_usd, 1);
  const share = (capital / tvl) * 100;
  const ev = round2((model.farm_engagement_multiple * impliedValue) / tvl);
  const expected = Math.round(capital * ev);
  const weeks = Math.max(1, Math.round(hold / 7));
  const verdict = ev >= FARM_NOW_MIN ? 'farm now' : ev >= FARM_SKIP_BELOW ? 'marginal' : 'skip';
  const gasTxt = `~${money(gas)} gas across ${txCount} tx on ${chain}`;
  const hoursTxt = `${hoursPerWeek.toFixed(1)} h/wk`;
  const evTxt = `EV/dollar ${ev.toFixed(1)}x`;
  let reason: string;
  if (verdict === 'farm now') {
    reason = `Farm: ${gasTxt} + $${capital} capital for ${hold} days ≈ ${hoursTxt} — ${evTxt}, ~$${expected} expected on the $${capital}.`;
  } else if (verdict === 'marginal') {
    reason = `Marginal: ${gasTxt} + $${capital} locked ${weeks} weeks ≈ ${hoursTxt} — ${evTxt}, ~$${expected} expected on $${capital}; worth it only sized down.`;
  } else {
    const dust = share < FARM_DUST_SHARE ? 'dust, ' : '';
    reason = `Skip: capital is ${dust}${sharePct(share)}% of TVL, ${weeks}-week lock, ${gasTxt} + ${hoursTxt} for ${evTxt} — ~$${expected} expected on $${capital}, under the capital it locks.`;
  }
  return {
    verdict,
    reason,
    gas_usd: gas,
    tx_count: txCount,
    capital_usd: capital,
    tvl_share_pct: round2(share),
    hold_days: hold,
    hours_per_week: hoursPerWeek,
    ev_per_dollar: ev,
  };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const perTx = gasPerTx(p.chains);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: `no more than ${money(perTx)} of gas for the first transaction`,
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about ${money(perTx * 2)} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: `about ${money(perTx)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    size_curve_value: row.model.size_curve_value,
    odds: row.model.odds,
    odds_score_z: row.model.odds_score_z,
    odds_contributions: row.model.odds_contributions,
    rank_low: row.model.rank_low,
    rank_high: row.model.rank_high,
    rank_stability: row.model.rank_stability,
    name_excluded: row.name_excluded,
    farm_verdict: row.farm_verdict,
  };
}

/** A usable curve for a snapshot too small to fit one: flat, wide, and honest about it. */
const FALLBACK_CURVE: SizeCurve = {
  slope: -0.25,
  intercept: 0.4,
  sigma: 1.5,
  n: 0,
  band: 2.5,
  winsor_lo: -2,
  winsor_hi: 3,
  r_squared: 0,
};

/** The leave-one-out Spearman of the curve's predicted vs actual log mcap over the live fit set. */
function leaveOneOutSpearman(live: SnapshotProtocol[]): number {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of live) {
    const rest = live.filter((q) => q.slug !== p.slug);
    const c = fitSizeCurve(rest, MODEL.winsor_pct, MODEL.huber_delta);
    if (c === null) continue;
    xs.push(ln(curveValue(c, p.tvl_usd).value));
    ys.push(ln(p.mcap_usd!));
  }
  return spearman(xs, ys);
}

/** Deterministic 32-bit PRNG (mulberry32): same seed, same sequence. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `runs` Huber refits on bootstrap resamples of the live fit set, for the per-row rank ranges. */
function bootstrapCurves(protocols: SnapshotProtocol[], runs: number, winsorPct: number, huberDelta: number): SizeCurve[] {
  const live = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const out: SizeCurve[] = [];
  if (live.length === 0) return out;
  // Seeded PRNG: resampling must be identical across runs so grading output is byte-stable.
  const rng = mulberry32(0x9e3779b9);
  for (let i = 0; i < runs; i++) {
    const sample: SnapshotProtocol[] = [];
    for (let j = 0; j < live.length; j++) sample.push(live[Math.floor(rng() * live.length)]!);
    const c = fitSizeCurve(sample, winsorPct, huberDelta);
    if (c !== null) out.push(c);
  }
  return out;
}

/**
 * Everything the dashboard renders, from the snapshot: the board, the fit's stats summary (slope,
 * intercept, held-out Spearman / AUC / Brier, coverage counts), the live set, and the rows the page
 * renders without recomputing the model.
 */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, curve, odds: radarOdds } = buildBoardCore(snapshot, model);

  // Held-out quality of both halves, stated in the dashboard's model panel and the dossier.
  const liveFit = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const loo = leaveOneOutSpearman(liveFit);
  const early_size = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const stats: FitStats = {
    slope: round4(curve.slope),
    intercept: round4(curve.intercept),
    n_fit: curve.n,
    r_squared: round4(curve.r_squared),
    loo_spearman: round4(loo),
    odds_auc: radarOdds.cv.auc,
    odds_brier: radarOdds.cv.brier,
    odds_auc_folds: radarOdds.cv.folds.map((f) => f.auc),
    odds_brier_folds: radarOdds.cv.folds.map((f) => f.brier),
    odds_base_rate: radarOdds.cv.baseRate,
    odds_cal_mean: round4(mean(radarOdds.cv.nested)),
    protocols_seen: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    early_pre_token: early_size,
    already_trading: snapshot.protocols.filter((p) => !isPreToken(p)).length,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size,
    live_size: LIVE_ROWS,
    stats,
    curve: { slope: curve.slope, intercept: curve.intercept },
    odds_model: radarOdds.spec,
    rows: board.map(radarRow),
    live: liveRows(snapshot),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    const v = r.farm_verdict;
    if (typeof v !== 'object' || v === null) return `${r.slug} has no farm verdict`;
    if (v.verdict !== 'farm now' && v.verdict !== 'marginal' && v.verdict !== 'skip') return `${r.slug} has farm verdict ${JSON.stringify(v.verdict)}`;
    if (!(v.gas_usd >= 0) || !(v.capital_usd > 0) || !(v.hold_days >= 1) || !(v.tx_count >= 1) || !(v.hours_per_week > 0) || !(v.ev_per_dollar > 0)) {
      return `${r.slug} has impossible farm economics: $${v.capital_usd} capital, ${v.tx_count} tx, ${v.hours_per_week} h/wk, EV/dollar ${v.ev_per_dollar}`;
    }
    if (v.reason.length < 20 || v.reason.length > 600) return `${r.slug} has a farm reason of ${v.reason.length} characters`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
