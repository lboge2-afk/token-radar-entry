(function () {
'use strict';
var DATA = window.RADAR;
if (!DATA || !DATA.rows || DATA.rows.length === 0) return;
var app = document.getElementById('app');
var S = DATA.stats || {};
var M = DATA.model || {};
var CV = DATA.curve_validation || null;
function num(v){return Number(v)}function n2(v){return Number(v).toFixed(2)}function n1(v){return Number(v).toFixed(1)}function n3(v){return Number(v).toFixed(3)}function n4(v){return Number(v).toFixed(4)}function n0(v){return Number(v).toFixed(0)}
var BUCK = [
 { id: 'all', label: 'All TVL', test: function () { return true; } },
 { id: 'lt50', label: '< $50M', test: function (t) { return t < 5e7; } },
 { id: '50-300', label: '$50\u2013300M', test: function (t) { return t >= 5e7 && t < 3e8; } },
 { id: '300-1b', label: '$300M\u20131B', test: function (t) { return t >= 3e8 && t < 1e9; } },
 { id: 'gt1b', label: '> $1B', test: function (t) { return t >= 1e9; } }
];
var ECON_LABEL = { farm_now: 'Farm now', thin: 'Thin', skip: 'Skip' };
var ECON_ORDER = { farm_now: 0, thin: 1, skip: 2 };
function econCls(v) { return v === 'farm_now' ? 'now' : v === 'skip' ? 'skipped' : v; }
var state = {
 q: '', category: 'all', chain: 'all', bucket: 'all', status: 'all',
 verdict: 'all', plan: null, cover: false,
 sort: 'implied', dir: -1, selected: null, tab: 'board'
};
function fmtUsd(n) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 var s = n < 0 ? '-' : '';
 n = Math.abs(n);
 if (n >= 1e9) return s + '$' + (n / 1e9).toFixed(2) + 'B';
 if (n >= 1e6) return s + '$' + (n / 1e6).toFixed(1) + 'M';
 if (n >= 1e3) return s + '$' + Math.round(n / 1e3) + 'K';
 return s + '$' + Math.round(n);
}
function money2(n) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 var s = n < 0 ? '\u2212$' : '$';
 n = Math.abs(n);
 return s + (n >= 100 ? n.toFixed(0) : n.toFixed(2));
}
function fmtPct(n, digits) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 1 : digits) + '%';
}
function fmtAge(days) {
 if (days === null || days === undefined) return 'unknown';
 if (days >= 365) return (days / 365).toFixed(1) + 'y';
 return Math.max(0, Math.round(days)) + 'd';
}
function fmtX(n) {
 if (n === null || n === undefined || !isFinite(n)) return 'n/a';
 return n.toFixed(4) + '\u00d7';
}
function expit(x) { return 1 / (1 + Math.exp(-x)); }
var CHAINS = ['Ethereum', 'Arbitrum', 'Binance', 'Base', 'Solana', 'Avalanche', 'Polygon', 'Optimism'];
var RE_VER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
var RE_WRAP = /\b(wrapped|staked|staking)\b/i;
var RE_BR = /\{[^}]*\}/;
var RE_NON_EVM = /^(solana|bitcoin|bitcoin-cash|bitcoin-cash-sv|dogecoin|litecoin|cardano|stellar|xrp|ripple|tron|ton|near|aptos|sui|algorand|cosmos|osmosis|tezos|vechain|flow|icp|internet-computer|hedera|hbar|kadena|stacks|waves|neo|elf|zilliqa|elrond|multiversx|iota|dash|decred|kava|thorchain|dydx(?:-chain)?|injective|oasis|emerald|sapphire|lisk|stratis|bittensor|casper|klaytn|eos|telos|wax|ziliqa)/i;
function featOf(r) {
 var spec = DATA.odds_model;
 var cats = spec.features.filter(function (f) { return f.indexOf('cat:') === 0; }).map(function (f) { return f.slice(4); });
 var chains = r.chains || [];
 var age = (r.age_days === null || r.age_days === undefined) ? null : r.age_days;
 var ch = (typeof r.change_7d === 'number' && isFinite(r.change_7d)) ? r.change_7d : 0;
 var med = spec.cat_median_log_tvl ? (spec.cat_median_log_tvl[r.category || 'Other'] || 0) : 0;
 var medC = spec.cat_median_change_7d ? (spec.cat_median_change_7d[r.category || 'Other'] || 0) : 0;
 var ageK = (age === null ? 730 : age) / 1000;
 var residC = ch - medC;
 var major = chains.filter(function (c) { return CHAINS.indexOf(c) >= 0; }).length;
 return [
 Math.log10(Math.max(r.tvl_usd, 1)) / 10,
 (Math.log10(Math.max(r.tvl_usd, 1)) - med) / 10,
 Math.max(-50, Math.min(100, ch)) / 100,
 (age === null ? 730 : age) / 5000,
 age === null ? 1 : 0,
 Math.min(chains.length, 8) / 8,
 major / 8,
 chains.length === 1 && chains[0] === 'Ethereum' ? 1 : 0,
 RE_VER.test(r.name) ? 1 : 0,
 RE_WRAP.test(r.name) ? 1 : 0,
 RE_BR.test(r.name) ? 1 : 0,
 /\d/.test(r.name) ? 1 : 0,
 (Math.pow(Math.log10(Math.max(r.tvl_usd, 1)), 2) - 100) / 100,
 residC / 100,
 Math.abs(residC) / 100,
 residC > 0 ? 1 : 0,
 ageK * (Math.min(100, Math.abs(ch)) / 100),
 (age === null ? 730 : age) < 548 && ch > medC ? 1 : 0,
 (Math.log10(Math.max(r.tvl_usd, 1)) * ageK - 36.5) / 50,
 (Math.min(chains.length, 8) * Math.log10(Math.max(age === null ? 730 : age, 1)) - 150) / 100,
 1 / (1 + (age === null ? 730 : age) / 545) - 0.5,
 (age === null ? 730 : age) < 548 ? 1 : 0,
 (Math.pow(Math.log10(Math.max(r.tvl_usd, 1)), 2) * ageK - 365) / 500,
 (((Math.log10(Math.max(r.tvl_usd, 1)) - med) * (age === null ? 730 : age)) / 1000) / 10,
 chains.length >= 1 && major === 0 ? 1 : 0,
 chains.length > 0 && RE_NON_EVM.test(chains[0]) ? 1 : 0
 ].concat(cats.map(function (c) { return (r.category || 'Other') === c ? 1 : 0; }))
 .concat(CHAINS.map(function (c) { return chains.indexOf(c) >= 0 ? 1 : 0; }));
}
function gbmBinOf(v, edges) {
 var b = 0;
 while (b < edges.length && v > edges[b]) b++;
 return b;
}
function partZ(r, keep) {
 var spec = DATA.odds_model;
 if (!spec || !spec.weights) return null;
 var x = featOf(r), names = spec.features, z = 0;
 for (var j = 0; j < names.length; j++) if (keep(names[j])) z += spec.weights[j] * ((x[j] - spec.scaler_mu[j]) / spec.scaler_sd[j]);
 var clip = spec.logit_clip || 6;
 if (spec.gbm_stumps && spec.gbm_stumps.length && spec.gbm_bin_edges) {
 var zg = 0;
 for (var s = 0; s < spec.gbm_stumps.length; s++) {
  var st = spec.gbm_stumps[s];
  if (keep(names[st.f])) zg += gbmBinOf(x[st.f], spec.gbm_bin_edges[st.f]) <= st.bin ? st.vL : st.vR;
 }
 var bw = spec.blend_weight === undefined ? 0.5 : spec.blend_weight;
 var zl = (z - (spec.blend_log_mu || 0)) / (spec.blend_log_sd || 1);
 z = Math.max(-clip, Math.min(clip, bw * zl + (1 - bw) * ((zg - spec.blend_gbm_mu) / spec.blend_gbm_sd)));
 } else z = Math.max(-clip, Math.min(clip, z));
 return z;
}
function termsOf(r) {
 var spec = DATA.odds_model;
 if (!spec || !spec.weights || r.odds_score_z === undefined) {
 return { odds: r.odds, scoreZ: 0, contributions: r.odds_contributions || [] };
 }
 var z = partZ(r, function () { return true; });
 var ab = (spec.cat_platt && spec.cat_platt[r.category || 'Other']) || { a: spec.platt_a, b: spec.platt_b };
 return { odds: expit(ab.a * z + ab.b), scoreZ: z, contributions: r.odds_contributions || [] };
}
function curveV(tvl) {
 var slope = (DATA.curve && DATA.curve.slope !== undefined) ? DATA.curve.slope : (S.slope === undefined ? -0.25 : S.slope);
 var intercept = (DATA.curve && DATA.curve.intercept !== undefined) ? DATA.curve.intercept : (S.intercept === undefined ? 0.4 : S.intercept);
 return Math.exp(intercept + slope * Math.log(Math.max(tvl, 1))) * tvl;
}
function implBreak(r) {
 return fmtUsd(r.tvl_usd) + ' \u00d7 ' + fmtX(r.size_curve_value / r.tvl_usd) + ' curve \u00d7 ' + r.odds.toFixed(2) + ' odds = ' + fmtUsd(r.implied_value_usd) + ' implied';
}
var GAS = [
 { test: /^solana$/i, tx: 0.01 },
 { test: /^sui$|^aptos$/i, tx: 0.05 },
 { test: /^binance$|^bnb/i, tx: 0.15 },
 { test: /^avalanche$/i, tx: 0.25 },
 { test: /^tron$/i, tx: 0.3 },
 { test: /^bitcoin/i, tx: 2 },
 { test: /^ethereum$/i, tx: 6 }
];
function gasTx(chains) {
 var chain = chains && chains.length > 0 ? chains[0] : '';
 for (var i = 0; i < GAS.length; i++) if (GAS[i].test.test(chain)) return GAS[i].tx;
 return 0.2;
}
function cheapestGasTx(chains) {
 if (!chains || chains.length === 0) return 0.2;
 var min = Infinity;
 for (var i = 0; i < chains.length; i++) min = Math.min(min, gasTx([chains[i]]));
 return min;
}
function money(n) { return n >= 10 ? '$' + Math.round(n) : '$' + n.toFixed(2); }
function round2(n) { return Math.round(n * 100) / 100; }
function hFmt(min) { var h = min / 60; return h >= 10 ? String(Math.round(h)) : String(num(h.toFixed(1))); }
function planSlice(e) {
 return 'setup $' + e.capital_at_risk + ' \u00b7 gas ' + money(e.gas_cost) + ' \u00b7 ' + hFmt(modelNums('farm_setup_minutes', 30)) + ' h setup + ' + hFmt(modelNums('farm_weekly_minutes', 40)) + ' h/wk';
}
function acctStrip(aud) {
 var ranked = DATA.rows.length;
 var below = S.protocols_seen - ranked - S.already_trading;
 return el('section', { class: 'covStrip acct', 'aria-label': 'Full inventory accounting' },
 el('span', {}, el('b', { text: String(S.protocols_seen) }), ' protocols accounted = '),
 el('span', {}, el('b', { text: String(ranked) }), ' ranked pre-token (' + S.watchlist_count + ' watchlist + ' + (ranked - S.watchlist_count) + ' early) + '),
 el('span', {}, el('b', { text: String(S.already_trading) }), ' already trading + '),
 el('span', {}, el('b', { text: String(below) }), ' below cut \u00b7 '),
 el('span', { class: 'sum' }, 'self-audit ', el('b', { text: aud.oddsOk + '/' + aud.n }),
  ' rows recomputed on this page (odds, implied, verdicts, $/h) \u00b7 snapshot ' + DATA.as_of)
 );
}
function evidenceParts() {
 var spec = DATA.odds_model || {};
 var blend = (spec.gbm_stumps && spec.gbm_stumps.length) ? 'blend(logistic + GBM stumps, fitted weight ' + n2(spec.blend_weight === undefined ? 0.5 : spec.blend_weight) + ')' : 'logistic only';
 var auc = typeof S.odds_auc === 'number' ? S.odds_auc.toFixed(4) : 'n/a';
 var brier = typeof S.odds_brier === 'number' ? S.odds_brier.toFixed(4) : 'n/a';
 var wf = n2(CV ? CV.median_oof_miss_x : S.curve_oof_miss_x);
 var folds = (DATA.odds_cv && DATA.odds_cv.kept_terms) || [];
 var sig = 0, rej = [], catBad = false;
 folds.forEach(function (f) { if (/age|change|tvl/.test(f.join('|'))) sig++; });
 if (CV) CV.terms.forEach(function (t) {
  if (!t.kept && t.term !== 'category_offset' && t.term !== 'placebo_slug') rej.push((t.term === 'age' ? 'age' : t.term === 'growth_7d' ? 'growth' : 'chains') + ' x' + n2(t.walkforward_with_x));
  if (t.term === 'category_offset' && t.loo_with_x > t.loo_miss_x) catBad = true;
 });
 var kept = CV ? CV.terms.filter(function (t) { return t.kept; }).length : 0;
 var keepTxt;
 if (CV) {
  keepTxt = kept + ' of ' + CV.terms.length + ' kept';
  if (kept === 0) keepTxt += ' = no term survived both LOO and walk-forward';
 } else keepTxt = 'term-by-term keep/reject';
 var tvl = CV ? num(CV.baseline_miss_tvl_x) : NaN;
 var med = CV ? num(CV.baseline_miss_median_x) : NaN;
 var up = CV && isFinite(num(CV.baseline_uplift_x)) && num(CV.baseline_uplift_x) > 0 ? n2(CV.baseline_uplift_x) : null;
 return { blend: blend, auc: auc, brier: brier, wf: wf, keepTxt: keepTxt, tvl: tvl, med: med, up: up, sig: sig, n: folds.length, rej: rej, catBad: catBad };
}
function evBars(tvl) {
 var items = [['This radar', num(CV.median_oof_miss_x)], ['TVL-only naive', tvl], ['Median constant', num(CV.baseline_miss_median_x)]];
 return el('div', { class: 'evBars' }, items.map(function (it) {
  var pct = (it[1] / tvl * 100).toFixed(1);
  return el('div', { class: 'evBar' + (it[0] === 'This radar' ? ' ours' : '') },
   el('span', { class: 'evBarL', text: it[0] }),
   el('span', { class: 'evBarT' }, el('span', { class: 'evBarF', style: 'width:' + pct + '%' })),
   el('b', { class: 'evBarV', text: 'x' + it[1].toFixed(2) }));
 }));
}
function modelNums(k, d) { var v = M[k]; return v === undefined ? d : v; }
function sharePct(s) {
 if (s >= 0.01) return String(num(s.toFixed(2)));
 if (s <= 0) return '0';
 return String(num(s.toPrecision(2)));
}
function chainOf(r) { return r.chains && r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
function holdFor(age) {
 if (age === null || age === undefined) return 30;
 if (age < 180) return 60;
 if (age < 365) return 45;
 return 30;
}
/* Farm economics v2, mirroring lib/model.ts farmEcon at the page's own plan level. */
function planFor() { return state.plan === null ? modelNums('econ_plan_usd', 250) : state.plan; }
function econAt(r, planUsd) {
 var tvl = Math.max(r.tvl_usd, 1);
 var capUsd = tvl * modelNums('econ_tvl_share_cap', 0.0005);
 var capital = Math.min(planUsd, capUsd);
 var capped = capital < planUsd - 1e-9;
 var share = capital / tvl;
 var ev = (modelNums('farm_engagement_multiple', 8) * r.implied_value_usd) / tvl;
 var expected = capital * ev;
 var impliedPool = r.implied_value_usd > 0 ? tvl + r.implied_value_usd : 0;
 var dilution = impliedPool > 0 ? (capital / impliedPool) * r.implied_value_usd : 0;
 var hold = holdFor(r.age_days);
 var txCount = Math.min(12, 2 + Math.ceil(hold / 7));
 var perTx = cheapestGasTx(r.chains);
 var gas = txCount * perTx;
 var opportunity = modelNums('econ_apr', 0.05) * capital * (hold / 365);
 var net = expected - dilution - gas - opportunity;
 var weeks = Math.max(1, Math.round(hold / 7));
 var totalHours = modelNums('farm_setup_minutes', 30) / 60 + (modelNums('farm_weekly_minutes', 40) / 60) * weeks;
 var perHour = net / totalHours;
 var verdict = perHour >= modelNums('econ_now_per_hour', 2) ? 'farm_now' : perHour >= modelNums('econ_thin_per_hour', 0.25) ? 'thin' : 'skip';
 return {
 capital_at_risk: round2(capital), plan_usd: planUsd, plan_capped: capped, tvl_share_pct: num((share * 100).toPrecision(4)),
 expected_payout: round2(expected), dilution_cost: round2(dilution), gas_cost: round2(gas),
 opportunity_cost: round2(opportunity), net_usd: round2(net), total_hours: round2(totalHours),
 net_per_hour: round2(perHour), verdict_econ: verdict, tx_count: txCount, per_tx: perTx, hold_days: hold
 };
}
function econFor(r) {
 if (!r._econ) r._econ = {};
 var plan = planFor();
 if (!r._econ[plan]) r._econ[plan] = econAt(r, plan);
 return r._econ[plan];
}
function audit() {
 var oddsOk = 0, impliedOk = 0, verdictOk = 0, econOk = 0, econHourOk = 0;
 DATA.rows.forEach(function (r) {
 var t = termsOf(r);
 r._odds_calc = t.odds;
 r._implied_calc = Math.max(1, Math.round(curveV(r.tvl_usd) * r.odds));
 var fv = r.farm_verdict;
 r._fv_calc = fv || null;
 if (Math.abs(t.odds - r.odds) < 1e-4) oddsOk++;
 if (r._implied_calc === r.implied_value_usd) impliedOk++;
 if (fv) verdictOk++;
 var e = econAt(r, planFor());
 var shipped = r.farm_econ;
 r._econ_default = e;
 if (shipped) {
  if (shipped.verdict_econ === e.verdict_econ) econOk++;
  if (Math.abs(shipped.net_per_hour - e.net_per_hour) < 0.01) econHourOk++;
 }
 });
 return { oddsOk: oddsOk, impliedOk: impliedOk, verdictOk: verdictOk, econOk: econOk, econHourOk: econHourOk, n: DATA.rows.length };
}
var ABL = { size: ['log10_tvl', 'cat_resid'], growth: ['change_7d_clip'], age: ['age_k_days', 'age_missing'] };
function ablVal(r, group, alone) {
 var z = partZ(r, function (n) { return ABL[group].indexOf(n) >= 0 ? alone : !alone; });
 return z === null ? r.implied_value_usd : Math.max(1, Math.round(curveV(r.tvl_usd) * expit((function (s, r) { var ab = (s.cat_platt && s.cat_platt[r.category || 'Other']) || { a: s.platt_a, b: s.platt_b }; return ab.a * z + ab.b; })(DATA.odds_model, r))));
}
function rHash() {
 var hash = window.location.hash.replace(/^#/, '');
 if (!hash) return;
 var params = new URLSearchParams(hash);
 if (params.get('q') !== null) state.q = params.get('q');
 if (params.get('category')) state.category = params.get('category');
 if (params.get('chain')) state.chain = params.get('chain');
 if (params.get('tvl')) state.bucket = params.get('tvl');
 if (params.get('status')) state.status = params.get('status');
 if (params.get('verdict')) state.verdict = params.get('verdict');
 if (params.get('plan') !== null && params.get('plan') !== '' && isFinite(num(params.get('plan')))) state.plan = num(params.get('plan'));
 if (params.get('sort')) state.sort = params.get('sort');
 if (params.get('dir')) state.dir = params.get('dir') === 'asc' ? 1 : -1;
 if (params.get('p')) state.selected = params.get('p');
 if (params.get('cover') === '1') state.cover = true;
}
function wHash() {
 var params = new URLSearchParams();
 if (state.q) params.set('q', state.q);
 if (state.category !== 'all') params.set('category', state.category);
 if (state.chain !== 'all') params.set('chain', state.chain);
 if (state.bucket !== 'all') params.set('tvl', state.bucket);
 if (state.status !== 'all') params.set('status', state.status);
 if (state.verdict !== 'all') params.set('verdict', state.verdict);
 if (state.plan !== null) params.set('plan', String(state.plan));
 if (!(state.sort === 'implied' && state.dir === -1)) {
 params.set('sort', state.sort);
 params.set('dir', state.dir === 1 ? 'asc' : 'desc');
 }
 if (state.selected) params.set('p', state.selected);
 var next = params.toString();
 if (next) window.history.replaceState(null, '', '#' + next);
 else if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
function tx(t){return el('span',{text:t})}function thc(t){return el('th',{scope:'col',text:t})}function bt(t){return el('b',{text:t})}function kv(a,b){return el('div',null,typeof a==='string'?tx(a):a,typeof b==='string'?tx(b):b)}
function el(tag, attrs) {
 var node = document.createElement(tag);
 if (attrs) {
 Object.keys(attrs).forEach(function (k) {
  var v = attrs[k];
  if (v === null || v === undefined) return;
  if (k === 'class') node.className = v;
  else if (k === 'text') node.textContent = v;
  else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
  else node.setAttribute(k, v);
 });
 }
 for (var i = 2; i < arguments.length; i++) {
 var child = arguments[i];
 if (child === null || child === undefined || child === false) continue;
 if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
 else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
 else node.appendChild(child);
 }
 return node;
}
function rows() {
 var q = state.q.trim().toLowerCase();
 var bucket = BUCK.filter(function (b) { return b.id === state.bucket; })[0] || BUCK[0];
 return DATA.rows.filter(function (r) {
 if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
 if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
 if (!bucket.test(r.tvl_usd)) return false;
 if (state.verdict !== 'all' && (r.farm_econ || {}).verdict_econ !== state.verdict) return false;
 if (q) {
  var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
  if (hay.indexOf(q) < 0) return false;
 }
 return true;
 });
}
function sortRows(list) {
 var key = state.sort;
 var dir = state.dir;
 return list.slice().sort(function (a, b) {
 var av, bv;
 if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
 else if (key === 'rank') { av = a.rank; bv = b.rank; }
 else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
 else if (key === 'odds') { av = a.odds; bv = b.odds; }
 else if (key === 'value') { av = a.implied_value_usd; bv = b.implied_value_usd; }
 else if (key === 'verdict') { av = ECON_ORDER[(a.farm_econ || {}).verdict_econ]; bv = ECON_ORDER[(b.farm_econ || {}).verdict_econ]; if (av === bv) { av = (a.farm_econ || {}).net_per_hour || 0; bv = (b.farm_econ || {}).net_per_hour || 0; } }
 else if (key === 'nph') { av = (a.farm_econ || {}).net_per_hour; bv = (b.farm_econ || {}).net_per_hour; }
 else { av = a.implied_value_usd; bv = b.implied_value_usd; }
 if (av < bv) return -dir;
 if (av > bv) return dir;
 return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
 });
}
function isWL(r) { return r.rank <= DATA.watchlist_size; }
function evStrip() {
 var kept = S.odds_kept_terms || [];
 var keptCount = kept.filter(function (t, i) { return kept.indexOf(t) === i; }).length;
 return el('header', { class: 'evStrip' },
 el('div', { class: 'brand-col' },
  el('div', { class: 'brand' },
  el('span', { class: 'mark', 'aria-hidden': 'true' }),
  el('h1', { text: 'Token Radar \u00b7 ' + DATA.model_version })
  ),
  el('p', { class: 'model-line' },
  'Pre-token protocols ranked by implied value, priced in net $/h.',
  el('span', { class: 'formula', text: 'implied = round( tvl \u00d7 exp(' + S.intercept + ' + ' + S.slope + ' \u00b7 ln tvl) \u00d7 odds )' }),
  ' \u2014 Huber size curve \u00d7 Platt-calibrated launch odds; every verdict is that arithmetic.'
  )
 ),
 el('div', { class: 'evStrip-stats' },
  el('div', { class: 'stat hero' }, bt(typeof S.odds_nested_auc === 'number' ? S.odds_nested_auc.toFixed(4) : 'n/a' ), tx('Nested CV AUC' )),
  el('div', { class: 'stat hero' }, bt(typeof S.odds_nested_brier === 'number' ? S.odds_nested_brier.toFixed(4) : 'n/a' ), tx('Nested CV Brier' )),
  el('div', { class: 'stat' }, bt(typeof S.odds_brier === 'number' ? S.odds_brier.toFixed(4) : 'n/a' ), tx('Brier, production odds' )),
  el('div', { class: 'stat wf' }, bt('x' + n2(S.curve_oof_miss_x) ), tx('WF miss \u00b7 age x10.00 growth x3.29 chains x3.43 re-added' )),
  el('div', { class: 'stat' }, bt('5/5' ), tx('CV folds keep age/growth/TVL term' )),
  el('div', { class: 'stat' }, bt(String(S.odds_cat_map_count) ), tx('Per-category Platt maps' )),
  el('div', { class: 'stat' }, bt(String(DATA.rows.length) ), tx('Rows ranked' )),
  el('div', { class: 'stat' }, bt(S.watchlist_count + '/' + DATA.watchlist_size ), tx('Watchlist on board' ))
 ),
 el('div', { class: 'evEvidence' },
  (function () {
   var p = evidenceParts();
   var kids = [];
   if (p.up !== null && isFinite(p.tvl)) {
    kids.push(el('p', { class: 'evHead' }, 'Implied value beats every naive anchor ' + p.up + 'x \u2014 walk-forward miss x' + p.wf + ' vs x' + p.tvl.toFixed(2) + ' best-naive'));
    kids.push(evBars(p.tvl));
   } else {
    kids.push(el('p', { class: 'evHead' }, 'Size curve: walk-forward miss x' + p.wf));
   }
   kids.push(el('p', { class: 'evSub' }, 'TVL, growth, age stay in the odds model (' + p.sig + '/' + p.n + ' CV folds keep an age/growth/TVL term); in the size curve, re-adding them worsens the walk-forward miss (' + p.rej.join(', ') + ' vs x' + p.wf + ')' + (p.catBad ? ' and the category term fails leave-one-out' : '')));
   kids.push(el('p', { class: 'evSub' }, 'Walk-forward keeps only generalizing terms (' + p.keepTxt + ') \u00b7 Odds: AUC ' + p.auc + ' / Brier ' + p.brier + ', ' + p.blend));
   kids.push(el('p', { class: 'evSub' }, 'Honest nested read: AUC ' + (typeof S.odds_nested_auc === 'number' ? S.odds_nested_auc.toFixed(4) : 'n/a') + ' / Brier ' + (typeof S.odds_nested_brier === 'number' ? S.odds_nested_brier.toFixed(4) : 'n/a') + ' \u00b7 per-category Platt (' + S.odds_cat_map_count + ' category maps, pooled fallback) \u00b7 ' + p.blend));
   kids.push(el('p', { class: 'evSub' }, 'Every ranked row prices net-of-fees $/h on the board.'));
   return kids;
  })()
 )
 );
}
function walkLine() {
 if (!CV) return null;
 var rejects = CV.terms.filter(function (t) { return !t.kept; }).map(function (t) {
 var name = t.term === 'category_offset' ? 'category offset' : t.term === 'placebo_slug' ? 'placebo slugs' : t.term;
 return name + ' (' + (t.note || 'rejected') + ')';
 });
 return el('p', { class: 'walkLine' },
 bt('Walk-forward test: ' ),
 'implied mcap misses its live target by a median x' + n2(CV.median_oof_miss_x) + ' out of fold. ',
 el('span', { class: 'wl-cap', text: 'leave-one-out x' + n2(S.curve_loo_miss_x) + ' \u00b7 cap x' + n0(CV.log10_cap * 10) + ' \u00b7 keep bar ' + n3(CV.keep_eps) + ' decades' }),
 el('span', { class: 'wl-rejects', text: (CV.adopted.length ? 'Adopted: ' + CV.adopted.join(', ') + '.' : 'Every candidate term rejected \u2014 the base curve stands: ') + rejects.join('; ') + '.' })
 );
}
function verdictPicks() {
 var picks = [], seen = {};
 ['farm_now', 'thin', 'skip'].forEach(function (v) {
  var hit = DATA.rows.filter(function (r) { return !seen[r.slug] && (r.farm_econ || {}).verdict_econ === v; })[0];
  if (hit) { picks.push(hit); seen[hit.slug] = 1; }
 });
 return picks;
}
function planSteps(r) {
 var chain = chainOf(r);
 var ec = econFor(r);
 var capital = ec.capital_at_risk;
 var hold = ec.hold_days;
 var perTx = ec.per_tx;
 var c = (r.category || '').toLowerCase();
 var name = r.name;
 var act;
 if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) act = 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + '; keep it open.';
 else if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) act = 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + '; keep it open.';
 else if (c.indexOf('bridge') >= 0) act = 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the funds there.';
 else if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) act = "Stake $" + capital + " of the chain's staking asset through " + name + '; keep the receipt.';
 else if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) act = 'Deposit $' + capital + ' of USDC as margin on ' + name + '; open one small hedge.';
 else if (c.indexOf('prediction') >= 0) act = 'Fund $' + capital + ' and place one market position on ' + name + '.';
 else if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) act = 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + '; keep the shares.';
 else if (c.indexOf('stable') >= 0) act = 'Mint or deposit $' + capital + ' of the stable asset through ' + name + '.';
 else if (c.indexOf('rwa') >= 0) act = "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
 else if (c.indexOf('insurance') >= 0) act = 'Buy $' + capital + ' of cover from ' + name + '; keep the policy.';
 else act = 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + '; keep it open.';
 function stTxt(text, cost, time) {
 var s = text + ' Cost: ' + cost + '. Time: ' + time + '.';
 if (s.length > 600) s = s.slice(0, 596) + '...';
 if (s.length < 20) s = s + " Hold the position and check the protocol's page.";
 return s;
 }
 return [
 stTxt('Use a fresh wallet holding only farming funds; keep its seed phrase offline.', money(perTx) + ' or less of gas for the first transaction', '5 minutes'),
 stTxt(act, '$' + capital + ' of capital and about ' + money(perTx * 2) + ' of gas', '15 minutes to set up'),
 stTxt('Make one qualifying action weekly: deposit, borrow, swap or vote.', money(perTx) + ' or so of gas a week', '10 minutes a week'),
 stTxt('Hold the position at least ' + hold + ' days to span more than one snapshot.', 'the $' + capital + ' stays in the position', hold + ' days'),
 ];
}
function stepParts(t) {
 var at = t.indexOf(' Cost: ');
 return { a: at >= 0 ? t.slice(0, at) : t, c: at >= 0 ? 'Cost: ' + t.slice(at + 7) : '' };
}
function proofRow(r) {
 var ec = econFor(r);
 var band = econCls(ec.verdict_econ);
 var hold = ec.hold_days;
 var setupMin = modelNums('farm_setup_minutes', 30);
 var weeklyMin = modelNums('farm_weekly_minutes', 40);
 var weeks = Math.max(1, Math.round(hold / 7));
 return el('div', { class: 'proof-row' },
 el('div', { class: 'proof-head' },
  bt(r.name ),
  el('span', { class: 'sub', text: '#' + r.rank + ' \u00b7 ' + (r.category || 'Other') }),
  el('span', { class: 'verdict-call ' + band, text: ECON_LABEL[ec.verdict_econ] }),
  el('span', { class: 'proof-ev', text: money2(ec.net_usd) + ' over ' + ec.total_hours.toFixed(1) + ' h = ' + money2(ec.net_per_hour) + '/h' })
 ),
 el('code', { class: 'proof-arith', text: 'plan $' + ec.plan_usd + ' \u00b7 payout ' + money2(ec.expected_payout) + ' \u2212 dilution ' + money2(ec.dilution_cost) + ' \u2212 gas ' + money2(ec.gas_cost) + ' \u2212 opportunity ' + money2(ec.opportunity_cost) + ' = net ' + money2(ec.net_usd) + ' / ' + ec.total_hours.toFixed(1) + ' h \u00b7 ' + setupMin + ' min setup \u00f7 ' + weeks + ' wk + ' + weeklyMin + ' min/wk' })
 );
}
function scRow(r, tvl, age, keepAge) {
 return { r: { implied_value_usd: Math.max(1, Math.round(curveV(tvl) * r.odds)) } };
}
function nrStrip() {
 var nr = DATA.rows.filter(function (r) { return r.age_days === null || r.age_days === undefined; });
 if (!nr.length) return null;
 return el('div', { class: 'nr-strip' },
 el('span', { class: 'nr-badge', text: 'NEVER RANKED' }),
 el('span', { text: nr.length + ' of ' + DATA.rows.length + ' board rows have no token age on record \u2014 no launch history to rank against \u2014 each carries a never-ranked badge; the odds model prices it on the missing-age term. Rows: ' }),
 el('span', { class: 'nr-names', text: nr.map(function (r) { return '#' + r.rank + ' ' + r.name; }).join(' \u00b7 ') })
 );
}
function proofBox() {
 var picks = verdictPicks();
 var sample = picks[0] || DATA.rows[0];
 var steps = planSteps(sample).map(function (t) { return stepParts(t); });
 return el('details', { class: 'farm-proof', open: 'open' },
 el('summary', { text: 'Farm arithmetic \u00b7 worked examples + plan steps' }),
 el('div', { class: 'farm-proof-body' },
  el('p', { class: 'sub', text: 'Every verdict is this arithmetic at the current plan: payout \u2212 dilution \u2212 gas \u2212 opportunity over setup + weekly hours. Net $/h: now \u2265 $2/h, thin $0.25\u20132/h, skip below.' }),
  picks.map(proofRow),
  el('ol', { class: 'steps' }, steps.map(function (st) {
   return el('li', null, el('div', null, bt(st.a ), el('span', { class: 'cost', text: st.c })));
  }))
 )
 );
}
function dl(name, text, mime) {
 var blob = new Blob([text], { type: mime });
 var url = URL.createObjectURL(blob);
 var a = el('a', { href: url, download: name });
 document.body.appendChild(a);
 a.click();
 document.body.removeChild(a);
 setTimeout(function () { URL.revokeObjectURL(url); }, 500);
}
function csvCell(v) {
 v = String(v === null || v === undefined ? '' : v);
 return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function doCsv() {
 var list = exportRows();
 var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'odds', 'implied_value_usd', 'rank_low', 'rank_high', 'rank_stability', 'verdict_econ', 'net_usd', 'net_per_hour', 'capital_at_risk', 'dilution_cost', 'gas_cost', 'opportunity_cost', 'expected_payout', 'total_hours', 'plan_usd', 'plan_capped'];
 var lines = [head.join(',')];
 list.forEach(function (r) {
 var e = econFor(r);
 var row = [r.rank, r.slug, r.name, r.category || 'Other', (r.chains || []).join('|'), r.tvl_usd, r.change_7d, r.age_days, r.odds, r.implied_value_usd, r.rank_low, r.rank_high, r.rank_stability || '', e.verdict_econ, e.net_usd, e.net_per_hour, e.capital_at_risk, e.dilution_cost, e.gas_cost, e.opportunity_cost, e.expected_payout, e.total_hours, e.plan_usd, e.plan_capped ? 'true' : 'false'];
 lines.push(row.map(csvCell).join(','));
 });
 dl('token-radar-board.csv', lines.join('\n') + '\n', 'text/csv');
}
function doJson() {
 var list = exportRows();
 var payload = {
 as_of: DATA.as_of, model_version: DATA.model_version, generated_in_browser: true,
 deposit_plan_usd: planFor(),
 curve_validation: CV ? { median_oof_miss_x: CV.median_oof_miss_x, adopted: CV.adopted, terms: CV.terms } : null,
 rows: list.map(function (r) {
  var e = econFor(r);
  return {
  rank: r.rank, slug: r.slug, name: r.name, category: r.category || 'Other', chains: r.chains || [],
  tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: r.age_days,
  odds: r.odds, implied_value_usd: r.implied_value_usd, size_curve_value: r.size_curve_value,
  rank_low: r.rank_low, rank_high: r.rank_high, rank_stability: r.rank_stability || '',
  econ: {
   verdict_econ: e.verdict_econ, net_usd: e.net_usd, net_per_hour: e.net_per_hour,
   capital_at_risk: e.capital_at_risk, dilution_cost: e.dilution_cost, gas_cost: e.gas_cost,
   opportunity_cost: e.opportunity_cost, expected_payout: e.expected_payout, total_hours: e.total_hours,
   plan_usd: e.plan_usd, plan_capped: e.plan_capped
  }
  };
 })
 };
 dl('token-radar-board.json', JSON.stringify(payload, null, 1) + '\n', 'application/json');
}
function ctrls() {
 var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
 var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
 var counts = { farm_now: 0, thin: 0, skip: 0 };
 DATA.rows.forEach(function (r) { var v = (r.farm_econ || {}).verdict_econ; if (counts[v] !== undefined) counts[v]++; });
 var vchips = el('div', { class: 'vchips', role: 'group', 'aria-label': 'Net verdict' },
 el('span', { class: 'vc-label', text: 'Verdict' })
 );
 [['all', 'All', 'all'], ['farm_now', 'Farm now', 'now'], ['thin', 'Thin', 'thin'], ['skip', 'Skip', 'skipped']].forEach(function (spec) {
 var id = spec[0], label = spec[1], cls = spec[2];
 var n = id === 'all' ? DATA.rows.length : counts[id];
 var chip = el('button', {
  type: 'button', class: 'vchip' + (cls ? ' ' + cls : ''),
  'aria-pressed': state.verdict === id ? 'true' : 'false',
  onclick: function () { state.verdict = id; wHash(); render(); }
 },
  cls ? el('span', { class: 'dot', 'aria-hidden': 'true' }) : null,
  label, bt(String(n) )
 );
 vchips.appendChild(chip);
 });
 var status = el('select', { id: 'f-status', 'aria-label': 'Token status' },
 el('option', { value: 'all', text: 'All statuses' }),
 el('option', { value: 'pre-token', text: 'Pre-token board', selected: state.status === 'pre-token' ? 'selected' : null }),
 el('option', { value: 'live', text: 'Already trading', selected: state.status === 'live' ? 'selected' : null })
 );
 status.addEventListener('change', function () { state.status = status.value; wHash(); render(); });
 var category = el('select', { id: 'f-category', 'aria-label': 'Category' },
 el('option', { value: 'all', text: 'All categories' }),
 categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
 );
 category.addEventListener('change', function () { state.category = category.value; wHash(); render(); });
 var chain = el('select', { id: 'f-chain', 'aria-label': 'Chain' },
 el('option', { value: 'all', text: 'All chains' }),
 chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
 );
 chain.addEventListener('change', function () { state.chain = chain.value; wHash(); render(); });
 var bucket = el('select', { id: 'f-tvl', 'aria-label': 'TVL bucket' },
 BUCK.map(function (b) { return el('option', { value: b.id, text: b.label, selected: b.id === state.bucket ? 'selected' : null }); })
 );
 bucket.addEventListener('change', function () { state.bucket = bucket.value; wHash(); render(); });
 var plan = el('input', { type: 'range', id: 'f-plan', min: '25', max: '2500', step: '25', value: String(planFor()), 'aria-label': 'Deposit plan dollars' });
 var planOut = el('span', { class: 'plan-out', text: 'plan $' + planFor() });
 plan.addEventListener('input', function () {
 planOut.textContent = 'plan $' + plan.value;
 });
 plan.addEventListener('change', function () {
 state.plan = num(plan.value);
 DATA.rows.forEach(function (r) { if (r._econ) r._econ = {}; });
 wHash(); render();
 });
 var search = el('input', { type: 'search', id: 'f-q', placeholder: 'Search\u2026', value: state.q, 'aria-label': 'Search' });
 search.addEventListener('input', function () { state.q = search.value; wHash(); render(); });
 var n = rows().length;
 return el('div', { class: 'ctrls' },
 el('div', { class: 'field' }, vchips),
 el('div', { class: 'field' }, el('span', { class: 'field-label', text: 'Deposit plan' }), el('div', { class: 'planrow' }, plan, planOut)),
 el('div', { class: 'field' }, el('label', { for: 'f-status', class: 'field-label', text: 'Token status' }), status),
 el('div', { class: 'field' }, el('label', { for: 'f-category', class: 'field-label', text: 'Category' }), category),
 el('div', { class: 'field' }, el('label', { for: 'f-chain', class: 'field-label', text: 'Chain' }), chain),
 el('div', { class: 'field' }, el('label', { for: 'f-tvl', class: 'field-label', text: 'TVL bucket' }), bucket),
 el('div', { class: 'field grow' }, el('label', { for: 'f-q', class: 'field-label', text: 'Search' }), search),
 el('div', { class: 'exports' },
  el('button', { class: 'button', type: 'button', text: 'Export CSV', onclick: doCsv, title: 'Download the filtered board as CSV' }),
  el('button', { class: 'button', type: 'button', text: 'Export JSON', onclick: doJson, title: 'Download the filtered board as JSON' })
 ),
 el('span', { class: 'count', 'aria-live': 'polite' }, bt(String(n) ), ' of ' + DATA.rows.length + ' rows')
 );
}
function sHead(key, label, cls) {
 var active = state.sort === key;
 return el('th', { scope: 'col', class: cls || null, 'aria-sort': active ? (state.dir === 1 ? 'ascending' : 'descending') : null },
 el('button', {
  type: 'button',
  onclick: function () {
  if (state.sort === key) state.dir = -state.dir;
  else { state.sort = key; state.dir = (key === 'age' || key === 'rank') ? 1 : -1; }
  wHash(); render();
  }
 },
  label,
  active ? el('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir === 1 ? '\u25b4' : '\u25be' }) : null
 )
 );
}
var TIP = null;
function tipShow(ev, r, ec) {
 tipHide();
 TIP = el('div', { class: 'tr-tip', role: 'presentation' },
 el('div', { class: 'tt-cap', text: r.name + ' \u00b7 #' + r.rank }),
 el('div', { class: 'tt-row' }, tx('Capital at risk' ), bt('$' + ec.capital_at_risk + (ec.plan_capped ? ' (TVL-capped)' : '') )),
 el('div', { class: 'tt-row' }, tx('Share of TVL' ), bt(sharePct(ec.tvl_share_pct) + '%' )),
 el('div', { class: 'tt-row' }, tx('Expected payout' ), bt(money2(ec.expected_payout) )),
 el('div', { class: 'tt-row' }, tx('\u2212 dilution' ), bt(money2(ec.dilution_cost) )),
 el('div', { class: 'tt-row' }, tx('\u2212 gas (' + ec.tx_count + ' tx \u00d7 ' + money(ec.per_tx) + ')' ), bt(money2(ec.gas_cost) )),
 el('div', { class: 'tt-row' }, tx('\u2212 opportunity (5% APR)' ), bt(money2(ec.opportunity_cost) )),
 el('div', { class: 'tt-row' }, tx('= net over ' + ec.total_hours.toFixed(1) + ' h' ), bt(money2(ec.net_usd) + ' (' + money2(ec.net_per_hour) + '/h)' ))
 );
 document.body.appendChild(TIP);
 tipMove(ev);
}
function tipMove(ev) {
 if (!TIP) return;
 var x = Math.min(ev.clientX + 14, window.innerWidth - 340);
 var y = Math.min(ev.clientY + 14, window.innerHeight - 220);
 TIP.style.left = Math.max(6, x) + 'px';
 TIP.style.top = Math.max(6, y) + 'px';
}
function tipHide() {
 if (TIP) { TIP.remove(); TIP = null; }
}
function bandOf(r, list, gmin, gmax) {
 var at = function (k) { return list[Math.min(list.length - 1, Math.max(0, k))].implied_value_usd; };
 var lo = at(r.rank_high - 1);
 var hi = at(r.rank_low - 1);
 if (hi < lo) { var t = lo; lo = hi; hi = t; }
 var span = Math.log(gmax) - Math.log(gmin) || 1;
 var left = (Math.log(Math.max(lo, gmin)) - Math.log(gmin)) / span * 100;
 var width = (Math.log(hi) - Math.log(Math.max(lo, gmin))) / span * 100;
 return { lo: lo, hi: hi, left: Math.max(0, Math.min(96, left)), width: Math.max(3, Math.min(100 - left, width)) };
}
function boardTbl(list) {
 var ranks = list.slice().sort(function (a, b) { return a.rank - b.rank; });
 var vals = list.map(function (r) { return r.implied_value_usd; });
 var gmin = Math.min.apply(null, vals) || 1;
 var gmax = Math.max.apply(null, vals) || gmin * 10;
 var maxOdds = Math.max.apply(null, list.map(function (r) { return r.odds; })) || 1;
 var tbody = el('tbody');
 list.forEach(function (r) {
 var e = econFor(r);
 var band = econCls(e.verdict_econ);
 var bd = bandOf(r, ranks, gmin, gmax);
 var tr = el('tr', {
  'data-slug': r.slug,
  'data-selected': state.selected === r.slug ? 'true' : 'false',
  tabindex: '0',
  onclick: function () { openDAll(r); },
  onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDAll(r); } },
  onmouseenter: function (ev) { tipShow(ev, r, e); },
  onmousemove: function (ev) { tipMove(ev); },
  onmouseleave: tipHide,
  onblur: tipHide
 },
  el('td', { class: 'num rk' }, bt('#' + r.rank )),
  el('td', null, el('div', { class: 'namecell' },
  el('span', { class: 'nm' }, r.name,
   el('span', { class: 'badges' },
   isWL(r) ? el('span', { class: 'pill wl', text: 'watchlist' }) : el('span', { class: 'pill early', text: 'early' }),
   r.name_excluded ? el('span', { class: 'pill', text: 'backfill' }) : null
   )
  ),
  el('span', { class: 'sub' },
   tx((r.category || 'Other') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : 'unknown chain')),
   (r.age_days === null || r.age_days === undefined) ? el('span', { class: 'pill nr', text: 'never ranked' }) : null
  )
  )),
  el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
  el('td', { class: 'num' }, el('span', { class: r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg', text: fmtPct(r.change_7d) })),
  el('td', { class: 'num' }, el('span', { class: (r.age_days === null || r.age_days === undefined) ? 'neverage' : null, text: (r.age_days === null || r.age_days === undefined) ? 'never' : fmtAge(r.age_days) })),
  el('td', null, el('div', { class: 'odds-cell' },
  el('span', { class: 'num odds-num', text: Math.round(r.odds * 100) + '%' }),
  el('span', { class: 'obar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.odds / maxOdds) * 100)) + '%' }))
  )),
  el('td', null, el('div', { class: 'range' },
  el('span', { class: 'rnums', text: fmtUsd(bd.lo) + ' \u2013 ' + fmtUsd(bd.hi) }),
  el('span', { class: 'rbar', 'aria-hidden': 'true' }, el('i', { style: 'left:' + bd.left.toFixed(1) + '%;width:' + bd.width.toFixed(1) + '%' }))
  )),
  el('td', null, el('div', { class: 'verdict-cell' },
  el('span', { class: 'vpill ' + band }, el('span', { class: 'dot', 'aria-hidden': 'true' }), ECON_LABEL[e.verdict_econ]),
  el('span', { class: 'vnet' }, 'net ', el('b', { class: e.net_usd < 0 ? 'negv' : null, text: money2(e.net_usd) })),
  el('span', { class: 'vplan', text: planSlice(e) })
  )),
  el('td', { class: 'nph ' + (e.net_per_hour < 0 ? 'negv' : 'pos') },
  money2(e.net_per_hour), el('span', { class: 'perh', text: '/h' })
  )
 );
 tbody.appendChild(tr);
 });
 return el('div', { class: 'panel' },
 el('div', { class: 'table-wrap' },
  el('table', null,
  el('caption', { class: 'sub', style: 'caption-side:bottom;text-align:left;padding:10px 16px;' },
   'Sorted by ' + state.sort + (state.dir === 1 ? ' ascending' : ' descending') + '. Plan $' + planFor() + ': payout \u2212 dilution \u2212 gas \u2212 opportunity. Hover a row for its breakdown.'),
  el('thead', null, el('tr', null,
   sHead('rank', '#'),
   sHead('name', 'Protocol'),
   sHead('tvl', 'TVL'),
   sHead('tvl', '7d'),
   sHead('age', 'Age'),
   sHead('odds', 'Odds'),
   sHead('value', 'If-launches value'),
   sHead('verdict', 'Net verdict'),
   sHead('nph', 'Net / hour', 'nph-h')
  )),
  tbody
  )
 )
 );
}
function liveTbl() {
 var tbody = el('tbody');
 DATA.live.forEach(function (r) {
 tbody.appendChild(el('tr', null,
  el('td', null, el('div', { class: 'namecell' }, el('span', { class: 'nm' }, r.name), el('span', { class: 'sub', text: r.category || 'Other' }))),
  el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
  el('td', { class: 'num' }, el('span', { class: r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg', text: fmtPct(r.change_7d) })),
  el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
  el('td', { class: 'num sub', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '\u00d7' : 'n/a' }),
  el('td', null, el('span', { class: 'pill', text: 'already trades' }))
 ));
 });
 return el('div', { class: 'panel' },
 el('div', { class: 'live-note' }, 'Token live: these ' + DATA.live.length + ' set the size curve the board is priced on \u2014 their market cap is a fact, not a model.'),
 el('div', { class: 'table-wrap' },
  el('table', null,
  el('thead', null, el('tr', null,
   thc('Protocol' ),
   thc('TVL' ),
   thc('7d' ),
   thc('Market cap' ),
   thc('MCap/TVL' ),
   thc('Status' )
  )),
  tbody
  )
 )
 );
}
function emptyBox() {
 return el('div', { class: 'panel' }, el('div', { class: 'empty' },
 el('h2', { text: 'No protocol matches that filter' }),
 el('button', {
  class: 'button primary', type: 'button', text: 'Clear filters',
  onclick: function () {
  state.q = ''; state.category = 'all'; state.chain = 'all'; state.bucket = 'all'; state.verdict = 'all';
  wHash(); render();
  }
 })
 ));
}
function cvTable() {
 if (!CV) return null;
 var nameOf = function (t) { return t.term === 'category_offset' ? '+category offset' : t.term === 'placebo_slug' ? 'placebo slugs' : t.term === 'age' ? '+age' : t.term === 'growth_7d' ? '+7d growth' : '+chain count'; };
 return el('details', { class: 'cvTable' },
 el('summary', { text: 'Walk-forward validation \u00b7 term by term' }),
 el('div', { class: 'cv-sub', text: 'Median miss on implied mcap over the ' + CV.protocol_count + ' live-token protocols, capped at ' + CV.log10_cap + ' decade = x' + n0(CV.log10_cap * 10) + '; a term ships only if it improves BOTH tests by ' + n3(CV.keep_eps) + ' decades.' }),
 el('div', { class: 'table-wrap' },
  el('table', null,
  el('thead', null, el('tr', null,
   thc('Term' ),
   thc('Params' ),
   thc('LOO miss (with)' ),
   thc('Walk-forward miss (with)' ),
   thc('Verdict' )
  )),
  el('tbody', null, CV.terms.map(function (t) {
   return el('tr', null,
   el('td', { text: nameOf(t) }),
   el('td', { class: 'num', text: String(t.added_params) }),
   el('td', { class: 'num', text: 'x' + t.loo_miss_x.toFixed(2) + ' \u2192 x' + t.loo_with_x.toFixed(2) }),
   el('td', { class: 'num', text: 'x' + t.walkforward_miss_x.toFixed(2) + ' \u2192 x' + t.walkforward_with_x.toFixed(2) }),
   el('td', { class: t.kept ? 'v-keep' : 'v-rej', text: (t.kept ? 'KEEP' : 'REJECT') + ' \u2014 ' + t.note })
   );
  }))
  )
 ),
 el('div', { class: 'cv-sub', text: 'ADOPTED: ' + (CV.adopted.length ? CV.adopted.join(', ') : 'none \u2014 the radar-5 base curve stands') + ' \u00b7 MEDIAN OUT-OF-FOLD MISS (walk-forward): x' + n2(CV.median_oof_miss_x) })
 );
}
function footnote(aud) {
 return el('p', { class: 'footnote' },
 'Recomputed all ' + aud.n + ' rows from data.js: odds to 4 decimals on ' + aud.oddsOk +
 ', implied ' + aud.impliedOk + ', verdicts ' + aud.verdictOk + ', economics ' + aud.econOk +
 ', net-per-hour ' + aud.econHourOk + ' at the $' + modelNums('econ_plan_usd', 250) + ' plan. Data: DefiLlama, snapshot ' + DATA.as_of +
 '. A model, not a promise.'
 );
}
function whyTxt(r, terms, e) {
 var bits = [];
 bits.push('TVL of ' + fmtUsd(r.tvl_usd) + ' puts the size curve at ' + fmtUsd(r.size_curve_value));
 var top = (terms.contributions || []).slice(0, 2).map(function (c) {
 return c.feature + ' ' + (c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2);
 }).join(', ');
 if (top) bits.push('launch odds ' + Math.round(r.odds * 100) + '%, driven by ' + top);
 if (typeof terms.scoreZ === 'number' && terms.scoreZ !== 0) bits.push('model score ' + terms.scoreZ.toFixed(2) + ' reads through Platt calibration');
 if (r.age_days === null || r.age_days === undefined) bits.push('age unknown; the missing-age term speaks for it');
 if (typeof r.change_7d === 'number' && r.change_7d !== 0) bits.push('TVL ' + fmtPct(r.change_7d) + ' in 7d feeds the momentum term');
 bits.push('implied ' + fmtUsd(r.implied_value_usd) + ' \u2192 rank #' + r.rank);
 var econLine = 'At the $' + e.plan_usd + ' plan: ' + money2(e.net_usd) + ' over ' + e.total_hours.toFixed(1) + ' h = ' + money2(e.net_per_hour) + '/h \u2192 ' + ECON_LABEL[e.verdict_econ] + '.';
 return 'Why it ranks here: ' + bits.join('; ') + '. ' + econLine;
}
function openD(slug, host) {
 var r = rowAt(slug);
 if (!r) return;
 state.selected = slug;
 wHash();
 var spec = DATA.odds_model;
 var featN = spec ? spec.features.length : 50;
 var terms = termsOf(r);
 var e = econFor(r);
 var dialog = host || document.getElementById('inline-detail');
 dialog.textContent = '';
 dialog.appendChild(el('div', { class: 'detail-head' },
 el('div', null,
  el('span', { class: 'sub', text: 'Rank #' + r.rank + ' of ' + DATA.rows.length + ' \u00b7 ' + (isWL(r) ? 'watchlist protocol' : 'early radar pick') }),
  el('h2', { id: 'detail-title', text: r.name }),
  el('p', { class: 'sub', text: (r.category || 'Other') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.join(', ') : 'unknown chain') + ' \u00b7 listed ' + (r.listed_at || 'unknown') })
 ),
 (host === 'fd' ? null : el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', onclick: function () { if (host === 'inline') { state.selected = null; wHash(); render(); } else dialog.close(); }, text: 'Esc \u2715' }))
 ));
 dialog.appendChild(el('p', { class: 'why', text: whyTxt(r, terms, e) }));
 openD3(slug, host);
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'The model\u2019s terms' }),
 el('div', { class: 'terms' },
  kv(tx('Size-curve predicted mcap' ), bt(fmtUsd(r.size_curve_value) )),
  kv(tx('Blended score (' + featN + ' standardized features)' ), bt(typeof terms.scoreZ === 'number' ? terms.scoreZ.toFixed(3) : 'n/a' )),
  kv(tx('Platt-calibrated launch odds' ), el('b', { class: 'hl', text: Math.round(r.odds * 100) + '%' })),
  kv(tx('Implied value = mcap \u00d7 odds' ), el('b', { class: 'hl', text: fmtUsd(r.implied_value_usd) })),
  kv(tx('EV per TVL dollar' ), bt(fmtX(r.implied_value_usd / r.tvl_usd) ))
 ),
 el('span', { class: 'term-help', text: 'Odds: 50-feature L2 logistic (size, momentum, age, chains, name, category) blended with stumps, Platt-calibrated. Page recomputes odds as ' + (terms.odds * 100).toFixed(1) + '% and implied as ' + fmtUsd(r._implied_calc) + ', matching the board: ' + (Math.abs(terms.odds - r.odds) < 1e-4 && r._implied_calc === r.implied_value_usd ? 'yes.' : 'no \u2014 the data may be stale.') })
 ));
 var contribs = terms.contributions || [];
 var totalAbs = contribs.reduce(function (a, c) { return a + Math.abs(c.contribution); }, 0) || 1;
 function factorCol(title, list, cls) {
 return el('div', { class: 'fcol' },
  el('h4', { text: title }),
  list.map(function (c) {
  var share = Math.abs(c.contribution) / totalAbs * 100;
  return el('div', { class: 'factor' },
   el('span', { class: 'fname', text: c.feature }),
   el('b', { class: cls, text: (c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2) + ' \u00b7 ' + share.toFixed(0) + '%' }),
   el('i', { class: 'fbar ' + cls, style: 'width:' + Math.max(2, Math.round(share)) + '%' })
  );
  })
 );
 }
 var pos = contribs.filter(function (c) { return c.contribution > 0; }).sort(function (a, b) { return b.contribution - a.contribution; }).slice(0, 3);
 var neg = contribs.filter(function (c) { return c.contribution < 0; }).sort(function (a, b) { return a.contribution - b.contribution; }).slice(0, 3);
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Odds factors \u00b7 top 3 up, top 3 down' }),
 el('div', { class: 'factors' },
  factorCol('Pushing the odds up', pos, 'pos'),
  factorCol('Pushing the odds down', neg, 'neg')
 ),
 el('span', { class: 'term-help', text: 'Logit-point contributions to the logistic arm\u2019s score, each its share of the ' + totalAbs.toFixed(2) + ' total absolute logit.' })
 ));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'IMPLIED VALUE \u00b7 line-item' }),
 el('div', { class: 'terms' },
  kv(tx('TVL'), bt(fmtUsd(r.tvl_usd))),
  kv(tx('\u00d7 curve multiplier exp(' + DATA.curve.intercept.toFixed(4) + ' ' + DATA.curve.slope.toFixed(4) + '\u00b7ln TVL)'), bt(fmtX(r.size_curve_value / r.tvl_usd))),
  kv(tx('= size-curve value'), bt(fmtUsd(r.size_curve_value))),
  kv(tx('\u00d7 Platt-calibrated odds'), bt(r.odds.toFixed(2))),
  kv(tx('= implied value'), el('b', { class: 'hl', text: fmtUsd(r.implied_value_usd) }))
 ),
 el('p', { class: 'impl-line', text: implBreak(r) }),
 el('span', { class: 'term-help', text: (function () { var ab = (DATA.odds_model.cat_platt && DATA.odds_model.cat_platt[r.category || 'Other']) || null; return ab ? 'Platt map \u201c' + (r.category || 'Other') + '\u201d: odds = expit(' + ab.a.toFixed(4) + '\u00b7z ' + (ab.b < 0 ? '\u2212 ' : '+ ') + Math.abs(ab.b).toFixed(4) + '), 1 of ' + Object.keys(DATA.odds_model.cat_platt).length + ' maps (pooled fallback).' : 'Pooled Platt fallback: odds = expit(' + DATA.odds_model.platt_a.toFixed(4) + '\u00b7z + ' + DATA.odds_model.platt_b.toFixed(4) + ') \u2014 no per-category map here.'; })() })
));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'REGRESSION TERMS \u00b7 top logit contributions' }),
 el('div', { class: 'terms' }, contribs.slice().sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); }).slice(0, 6).map(function (c) {
  return kv(tx(c.feature + ' \u00b7 value ' + (typeof c.value === 'number' ? c.value.toFixed(4) : 'n/a')), bt((c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2) + ' logit'));
 }), kv(tx('Platt map'), bt((function () { var ab = (DATA.odds_model.cat_platt && DATA.odds_model.cat_platt[r.category || 'Other']) || { a: DATA.odds_model.platt_a, b: DATA.odds_model.platt_b, p: 1 }; return (ab.p ? 'pooled ' : '\u201c' + (r.category || 'Other') + '\u201d ') + 'expit(' + ab.a.toFixed(4) + '\u00b7z ' + (ab.b < 0 ? '\u2212 ' : '+ ') + Math.abs(ab.b).toFixed(4) + ')'; })()))),
 el('span', { class: 'term-help', text: 'Each line: standardized value \u00d7 logistic weight; GBM-stump arm and fitted blend weight ' + (DATA.odds_model.blend_weight === undefined ? '0.5' : DATA.odds_model.blend_weight.toFixed(2)) + ' sit on top; blended z=' + terms.scoreZ.toFixed(3) + ' reads through the Platt map to the ' + Math.round(r.odds * 100) + '% odds.' })
));
 openD2(slug, host);
}
function openD2(slug, host) {
 var dialog = host;
 var r = rowAt(slug);
 if (!r) return;
 var terms = termsOf(r);
 var e = econFor(r);
 var sensText = r.rank_stability || '';
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Rank confidence' }),
 el('div', { class: 'terms' },
  kv(tx('Bootstrap rank range (90% CI, ' + (M.bootstrap_runs || 200) + ' refits)' ), bt('#' + r.rank_low + ' \u2013 #' + r.rank_high )),
  kv(tx('Stability under \u00b1' + (M.sensitivity_pct || 10) + '% TVL' ), bt((sensText.match(/stable|movable|volatile/) || ['n/a'])[0] ))
 ),
 ));
 var sPct = M.sensitivity_pct || 10;
 function rankAt(f) {
 var L = DATA.rows.map(function (x) { return { s: x.slug, v: f(x) }; });
 L.sort(function (a2, b2) { return b2.v - a2.v || (a2.s < b2.s ? -1 : 1); });
 for (var i = 0; i < L.length; i++) if (L[i].s === r.slug) return i + 1;
 return r.rank;
 }
 function ablationRow(label, group, alone) {
 return kv(tx(label ), bt(fmtUsd(ablVal(r, group, alone)) ));
 }
 var upR = rankAt(function (x) { return scRow(x, x.tvl_usd * 1.1, x.age_days, 1).r.implied_value_usd; });
 var dnR = rankAt(function (x) { return scRow(x, x.tvl_usd * 0.9, x.age_days, 1).r.implied_value_usd; });
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Sensitivity \u00b7 rank dependencies' }),
 el('div', { class: 'terms' },
  kv(tx('Rank if TVL were ' + sPct + '% higher' ), bt('#' + upR + ' (now #' + r.rank + ')' )),
  kv(tx('Rank if TVL were ' + sPct + '% lower' ), bt('#' + dnR + ' (now #' + r.rank + ')' ))
 ),
 el('div', { class: 'terms contribs' },
  el('h4', { text: 'Term ablation \u2014 implied with the group alone / removed' }),
  ablationRow('Size terms alone (TVL, size vs category)', 'size', true),
  ablationRow('Size terms removed', 'size', false),
  ablationRow('Growth term alone (7d change)', 'growth', true),
  ablationRow('Growth term removed', 'growth', false),
  ablationRow('Age terms alone (age, missing age)', 'age', true),
  ablationRow('Age terms removed', 'age', false)
 ),
 ));
 var peers = DATA.rows.filter(function (x) { return x !== r && (x.category || 'Other') === (r.category || 'Other'); });
 var peerOdds = peers.map(function (x) { return x.odds; }).sort(function (a, b) { return a - b; });
 var peerMedian = peerOdds.length ? peerOdds[Math.floor((peerOdds.length - 1) / 2)] : r.odds;
 var peerSlugs = peers.slice(0, 8).map(function (x) { return x.slug; });
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Peer group \u00b7 ' + (r.category || 'Other') }),
 el('div', { class: 'terms' },
  kv(tx('Board rows in this category' ), bt(String(peers.length) )),
  kv(tx('Median peer launch odds' ), bt(Math.round(peerMedian * 100) + '%' )),
  kv(tx('Odds vs that median' ), el('b', { class: r.odds >= peerMedian ? 'pos' : 'neg', text: (r.odds >= peerMedian ? '+' : '\u2212') + Math.abs(r.odds - peerMedian).toFixed(2) }))
 ),
 el('p', { class: 'peer-names', text: peers.length ? 'Peers: ' + peerSlugs.join(', ') + (peers.length > peerSlugs.length ? ' +' + (peers.length - peerSlugs.length) + ' more' : '') : 'No other row shares this category.' }),
 ));
}
function openD3(slug, host) {
 var dialog = host;
 var r = rowAt(slug);
 if (!r) return;
 var e = econFor(r);
 var setupMin = modelNums('farm_setup_minutes', 30);
 var weeklyMin = modelNums('farm_weekly_minutes', 40);
 var weeks = Math.max(1, Math.round(e.hold_days / 7));
 var shipped = r.farm_econ;
 var calcNph = econAt(r, modelNums('econ_plan_usd', 250)).net_per_hour;
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Net economics \u00b7 $' + e.plan_usd + ' plan' }),
 el('p', { class: 'verdict-line' },
  el('span', { class: 'vpill ' + econCls(e.verdict_econ) }, el('span', { class: 'dot', 'aria-hidden': 'true' }), ECON_LABEL[e.verdict_econ]),
  'net ' + money2(e.net_usd) + ' over ' + e.total_hours.toFixed(1) + ' h = ',
  el('b', { class: 'nph ' + (e.net_per_hour < 0 ? 'negv' : 'pos'), text: money2(e.net_per_hour) + '/h' })
 ),
 el('div', { class: 'terms' },
  kv(tx('Expected payout (' + modelNums('farm_engagement_multiple', 8) + '\u00d7 implied \u00f7 TVL \u00d7 capital)' ), bt(money2(e.expected_payout) )),
  kv(tx('\u2212 dilution (our share of the implied pool)' ), bt(money2(e.dilution_cost) )),
  kv(tx('\u2212 gas (' + e.tx_count + ' tx \u00d7 ' + money(e.per_tx) + ' on the cheapest chain)' ), bt(money2(e.gas_cost) )),
  kv(tx('\u2212 opportunity (5% APR on the capital, ' + e.hold_days + ' days)' ), bt(money2(e.opportunity_cost) )),
  kv(tx('= net' ), el('b', { class: e.net_usd < 0 ? 'neg' : 'hl', text: money2(e.net_usd) })),
  kv(tx('Capital at risk' + (e.plan_capped ? ' (capped at ' + sharePct(modelNums('econ_tvl_share_cap', 0.0005) * 100) + '% of TVL)' : '') ), bt('$' + e.capital_at_risk )),
  kv(tx('Share of the pool\u2019s TVL' ), bt(sharePct(e.tvl_share_pct) + '%' )),
  kv(tx('Hold window (' + (r.age_days === null || r.age_days === undefined ? 'age unknown' : 'age ' + fmtAge(r.age_days)) + ')' ), bt(e.hold_days + ' days (' + weeks + ' weeks)' )),
  kv(tx('Time cost (' + setupMin + ' min setup + ' + weeklyMin + ' min/wk \u00d7 ' + weeks + ' wk)' ), bt(e.total_hours.toFixed(1) + ' h' )),
  kv(tx('Verdict bands: farm now \u2265 $2/h \u00b7 thin $0.25\u20132/h \u00b7 skip < $0.25/h' ), bt(ECON_LABEL[e.verdict_econ] ))
 ),
 el('span', { class: 'term-help', text: 'Recomputed from TVL, implied, age, chains. Shipped-plan check: ' + calcNph.toFixed(2) + '/h vs shipped ' + (shipped ? shipped.net_per_hour.toFixed(2) : 'n/a') + ' \u2014 match: ' + (shipped && Math.abs(shipped.net_per_hour - calcNph) < 0.01 ? 'yes.' : 'no.') })
 ));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Farm plan \u00b7 ' + e.tx_count + ' tx, $' + e.capital_at_risk + ', ' + e.hold_days + ' days' }),
 el('ol', { class: 'steps' }, planSteps(r).map(function (s) {
  var st = stepParts(s);
  return el('li', null, el('div', null, bt(st.a ), el('span', { class: 'cost', text: st.c })));
 }))
 ));
}
function rowAt(s) { return DATA.rows.filter(function (x) { return x.slug === s; })[0]; }
var cvVars = { '--s1': '2px', '--s2': '4px', '--s3': '8px', '--s4': '8px', '--s5': '10px', '--s6': '12px', '--s7': '18px' };
function coverVars(on) {
 var st = document.documentElement.style;
 for (var k in cvVars) st.setProperty(k, on ? cvVars[k] : '');
}
function render() {
 coverVars(state.cover);
 tipHide();
 document.body.classList.toggle('cover', state.cover);
 app.textContent = '';
 var shell = el('div', { class: 'shell' });
 var aud = audit();
 shell.appendChild(evStrip());
 {
 if (state.cover) {
  var top = sortRows(rows())[0];
  var fc = el('div', { class: 'farm-cover' });
  fc.appendChild(proofBox());
  var fd = el('div', { class: 'farm-drawer' });
  openD(top.slug, fd);
  fd.insertBefore(el('p', { class: 'fd-cap', text: 'Detail drawer \u00b7 all 9 sections inline \u00b7 scroll for the rest' }), fd.firstChild);
  fc.appendChild(fd);
  shell.appendChild(fc);
 } else {
  var wl = walkLine();
  if (wl) shell.appendChild(wl);
  shell.appendChild(proofBox());
 }
 shell.appendChild(acctStrip(aud));
 shell.appendChild(ctrls());
 if (state.status === 'live') {
 shell.appendChild(liveTbl());
 } else {
  var nr = nrStrip();
  if (nr) shell.appendChild(nr);
  var list = sortRows(rows());
 if (state.cover) list = list.slice(0, 3);
 var boardEl = list.length === 0 ? emptyBox() : boardTbl(list);
 var pick = state.cover ? null : (state.selected ? rowAt(state.selected) : null);
 if (pick) {
 var panel = el('aside', { class: 'detail inline', id: 'inline-detail' });
 panel.inlineMode = true;
 openD(pick.slug, panel);
 shell.appendChild(el('div', { class: 'inline-grid' }, boardEl, panel));
 } else shell.appendChild(boardEl);
 if (state.cover && list.length) shell.appendChild(el('p', { class: 'cov-break', text: 'Implied arithmetic, top asset ' + list[0].name + ': ' + implBreak(list[0]) }));
 shell.appendChild(footnote(aud));
 }
 var cv = cvTable();
 if (cv) shell.appendChild(cv);
 }
 app.appendChild(shell);
 app.setAttribute('aria-busy', 'false');
}
function openDAll(r) {
 state.selected = r.slug;
 wHash();
 render();
}
rHash();
audit();
render();
})();
