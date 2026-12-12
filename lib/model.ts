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
//      count/breadth, name structure, one-hot category and major-chain flags - blended with a small
//      gradient-boosted stump ensemble on the numeric features, the blend weight fit like every
//      other parameter. Both arms train on the whole snapshot (label: has a token already; the
//      pre-token protocols are the negatives), with the 14 newer terms admitted only where a
//      per-fold forward-selection pass on an inner category split lifts held-out AUC. The raw score
//      is mapped to a calibrated probability by Platt scaling fit on held-out out-of-fold scores, so
//      the board's odds average to the snapshot's own 416/758 base rate. Held-out quality is group
//      5-fold CV by category - each fold refits selection, both arms, the blend weight and the
//      calibrator without the held-out categories - reported as per-fold and pooled AUC and Brier in
//      the dashboard's calibration strip.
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
  odds_gbm_stumps: number;
  odds_gbm_bins: number;
  odds_gbm_lr: number;
  odds_gbm_ridge: number;
  odds_select_eps: number;
  odds_blend_ridge: number;
  odds_logit_clip: number;
  farm_engagement_multiple: number;
  farm_setup_minutes: number;
  farm_weekly_minutes: number;
  /** The size-curve validation: miss cap in decades, the keep bar, and the category support floor. */
  curve_log10_cap: number;
  curve_keep_eps: number;
  curve_cat_min_support: number;
  /** Farm economics v2: the fixed plan, its TVL share cap, the capital's APR, and the per-hour bands. */
  econ_plan_usd: number;
  econ_tvl_share_cap: number;
  econ_apr: number;
  econ_now_per_hour: number;
  econ_thin_per_hour: number;
}

