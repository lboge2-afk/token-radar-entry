// A working token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board. A starting
// point, not a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
// Change the model, the page or the plan; keep the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    if (name === 'app.js' || name === 'app.min.js') continue; // app.js ships as the vendored app.min.js
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

// The dossier's text cap (65,536 bytes) must hold every dashboard file whole, so app.js ships
// minified: the vendored dashboard/app.min.js (committed with `terser dashboard/app.js
// -c passes=2 -m -o dashboard/app.min.js`, generated once on the authoring machine) copies
// in place of the readable source, ~33 KB against ~54 KB, strings and logic untouched. The
// other two files copy as they are.
mkdirSync(join(out, 'dashboard'), { recursive: true });
copyFileSync(join(here, 'dashboard', 'app.min.js'), join(out, 'dashboard', 'app.js'));
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);

// The launch-odds gate read, prominent: which arm shipped and how good held-out.
const cv = radar.odds_cv;
process.stdout.write(
  `\nlaunch odds (radar-5, held-out group 5-fold CV by category):\n` +
    `kept terms per fold:\n` +
    cv.kept_terms.map((k, f) => `  fold ${f} [${k.length}]: ${k.join(', ') || '(none)'}`).join('\n') +
    `\n[BLEND fitted-weight]:    AUC ${cv.blend_auc.toFixed(4)} / Brier ${cv.blend_brier.toFixed(4)}\n` +
    `[LOGISTIC only]:          AUC ${cv.logistic_auc.toFixed(4)} / Brier ${cv.logistic_brier.toFixed(4)}\n` +
    `[CALIBRATION]:            ${cv.calibration} (${cv.cat_map_count} category maps)\n` +
    `[POOLED Platt Brier]:     ${cv.pooled_brier.toFixed(4)}\n` +
    `[NESTED per-cat honest]:  AUC ${cv.nested_auc.toFixed(4)} / Brier ${cv.nested_brier.toFixed(4)}\n` +
    `WINNER: ${cv.selector}\n` +
    `FINAL HELD-OUT POOLED AUC   ${radar.stats.odds_auc.toFixed(4)}\n` +
    `FINAL HELD-OUT POOLED BRIER ${radar.stats.odds_brier.toFixed(4)}\n`,
);

// The size curve's own honest test, prominent: term by term, LOO and walk-forward, keep or reject.
const cvCurve = radar.curve_validation;
const xMul = (n: number) => `x${n.toFixed(2)}`;
process.stdout.write(
  `\nsize-curve validation (term-by-term, ${cvCurve.protocol_count} live-token protocols, ` +
    `median miss on implied mcap, capped at ${cvCurve.log10_cap} decade = x10; ` +
    `keep rule: improves BOTH leave-one-out and walk-forward by ${cvCurve.keep_eps} decades):\n` +
    `  term                  params   LOO miss (with)     walk-forward miss (with)  verdict\n`,
);
for (const t of cvCurve.terms) {
  const name = (t.term === 'category_offset' ? '+category offset' : t.term === 'placebo_slug' ? 'placebo slugs' : t.term === 'age' ? '+age' : t.term === 'growth_7d' ? '+7d growth' : '+chain count').padEnd(21);
  const params = String(t.added_params).padEnd(8);
  const loo = `${xMul(t.loo_miss_x)} -> ${xMul(t.loo_with_x)}`.padEnd(19);
  const wf = `${xMul(t.walkforward_miss_x)} -> ${xMul(t.walkforward_with_x)}`.padEnd(25);
  process.stdout.write(`  ${name}  ${params}  ${loo}  ${wf}  ${t.kept ? 'KEEP' : 'REJECT'} — ${t.note}\n`);
}
const baseTvl = cvCurve.baselines.find((b) => b.name === 'tvl_only_naive');
const baseMed = cvCurve.baselines.find((b) => b.name === 'median_implied_mcap');
process.stdout.write(
  `ADOPTED: ${cvCurve.adopted.length > 0 ? cvCurve.adopted.join(', ') : 'none — the radar-5 base curve stands'}\n` +
    `MEDIAN OUT-OF-FOLD MISS (walk-forward): x${radar.stats.curve_oof_miss_x.toFixed(2)}\n` +
    `NAIVE BASELINES (same walk-forward folds, capped at ${cvCurve.log10_cap} decade): ` +
    `TVL-only x${(baseTvl?.miss_x ?? 0).toFixed(2)} (${baseTvl?.folds ?? 0} folds) · ` +
    `median-constant x${(baseMed?.miss_x ?? 0).toFixed(2)} (${baseMed?.folds ?? 0} folds)\n`,
);

// Farm economics v2, prominent: net dollars per hour on three sample rows.
const sample = board.filter((r) => ['Ethereum', 'Solana', 'Arbitrum'].some((c) => r.chains.includes(c))).slice(0, 3);
process.stdout.write(
  `\nfarm economics v2 (net $/h: payout - dilution - gas - 5% APR opportunity, over setup + weekly hours; farm_now >= $2/h, thin $0.25-2/h, skip < $0.25/h):\n`,
);
for (const r of sample) {
  const e = r.farm_econ;
  process.stdout.write(
    `  #${r.rank} ${r.name} (${r.chains[0]}): plan $${e.capital_at_risk}${e.plan_capped ? ' (capped at 0.05% of TVL)' : ''}, ` +
      `payout $${e.expected_payout.toFixed(2)} - dilution $${e.dilution_cost.toFixed(2)} - gas $${e.gas_cost.toFixed(2)} - opp $${e.opportunity_cost.toFixed(2)} ` +
      `= net $${e.net_usd.toFixed(2)} / ${e.total_hours.toFixed(1)} h = $${e.net_per_hour.toFixed(2)}/h -> ${e.verdict_econ}\n`,
  );
}
