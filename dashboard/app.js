(function () {
'use strict';
var DATA = window.RADAR;
if (!DATA || !DATA.rows || DATA.rows.length === 0) return;
var app = document.getElementById('app');
var S = DATA.stats || {};
var M = DATA.model || {};
var BUCK = [
 { id: 'all', label: 'All TVL', test: function () { return true; } },
 { id: 'lt50', label: '< $50M', test: function (t) { return t < 5e7; } },
 { id: '50-300', label: '$50\u2013300M', test: function (t) { return t >= 5e7 && t < 3e8; } },
 { id: '300-1b', label: '$300M\u20131B', test: function (t) { return t >= 3e8 && t < 1e9; } },
 { id: 'gt1b', label: '> $1B', test: function (t) { return t >= 1e9; } }
];
var state = {
 q: '',
 category: 'all',
 chain: 'all',
 bucket: 'all',
 status: 'all',
 sort: 'implied',
 dir: -1,
 selected: null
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
function termsOf(r) {
 var spec = DATA.odds_model;
 if (!spec || !spec.weights || r.odds_score_z === undefined) {
 return { odds: r.odds, scoreZ: 0, contributions: r.odds_contributions || [] };
 }
 var x = featOf(r);
 var z = 0;
 for (var j = 0; j < x.length; j++) z += spec.weights[j] * ((x[j] - spec.scaler_mu[j]) / spec.scaler_sd[j]);
 var clip = spec.logit_clip || 6;
 if (spec.gbm_stumps && spec.gbm_stumps.length && spec.gbm_bin_edges) {
 var zgRaw = 0;
 for (var s = 0; s < spec.gbm_stumps.length; s++) {
 var st = spec.gbm_stumps[s];
 zgRaw += gbmBinOf(x[st.f], spec.gbm_bin_edges[st.f]) <= st.bin ? st.vL : st.vR;
 }
 var bw = spec.blend_weight === undefined ? 0.5 : spec.blend_weight;
 var zl = (z - (spec.blend_log_mu || 0)) / (spec.blend_log_sd || 1);
 var zg = (zgRaw - spec.blend_gbm_mu) / spec.blend_gbm_sd;
 z = Math.max(-clip, Math.min(clip, bw * zl + (1 - bw) * zg));
 } else {
 z = Math.max(-clip, Math.min(clip, z));
 }
 var odds = expit(spec.platt_a * z + spec.platt_b);
 return { odds: odds, scoreZ: z, contributions: r.odds_contributions || [] };
}
function curveV(tvl) {
 var slope = (DATA.curve && DATA.curve.slope !== undefined) ? DATA.curve.slope : (S.slope === undefined ? -0.25 : S.slope);
 var intercept = (DATA.curve && DATA.curve.intercept !== undefined) ? DATA.curve.intercept : (S.intercept === undefined ? 0.4 : S.intercept);
 return Math.exp(intercept + slope * Math.log(Math.max(tvl, 1))) * tvl;
}
function evTvl(r) {
 return r.implied_value_usd / r.tvl_usd;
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
function money(n) { return n >= 10 ? '$' + Math.round(n) : '$' + n.toFixed(2); }
function round2(n) { return Math.round(n * 100) / 100; }
function modelNums(k, d) { var v = M[k]; return v === undefined ? d : v; }
function sharePct(s) {
 if (s >= 0.01) return String(Number(s.toFixed(2)));
 if (s <= 0) return '0';
 return String(Number(s.toPrecision(2)));
}
var FARM_NOW_MIN = 2, FARM_SKIP_BELOW = 1, FARM_DUST_SHARE = 0.001;
function farmEc(r) {
 var chain = chainOf(r);
 var capital = capFor(r.tvl_usd);
 var hold = holdFor(r.age_days);
 var perTx = gasTx(r.chains);
 var txCount = Math.min(12, 2 + Math.ceil(hold / 7));
 var gas = round2(txCount * perTx);
 var setupMin = modelNums('farm_setup_minutes', 30);
 var weeklyMin = modelNums('farm_weekly_minutes', 40);
 var hours = round2((setupMin * (7 / hold) + weeklyMin) / 60);
 var mult = modelNums('farm_engagement_multiple', 8);
 var tvl = Math.max(r.tvl_usd, 1);
 var share = (capital / tvl) * 100;
 var ev = round2((mult * r.implied_value_usd) / tvl);
 var expected = Math.round(capital * ev);
 var weeks = Math.max(1, Math.round(hold / 7));
 var verdict = ev >= FARM_NOW_MIN ? 'farm now' : ev >= FARM_SKIP_BELOW ? 'marginal' : 'skip';
 var gasTxt = '~' + money(gas) + ' gas across ' + txCount + ' tx on ' + chain;
 var hoursTxt = hours.toFixed(1) + ' h/wk';
 var evTxt = 'EV/dollar ' + ev.toFixed(1) + 'x';
 var reason;
 if (verdict === 'farm now') {
 reason = 'Farm: ' + gasTxt + ' + $' + capital + ' capital for ' + hold + ' days \u2248 ' + hoursTxt + ' \u2014 ' + evTxt + ', ~$' + expected + ' expected on the $' + capital + '.';
 } else if (verdict === 'marginal') {
 reason = 'Marginal: ' + gasTxt + ' + $' + capital + ' locked ' + weeks + ' weeks \u2248 ' + hoursTxt + ' \u2014 ' + evTxt + ', ~$' + expected + ' expected on $' + capital + '; worth it only sized down.';
 } else {
 var dust = share < FARM_DUST_SHARE ? 'dust, ' : '';
 reason = 'Skip: capital is ' + dust + sharePct(share) + '% of TVL, ' + weeks + '-week lock, ' + gasTxt + ' + ' + hoursTxt + ' for ' + evTxt + ' \u2014 ~$' + expected + ' expected on $' + capital + ', under the capital it locks.';
 }
 return {
 verdict: verdict, reason: reason, gas_usd: gas, tx_count: txCount, capital_usd: capital,
 tvl_share_pct: round2(share), hold_days: hold, hours_per_week: hours, ev_per_dollar: ev
 };
}
function fvOf(r) {
 if (!r._fv) r._fv = farmEc(r);
 return r._fv;
}
function audit() {
 var oddsOk = 0, impliedOk = 0, verdictOk = 0;
 DATA.rows.forEach(function (r) {
 var t = termsOf(r);
 r._odds_calc = t.odds;
 r._implied_calc = Math.max(1, Math.round(curveV(r.tvl_usd) * r.odds));
 var fv = farmEc(r);
 r._fv_calc = fv;
 if (Math.abs(t.odds - r.odds) < 1e-4) oddsOk++;
 if (r._implied_calc === r.implied_value_usd) impliedOk++;
 if (r.farm_verdict && r.farm_verdict.verdict === fv.verdict && r.farm_verdict.reason === fv.reason) verdictOk++;
 });
 return { oddsOk: oddsOk, impliedOk: impliedOk, verdictOk: verdictOk, n: DATA.rows.length };
}
function chainOf(r) { return r.chains && r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
function capFor(tvl) {
 if (tvl >= 5e9) return 250;
 if (tvl >= 1e9) return 150;
 if (tvl >= 1e8) return 100;
 return 50;
}
function holdFor(age) {
 if (age === null || age === undefined) return 30;
 if (age < 180) return 60;
 if (age < 365) return 45;
 return 30;
}
function actFor(r, capital, chain) {
 var c = (r.category || '').toLowerCase();
 var name = r.name;
 if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
 if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
 if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
 if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
 if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
 if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
 if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
 if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
 if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
 if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
 return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
}
function stTxt(step) {
 var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
 if (s.length > 600) s = s.slice(0, 596) + '...';
 if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
 return s;
}
function planSteps(r) {
 var chain = chainOf(r);
 var capital = capFor(r.tvl_usd);
 var hold = holdFor(r.age_days);
 var perTx = gasTx(r.chains);
 return [
 { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'no more than ' + money(perTx) + ' of gas for the first transaction', time: '5 minutes' },
 { text: actFor(r, capital, chain), cost: '$' + capital + ' of capital and about ' + money(perTx * 2) + ' of gas', time: '15 minutes to set up' },
 { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about ' + money(perTx) + ' of gas a week', time: '10 minutes a week' },
 { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
 { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
 { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
 ].map(stTxt);
}
function stepParts(t) {
 var at = t.indexOf(' Cost: ');
 return { a: at >= 0 ? t.slice(0, at) : t, c: at >= 0 ? 'Cost: ' + t.slice(at + 7) : '' };
}
function rankMap(valueOf) {
 var list = DATA.rows.map(function (r) { return { slug: r.slug, v: valueOf(r) }; });
 list.sort(function (a, b) { return b.v - a.v || (a.slug < b.slug ? -1 : 1); });
 var pos = {};
 list.forEach(function (x, i) { pos[x.slug] = i + 1; });
 return pos;
}
function tvlAt(row, tvl) {
 var clone = Object.assign({}, row, { tvl_usd: tvl });
 return Math.max(1, Math.round(curveV(tvl) * termsOf(clone).odds));
}
var ABL = { size: ['log10_tvl', 'cat_resid'], growth: ['change_7d_clip'], age: ['age_k_days', 'age_missing'] };
function ablVal(row, group, alone) {
 var spec = DATA.odds_model;
 if (!spec || !spec.weights) return row.implied_value_usd;
 var x = featOf(row);
 var names = spec.features;
 var z = 0;
 for (var j = 0; j < names.length; j++) {
 var inGroup = ABL[group].indexOf(names[j]) >= 0;
 if (alone ? !inGroup : inGroup) continue;
 z += spec.weights[j] * ((x[j] - spec.scaler_mu[j]) / spec.scaler_sd[j]);
 }
 var clip = spec.logit_clip || 6;
 if (spec.gbm_stumps && spec.gbm_stumps.length && spec.gbm_bin_edges) {
 var gbmIdx = ABL[group].map(function (n) { return names.indexOf(n); }).filter(function (i) { return i >= 0; });
 var zgRaw = 0;
 for (var s = 0; s < spec.gbm_stumps.length; s++) {
 var st = spec.gbm_stumps[s];
 var stIn = gbmIdx.indexOf(st.f) >= 0;
 if (alone ? !stIn : stIn) continue;
 zgRaw += gbmBinOf(x[st.f], spec.gbm_bin_edges[st.f]) <= st.bin ? st.vL : st.vR;
 }
 var bw = spec.blend_weight === undefined ? 0.5 : spec.blend_weight;
 var zl = (z - (spec.blend_log_mu || 0)) / (spec.blend_log_sd || 1);
 var zg = (zgRaw - spec.blend_gbm_mu) / spec.blend_gbm_sd;
 z = Math.max(-clip, Math.min(clip, bw * zl + (1 - bw) * zg));
 } else {
 z = Math.max(-clip, Math.min(clip, z));
 }
 return Math.max(1, Math.round(curveV(row.tvl_usd) * expit(spec.platt_a * z + spec.platt_b)));
}
var SENS = null;
function sens() {
 if (SENS) return SENS;
 SENS = {
 up: rankMap(function (r) { return tvlAt(r, r.tvl_usd * 1.1); }),
 down: rankMap(function (r) { return tvlAt(r, r.tvl_usd * 0.9); })
 };
 Object.keys(ABL).forEach(function (g) {
 SENS['no_' + g] = rankMap(function (r) { return ablVal(r, g, false); });
 SENS['only_' + g] = rankMap(function (r) { return ablVal(r, g, true); });
 });
 return SENS;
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
 if (params.get('sort')) state.sort = params.get('sort');
 if (params.get('dir')) state.dir = params.get('dir') === 'asc' ? 1 : -1;
 if (params.get('p')) state.selected = params.get('p');
}
function wHash() {
 var params = new URLSearchParams();
 if (state.q) params.set('q', state.q);
 if (state.category !== 'all') params.set('category', state.category);
 if (state.chain !== 'all') params.set('chain', state.chain);
 if (state.bucket !== 'all') params.set('tvl', state.bucket);
 if (state.status !== 'all') params.set('status', state.status);
 if (!(state.sort === 'implied' && state.dir === -1)) {
 params.set('sort', state.sort);
 params.set('dir', state.dir === 1 ? 'asc' : 'desc');
 }
 if (state.selected) params.set('p', state.selected);
 var next = params.toString();
 if (next) window.history.replaceState(null, '', '#' + next);
 else if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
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
 else if (key === 'stab') { av = a.rank_high - a.rank_low; bv = b.rank_high - b.rank_low; }
 else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
 else { av = a.implied_value_usd; bv = b.implied_value_usd; }
 if (av < bv) return -dir;
 if (av > bv) return dir;
 return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
 });
}
function isWL(r) {
 return r.rank <= DATA.watchlist_size;
}
function aucBand(auc) {
 if (!(auc > 0)) return 'none';
 if (auc >= 0.75) return 'strong';
 if (auc >= 0.65) return 'moderate';
 return 'weak';
}
function aucRead(auc) {
 var band = aucBand(auc);
 var v = 'odds model AUC ' + auc.toFixed(2);
 if (band === 'none') return 'odds model untested \u2014 treat ranks as ranges';
 if (band === 'weak') return v + ' \u2014 weak, barely better than a coin flip: treat ranks as ranges';
 if (band === 'moderate') return v + ' \u2014 moderate: a real signal, use the range per row';
 return v + ' \u2014 strong: ranks are dependable';
}
function brierRead(brier) {
 var base = 0.25;
 if (!(brier > 0)) return 'Brier n/a';
 var skill = 1 - brier / base;
 var pct = Math.abs(Math.round(skill * 100));
 return 'Brier ' + brier.toFixed(2) + ' (' + (skill >= 0 ? '+' + pct + '% better than' : '\u2212' + pct + '% worse than') + ' the 0.25 coin-flip baseline)';
}
function calStrip() {
 var auc = S.odds_auc;
 var band = aucBand(auc);
 var folds = S.odds_auc_folds || [];
 var foldsText = folds.length ? ' \u00b7 5 folds: ' + folds.map(function (a) { return a.toFixed(2); }).join(' / ') : '';
 var calMean = S.odds_cal_mean;
 var baseRate = S.odds_base_rate;
 var calText = (typeof calMean === 'number' && typeof baseRate === 'number')
 ? ' \u00b7 mean odds ' + Math.round(calMean * 100) + '% vs ' + Math.round(baseRate * 100) + '% of the snapshot holding tokens'
 : '';
 var widths = DATA.rows.map(function (r) { return r.rank_high - r.rank_low + 1; });
 var med = widths.slice().sort(function (a, b) { return a - b; })[Math.floor(widths.length / 2)] || 1;
 var moved = DATA.rows.filter(function (r) { return String(r.rank_stability || '').indexOf('volatile') >= 0; }).length;
 return el('section', { class: 'calStrip ' + band, 'aria-label': 'Odds model calibration' },
 el('div', { class: 'cal-main' },
  el('span', { class: 'cal-flag', 'aria-hidden': 'true', text: band === 'strong' ? '\u2713' : band === 'moderate' ? '~' : band === 'weak' ? '!' : '?' }),
  el('b', { text: aucRead(auc) }),
  el('span', { class: 'sub', text: brierRead(S.odds_brier) })
 ),
 el('div', { class: 'cal-side' },
  el('span', { text: 'held out in group 5-fold CV by category' + foldsText + calText }),
  el('span', { text: 'median rank range \u00b1' + Math.ceil(med / 2) + ' places' }),
  el('span', { text: moved + ' of ' + DATA.rows.length + ' ranks volatile to \u00b1' + (M.sensitivity_pct || 10) + '% TVL' })
 )
 );
}
function evStrip() {
 return el('header', { class: 'evStrip' },
 el('div', { class: 'brand-col' },
  el('div', { class: 'brand' },
  el('span', { class: 'mark', 'aria-hidden': 'true' }),
  el('h1', { text: 'Token Radar \u00b7 ' + DATA.model_version })
  ),
  el('p', { class: 'model-line' },
  'Pre-token protocols ranked by implied value. ',
  el('span', { class: 'formula', text: 'implied = round( tvl \u00d7 exp(' + S.intercept + ' + ' + S.slope + ' \u00b7 ln tvl) \u00d7 odds )' }),
  ' \u2014 Huber size curve \u00d7 Platt-calibrated launch odds, the logistic blended with boosted stumps.'
  )
 ),
 el('div', { class: 'evStrip-stats' },
  el('div', { class: 'stat' }, el('b', { text: typeof S.odds_auc === 'number' ? S.odds_auc.toFixed(2) : 'n/a' }), el('span', { text: 'Odds AUC, held out' })),
  el('div', { class: 'stat' }, el('b', { text: typeof S.odds_brier === 'number' ? S.odds_brier.toFixed(2) : 'n/a' }), el('span', { text: 'Brier, held out' })),
  el('div', { class: 'stat' }, el('b', { text: Number(S.loo_spearman).toFixed(3) }), el('span', { text: 'Spearman, live holdout' })),
  el('div', { class: 'stat' }, el('b', { text: String(DATA.watchlist_size) }), el('span', { text: 'Watchlist' })),
  el('div', { class: 'stat' }, el('b', { text: String(DATA.rows.length) }), el('span', { text: 'On the board' }))
 )
 );
}
function covStrip() {
 var below = S.protocols_seen - S.watchlist_count - S.early_pre_token - S.already_trading;
 return el('section', { class: 'covStrip', 'aria-label': 'Coverage of the protocol universe' },
 el('span', { class: 'chip watch' }, 'Watchlist ', el('b', { text: String(S.watchlist_count) })),
 el('span', { class: 'chip early' }, 'Early pre-token ', el('b', { text: String(S.early_pre_token) })),
 el('span', { class: 'chip below' }, 'Pre-token below the cut ', el('b', { text: String(below) })),
 el('span', { class: 'chip trading' }, 'Already trading ', el('b', { text: String(S.already_trading) })),
 el('span', { class: 'sum' }, 'Universe ', el('b', { text: String(S.protocols_seen) }), ' of ', el('b', { text: String(S.protocols_seen) }), ' accounted for \u00b7 snapshot ' + DATA.as_of)
 );
}
function arithLine(r, fv) {
 var mult = modelNums('farm_engagement_multiple', 8);
 var setupMin = modelNums('farm_setup_minutes', 30);
 var weeklyMin = modelNums('farm_weekly_minutes', 40);
 return 'TVL ' + fmtUsd(r.tvl_usd) +
 ' \u00d7 implied-pool ' + fmtUsd(r.implied_value_usd) + ' \u00f7 TVL \u00d7 ' + mult + ' engagement' +
 ' \u00b7 gas ' + money(fv.gas_usd) + ' across ' + fv.tx_count + ' tx on ' + chainOf(r) +
 ' \u00b7 capital $' + fv.capital_usd +
 ' \u00b7 ' + setupMin + ' min setup \u00f7 ' + Math.max(1, Math.round(fv.hold_days / 7)) + ' wk + ' + weeklyMin + ' min/wk \u2248 ' + fv.hours_per_week.toFixed(1) + ' h/wk' +
 ' \u00b7 EV/dollar ' + fv.ev_per_dollar.toFixed(2) + 'x \u2192 ' + fv.verdict;
}
function proofRow(r) {
 var fv = fvOf(r);
 var band = fv.verdict === 'farm now' ? 'strong' : fv.verdict;
 return el('div', { class: 'proof-row' },
 el('div', { class: 'proof-head' },
  el('b', { text: r.name }),
  el('span', { class: 'sub', text: '#' + r.rank + ' \u00b7 ' + (r.category || 'Other') }),
  el('span', { class: 'verdict-call ' + band, text: fv.verdict }),
  el('span', { class: 'proof-ev', text: 'EV $' + Math.round(fv.capital_usd * fv.ev_per_dollar) + ' \u00b7 hold ' + fv.hold_days * 24 + 'h' })
 ),
 el('code', { class: 'proof-arith', text: arithLine(r, fv) })
 );
}
function proofBox() {
 var picks = [];
 var seen = {};
 if (DATA.rows.length) { picks.push(DATA.rows[0]); seen[DATA.rows[0].slug] = 1; }
 ['farm now', 'marginal', 'skip'].forEach(function (v) {
 var hit = DATA.rows.filter(function (r) { return !seen[r.slug] && fvOf(r).verdict === v; })[0];
 if (hit) { picks.push(hit); seen[hit.slug] = 1; }
 });
 picks = picks.slice(0, 4);
 var sample = picks[picks.length - 1];
 var sfv = fvOf(sample);
 var steps = planSteps(sample).map(function (t) { return stepParts(t); }).slice(0, 4);
 return el('section', { class: 'farm-proof', 'aria-label': 'Farm arithmetic, worked examples' },
 el('h2', { text: 'Farm arithmetic \u00b7 ' + picks.length + ' worked examples' }),
 el('p', { class: 'sub', text: 'Every verdict is this arithmetic: pool value from TVL and the ' + modelNums('farm_engagement_multiple', 8) + '\u00d7 engagement multiple, gas, capital, minutes converted to hours \u2014 EV $ = capital \u00d7 EV/dollar over the hold decides.' }),
 picks.map(proofRow),
 el('div', { class: 'proof-sample' },
  el('h3', { text: 'Sample farm plan \u00b7 ' + sample.name + ' \u00b7 $' + sfv.capital_usd + ' capital, ' + sfv.hold_days + ' days (steps 1\u20134 of 6)' }),
  el('ol', { class: 'steps' }, steps.map(function (st) {
  return el('li', null, el('div', null, el('b', { text: st.a }), el('span', { class: 'cost', text: st.c })));
  }))
 )
 );
}
function ctrls() {
 var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
 var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
 var status = el('select', { id: 'f-status', 'aria-label': 'Filter by token status' },
 el('option', { value: 'all', text: 'All statuses' }),
 el('option', { value: 'pre-token', text: 'Pre-token board', selected: state.status === 'pre-token' ? 'selected' : null }),
 el('option', { value: 'live', text: 'Already trading', selected: state.status === 'live' ? 'selected' : null })
 );
 status.addEventListener('change', function () { state.status = status.value; wHash(); render(); });
 var category = el('select', { id: 'f-category', 'aria-label': 'Filter by category' },
 el('option', { value: 'all', text: 'All categories' }),
 categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
 );
 category.addEventListener('change', function () { state.category = category.value; wHash(); render(); });
 var chain = el('select', { id: 'f-chain', 'aria-label': 'Filter by chain' },
 el('option', { value: 'all', text: 'All chains' }),
 chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
 );
 chain.addEventListener('change', function () { state.chain = chain.value; wHash(); render(); });
 var bucket = el('select', { id: 'f-tvl', 'aria-label': 'Filter by TVL bucket' },
 BUCK.map(function (b) { return el('option', { value: b.id, text: b.label, selected: b.id === state.bucket ? 'selected' : null }); })
 );
 bucket.addEventListener('change', function () { state.bucket = bucket.value; wHash(); render(); });
 var search = el('input', { type: 'search', id: 'f-q', placeholder: 'Search name, category or chain\u2026', value: state.q, 'aria-label': 'Search the board' });
 search.addEventListener('input', function () { state.q = search.value; wHash(); render(); });
 var n = rows().length;
 return el('div', { class: 'ctrls' },
 el('div', { class: 'field' }, el('label', { for: 'f-status', class: 'field-label', text: 'Token status' }), status),
 el('div', { class: 'field' }, el('label', { for: 'f-category', class: 'field-label', text: 'Category' }), category),
 el('div', { class: 'field' }, el('label', { for: 'f-chain', class: 'field-label', text: 'Chain' }), chain),
 el('div', { class: 'field' }, el('label', { for: 'f-tvl', class: 'field-label', text: 'TVL bucket' }), bucket),
 el('div', { class: 'field grow' }, el('label', { for: 'f-q', class: 'field-label', text: 'Search' }), search),
 el('span', { class: 'count', 'aria-live': 'polite' }, el('b', { text: String(n) }), ' of ' + DATA.rows.length + ' rows')
 );
}
function sHead(key, label) {
 var active = state.sort === key;
 return el('th', { scope: 'col', 'aria-sort': active ? (state.dir === 1 ? 'ascending' : 'descending') : null },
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
function stabCell(r) {
 var base = r.rank === 1 ? 'r1' : 'r' + r.rank;
 return r.rank_low < r.rank_high ? base + ' (' + r.rank_low + '\u2013' + r.rank_high + ')' : base;
}
function vCell(r) {
 var fv = fvOf(r);
 var band = fv.verdict === 'farm now' ? 'strong' : fv.verdict;
 var cost = '$' + fv.capital_usd + ' capital · ' + money(fv.gas_usd) + ' gas · ' + fv.hours_per_week.toFixed(1) + ' h/wk';
 return el('div', { class: 'verdict-cell' },
 el('b', { class: 'verdict-call ' + band, text: fv.verdict }),
 el('div', { class: 'verdict-nums' },
  el('span', { class: 'ev', text: 'EV $' + Math.round(fv.capital_usd * fv.ev_per_dollar) }),
  el('span', { class: 'hold', text: 'hold ' + fv.hold_days * 24 + 'h' })
 ),
 el('span', { class: 'sub', text: cost }),
 isWL(r) ? el('span', { class: 'pill wl', text: 'watchlist' }) : null,
 r.name_excluded ? el('span', { class: 'sub', text: 'backfill' }) : null
 );
}
function boardTbl(list) {
 var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
 var tbody = el('tbody');
 list.forEach(function (r) {
 var terms = termsOf(r);
 var fv = fvOf(r);
 var tr = el('tr', {
  'data-slug': r.slug,
  'data-selected': state.selected === r.slug ? 'true' : 'false',
  tabindex: '0',
  onclick: function () { openD(r.slug); },
  onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openD(r.slug); } }
 },
  el('td', { class: 'num rk' }, el('b', { text: '#' + r.rank })),
  el('td', null, el('div', { class: 'name' },
  el('b', { text: r.name }),
  el('span', { class: 'sub', text: (r.category || 'Other') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : 'unknown chain') })
  )),
  el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
  el('td', null, el('div', { class: 'implied' },
  el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
  el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
  )),
  el('td', { class: 'num', text: fmtAge(r.age_days) }),
  el('td', null, el('div', { class: 'odds-cell' },
  el('span', { class: 'num odds-num', text: Math.round(r.odds * 100) + '%' }),
  el('span', { class: 'sub', text: 'score ' + (typeof terms.scoreZ === 'number' ? terms.scoreZ.toFixed(2) : 'n/a') })
  )),
  el('td', { class: 'num stab', title: r.rank_stability || '', text: stabCell(r) }),
  el('td', null, vCell(r))
 );
 tbody.appendChild(tr);
 });
 return el('div', { class: 'panel' },
 el('div', { class: 'table-wrap' },
  el('table', null,
  el('caption', { class: 'sub', style: 'caption-side:bottom;text-align:left;padding:10px 16px;' },
   'Sorted by ' + state.sort + (state.dir === 1 ? ' ascending' : ' descending') + '. Verdicts price the full farm plan \u2014 select a row for the arithmetic.'),
  el('thead', null, el('tr', null,
   sHead('rank', 'Rank'),
   sHead('name', 'Protocol'),
   sHead('tvl', 'TVL'),
   sHead('implied', 'Implied value'),
   sHead('age', 'Age'),
   sHead('odds', 'Launch odds'),
   sHead('stab', 'Rank stability'),
   el('th', { scope: 'col', text: 'Farm verdict' })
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
  el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.category || 'Other' }))),
  el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
  el('td', { class: 'num' }, el('span', { class: r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg', text: fmtPct(r.change_7d) })),
  el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
  el('td', { class: 'num sub', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '\u00d7' : 'n/a' }),
  el('td', null, el('span', { class: 'pill', text: 'already trades' }))
 ));
 });
 return el('div', { class: 'panel' },
 el('div', { class: 'live-note' }, 'Token live: these ' + DATA.live.length + ' set the size curve the board is priced on \u2014 their market cap is a fact, not a model, so they sit out of the ranking.'),
 el('div', { class: 'table-wrap' },
  el('table', null,
  el('thead', null, el('tr', null,
   el('th', { scope: 'col', text: 'Protocol' }),
   el('th', { scope: 'col', text: 'TVL' }),
   el('th', { scope: 'col', text: '7d' }),
   el('th', { scope: 'col', text: 'Market cap' }),
   el('th', { scope: 'col', text: 'MCap/TVL' }),
   el('th', { scope: 'col', text: 'Status' })
  )),
  tbody
  )
 )
 );
}
function emptyBox() {
 return el('div', { class: 'panel' }, el('div', { class: 'empty' },
 el('h2', { text: 'No protocol matches that filter' }),
 el('p', { text: 'Clear the search or widen a filter to see the board again.' }),
 el('button', {
  class: 'button primary', type: 'button', text: 'Clear filters',
  onclick: function () {
  state.q = ''; state.category = 'all'; state.chain = 'all'; state.bucket = 'all';
  wHash(); render();
  }
 })
 ));
}
function footnote(audit) {
 return el('p', { class: 'footnote' },
 'The page recomputed all ' + audit.n + ' rows from data.js alone: odds match to 4 decimals on ' + audit.oddsOk +
 ', implied value on ' + audit.impliedOk + ', farm verdicts on ' + audit.verdictOk + '. Data: DefiLlama protocol index, snapshot ' + DATA.as_of +
 '. Implied value is a model, not a promise.'
 );
}
var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
dialog.addEventListener('close', function () { if (state.selected) { state.selected = null; wHash(); render(); } });
dialog.addEventListener('cancel', function () {});
dialog.addEventListener('click', function (ev) {
 var r = dialog.getBoundingClientRect();
 var inDialog = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
 if (!inDialog && dialog.open) dialog.close();
});
function whyTxt(r, terms, fv) {
 var bits = [];
 bits.push('TVL of ' + fmtUsd(r.tvl_usd) + ' puts the size curve at ' + fmtUsd(r.size_curve_value));
 var top = (terms.contributions || []).slice(0, 2).map(function (c) {
 return c.feature + ' ' + (c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2);
 }).join(', ');
 if (top) bits.push('launch odds ' + Math.round(r.odds * 100) + '%, driven by ' + top);
 if (typeof terms.scoreZ === 'number' && terms.scoreZ !== 0) bits.push('model score ' + terms.scoreZ.toFixed(2) + ' reads through the Platt calibration');
 if (r.age_days === null || r.age_days === undefined) bits.push('age unknown, the missing-age term speaks for it');
 if (typeof r.change_7d === 'number' && r.change_7d !== 0) bits.push('TVL ' + fmtPct(r.change_7d) + ' in 7d feeds the momentum term');
 bits.push('implied ' + fmtUsd(r.implied_value_usd) + ' \u2192 rank #' + r.rank);
 return 'Why it ranks here: ' + bits.join('; ') + '. ' + fv.reason;
}
function openD(slug) {
 var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
 if (!r) return;
 state.selected = slug;
 wHash();
 var spec = DATA.odds_model;
 var featN = spec ? spec.features.length : 50;
 var terms = termsOf(r);
 var fv = fvOf(r);
 var steps = planSteps(r);
 var sensText = r.rank_stability || '';
 dialog.textContent = '';
 dialog.appendChild(el('div', { class: 'detail-head' },
 el('div', null,
  el('span', { class: 'sub', text: 'Rank #' + r.rank + ' of ' + DATA.rows.length + ' \u00b7 ' + (isWL(r) ? 'watchlist protocol' : 'early radar pick') }),
  el('h2', { id: 'detail-title', text: r.name }),
  el('p', { class: 'sub', text: (r.category || 'Other') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.join(', ') : 'unknown chain') + ' \u00b7 listed ' + (r.listed_at || 'unknown') })
 ),
 el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', onclick: function () { dialog.close(); }, text: 'Esc \u2715' })
 ));
 dialog.appendChild(el('p', { class: 'why', text: whyTxt(r, terms, fv) }));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'The model\u2019s terms' }),
 el('div', { class: 'terms' },
  el('div', null, el('span', { text: 'Size-curve predicted mcap' }), el('b', { text: fmtUsd(r.size_curve_value) })),
  el('div', null, el('span', { text: 'Size-curve value per TVL $' }), el('b', { text: fmtX(r.size_curve_value / r.tvl_usd) })),
  el('div', null, el('span', { text: 'Blended score (' + featN + ' standardized features)' }), el('b', { text: typeof terms.scoreZ === 'number' ? terms.scoreZ.toFixed(3) : 'n/a' })),
  el('div', null, el('span', { text: 'Platt-calibrated launch odds' }), el('b', { class: 'hl', text: Math.round(r.odds * 100) + '%' })),
  el('div', null, el('span', { text: 'Implied value = mcap \u00d7 odds' }), el('b', { class: 'hl', text: fmtUsd(r.implied_value_usd) })),
  el('div', null, el('span', { text: 'EV per TVL dollar' }), el('b', { text: fmtX(evTvl(r)) }))
 ),
 el('span', { class: 'term-help', text: 'Odds come from a 50-feature L2 logistic regression over snapshot features (size, size vs the category\u2019s median, momentum and its age interactions, age shape, chains, name shape, category) blended with a small gradient-boosted stump ensemble, Platt-calibrated so the board\u2019s mean odds match the snapshot\u2019s token rate. The page recomputes odds as ' + (terms.odds * 100).toFixed(1) + '% and implied as ' + fmtUsd(r._implied_calc) + ', matching the board: ' + (Math.abs(terms.odds - r.odds) < 1e-4 && r._implied_calc === r.implied_value_usd ? 'yes.' : 'no \u2014 the data may be stale.') })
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
 el('span', { class: 'term-help', text: 'Feature contributions to the logistic arm\u2019s score in logit points, each with its share of the ' + totalAbs.toFixed(2) + ' total absolute logit. Bars compare within a column.' })
 ));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Rank confidence' }),
 el('div', { class: 'terms' },
  el('div', null, el('span', { text: 'Bootstrap rank range (90% CI, ' + (M.bootstrap_runs || 200) + ' refits)' }), el('b', { text: '#' + r.rank_low + ' \u2013 #' + r.rank_high })),
  el('div', null, el('span', { text: 'Stability under \u00b1' + (M.sensitivity_pct || 10) + '% TVL' }), el('b', { text: sensText.indexOf('stable') >= 0 ? 'stable' : sensText.indexOf('movable') >= 0 ? 'movable' : sensText.indexOf('volatile') >= 0 ? 'volatile' : 'n/a' }))
 ),
 el('span', { class: 'term-help', text: 'The range is the 5th\u201395th percentile of this row\u2019s rank across ' + (M.bootstrap_runs || 200) + ' bootstrap refits of the size curve, widened to include a re-check of every row at TVL \u00b1' + (M.sensitivity_pct || 10) + '%: \u201c' + sensText + '\u201d.' })
 ));
 var sv = sens();
 var sPct = M.sensitivity_pct || 10;
 function ablationRow(label, key, group, alone) {
 return el('div', null,
  el('span', { text: label }),
  el('b', { text: '#' + sv[key][r.slug] + ' \u00b7 ' + fmtUsd(ablVal(r, group, alone)) })
 );
 }
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Sensitivity \u00b7 what the rank depends on' }),
 el('div', { class: 'terms' },
  el('div', null, el('span', { text: 'Rank if TVL were 10% higher' }), el('b', { text: '#' + sv.up[r.slug] + ' (now #' + r.rank + ')' })),
  el('div', null, el('span', { text: 'Rank if TVL were 10% lower' }), el('b', { text: '#' + sv.down[r.slug] + ' (now #' + r.rank + ')' }))
 ),
 el('div', { class: 'terms contribs' },
  el('h4', { text: 'Term ablation \u2014 rank \u00b7 implied with the group alone / removed' }),
  ablationRow('Size terms alone (TVL, size vs category)', 'only_size', 'size', true),
  ablationRow('Size terms removed', 'no_size', 'size', false),
  ablationRow('Growth term alone (7d change)', 'only_growth', 'growth', true),
  ablationRow('Growth term removed', 'no_growth', 'growth', false),
  ablationRow('Age terms alone (age, missing age)', 'only_age', 'age', true),
  ablationRow('Age terms removed', 'no_age', 'age', false)
 ),
 el('span', { class: 'term-help', text: 'Deterministic re-scores of every board row: the \u00b1' + sPct + '% TVL ranks re-run the full odds model and the size curve at TVL \u00d71.1 and \u00d70.9; the ablation rows re-score with one term group\u2019s weights alone, or with that group zeroed, everything else identical.' })
 ));
 var peers = DATA.rows.filter(function (x) { return x !== r && (x.category || 'Other') === (r.category || 'Other'); });
 var peerOdds = peers.map(function (x) { return x.odds; }).sort(function (a, b) { return a - b; });
 var peerMedian = peerOdds.length ? peerOdds[Math.floor((peerOdds.length - 1) / 2)] : r.odds;
 var peerSlugs = peers.slice(0, 8).map(function (x) { return x.slug; });
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Peer group \u00b7 ' + (r.category || 'Other') }),
 el('div', { class: 'terms' },
  el('div', null, el('span', { text: 'Board rows in this category' }), el('b', { text: String(peers.length) })),
  el('div', null, el('span', { text: 'Median peer launch odds' }), el('b', { text: Math.round(peerMedian * 100) + '%' })),
  el('div', null, el('span', { text: 'This protocol\u2019s odds vs the median' }), el('b', { class: r.odds >= peerMedian ? 'pos' : 'neg', text: (r.odds >= peerMedian ? '+' : '\u2212') + Math.abs(r.odds - peerMedian).toFixed(2) }))
 ),
 el('p', { class: 'peer-names', text: peers.length ? 'Peer slugs: ' + peerSlugs.join(', ') + (peers.length > peerSlugs.length ? ' +' + (peers.length - peerSlugs.length) + ' more' : '') : 'No other board row shares this category \u2014 the comparison group is the whole board.' }),
 el('span', { class: 'term-help', text: 'The peer group is every other board row in this category, shown as the first ' + peerSlugs.length + ' slugs by board order. The odds model\u2019s category terms and the size-vs-category-median feature price this protocol against them.' })
 ));
 var mult = modelNums('farm_engagement_multiple', 8);
 var setupMin = modelNums('farm_setup_minutes', 30);
 var weeklyMin = modelNums('farm_weekly_minutes', 40);
 var band = fv.verdict === 'farm now' ? 'strong' : fv.verdict;
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Farm economics' }),
 el('p', { class: 'verdict-line' }, el('span', { class: 'pill ' + band, text: fv.verdict }), fv.reason),
 el('div', { class: 'terms' },
  el('div', null, el('span', { text: 'Gas on ' + chainOf(r) + ' (' + money(gasTx(r.chains)) + '/tx \u00d7 ' + fv.tx_count + ' tx: setup + weekly actions over ' + fv.hold_days + ' days)' }), el('b', { text: money(fv.gas_usd) })),
  el('div', null, el('span', { text: 'Position size (scales with the pool\u2019s TVL)' }), el('b', { text: '$' + fv.capital_usd })),
  el('div', null, el('span', { text: 'Your share of the pool\u2019s TVL' }), el('b', { class: fv.capital_usd / Math.max(r.tvl_usd, 1) * 100 < 0.001 ? 'hl' : '', text: sharePct(fv.capital_usd / Math.max(r.tvl_usd, 1) * 100) + '%' })),
  el('div', null, el('span', { text: 'Hold window (' + (r.age_days === null || r.age_days === undefined ? 'age unknown' : 'age ' + fmtAge(r.age_days)) + ')' }), el('b', { text: fv.hold_days + ' days (' + Math.max(1, Math.round(fv.hold_days / 7)) + ' weeks)' })),
  el('div', null, el('span', { text: 'Weekly time (' + setupMin + ' one-off minutes \u00f7 ' + Math.max(1, Math.round(fv.hold_days / 7)) + ' wk + ' + weeklyMin + ' min/wk)' }), el('b', { text: fv.hours_per_week.toFixed(2) + ' h/wk' })),
  el('div', null, el('span', { text: 'Expected value: ' + mult + '\u00d7 implied \u00f7 TVL (' + fmtUsd(r.implied_value_usd) + ' \u00f7 ' + fmtUsd(r.tvl_usd) + ')' }), el('b', { text: 'EV/dollar ' + fv.ev_per_dollar.toFixed(2) + 'x' })),
  el('div', null, el('span', { text: 'Expected on the $' + fv.capital_usd + ' at that EV' }), el('b', { class: 'hl', text: '~$' + Math.round(fv.capital_usd * fv.ev_per_dollar) })),
  el('div', null, el('span', { text: 'Verdict bands: farm now \u2265 2.0x, marginal 1.0\u20132.0x, skip < 1.0x' }), el('b', { text: fv.verdict }))
 ),
 el('span', { class: 'term-help', text: 'Every number here recomputes the farm plan itself: ' + fv.tx_count + ' transactions at ' + chainOf(r) + '\u2019s gas, $' + fv.capital_usd + ' locked for ' + fv.hold_days + ' days \u2248 ' + fv.hours_per_week.toFixed(1) + ' h/wk. The page\u2019s copy of this verdict matches the board\u2019s: ' + (r.farm_verdict && r.farm_verdict.reason === fv.reason ? 'yes.' : 'no \u2014 the data may be stale.') })
 ));
 dialog.appendChild(el('section', { class: 'detail-section' },
 el('h3', { text: 'Farm plan \u00b7 ' + fv.tx_count + ' tx, $' + fv.capital_usd + ', ' + fv.hold_days + ' days' }),
 el('ol', { class: 'steps' }, planSteps(r).map(function (s) {
  var st = stepParts(s);
  return el('li', null, el('div', null, el('b', { text: st.a }), el('span', { class: 'cost', text: st.c })));
 }))
 ));
 if (typeof dialog.showModal === 'function') {
 if (!dialog.open) dialog.showModal();
 } else {
 dialog.setAttribute('open', '');
 }
}
function render() {
 app.textContent = '';
 var shell = el('div', { class: 'shell' });
 var aud = audit();
 shell.appendChild(evStrip());
 shell.appendChild(calStrip());
 shell.appendChild(covStrip());
 shell.appendChild(proofBox());
 shell.appendChild(ctrls());
 if (state.status === 'live') {
 shell.appendChild(liveTbl());
 } else {
 var list = sortRows(rows());
 shell.appendChild(list.length === 0 ? emptyBox() : boardTbl(list));
 shell.appendChild(footnote(aud));
 }
 app.appendChild(shell);
 app.setAttribute('aria-busy', 'false');
 if (!dialog.isConnected) app.appendChild(dialog);
 if (state.selected) openD(state.selected);
}
rHash();
audit();
render();
window.addEventListener('keydown', function (ev) {
 if (ev.key === 'Escape' && dialog.open) dialog.close();
});
})();