export const MODEL: ModelConstants = {
  huber_delta: 1.345,
  winsor_pct: 1,
  bootstrap_runs: 200,
  bootstrap_ci: 90,
  sensitivity_pct: 10,
  odds_lambda: 0.001,
  odds_gbm_stumps: 40,
  odds_gbm_bins: 12,
  odds_gbm_lr: 0.15,
  odds_gbm_ridge: 1.0,
  odds_select_eps: 0.0001,
  odds_blend_ridge: 0.001,
  odds_logit_clip: 6,
  farm_engagement_multiple: 8,
  farm_setup_minutes: 30,
  farm_weekly_minutes: 40,
  curve_log10_cap: 1,
  curve_keep_eps: 0.005,
  curve_cat_min_support: 3,
  econ_plan_usd: 250,
  econ_tvl_share_cap: 0.0005,
  econ_apr: 0.05,
  econ_now_per_hour: 2,
  econ_thin_per_hour: 0.25,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-6';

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

/**
 * Farm economics v2, net dollars per hour: the fixed plan at its capital-at-risk, every cost the
 * plan pays (dilution, gas, the capital's opportunity cost), the payout at the board's expected
 * value, and the hours the plan takes. `verdict_econ` reads `net_per_hour` alone, so a row can
 * farm on EV and still be too thin to pay for its own hours.
 */
export interface FarmEcon {
  /** The fixed plan size, after the 0.05%-of-TVL cap: a tiny pool shrinks the plan. */
  capital_at_risk: number;
  /** The plan as first sized, before the cap, so a shrunk plan is visible as one. */
  plan_usd: number;
  /** True when the TVL cap bit: the plan below $250 because the pool is tiny. */
  plan_capped: boolean;
  /** Our capital's share of pool TVL at launch, in percent. */
  tvl_share_pct: number;
  /** Payout: the engagement multiple x implied value over TVL, on the capped capital. */
  expected_payout: number;
  /** Expected value dilution from our own share of the pool at launch (share x implied pool). */
  dilution_cost: number;
  /** Gas: per-tx on the row's cheapest chain x the qualifying transactions over the hold window. */
  gas_cost: number;
  /** The capital's opportunity cost at 5% APR over the hold window. */
  opportunity_cost: number;
  /** Expected payout minus every cost above; can be negative. */
  net_usd: number;
  /** Setup plus the weekly actions over the whole hold window. */
  total_hours: number;
  /** The net dollars above divided by the total hours. */
  net_per_hour: number;
  /** farm_now at $2/h and up, thin at $0.25-$2/h, skip below $0.25/h. */
  verdict_econ: 'farm_now' | 'thin' | 'skip';
}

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
  /** Farm economics v2: net dollars per hour after every cost, with capital-at-risk. */
  farm_econ: FarmEcon;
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
  farm_econ: FarmEcon;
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
 * odds exactly: feature names in order, the standardizer's mean/sd, the L2 logistic weights, the
 * gradient-boosted stumps on raw feature columns, the blend weight that averages the two arms'
 * standardized scores, and the Platt calibration a,b that maps the clipped blend score to the
 * calibrated probability. The category medians ship too: the features read them, so the page needs
 * them to mirror the arithmetic.
 */
export interface OddsModelSpec {
  features: string[];
  scaler_mu: number[];
  scaler_sd: number[];
  weights: number[];
  /** Depth-1 stumps on raw (unstandardized) feature columns: feature index, bin, leaf values. */
  gbm_stumps: { f: number; bin: number; vL: number; vR: number }[];
  /** GBM bin edges per used column, raw units: bin k holds values <= edges[k-1] and > edges[k-2]. */
  gbm_bin_edges: number[][];
  /** The blend's arm means/sds (standardization fit on the train pool) and its fitted weight. */
  blend_log_mu: number;
  blend_log_sd: number;
  blend_gbm_mu: number;
  blend_gbm_sd: number;
  blend_weight: number;
  platt_a: number;
  platt_b: number;
  /** Per-category Platt maps (radar-6): category -> {a,b}; categories below the support floor fall back to platt_a/b. */
  cat_platt: { [category: string]: { a: number; b: number } };
  /** Which calibration the shipped odds use: 'per_category_platt' (radar-6) or 'pooled_platt'. */
  calibration: string;
  logit_clip: number;
  cat_median_log_tvl: { [category: string]: number };
  cat_median_change_7d: { [category: string]: number };
}

/** A group 5-fold CV fold's held-out read: AUC and Brier on the calibrated out-of-fold odds. */
export interface OddsFold {
  fold: number;
  n: number;
  positives: number;
  auc: number;
  brier: number;
}

/**
 * One row of the curve's term table: the median miss before the term, the median miss with it, on
 * both tests. `d_loo` and `d_walkforward` are differences in decades of improvement (positive helps); a term needs
 * a gain of curve_keep_eps on BOTH tests to ship.
 */
export interface CurveTermRow {
  term: string;
  added_params: number;
  loo_miss_x: number;
  loo_with_x: number;
  d_loo: number;
  walkforward_miss_x: number;
  walkforward_with_x: number;
  d_walkforward: number;
  kept: boolean;
  note: string;
}

/** One naive baseline's walk-forward miss, computed like the curve's own for an honest anchor. */
export interface CurveBaseline {
  name: string;
  /** The median out-of-fold miss, capped log10 like the curve's, as a multiple. */
  miss_x: number;
  /** The same miss before rounding, in capped log10 decades, for exact ratio arithmetic. */
  miss_log: number | null;
  /** How many of the walk-forward folds it could actually score on. */
  folds: number;
}

/**
 * The size curve's honest test, term by term: leave-one-out and walk-forward median misses (capped
 * log10, so a blow-up reads as the cap, not as infinity) over the live-token protocols. `adopted`
 * lists what survived both tests; the shipped `curve` stays the base curve when nothing does, and
 * the table says so. The base row's `walkforward_miss_x` doubles as the model's median
 * out-of-fold miss, reported like the top rivals'. `baselines` holds the same folds scored by
 * naive predictors, so x3.17 has an anchor: a miss is only bad relative to what no model scores.
 */
export interface CurveValidation {
  protocol_count: number;
  log10_cap: number;
  keep_eps: number;
  terms: CurveTermRow[];
  adopted: string[];
  /** The final stack's median out-of-fold miss (the base curve's when nothing was adopted). */
  median_oof_miss_x: number;
  /** The same walk-forward folds scored by no-model predictors: TVL alone and a median constant. */
  baselines: CurveBaseline[];
  /** Convenience reads of the two baselines, for the evidence strip: x-multiples. */
  baseline_miss_tvl_x: number;
  baseline_miss_median_x: number;
  /** The uplift headline: how many times smaller the shipped model's miss is than the best naive anchor's. */
  baseline_uplift_x: number;
}

/** A fitted curve stack: the base coefficients plus the adopted terms' fitted parameters. */
interface CurveSpec {
  keys: string[];
  beta: number[];
  ctx: { cats: string[] };
  predict: (p: SnapshotProtocol) => number;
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
  odds_pooled_brier: number;
  odds_nested_brier: number;
  odds_nested_auc: number;
  odds_cat_map_count: number;
  odds_calibration: string;
  odds_auc_folds: number[];
  odds_brier_folds: number[];
  odds_base_rate: number;
  odds_cal_mean: number;
  /** Which arm won the pooled held-out read: 'blend' or 'logistic'. */
  odds_selector: string;
  /** Each arm's pooled raw out-of-fold AUC, for the record. */
  odds_logistic_auc: number;
  odds_blend_auc: number;
  /** Each arm's Brier under its own global Platt map, for the record. */
  odds_logistic_brier: number;
  odds_blend_brier: number;
  /** The terms forward selection kept, flattened across folds, newest first. */
  odds_kept_terms: string[];
  /** The size curve's median out-of-fold miss (walk-forward, capped log10), as a multiple. */
  curve_oof_miss_x: number;
  /** The size curve's leave-one-out median miss, as a multiple. */
  curve_loo_miss_x: number;
  /** The curve terms both tests kept; empty means the base curve stands alone. */
  curve_kept_terms: string[];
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
  /** The launch-odds fit's held-out reads: the shipped arm's plus both arms' raw pooled AUC. */
  odds_cv: {
    selector: string;
    calibration: string;
    pooled_brier: number;
    nested_brier: number;
    nested_auc: number;
    cat_map_count: number;
    logistic_auc: number;
    blend_auc: number;
    logistic_brier: number;
    blend_brier: number;
    kept_terms: string[][];
  };
  /** The size curve's term-by-term validation: LOO and walk-forward misses, keeps and rejects. */
  curve_validation: CurveValidation;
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

// ---------------------------------------------------------------- curve validation
//
// The odds half is held out and the curve was not, so the curve gets the same honesty: every
// candidate extension is tested with a leave-one-out median miss AND a walk-forward median miss
// over the live-token protocols, and ships only when it improves both by curve_keep_eps.

/** One candidate curve term: its name, its design columns, and its parameter count. */
interface CurveTerm {
  name: string;
  cols: (p: SnapshotProtocol, ctx: { cats: string[] }) => number[];
  params: number;
}

/** Categories with at least `minSupport` members in a fit pool, sorted: the offset term's levels. */
function curveCategories(pool: SnapshotProtocol[], minSupport: number): string[] {
  const counts = new Map<string, number>();
  for (const p of pool) {
    const c = p.category ?? 'Other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n >= minSupport).map(([c]) => c).sort();
}

/** FNV-1a over the slug, to 0..1: the placebo term, a per-protocol number that means nothing. */
function hash01(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

/** A protocol's age in days from its listed_at, or null when the snapshot does not date it. */
function ageFromListed(p: SnapshotProtocol): number | null {
  if (p.listed_at === null) return null;
  const b = Date.parse(`${p.listed_at}T00:00:00Z`);
  return Number.isFinite(b) ? Math.max(0, Math.floor((NOW_MS - b) / DAY_MS)) : null;
}

/** The validation's reference date: set once per build from the snapshot's as_of. */
let NOW_MS = 0;

/** The candidate terms in test order: category offset, age, 7d growth, chain count, placebo. */
function curveTerms(): CurveTerm[] {
  return [
    {
      name: 'category_offset',
      params: -1, // one per level, filled from the fit pool
      cols: (p, ctx) => ctx.cats.map((c) => ((p.category ?? 'Other') === c ? 1 : 0)),
    },
    {
      name: 'age',
      params: 2,
      cols: (p) => {
        const a = ageFromListed(p);
        return [a === null ? 0 : Math.log1p(a) / 10, a === null ? 1 : 0];
      },
    },
    {
      name: 'growth_7d',
      params: 1,
      cols: (p) => [p.change_7d === null ? 0 : Math.max(-50, Math.min(100, p.change_7d)) / 100],
    },
    {
      name: 'chain_count',
      params: 1,
      cols: (p) => [Math.log1p(Math.min(p.chains.length, 30)) / Math.log(31)],
    },
    {
      name: 'placebo_slug',
      params: 1,
      cols: (p) => [hash01(p.slug)],
    },
  ];
}

/** Huber IRLS on a design matrix (intercept prepended here): the base fit's robust core, generalized. */
function huberFitMatrix(xs: number[][], ys: number[], delta: number): number[] | null {
  const n = xs.length;
  const d = xs[0]!.length + 1;
  const X = xs.map((r) => [1, ...r]);
  const solveW = (w: number[]): number[] | null => {
    const H: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < d; j++) {
        g[j]! += w[i]! * X[i]![j]! * ys[i]!;
        for (let k = j; k < d; k++) H[j]![k]! += w[i]! * X[i]![j]! * X[i]![k]!;
      }
    }
    for (let j = 0; j < d; j++) for (let k = 0; k < j; k++) H[j]![k] = H[k]![j]!;
    return solveLinear(H, g);
  };
  let beta = solveW(new Array<number>(n).fill(1));
  if (beta === null) return null;
  for (let iter = 0; iter < 50; iter++) {
    const residuals = ys.map((y, i) => {
      let z = 0;
      for (let j = 0; j < d; j++) z += beta![j]! * X[i]![j]!;
      return y - z;
    });
    const scale = Math.max(1e-9, 1.4826 * medianAbsDeviation(residuals));
    const w = residuals.map((r) => huberWeight(r / scale, delta));
    const next = solveW(w);
    if (next === null) break;
    const moved = Math.max(...next.map((v, j) => Math.abs(v - beta![j]!)));
    beta = next;
    if (moved < 1e-10) break;
  }
  return beta;
}

/** Fit the curve stack (base log-tvl plus `keys`' columns) on a pool; null when it cannot identify. */
function fitCurveStack(pool: SnapshotProtocol[], keys: string[], termMap: Map<string, CurveTerm>, model: ModelConstants): CurveSpec | null {
  const pts = pool.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  if (pts.length < 10) return null;
  const ratios = pts.map((p) => ln(p.mcap_usd! / p.tvl_usd));
  const wLo = percentile(ratios, model.winsor_pct);
  const wHi = percentile(ratios, 100 - model.winsor_pct);
  const ctx = { cats: curveCategories(pts, model.curve_cat_min_support) };
  const cols = keys.map((k) => termMap.get(k)!);
  const xs = pts.map((p) => {
    const x = [ln(p.tvl_usd)];
    for (const t of cols) x.push(...t.cols(p, ctx));
    return x;
  });
  const ys = pts.map((p) => Math.min(wHi, Math.max(wLo, ln(p.mcap_usd! / p.tvl_usd))));
  const beta = huberFitMatrix(xs, ys, model.huber_delta);
  if (beta === null) return null;
  return { keys, beta, ctx, predict: (p) => stackPredict(beta, p, cols, ctx) };
}

/** The stack's fitted log(mcap/tvl) for one protocol: base line plus the adopted terms' columns. */
function stackPredict(beta: number[], p: SnapshotProtocol, cols: CurveTerm[], ctx: { cats: string[] }): number {
  let z = beta[0]! + beta[1]! * ln(p.tvl_usd);
  let at = 2;
  for (const t of cols) {
    for (const v of t.cols(p, ctx)) z += beta[at]! * v;
    at += t.params < 0 ? ctx.cats.length : t.params;
  }
  return z;
}

/** Walk-forward cuts: refit on the oldest share, test on everything newer. */
const CURVE_WF_CUTS = [0.5, 0.65, 0.8];

/** One leave-one-out miss of the curve: capped |predicted - actual| in log10 mcap. */
function missX(spec: CurveSpec, p: SnapshotProtocol, cap: number): number {
  const pred = (spec.predict(p) + Math.log(p.tvl_usd)) / Math.LN10;
  const actual = Math.log10(p.mcap_usd!);
  return Math.min(cap, Math.abs(pred - actual));
}

/** The median capped miss over a protocol pool. */
function medianMiss(spec: CurveSpec, pool: SnapshotProtocol[], cap: number): number {
  if (pool.length === 0) return cap;
  const misses = pool.map((p) => missX(spec, p, cap));
  return percentile(misses, 50);
}

/** The walk-forward miss: refit on the oldest 50/65/80%, predict every newer protocol, median. */
function walkForwardMiss(pool: SnapshotProtocol[], keys: string[], termMap: Map<string, CurveTerm>, model: ModelConstants): number | null {
  const dated = pool.filter((p) => p.listed_at !== null).sort(
    (a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1),
  );
  if (dated.length < 20) return null;
  const meds: number[] = [];
  for (const cut of CURVE_WF_CUTS) {
    const nTrain = Math.max(10, Math.floor(cut * dated.length));
    const test = dated.slice(nTrain);
    if (test.length === 0) continue;
    const spec = fitCurveStack(dated.slice(0, nTrain), keys, termMap, model);
    if (spec === null) continue;
    meds.push(medianMiss(spec, test, model.curve_log10_cap));
  }
  return meds.length > 0 ? percentile(meds, 50) : null;
}

/** A naive baseline predictor: log10 mcap from log10 TVL alone (no curve), or from nothing at all. */
interface BaselineSpec {
  predict: (p: SnapshotProtocol) => number; // log10 mcap
}

/** A baseline's capped miss in decades, scored by the same missX arithmetic the curve is held to. */
function baselineMissX(b: BaselineSpec, p: SnapshotProtocol, cap: number): number {
  const actual = Math.log10(p.mcap_usd!);
  return Math.min(cap, Math.abs(b.predict(p) - actual));
}

/**
 * The same walk-forward protocol as the curve's own test, scored by a predictor that learns nothing
 * about mcap/tvl structure: `fit` sees the fit pool only, `predict` then answers every newer
 * protocol. The median of the cut medians comes back, exactly as walkForwardMiss computes it.
 */
function walkForwardBaseline(
  pool: SnapshotProtocol[],
  fit: (train: SnapshotProtocol[]) => BaselineSpec | null,
  cap: number,
): { miss: number | null; folds: number } {
  const dated = pool.filter((p) => p.listed_at !== null).sort(
    (a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1),
  );
  if (dated.length < 20) return { miss: null, folds: 0 };
  const meds: number[] = [];
  for (const cut of CURVE_WF_CUTS) {
    const nTrain = Math.max(10, Math.floor(cut * dated.length));
    const test = dated.slice(nTrain);
    if (test.length === 0) continue;
    const spec = fit(dated.slice(0, nTrain));
    if (spec === null) continue;
    meds.push(percentile(test.map((p) => baselineMissX(spec, p, cap)), 50));
  }
  return { miss: meds.length > 0 ? percentile(meds, 50) : null, folds: meds.length };
}

/** The two honest anchors: rank/price by TVL alone, and a single median implied-mcap constant. */
function curveBaselines(pool: SnapshotProtocol[], model: ModelConstants): CurveBaseline[] {
  const cap = model.curve_log10_cap;
  // (a) TVL-only naive: log10 mcap = slope x log10 TVL, the slope from the fit pool's median ratio.
  const tvlOnly = walkForwardBaseline(
    pool,
    (train) => {
      const pts = train.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
      if (pts.length === 0) return null;
      const slopes = pts.map((p) => Math.log10(p.mcap_usd!) / Math.log10(p.tvl_usd)).sort((x, y) => x - y);
      const slope = slopes[Math.floor(slopes.length / 2)]!;
      return { predict: (p) => slope * Math.log10(p.tvl_usd) };
    },
    cap,
  );
  // (b) median-implied-mcap constant: one number, the fit pool's median mcap, for every protocol.
  const medianConst = walkForwardBaseline(
    pool,
    (train) => {
      const mcaps = train.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).map((p) => Math.log10(p.mcap_usd!)).sort((x, y) => x - y);
      if (mcaps.length === 0) return null;
      const c = mcaps[Math.floor(mcaps.length / 2)]!;
      return { predict: (p) => c };
    },
    cap,
  );
  const named: [string, { miss: number | null; folds: number }][] = [
    ['tvl_only_naive', tvlOnly],
    ['median_implied_mcap', medianConst],
  ];
  return named.map(([name, r]) => ({ name, miss_x: round2(10 ** (r.miss ?? cap)), miss_log: r.miss, folds: r.folds }));
}

/** The leave-one-out miss: refit without one protocol, predict it, median over all of them. */
function looMiss(live: SnapshotProtocol[], keys: string[], termMap: Map<string, CurveTerm>, model: ModelConstants): number | null {
  if (live.length < 11) return null;
  const misses: number[] = [];
  for (let i = 0; i < live.length; i++) {
    const rest = live.filter((_, j) => j !== i);
    const spec = fitCurveStack(rest, keys, termMap, model);
    if (spec === null) continue;
    misses.push(missX(spec, live[i]!, model.curve_log10_cap));
  }
  return misses.length > 0 ? percentile(misses, 50) : null;
}

/**
 * The curve's term-by-term validation over the live-token protocols. Each term is added to the
 * running stack and refit for every test; it ships only when the median miss improves by
 * curve_keep_eps on BOTH the leave-one-out and the walk-forward test. The shipped base curve is
 * never touched here: this table is the evidence, and `adopted` says what (if anything) it earned.
 */
function validateCurve(protocols: SnapshotProtocol[], model: ModelConstants): CurveValidation {
  const live = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const termMap = new Map(curveTerms().map((t) => [t.name, t]));
  const cap = model.curve_log10_cap;

  const baseLoo = looMiss(live, [], termMap, model);
  const baseWf = walkForwardMiss(live, [], termMap, model);
  const terms: CurveTermRow[] = [];
  const adopted: string[] = [];
  let keys: string[] = [];
  let curLoo = baseLoo;
  let curWf = baseWf;
  for (const t of termMap.values()) {
    const withKeys = keys.concat([t.name]);
    const loo = looMiss(live, withKeys, termMap, model);
    const wf = walkForwardMiss(live, withKeys, termMap, model);
    const dLoo = curLoo - loo;
    const dWf = curWf - wf;
    const params = t.params < 0 ? curveCategories(live, model.curve_cat_min_support).length : t.params;
    const keep = dLoo >= model.curve_keep_eps && dWf >= model.curve_keep_eps;
    let note: string;
    if (keep) note = `kept: better on both tests (LOO ${dLoo.toFixed(3)}, walk-forward ${dWf.toFixed(3)} decades)`;
    else if (dLoo >= model.curve_keep_eps) note = 'rejected: walk-forward does not improve';
    else if (dWf >= model.curve_keep_eps) note = 'rejected: leave-one-out does not improve';
    else note = 'rejected: neither test improves';
    terms.push({
      term: t.name,
      added_params: params,
      loo_miss_x: round2(10 ** (curLoo ?? cap)),
      loo_with_x: round2(10 ** (loo ?? cap)),
      d_loo: round4(dLoo),
      walkforward_miss_x: round2(10 ** (curWf ?? cap)),
      walkforward_with_x: round2(10 ** (wf ?? cap)),
      d_walkforward: round4(dWf),
      kept: keep,
      note,
    });
    if (keep) {
      keys = withKeys;
      curLoo = loo;
      curWf = wf;
      adopted.push(t.name);
    }
  }
  const baselines = curveBaselines(live, model);
  const byName = new Map(baselines.map((b) => [b.name, b.miss_x]));
  const byNameLog = new Map(baselines.map((b) => [b.name, b.miss_log]));
  return {
    protocol_count: live.length,
    log10_cap: cap,
    keep_eps: model.curve_keep_eps,
    terms,
    adopted,
    median_oof_miss_x: round2(10 ** (curWf ?? cap)),
    baselines,
    baseline_miss_tvl_x: byName.get('tvl_only_naive')!,
    baseline_miss_median_x: byName.get('median_implied_mcap')!,
    // Uplift over the best naive anchor, from the raw (unrounded) capped log10 misses.
    baseline_uplift_x:
      byNameLog.get('tvl_only_naive') !== null && byNameLog.get('tvl_only_naive') !== undefined && curWf !== null
        ? round2(10 ** (byNameLog.get('tvl_only_naive')! - curWf))
        : 0,
  };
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

/** Young for a crypto protocol: under 18 months. Feeds the young-and-fast momentum flag. */
const ODDS_YOUNG_DAYS = 548;
/** The age-decay shape's scale, in days, for the 1/(1+age/scale) term. */
const ODDS_AGE_SCALE = 545;
/** First chains that name a non-EVM ecosystem: Solana, Bitcoin and kin. */
const ODDS_NON_EVM = /^(solana|bitcoin|bitcoin-cash|bitcoin-cash-sv|dogecoin|litecoin|cardano|stellar|xrp|ripple|tron|ton|near|aptos|sui|algorand|cosmos|osmosis|tezos|vechain|flow|icp|internet-computer|hedera|hbar|kadena|stacks|waves|neo|elf|zilliqa|elrond|multiversx|iota|dash|decred|kava|thorchain|dydx(?:-chain)?|injective|oasis|emerald|sapphire|lisk|stratis|bittensor|casper|klaytn|eos|telos|wax|ziliqa)/i;

/** The 50 features in their fixed order: 26 numeric/flags, 16 category one-hots, 8 chain flags. */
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
    'log10_tvl_sq',
    'change_resid_cat',
    'change_resid_abs',
    'change_above_cat',
    'age_x_abschange',
    'young_fast',
    'logtvl_x_age',
    'chain_x_logage',
    'age_decay',
    'age_young',
    'logsq_x_age',
    'resid_x_age',
    'chain_none_major',
    'non_evm',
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

/**
 * The category's median 7-day change, the same distribution-constant logic as the log-TVL median:
 * a protocol's momentum is read against its own category's typical week, not the whole index.
 * Categories with no recorded change read 0.
 */
function categoryMedianChange(protocols: SnapshotProtocol[]): Map<string, number> {
  const buckets = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.change_7d === null || !Number.isFinite(p.change_7d)) continue;
    const c = p.category ?? 'Other';
    const xs = buckets.get(c);
    if (xs === undefined) buckets.set(c, [p.change_7d]);
    else xs.push(p.change_7d);
  }
  const medians = new Map<string, number>();
  for (const [c, xs] of buckets) medians.set(c, percentile(xs, 50));
  return medians;
}

/** One protocol's feature values, in oddsFeatureNames order. */
function oddsFeatures(
  p: SnapshotProtocol,
  asOf: string,
  categories: string[],
  catMedian: Map<string, number>,
  catChange: Map<string, number>,
): number[] {
  const age = ageDays(asOf, p.listed_at);
  const a = age ?? 730;
  const ageMiss = age === null ? 1 : 0;
  const change = finite(p.change_7d, 0);
  const l10 = Math.log10(Math.max(p.tvl_usd, 1));
  const cat = p.category ?? 'Other';
  const medT = catMedian.get(cat) ?? 0;
  const residT = l10 - medT;
  const medC = catChange.get(cat) ?? 0;
  const residC = change - medC;
  const absCh = Math.min(100, Math.abs(change));
  const chainCount = Math.min(p.chains.length, 8);
  const majorCount = p.chains.filter((c) => MAJOR_CHAINS.includes(c)).length;
  return [
    l10 / 10,
    residT / 10,
    Math.max(-50, Math.min(100, change)) / 100,
    a / 5000,
    ageMiss,
    chainCount / 8,
    majorCount / 8,
    p.chains.length === 1 && p.chains[0] === 'Ethereum' ? 1 : 0,
    NAME_VERSIONED.test(p.name) ? 1 : 0,
    NAME_WRAPPER.test(p.name) ? 1 : 0,
    NAME_BRACKET.test(p.name) ? 1 : 0,
    /\d/.test(p.name) ? 1 : 0,
    (l10 * l10 - 100) / 100,
    residC / 100,
    Math.abs(residC) / 100,
    residC > 0 ? 1 : 0,
    (a / 1000) * (absCh / 100),
    a < ODDS_YOUNG_DAYS && change > medC ? 1 : 0,
    (l10 * (a / 1000) - 36.5) / 50,
    (chainCount * Math.log10(Math.max(a, 1)) - 150) / 100,
    1 / (1 + a / ODDS_AGE_SCALE) - 0.5,
    a < ODDS_YOUNG_DAYS ? 1 : 0,
    (l10 * l10 * (a / 1000) - 365) / 500,
    (residT * (a / 1000)) / 10,
    p.chains.length >= 1 && majorCount === 0 ? 1 : 0,
    ODDS_NON_EVM.test(p.chains[0] ?? '') ? 1 : 0,
    ...categories.map((c) => (cat === c ? 1 : 0)),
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

/** Feature means and standard deviations over given columns, so every weight lives in comparable units. */
function fitColumns(rows: number[][], cols: number[]): { mu: number[]; sd: number[]; degen: boolean[] } {
  const mu = cols.map((j) => rows.reduce((s, r) => s + r[j]!, 0) / rows.length);
  const sd = cols.map((j, k) => {
    const v = rows.reduce((s, r) => s + (r[j]! - mu[k]!) ** 2, 0) / rows.length;
    return Math.sqrt(v);
  });
  const degen = sd.map((s) => !(s > 1e-12));
  return { mu, sd, degen };
}

/** One column-standardized value; degenerate columns (constant on the fit pool) read 0. */
function colStd(v: number, mu: number, sd: number, degen: boolean): number {
  return degen ? 0 : (v - mu) / sd;
}

/** Gaussian elimination with partial pivoting: solves H·delta = g, or null when singular. */
function solveLinear(H: number[][], g: number[]): number[] | null {
  const m = g.length;
  const A = H.map((r) => r.slice());
  const b = g.slice();
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    if (Math.abs(A[piv]![col]!) < 1e-12) return null;
    if (piv !== col) {
      const t = A[piv]!;
      A[piv] = A[col]!;
      A[col] = t;
      const tb = b[piv]!;
      b[piv] = b[col]!;
      b[col] = tb;
    }
    for (let r = col + 1; r < m; r++) {
      const f = A[r]![col]! / A[col]![col]!;
      for (let cc = col; cc < m; cc++) A[r]![cc]! -= f * A[col]![cc]!;
      b[r]! -= f * b[col]!;
    }
  }
  const x = new Array<number>(m).fill(0);
  for (let r = m - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let cc = r + 1; cc < m; cc++) s -= A[r]![cc]! * x[cc]!;
    x[r] = s / A[r]![r]!;
  }
  return x;
}

/**
 * L2-regularized logistic regression by Newton-IRLS on the objective the gradient-descent fit
 * approximated (mean log-loss + lambda/2 ||w||^2, no intercept - the Platt bias term plays that
 * role), converged instead of merely stepped. Damped Hessian, deterministic elimination; the
 * iteration cap and 1e-10 step floor make it terminate. Deterministic: same input, same weights.
 */
function fitLogistic(X: number[][], y: number[], lambda: number): number[] {
  const n = X.length;
  const d = X[0]!.length;
  const w = new Array<number>(d).fill(0);
  const g = new Array<number>(d).fill(0);
  const H: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let it = 0; it < 60; it++) {
    g.fill(0);
    for (let i = 0; i < d; i++) H[i]!.fill(0);
    for (let i = 0; i < n; i++) {
      let z = 0;
      const xi = X[i]!;
      for (let j = 0; j < d; j++) z += w[j]! * xi[j]!;
      let p = 1 / (1 + Math.exp(-z));
      p = Math.min(1 - 1e-9, Math.max(1e-9, p));
      const wc = p * (1 - p);
      const e = p - y[i]!;
      for (let j = 0; j < d; j++) {
        g[j]! += e * xi[j]!;
        const wj = wc * xi[j]!;
        for (let k = j; k < d; k++) H[j]![k]! += wj * xi[k]!;
      }
    }
    for (let j = 0; j < d; j++) {
      g[j] = g[j]! / n + lambda * w[j]!;
      for (let k = 0; k < j; k++) H[j]![k] = H[k]![j]!;
      for (let k = 0; k < d; k++) H[j]![k] /= n;
      H[j]![j]! += lambda + 1e-9;
    }
    const delta = solveLinear(H, g);
    if (delta === null) break;
    let moved = 0;
    for (let j = 0; j < d; j++) {
      w[j]! -= delta[j]!;
      moved = Math.max(moved, Math.abs(delta[j]!));
    }
    if (moved < 1e-10) break;
  }
  return w;
}

/** A fitted column subset: the columns, their standardization, and the logistic weights. */
interface LogisticFit {
  cols: number[];
  mu: number[];
  sd: number[];
  degen: boolean[];
  w: number[];
}

/** Fit the L2 logistic over one column subset of `rows`, standardized on the fit pool itself. */
function fitLogisticCols(rows: number[][], y: number[], cols: number[], lambda: number): LogisticFit {
  const { mu, sd, degen } = fitColumns(rows, cols);
  const X = rows.map((r) => cols.map((j, k) => colStd(r[j]!, mu[k]!, sd[k]!, degen[k]!)));
  const w = fitLogistic(X, y, lambda);
  return { cols, mu, sd, degen, w };
}

/** The logistic's raw score for one feature row under a fitted column subset. */
function logisticScore(fit: LogisticFit, x: number[]): number {
  let z = 0;
  for (let k = 0; k < fit.cols.length; k++) z += fit.w[k]! * colStd(x[fit.cols[k]!], fit.mu[k]!, fit.sd[k]!, fit.degen[k]!);
  return z;
}

/**
 * The inner split a fold's selection validates on: the fold's own categories dealt round-robin into
 * five groups by size (ties alphabetical, the same deal the outer folds use), the two largest groups
 * held out. The selection then sees held-out categories, the same task shape the outer CV poses.
 */
function innerCategorySplit(protocols: SnapshotProtocol[], train: number[]): { inTr: number[]; inVal: number[] } {
  const counts = new Map<string, number>();
  for (const i of train) {
    const c = protocols[i]!.category ?? 'Other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const cats = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([c]) => c);
  const grp = new Map<string, number>();
  cats.forEach((c, i) => grp.set(c, i % 5));
  const inTr: number[] = [];
  const inVal: number[] = [];
  for (const i of train) (grp.get(protocols[i]!.category ?? 'Other')! < 2 ? inVal : inTr).push(i);
  return { inTr, inVal };
}

/** The always-kept base columns: the 12 radar-4 numeric/flags plus the 16 category one-hots. */
const ODDS_BASE_COLS = [...Array(12).keys()].concat([...Array(16).keys()].map((k) => k + 26));
/** The candidate columns forward selection may add: the 14 radar-5 numeric/flags. */
const ODDS_SELECT_COLS = [...Array(14).keys()].map((k) => k + 12);
/** The GBM's columns: all 26 numeric/flags (one-hots are left to the logistic arm). */
const ODDS_GBM_COLS = [...Array(26).keys()];

/**
 * Forward stepwise selection of the 14 radar-5 terms, run inside a CV fold on its inner split: keep
 * a term only while it lifts the inner held-out AUC by odds_select_eps or more. Ties among candidates
 * within 1e-9 of the best fall to a seeded mulberry32 draw - deterministic across runs.
 */
function selectOddsTerms(
  protocols: SnapshotProtocol[],
  asOf: string,
  categories: string[],
  feats: number[][],
  labels: number[],
  train: number[],
  eps: number,
): { subset: number[]; kept: string[] } {
  const names = oddsFeatureNames(categories);
  const { inTr, inVal } = innerCategorySplit(protocols, train);
  const rowsTr = inTr.map((i) => feats[i]!);
  const yTr = inTr.map((i) => labels[i]!);
  const yv = inVal.map((i) => labels[i]!);
  const rowsVal = inVal.map((i) => feats[i]!);
  const evalSubset = (subset: number[]): number => {
    const fit = fitLogisticCols(rowsTr, yTr, ODDS_BASE_COLS.concat(subset), MODEL.odds_lambda);
    return aucOf(inVal.map((_, k) => logisticScore(fit, rowsVal[k]!)), yv);
  };
  let subset: number[] = [];
  let cur = evalSubset(subset);
  const kept: string[] = [];
  let step = 0;
  while (subset.length < ODDS_SELECT_COLS.length) {
    const scored = ODDS_SELECT_COLS.filter((j) => !subset.includes(j)).map((j) => ({ j, auc: evalSubset(subset.concat([j])) }));
    scored.sort((a, b) => b.auc - a.auc || a.j - b.j);
    const best = scored[0]!;
    if (!(best.auc - cur >= eps)) break;
    const tied = scored.filter((c) => c.auc >= best.auc - 1e-9);
    let pick = tied[0]!.j;
    if (tied.length > 1) {
      const rng = mulberry32(0x51a2 ^ (step * 2654435761) ^ subset.length);
      pick = tied[Math.floor(rng() * tied.length)]!.j;
    }
    subset = subset.concat([pick]);
    cur = best.auc;
    kept.push(names[pick]!);
    step++;
  }
  return { subset, kept };
}

/** One depth-1 tree: split a binned column at a bin edge, a leaf value each side. */
interface GbmStump {
  f: number;
  bin: number;
  vL: number;
  vR: number;
}

/**
 * Quantile bin edges per column: the 5..95th percentiles of the fit pool's raw values, so bin k
 * holds the values between edge k-1 and edge k. Deterministic; edges ship in the spec so the page
 * bins identically.
 */
function gbmBinEdges(rows: number[][], cols: number[]): number[][] {
  const qs = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
  return cols.map((j) => {
    const sorted = rows.map((r) => r[j]!).sort((a, b) => a - b);
    return qs.map((q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!);
  });
}

/** A raw value's bin under one column's edges: values equal to an edge fall below it. */
function gbmBinOf(v: number, edges: number[]): number {
  let b = 0;
  while (b < edges.length && v > edges[b]!) b++;
  return b;
}

/**
 * Gradient-boosted depth-1 stumps on the binned columns: log-odds boosting with Newton leaf values,
 * a fixed learning rate and an L2 leaf ridge, up to maxStumps rounds. Split ties within 1e-9 of the
 * best gain fall to a seeded mulberry32 draw - deterministic across runs.
 */
function fitGbmStumps(Xcols: number[][], y: number[], nBins: number, maxStumps: number, lr: number, ridge: number): GbmStump[] {
  const n = y.length;
  const F = new Array<number>(n).fill(0);
  const stumps: GbmStump[] = [];
  const nb = nBins + 1;
  for (let s = 0; s < maxStumps; s++) {
    const p = F.map((z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))));
    const grad = p.map((pi, i) => pi - y[i]!);
    const hess = p.map((pi) => Math.max(1e-6, pi * (1 - pi)));
    const gsum: number[][] = Array.from({ length: Xcols.length }, () => new Array<number>(nb).fill(0));
    const hsum: number[][] = Array.from({ length: Xcols.length }, () => new Array<number>(nb).fill(0));
    for (let f = 0; f < Xcols.length; f++) {
      const col = Xcols[f]!;
      const gs = gsum[f]!;
      const hs = hsum[f]!;
      for (let i = 0; i < n; i++) {
        gs[col[i]!]! += grad[i]!;
        hs[col[i]!]! += hess[i]!;
      }
    }
    const baseG = grad.reduce((a, v) => a + v, 0);
    const baseH = hess.reduce((a, v) => a + v, 0);
    let bestGain = 1e-10;
    let bestF = -1;
    let bestBin = -1;
    const ties: { f: number; b: number; gain: number }[] = [];
    for (let f = 0; f < Xcols.length; f++) {
      const gs = gsum[f]!;
      const hs = hsum[f]!;
      let gl = 0;
      let hl = 0;
      for (let b = 0; b < nBins; b++) {
        gl += gs[b]!;
        hl += hs[b]!;
        const gr = baseG - gl;
        const hr = baseH - hl;
        const gain = (gl * gl) / (hl + ridge) + (gr * gr) / (hr + ridge) - (baseG * baseG) / (baseH + ridge);
        if (gain > 1e-10) ties.push({ f, b, gain });
        if (gain > bestGain + 1e-12) {
          bestGain = gain;
          bestF = f;
          bestBin = b;
        }
      }
    }
    if (bestF < 0) break;
    const tied = ties.filter((t) => t.gain >= bestGain - 1e-9);
    if (tied.length > 1) {
      const rng = mulberry32(0x5eed ^ (s * 2654435761));
      const pick = tied[Math.floor(rng() * tied.length)]!;
      bestF = pick.f;
      bestBin = pick.b;
    }
    const gs = gsum[bestF]!;
    const hs = hsum[bestF]!;
    let gl = 0;
    let hl = 0;
    for (let bb = 0; bb <= bestBin; bb++) {
      gl += gs[bb]!;
      hl += hs[bb]!;
    }
    const gr = baseG - gl;
    const hr = baseH - hl;
    const stump: GbmStump = { f: bestF, bin: bestBin, vL: (lr * -gl) / (hl + ridge), vR: (lr * -gr) / (hr + ridge) };
    stumps.push(stump);
    for (let i = 0; i < n; i++) F[i]! += Xcols[bestF]![i]! <= bestBin ? stump.vL : stump.vR;
  }
  return stumps;
}

/** The GBM's raw score for one row's per-column bins. */
function gbmScore(stumps: GbmStump[], bins: number[]): number {
  let z = 0;
  for (const st of stumps) z += bins[st.f]! <= st.bin ? st.vL : st.vR;
  return z;
}

/** One fold's GBM arm: the bin edges (fit on the fold's train pool) and the stumps. */
interface GbmFit {
  edges: number[][];
  stumps: GbmStump[];
}

/** Fit the GBM arm on a fold's train pool: quantile edges then stumps on the binned columns. */
function fitGbm(rows: number[][], labels: number[], model: ModelConstants): GbmFit {
  const edges = gbmBinEdges(rows, ODDS_GBM_COLS);
  const Xcols = ODDS_GBM_COLS.map((j, k) => rows.map((r) => gbmBinOf(r[j]!, edges[k]!)));
  const stumps = fitGbmStumps(Xcols, labels, model.odds_gbm_bins, model.odds_gbm_stumps, model.odds_gbm_lr, model.odds_gbm_ridge);
  return { edges, stumps };
}

/** The GBM arm's raw score for one feature row under a fitted edges/stumps pair. */
function gbmScoreRow(g: GbmFit, x: number[]): number {
  return gbmScore(g.stumps, ODDS_GBM_COLS.map((j, k) => gbmBinOf(x[j]!, g.edges[k]!)));
}

/**
 * The blend weight: a two-parameter logistic (no intercept) on the two arms' train-standardized
 * scores, fit by Newton-IRLS with a small ridge for stability. Deterministic; the fitted weights are
 * normalized so the blend is a weighted average of the standardized arm scores.
 */
function fitBlendWeights(Z: number[][], y: number[], ridge: number): { wL: number; wG: number } {
  let wL = 0.6;
  let wG = 0.4;
  const n = Z.length;
  for (let it = 0; it < 60; it++) {
    const g = [0, 0];
    const H = [
      [0, 0],
      [0, 0],
    ];
    for (let i = 0; i < n; i++) {
      const z = Math.max(-30, Math.min(30, wL * Z[i]![0]! + wG * Z[i]![1]!));
      const p = 1 / (1 + Math.exp(-z));
      const r = p - y[i]!;
      const wgt = Math.max(p * (1 - p), 1e-9);
      g[0]! += r * Z[i]![0]!;
      g[1]! += r * Z[i]![1]!;
      H[0]![0]! += wgt * Z[i]![0]! * Z[i]![0]!;
      H[0]![1]! += wgt * Z[i]![0]! * Z[i]![1]!;
      H[1]![0]! += wgt * Z[i]![0]! * Z[i]![1]!;
      H[1]![1]! += wgt * Z[i]![1]! * Z[i]![1]!;
    }
    for (let a = 0; a < 2; a++) {
      g[a] = g[a]! / n;
      for (let b = 0; b < 2; b++) H[a]![b]! /= n;
    }
    H[0]![0]! += ridge + 1e-9;
    H[1]![1]! += ridge + 1e-9;
    const det = H[0]![0]! * H[1]![1]! - H[0]![1]! * H[1]![0]!;
    if (!(Math.abs(det) > 1e-18)) break;
    const dL = (H[1]![1]! * g[0]! - H[0]![1]! * g[1]!) / det;
    const dG = (H[0]![0]! * g[1]! - H[1]![0]! * g[0]!) / det;
    wL -= dL;
    wG -= dG;
    if (Math.max(Math.abs(dL), Math.abs(dG)) < 1e-10) break;
  }
  return { wL, wG };
}

/** A pool's standard deviation, or 1 when it carries no spread: the blend never divides by zero. */
function sdOrOne(xs: number[], mu: number): number {
  const v = xs.reduce((s, x) => s + (x - mu) ** 2, 0) / xs.length;
  return Math.sqrt(v) > 1e-12 ? Math.sqrt(v) : 1;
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

/**
 * Per-category Platt calibration (radar-6). Production maps: one (a,b) per category fit on that
 * category's completed out-of-fold scores - the same OOF-pool convention the pooled map uses;
 * categories under the support floor share the pooled map. Nested read (the honest CV number):
 * inside each qualifying category its own OOF rows are dealt into five parts with a seeded
 * mulberry32 shuffle and each part is calibrated by a map fit on the other four, so no row
 * calibrates itself. Deterministic: same input, same maps, same nested read.
 */
const CAT_PLATT_MIN_ROWS = 30;
const CAT_PLATT_MIN_CLASS = 5;

function perCategoryPlatt(
  oof: number[],
  labels: number[],
  protocols: SnapshotProtocol[],
): { maps: Map<string, { a: number; b: number }>; pooled: { a: number; b: number }; nested: number[]; mapCount: number } {
  const pooled = fitPlatt(oof, labels);
  const maps = new Map<string, { a: number; b: number }>();
  const nested = new Array<number>(protocols.length).fill(0.5);
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < protocols.length; i++) {
    const c = protocols[i]!.category ?? 'Other';
    const b = buckets.get(c);
    if (b === undefined) buckets.set(c, [i]);
    else b.push(i);
  }
  for (const [c, idx] of buckets) {
    const pos = idx.reduce((s, i) => s + labels[i]!, 0);
    const neg = idx.length - pos;
    if (idx.length >= CAT_PLATT_MIN_ROWS && pos >= CAT_PLATT_MIN_CLASS && neg >= CAT_PLATT_MIN_CLASS) {
      maps.set(c, fitPlatt(idx.map((i) => oof[i]!), idx.map((i) => labels[i]!)));
      const rng = mulberry32(0xca17a ^ idx.length);
      const order = idx.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = order[i]!;
        order[i] = order[j]!;
        order[j] = t;
      }
      const part = Math.max(1, Math.ceil(order.length / 5));
      for (let s = 0; s < 5; s++) {
        const lo = s * part;
        const hi = Math.min(order.length, (s + 1) * part);
        const te = order.slice(lo, hi);
        const tr = order.filter((_, k) => k < lo || k >= hi);
        if (te.length === 0 || tr.length === 0) continue;
        const ab = fitPlatt(tr.map((i) => oof[i]!), tr.map((i) => labels[i]!));
        for (const i of te) nested[i] = plattApply(ab.a, ab.b, oof[i]!);
      }
    } else {
      for (const i of idx) nested[i] = plattApply(pooled.a, pooled.b, oof[i]!);
    }
  }
  return { maps, pooled, nested, mapCount: maps.size };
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
 * Group 5-fold CV by category over the whole snapshot. Each fold runs the full radar-5 pipeline on
 * its train pool: forward selection of the 14 radar-5 terms on an inner category split, the L2
 * logistic arm on base + kept terms, the gradient-boosted stumps arm, and the blend weight fit on
 * the two arms' train-standardized scores. Both arms fill their out-of-fold pools; the shipped
 * pipeline's read is the raw pooled AUC plus the single global-Platt Brier, and the nested per-fold
 * Platt maps (each fit on the completed out-of-fold pool, so no fold calibrates itself) stay
 * reported for continuity.
 */
function crossValidateOdds(
  protocols: SnapshotProtocol[],
  asOf: string,
  categories: string[],
  model: ModelConstants,
  catMedian: Map<string, number>,
  catChange: Map<string, number>,
): {
  oofLog: number[];
  oofBlend: number[];
  nestedLog: number[];
  nestedBlend: number[];
  plattLog: { a: number; b: number };
  plattBlend: { a: number; b: number };
  foldsLog: OddsFold[];
  foldsBlend: OddsFold[];
  keptTerms: string[];
  selector: string;
  logisticAuc: number;
  blendAuc: number;
} {
  const foldOf = categoryFolds(protocols);
  const labels = protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const feats = protocols.map((p) => oddsFeatures(p, asOf, categories, catMedian, catChange));
  const foldsOf = [0, 1, 2, 3, 4].map((k) => {
    const train: number[] = [];
    const test: number[] = [];
    for (let i = 0; i < protocols.length; i++) (foldOf.get(protocols[i]!.category ?? 'Other') === k ? test : train).push(i);
    return { train, test };
  });
  // Pass 1: out-of-fold scores from per-fold selection + logistic + GBM + fitted blend weight.
  const oofLog: number[] = new Array(protocols.length).fill(0);
  const oofBlend: number[] = new Array(protocols.length).fill(0);
  const keptTerms: string[][] = [];
  for (const { train, test } of foldsOf) {
    if (train.length === 0 || test.length === 0) continue;
    const { subset, kept } = selectOddsTerms(protocols, asOf, categories, feats, labels, train, model.odds_select_eps);
    keptTerms.push(kept);
    const fit = fitLogisticCols(train.map((i) => feats[i]!), train.map((i) => labels[i]!), ODDS_BASE_COLS.concat(subset), model.odds_lambda);
    const gbm = fitGbm(train.map((i) => feats[i]!), train.map((i) => labels[i]!), model);
    // The blend weight fits on the arms' train-standardized scores; the same standardization
    // carries to the held-out fold.
    const zLtr = train.map((i) => logisticScore(fit, feats[i]!));
    const zGtr = train.map((i) => gbmScoreRow(gbm, feats[i]!));
    const muL = mean(zLtr);
    const sdL = sdOrOne(zLtr, muL);
    const muG = mean(zGtr);
    const sdG = sdOrOne(zGtr, muG);
    const Z = train.map((i, k) => [(zLtr[k]! - muL) / sdL, (zGtr[k]! - muG) / sdG]);
    const { wL, wG } = fitBlendWeights(Z, train.map((i) => labels[i]!), model.odds_blend_ridge);
    const wSum = wL + wG;
    for (const i of test) {
      const zl = (logisticScore(fit, feats[i]!) - muL) / sdL;
      const zg = (gbmScoreRow(gbm, feats[i]!) - muG) / sdG;
      oofBlend[i] = clipLogit((wL * zl + wG * zg) / wSum, model.odds_logit_clip);
      oofLog[i] = clipLogit(zl, model.odds_logit_clip);
    }
  }
  const logisticAuc = round4(aucOf(oofLog, labels));
  const blendAuc = round4(aucOf(oofBlend, labels));
  const selector = blendAuc >= logisticAuc ? 'blend' : 'logistic';
  // Pass 2: nested per-fold Platt maps per arm, each fit on that arm's completed out-of-fold pool.
  const nestedOf = (oof: number[]): { nested: number[]; folds: OddsFold[] } => {
    const nested = new Array(protocols.length).fill(0.5);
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
    return { nested, folds };
  };
  const nestedLog = nestedOf(oofLog);
  const nestedBlend = nestedOf(oofBlend);
  const plattLog = fitPlatt(oofLog, labels);
  const plattBlend = fitPlatt(oofBlend, labels);
  return {
    oofLog,
    oofBlend,
    nestedLog: nestedLog.nested,
    nestedBlend: nestedBlend.nested,
    plattLog,
    plattBlend,
    foldsLog: nestedLog.folds,
    foldsBlend: nestedBlend.folds,
    keptTerms,
    selector,
    logisticAuc,
    blendAuc,
    logisticBrier: round4(brierOf(oofLog.map((z) => plattApply(plattLog.a, plattLog.b, z)), labels)),
    blendBrier: round4(brierOf(oofBlend.map((z) => plattApply(plattBlend.a, plattBlend.b, z)), labels)),
  };
}

/**
 * The launch-odds model over the whole snapshot: the radar-5 pipeline - the L2 logistic on the base
 * terms plus the ones forward selection kept, the gradient-boosted stumps, and their fitted blend
 * weight - fit on all protocols, mapped to a calibrated probability by the Platt map fit on the
 * out-of-fold scores. Built once, then queried per protocol so every row of the board gets its odds
 * from the same fit.
 */
export class OddsModel {
  private asOf: string;
  private categories: string[];
  private catMedian: Map<string, number>;
  private catChange: Map<string, number>;
  readonly spec: OddsModelSpec;
  readonly cv: {
    nested: number[];
    folds: OddsFold[];
    auc: number;
    brier: number;
    pooledBrier: number;
    nestedBrier: number;
    nestedAuc: number;
    catMapCount: number;
    baseRate: number;
    selector: string;
    logisticAuc: number;
    blendAuc: number;
    logisticBrier: number;
    blendBrier: number;
    keptTerms: string[][];
  };

  constructor(protocols: SnapshotProtocol[], asOf: string, model: ModelConstants) {
    this.asOf = asOf;
    this.categories = topCategoryNames(protocols);
    const categories = this.categories;
    const catMedian = categoryMedianLogTvl(protocols);
    const catChange = categoryMedianChange(protocols);
    this.catMedian = catMedian;
    this.catChange = catChange;
    const labels = protocols.map((p) => (isPreToken(p) ? 0 : 1));
    const cv = crossValidateOdds(protocols, asOf, categories, model, catMedian, catChange);
    const useBlend = cv.selector === 'blend';

    // The shipped spec refits the winner's pipeline on all protocols: the selection, the logistic
    // arm, the GBM arm, and the blend weight on their train-standardized scores.
    const feats = protocols.map((p) => oddsFeatures(p, asOf, categories, catMedian, catChange));
    const all = [...protocols.keys()];
    const { subset } = selectOddsTerms(protocols, asOf, categories, feats, labels, all, model.odds_select_eps);
    const fit = fitLogisticCols(feats, labels, ODDS_BASE_COLS.concat(subset), model.odds_lambda);
    const gbm = fitGbm(feats, labels, model);
    const zL = feats.map((x) => logisticScore(fit, x));
    const zG = feats.map((x) => gbmScoreRow(gbm, x));
    const muL = mean(zL);
    const sdL = sdOrOne(zL, muL);
    const muG = mean(zG);
    const sdG = sdOrOne(zG, muG);
    const Z = all.map((i) => [(zL[i]! - muL) / sdL, (zG[i]! - muG) / sdG]);
    const { wL, wG } = fitBlendWeights(Z, labels, model.odds_blend_ridge);

    // The page mirrors the arithmetic off full-length arrays: the subset's scaler and weights
    // expand into feature order, unused columns carrying a zero weight and unit scale.
    const scalerMu = new Array<number>(feats[0]!.length).fill(0);
    const scalerSd = new Array<number>(feats[0]!.length).fill(1);
    const weights = new Array<number>(feats[0]!.length).fill(0);
    fit.cols.forEach((j, k) => {
      scalerMu[j] = fit.degen[k]! ? 0 : fit.mu[k]!;
      scalerSd[j] = fit.degen[k]! ? 1 : fit.sd[k]!;
      weights[j] = fit.degen[k]! ? 0 : fit.w[k]!;
    });

    const raw = useBlend ? cv.oofBlend : cv.oofLog;
    const platt = useBlend ? cv.plattBlend : cv.plattLog;
    const nested = useBlend ? cv.nestedBlend : cv.nestedLog;
    const folds = useBlend ? cv.foldsBlend : cv.foldsLog;
    // radar-6: per-category Platt maps on the winner arm's OOF pool; the pooled map stays as the
    // fallback for categories under the support floor. The honest nested read calibrates inside
    // each category with maps fit on the category's other rows.
    const catCal = perCategoryPlatt(raw, labels, protocols);
    const calOf = (i: number): number => {
      const ab = catCal.maps.get(protocols[i]!.category ?? 'Other') ?? platt;
      return plattApply(ab.a, ab.b, raw[i]!);
    };
    const pooledBrier = round4(brierOf(raw.map((z) => plattApply(platt.a, platt.b, z)), labels));
    this.spec = {
      features: oddsFeatureNames(categories),
      scaler_mu: scalerMu,
      scaler_sd: scalerSd,
      weights,
      gbm_stumps: gbm.stumps,
      gbm_bin_edges: gbm.edges,
      blend_log_mu: muL,
      blend_log_sd: sdL,
      blend_gbm_mu: muG,
      blend_gbm_sd: sdG,
      blend_weight: wL / (wL + wG),
      platt_a: platt.a,
      platt_b: platt.b,
      cat_platt: Object.fromEntries([...catCal.maps.entries()].map(([c, ab]) => [c, { a: round4(ab.a), b: round4(ab.b) }])),
      calibration: 'per_category_platt',
      logit_clip: model.odds_logit_clip,
      cat_median_log_tvl: Object.fromEntries(catMedian),
      cat_median_change_7d: Object.fromEntries(catChange),
    };
    this.cv = {
      nested: catCal.nested,
      folds,
      auc: round4(aucOf(raw, labels)),
      brier: round4(brierOf(raw.map((_, i) => calOf(i)), labels)),
      pooledBrier,
      nestedBrier: round4(brierOf(catCal.nested, labels)),
      nestedAuc: round4(aucOf(catCal.nested, labels)),
      catMapCount: catCal.mapCount,
      baseRate: round4(mean(labels)),
      selector: cv.selector,
      logisticAuc: cv.logisticAuc,
      blendAuc: cv.blendAuc,
      logisticBrier: cv.logisticBrier,
      blendBrier: cv.blendBrier,
      keptTerms: cv.keptTerms,
    };
  }

  /** One protocol's launch odds: the calibrated probability, its raw score, and where that came from. */
  factor(p: SnapshotProtocol): OddsFactor {
    const x = oddsFeatures(p, this.asOf, this.categories, this.catMedian, this.catChange);
    const spec = this.spec;
    const zL = spec.features.reduce((s, _f, j) => s + spec.weights[j]! * ((x[j]! - spec.scaler_mu[j]!) / spec.scaler_sd[j]!), 0);
    const zG = gbmScore(
      spec.gbm_stumps,
      ODDS_GBM_COLS.map((j, k) => gbmBinOf(x[j]!, spec.gbm_bin_edges[k]!)),
    );
    const zl = (zL - spec.blend_log_mu) / spec.blend_log_sd;
    const zg = (zG - spec.blend_gbm_mu) / spec.blend_gbm_sd;
    const z = clipLogit(spec.blend_weight * zl + (1 - spec.blend_weight) * zg, spec.logit_clip);
    const contributions = spec.features
      .map((feature, j) => ({ feature, contribution: ((x[j]! - spec.scaler_mu[j]!) / spec.scaler_sd[j]!) * spec.weights[j]!, value: x[j]! }))
      .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
      .map((c) => ({ feature: c.feature, contribution: round4(c.contribution), value: round4(c.value) }));
    const pl = spec.cat_platt[p.category ?? 'Other'] ?? { a: spec.platt_a, b: spec.platt_b };
    return { odds: plattApply(pl.a, pl.b, z), scoreZ: round4(z), contributions };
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
    farm_econ: farmEcon(s.p, s.age, s.expected, model),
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

/**
 * Farm economics v2, one protocol's net dollars per hour. The plan is a fixed $250, capped at a
 * 0.05% share of the pool's TVL (a tiny pool shrinks the plan, and the row says so). The payout is
 * the board's expected value per dollar on the capped capital; the costs are the capital's own
 * dilution of the airdrop (its TVL share x the implied pool), gas at the row's cheapest chain's
 * rate across the qualifying transactions, and the capital's opportunity cost at 5% APR over the
 * hold window. `verdict_econ` reads net per hour alone: farm_now at $2/h and up, thin at
 * $0.25-$2/h, skip below $0.25/h. Deterministic; nothing here reads a clock or a PRNG.
 */
export function farmEcon(p: SnapshotProtocol, age: number | null, impliedValue: number, model: ModelConstants): FarmEcon {
  const tvl = Math.max(p.tvl_usd, 1);
  const planUsd = model.econ_plan_usd;
  const capUsd = tvl * model.econ_tvl_share_cap;
  const capital = Math.min(planUsd, capUsd);
  const capped = capital < planUsd - 1e-9;
  const share = capital / tvl;
  const ev = (model.farm_engagement_multiple * impliedValue) / tvl;
  const expectedPayout = capital * ev;
  // Dilution: our capital lands in the pool, so our share of the airdrop's value pool is
  // our capital over the implied pool we join - the value our own arrival spreads thin.
  const impliedPool = impliedValue > 0 ? tvl + impliedValue : 0;
  const dilution = impliedPool > 0 ? (capital / impliedPool) * impliedValue : 0;
  const hold = holdDaysFor(age);
  const txCount = Math.min(12, 2 + Math.ceil(hold / 7));
  const perTx = cheapestGas(p.chains);
  const gas = txCount * perTx;
  const opportunity = model.econ_apr * capital * (hold / 365);
  const net = expectedPayout - dilution - gas - opportunity;
  const weeks = Math.max(1, Math.round(hold / 7));
  const totalHours = model.farm_setup_minutes / 60 + (model.farm_weekly_minutes / 60) * weeks;
  const perHour = net / totalHours;
  const verdict = perHour >= model.econ_now_per_hour ? 'farm_now' : perHour >= model.econ_thin_per_hour ? 'thin' : 'skip';
  return {
    capital_at_risk: round2(capital),
    plan_usd: planUsd,
    plan_capped: capped,
    tvl_share_pct: Number((share * 100).toPrecision(4)),
    expected_payout: round2(expectedPayout),
    dilution_cost: round2(dilution),
    gas_cost: round2(gas),
    opportunity_cost: round2(opportunity),
    net_usd: round2(net),
    total_hours: round2(totalHours),
    net_per_hour: round2(perHour),
    verdict_econ: verdict,
  };
}

/** Gas per transaction on the row's cheapest chain: the minimum across every chain it runs on. */
function cheapestGas(chains: string[]): number {
  if (chains.length === 0) return GAS_DEFAULT_TX;
  return Math.min(...chains.map((c) => gasPerTx([c])));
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
    farm_econ: row.farm_econ,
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
  // The validation's clock: the snapshot's own as_of, so ages never read the wall clock.
  NOW_MS = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const { board, curve, odds: radarOdds } = buildBoardCore(snapshot, model);

  // Held-out quality of both halves, stated in the dashboard's model panel and the dossier.
  const liveFit = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const loo = leaveOneOutSpearman(liveFit);
  const curveVal = validateCurve(snapshot.protocols, model);
  const early_size = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const stats: FitStats = {
    slope: round4(curve.slope),
    intercept: round4(curve.intercept),
    n_fit: curve.n,
    r_squared: round4(curve.r_squared),
    loo_spearman: round4(loo),
    odds_auc: radarOdds.cv.auc,
    odds_brier: radarOdds.cv.brier,
    odds_pooled_brier: radarOdds.cv.pooledBrier,
    odds_nested_brier: radarOdds.cv.nestedBrier,
    odds_nested_auc: radarOdds.cv.nestedAuc,
    odds_cat_map_count: radarOdds.cv.catMapCount,
    odds_calibration: radarOdds.spec.calibration,
    odds_auc_folds: radarOdds.cv.folds.map((f) => f.auc),
    odds_brier_folds: radarOdds.cv.folds.map((f) => f.brier),
    odds_base_rate: radarOdds.cv.baseRate,
    odds_cal_mean: round4(mean(radarOdds.cv.nested)),
    odds_selector: radarOdds.cv.selector,
    odds_logistic_auc: radarOdds.cv.logisticAuc,
    odds_blend_auc: radarOdds.cv.blendAuc,
    odds_logistic_brier: radarOdds.cv.logisticBrier,
    odds_blend_brier: radarOdds.cv.blendBrier,
    odds_kept_terms: radarOdds.cv.keptTerms.flat(),
    curve_oof_miss_x: curveVal.median_oof_miss_x,
    curve_loo_miss_x: curveVal.terms.length > 0 ? curveVal.terms[0]!.loo_miss_x : 0,
    curve_kept_terms: curveVal.adopted,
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
    odds_cv: {
      selector: radarOdds.cv.selector,
      calibration: radarOdds.spec.calibration,
      pooled_brier: radarOdds.cv.pooledBrier,
      nested_brier: radarOdds.cv.nestedBrier,
      nested_auc: radarOdds.cv.nestedAuc,
      cat_map_count: radarOdds.cv.catMapCount,
      logistic_auc: radarOdds.cv.logisticAuc,
      blend_auc: radarOdds.cv.blendAuc,
      logistic_brier: radarOdds.cv.logisticBrier,
      blend_brier: radarOdds.cv.blendBrier,
      kept_terms: radarOdds.cv.keptTerms,
    },
    curve_validation: curveVal,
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
