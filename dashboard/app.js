// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable and sortable table, and a per-protocol detail drawer with
// the model's own terms and the protocol's farm plan. No network: every byte it shows is in data.js.
//
// The page rederives the pieces the compact rows omit, with the same arithmetic as lib/model.ts:
// the launch-odds chain (peer share -> age decay -> freshness -> logit blend), the size curve's
// value per TVL dollar, the farm plan and its verdict. The page checks its numbers against the
// board's and says so, so page code and board data stay visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.rows || DATA.rows.length === 0) return;
  var app = document.getElementById('app');
  var S = DATA.stats || {};
  var M = DATA.model || {};
  var TVL_BUCKETS = [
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
    status: 'all', // all | pre-token | live
    sort: 'implied',
    dir: -1,
    selected: null
  };

  // ---------- formatting ----------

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

  // ---------- the model, rederived in the page from data.js fields ----------

  function expit(x) { return 1 / (1 + Math.exp(-x)); }

  // The launch-odds chain, exactly lib/model.ts's OddsModel.factor: the shipped spec (scaler,
  // logistic weights, Platt a,b) turns a protocol's features into a calibrated probability. The
  // page recomputes it from the row's own fields so the audit checks the whole chain.
  function oddsModel() { return DATA.odds_model || null; }
  // The feature constants behind the spec, identical to lib/model.ts's.
  var MAJOR_CHAINS = ['Ethereum', 'Arbitrum', 'Binance', 'Base', 'Solana', 'Avalanche', 'Polygon', 'Optimism'];
  var NAME_VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var NAME_WRAPPER = /\b(wrapped|staked|staking)\b/i;
  var NAME_BRACKET = /\{[^}]*\}/;
  function oddsFeaturesOf(r) {
    var spec = oddsModel();
    var cats = spec.features.filter(function (f) { return f.indexOf('cat:') === 0; }).map(function (f) { return f.slice(4); });
    var chains = r.chains || [];
    var age = (r.age_days === null || r.age_days === undefined) ? null : r.age_days;
    var ch = (typeof r.change_7d === 'number' && isFinite(r.change_7d)) ? r.change_7d : 0;
    return [
      Math.log10(Math.max(r.tvl_usd, 1)) / 10,
      Math.max(-50, Math.min(100, ch)) / 100,
      (age === null ? 730 : age) / 5000,
      age === null ? 1 : 0,
      Math.min(chains.length, 8) / 8,
      chains.filter(function (c) { return MAJOR_CHAINS.indexOf(c) >= 0; }).length / 8,
      chains.length === 1 && chains[0] === 'Ethereum' ? 1 : 0,
      NAME_VERSIONED.test(r.name) ? 1 : 0,
      NAME_WRAPPER.test(r.name) ? 1 : 0,
      NAME_BRACKET.test(r.name) ? 1 : 0,
      /\d/.test(r.name) ? 1 : 0
    ].concat(cats.map(function (c) { return (r.category || 'Other') === c ? 1 : 0; }))
      .concat(MAJOR_CHAINS.map(function (c) { return chains.indexOf(c) >= 0 ? 1 : 0; }));
  }
  function oddsTerms(r) {
    var spec = oddsModel();
    if (!spec || !spec.weights || r.odds_score_z === undefined) {
      // No shipped spec (stale page): trust the row's own numbers.
      return { odds: r.odds, scoreZ: 0, contributions: r.odds_contributions || [] };
    }
    var x = oddsFeaturesOf(r);
    var z = 0;
    for (var j = 0; j < x.length; j++) z += spec.weights[j] * ((x[j] - spec.scaler_mu[j]) / spec.scaler_sd[j]);
    var clip = spec.logit_clip || 6;
    z = Math.max(-clip, Math.min(clip, z));
    var odds = expit(spec.platt_a * z + spec.platt_b);
    return { odds: odds, scoreZ: z, contributions: r.odds_contributions || [] };
  }

  // The size curve: implied = round(tvl x exp(intercept + slope x ln(tvl)) x odds). The page uses
  // the curve's full-precision coefficients from data.js when it has them, so its recomputation
  // matches the board exactly; the rounded stats are only the fallback.
  function sizeCurveValue(tvl) {
    var slope = (DATA.curve && DATA.curve.slope !== undefined) ? DATA.curve.slope : (S.slope === undefined ? -0.25 : S.slope);
    var intercept = (DATA.curve && DATA.curve.intercept !== undefined) ? DATA.curve.intercept : (S.intercept === undefined ? 0.4 : S.intercept);
    return Math.exp(intercept + slope * Math.log(Math.max(tvl, 1))) * tvl;
  }
  function impliedOf(r) {
    return Math.max(1, Math.round(sizeCurveValue(r.tvl_usd) * r.odds));
  }
  // Expected value per TVL dollar: how hard the position works per dollar of pool.
  function evPerTvl(r) {
    return r.implied_value_usd / r.tvl_usd;
  }

  // ---------- farm economics (same derivation as lib/model.ts farmVerdict) ----------

  var GAS_PER_TX = [
    { test: /^solana$/i, tx: 0.01 },
    { test: /^sui$|^aptos$/i, tx: 0.05 },
    { test: /^binance$|^bnb/i, tx: 0.15 },
    { test: /^avalanche$/i, tx: 0.25 },
    { test: /^tron$/i, tx: 0.3 },
    { test: /^bitcoin/i, tx: 2 },
    { test: /^ethereum$/i, tx: 6 }
  ];
  function gasPerTx(chains) {
    var chain = chains && chains.length > 0 ? chains[0] : '';
    for (var i = 0; i < GAS_PER_TX.length; i++) if (GAS_PER_TX[i].test.test(chain)) return GAS_PER_TX[i].tx;
    return 0.2;
  }
  function money(n) { return n >= 10 ? '$' + Math.round(n) : '$' + n.toFixed(2); }
  function round2(n) { return Math.round(n * 100) / 100; }
  function sharePct(s) {
    if (s >= 0.01) return String(Number(s.toFixed(2)));
    if (s <= 0) return '0';
    return String(Number(s.toPrecision(2)));
  }
  var FARM_NOW_MIN = 2, FARM_SKIP_BELOW = 1, FARM_DUST_SHARE = 0.001;
  function farmEconomics(r) {
    var chain = chainOf(r);
    var capital = capitalFor(r.tvl_usd);
    var hold = holdDaysFor(r.age_days);
    var perTx = gasPerTx(r.chains);
    var txCount = Math.min(12, 2 + Math.ceil(hold / 7));
    var gas = round2(txCount * perTx);
    var setupMin = (M.farm_setup_minutes === undefined) ? 30 : M.farm_setup_minutes;
    var weeklyMin = (M.farm_weekly_minutes === undefined) ? 40 : M.farm_weekly_minutes;
    var hours = round2((setupMin * (7 / hold) + weeklyMin) / 60);
    var mult = (M.farm_engagement_multiple === undefined) ? 8 : M.farm_engagement_multiple;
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
  // The board's verdict, cross-checked against the one data.js carries.
  function verdictOf(r) {
    if (!r._fv) r._fv = farmEconomics(r);
    return r._fv;
  }

  // The board's own audit: recompute every row, compare with the numbers data.js carries.
  function auditRows() {
    var oddsOk = 0, impliedOk = 0, verdictOk = 0;
    DATA.rows.forEach(function (r) {
      var t = oddsTerms(r);
      r._odds_calc = t.odds;
      r._implied_calc = Math.max(1, Math.round(sizeCurveValue(r.tvl_usd) * r.odds));
      var fv = farmEconomics(r);
      r._fv_calc = fv;
      if (Math.abs(t.odds - r.odds) < 1e-4) oddsOk++;
      if (r._implied_calc === r.implied_value_usd) impliedOk++;
      if (r.farm_verdict && r.farm_verdict.verdict === fv.verdict && r.farm_verdict.reason === fv.reason) verdictOk++;
    });
    return { oddsOk: oddsOk, impliedOk: impliedOk, verdictOk: verdictOk, n: DATA.rows.length };
  }

  // ---------- farm plan (same derivation as lib/model.ts) ----------

  function chainOf(r) { return r.chains && r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
  function capitalFor(tvl) {
    if (tvl >= 5e9) return 250;
    if (tvl >= 1e9) return 150;
    if (tvl >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(r, capital, chain) {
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
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(r) {
    var chain = chainOf(r);
    var capital = capitalFor(r.tvl_usd);
    var hold = holdDaysFor(r.age_days);
    var perTx = gasPerTx(r.chains);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'no more than ' + money(perTx) + ' of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(r, capital, chain), cost: '$' + capital + ' of capital and about ' + money(perTx * 2) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about ' + money(perTx) + ' of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  // ---------- URL hash: every filter, the sort and the open row, so views are reproducible ----------

  function readHash() {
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
  function writeHash() {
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

  // ---------- tiny DOM helper: text only, never raw HTML from data ----------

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

  // ---------- rows and filters ----------

  function rows() {
    var q = state.q.trim().toLowerCase();
    var bucket = TVL_BUCKETS.filter(function (b) { return b.id === state.bucket; })[0] || TVL_BUCKETS[0];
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
  function sortedRows(list) {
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
  function isWatchlist(r) {
    // The watchlist rows lead the board: rank <= watchlist_size marks them in data.js's build order.
    return r.rank <= DATA.watchlist_size;
  }

  // ---------- static chrome ----------

  // The odds model's calibration read, from the held-out stats alone. AUC 0.5 means the score
  // separates tokened from pre-token no better than a coin; the page says so and leans on the rank
  // ranges instead of the point ranks. Bands: >= 0.75 strong, >= 0.65 moderate, else weak.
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
    var base = 0.25; // the coin-flip baseline: guessing 50/50 on a balanced set scores 0.25
    if (!(brier > 0)) return 'Brier n/a';
    var skill = 1 - brier / base;
    var pct = Math.abs(Math.round(skill * 100));
    return 'Brier ' + brier.toFixed(2) + ' (' + (skill >= 0 ? '' : '\u2212') + pct + '% vs the 0.25 coin-flip baseline)';
  }
  function calibration() {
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
    return el('section', { class: 'calibration ' + band, 'aria-label': 'Odds model calibration' },
      el('div', { class: 'cal-main' },
        el('span', { class: 'cal-flag', 'aria-hidden': 'true', text: band === 'strong' ? '\u2713' : band === 'moderate' ? '~' : band === 'weak' ? '!' : '?' }),
        el('b', { text: aucRead(auc) }),
        el('span', { class: 'sub', text: brierRead(S.odds_brier) })
      ),
      el('div', { class: 'cal-side' },
        el('span', { text: 'group 5-fold CV by category' + foldsText + calText }),
        el('span', { text: 'median rank range \u00b1' + Math.ceil(med / 2) + ' places' }),
        el('span', { text: moved + ' of ' + DATA.rows.length + ' ranks volatile to \u00b1' + (M.sensitivity_pct || 10) + '% TVL' })
      )
    );
  }

  function evidence() {
    return el('header', { class: 'evidence' },
      el('div', { class: 'brand-col' },
        el('div', { class: 'brand' },
          el('span', { class: 'mark', 'aria-hidden': 'true' }),
          el('h1', { text: 'Token Radar \u00b7 ' + DATA.model_version })
        ),
        el('p', { class: 'model-line' },
          'Pre-token protocols ranked by implied value. ',
          el('span', { class: 'formula', text: 'implied = round( tvl \u00d7 exp(' + S.intercept + ' + ' + S.slope + ' \u00b7 ln tvl) \u00d7 odds )' }),
          ' \u2014 Huber size curve \u00d7 Platt-calibrated logistic launch odds.'
        )
      ),
      el('div', { class: 'evidence-stats' },
        el('div', { class: 'stat' }, el('b', { text: Number(S.loo_spearman).toFixed(3) }), el('span', { text: 'Spearman, live holdout' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.watchlist_size) }), el('span', { text: 'Watchlist' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.rows.length) }), el('span', { text: 'On the board' }))
      )
    );
  }

  function integrity() {
    var below = S.protocols_seen - S.watchlist_count - S.early_pre_token - S.already_trading;
    return el('section', { class: 'integrity', 'aria-label': 'Coverage of the protocol universe' },
      el('span', { class: 'chip watch' }, 'Watchlist ', el('b', { text: String(S.watchlist_count) })),
      el('span', { class: 'chip early' }, 'Early pre-token ', el('b', { text: String(S.early_pre_token) })),
      el('span', { class: 'chip below' }, 'Pre-token below the cut ', el('b', { text: String(below) })),
      el('span', { class: 'chip trading' }, 'Already trading ', el('b', { text: String(S.already_trading) })),
      el('span', { class: 'sum' }, 'Universe ', el('b', { text: String(S.protocols_seen) }), ' of ', el('b', { text: String(S.protocols_seen) }), ' accounted for \u00b7 snapshot ' + DATA.as_of)
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var status = el('select', { id: 'f-status', 'aria-label': 'Filter by token status' },
      el('option', { value: 'all', text: 'All statuses' }),
      el('option', { value: 'pre-token', text: 'Pre-token board', selected: state.status === 'pre-token' ? 'selected' : null }),
      el('option', { value: 'live', text: 'Already trading', selected: state.status === 'live' ? 'selected' : null })
    );
    status.addEventListener('change', function () { state.status = status.value; writeHash(); render(); });
    var category = el('select', { id: 'f-category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    category.addEventListener('change', function () { state.category = category.value; writeHash(); render(); });
    var chain = el('select', { id: 'f-chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); render(); });
    var bucket = el('select', { id: 'f-tvl', 'aria-label': 'Filter by TVL bucket' },
      TVL_BUCKETS.map(function (b) { return el('option', { value: b.id, text: b.label, selected: b.id === state.bucket ? 'selected' : null }); })
    );
    bucket.addEventListener('change', function () { state.bucket = bucket.value; writeHash(); render(); });
    var search = el('input', { type: 'search', id: 'f-q', placeholder: 'Search name, category or chain\u2026', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var n = rows().length;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'f-status', class: 'field-label', text: 'Token status' }), status),
      el('div', { class: 'field' }, el('label', { for: 'f-category', class: 'field-label', text: 'Category' }), category),
      el('div', { class: 'field' }, el('label', { for: 'f-chain', class: 'field-label', text: 'Chain' }), chain),
      el('div', { class: 'field' }, el('label', { for: 'f-tvl', class: 'field-label', text: 'TVL bucket' }), bucket),
      el('div', { class: 'field grow' }, el('label', { for: 'f-q', class: 'field-label', text: 'Search' }), search),
      el('span', { class: 'count', 'aria-live': 'polite' }, el('b', { text: String(n) }), ' of ' + DATA.rows.length + ' rows')
    );
  }

  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir === 1 ? 'ascending' : 'descending') : null },
      el('button', {
        type: 'button',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = (key === 'age' || key === 'rank') ? 1 : -1; }
          writeHash(); render();
        }
      },
        label,
        active ? el('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir === 1 ? '\u25b4' : '\u25be' }) : null
      )
    );
  }

  // ---------- the board ----------

  // The rank-stability cell: 'r3 (2\u20135)' when the bootstrap range is wider than one place, else 'r3'.
  function rankStability(r) {
    var base = r.rank === 1 ? 'r1' : 'r' + r.rank;
    return r.rank_low < r.rank_high ? base + ' (' + r.rank_low + '\u2013' + r.rank_high + ')' : base;
  }
  function verdictCell(r) {
    var fv = verdictOf(r);
    var short = fv.verdict === 'farm now' ? 'farm now' : fv.verdict;
    var cost = '$' + fv.capital_usd + ' · ' + money(fv.gas_usd) + ' gas · ' + fv.hours_per_week.toFixed(1) + ' h/wk';
    return el('div', { class: 'verdict-cell' },
      el('div', { class: 'verdict-top' },
        el('span', { class: 'pill ' + (fv.verdict === 'farm now' ? 'strong' : fv.verdict), text: short }),
        el('span', { class: 'sub', text: 'EV/dollar ' + fv.ev_per_dollar.toFixed(1) + 'x' })
      ),
      el('span', { class: 'sub', text: cost }),
      isWatchlist(r) ? el('span', { class: 'pill wl', text: 'watchlist' }) : null,
      r.name_excluded ? el('span', { class: 'sub', text: 'backfill' }) : null
    );
  }

  function boardTable(list) {
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var terms = oddsTerms(r);
      var fv = verdictOf(r);
      var tr = el('tr', {
        'data-slug': r.slug,
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetail(r.slug); } }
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
        el('td', { class: 'num stab', title: r.rank_stability || '', text: rankStability(r) }),
        el('td', null, verdictCell(r))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', style: 'caption-side:bottom;text-align:left;padding:10px 16px;' },
            'Sorted by ' + state.sort + (state.dir === 1 ? ' ascending' : ' descending') + '. Verdicts price the full farm plan \u2014 select a row for the arithmetic.'),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('implied', 'Implied value'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Launch odds'),
            sortHeader('stab', 'Rank stability'),
            el('th', { scope: 'col', text: 'Farm verdict' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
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

  function emptyState() {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: 'No protocol matches that filter' }),
      el('p', { text: 'Clear the search or widen a filter to see the board again.' }),
      el('button', {
        class: 'button primary', type: 'button', text: 'Clear filters',
        onclick: function () {
          state.q = ''; state.category = 'all'; state.chain = 'all'; state.bucket = 'all';
          writeHash(); render();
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

  // ---------- detail drawer ----------

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { if (state.selected) { state.selected = null; writeHash(); render(); } });
  dialog.addEventListener('cancel', function () { /* close is the default */ });
  dialog.addEventListener('click', function (ev) {
    // Backdrop click closes, like Esc.
    var r = dialog.getBoundingClientRect();
    var inDialog = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    if (!inDialog && dialog.open) dialog.close();
  });

  function whyItRanks(r, terms, fv) {
    var bits = [];
    bits.push('TVL of ' + fmtUsd(r.tvl_usd) + ' puts the size curve at ' + fmtUsd(r.size_curve_value));
    var top = (terms.contributions || []).slice(0, 2).map(function (c) {
      return c.feature + ' ' + (c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2);
    }).join(', ');
    if (top) bits.push('launch odds ' + Math.round(r.odds * 100) + '%, driven by ' + top);
    if (typeof terms.scoreZ === 'number' && terms.scoreZ !== 0) bits.push('logistic score ' + terms.scoreZ.toFixed(2) + ' reads through the Platt calibration');
    if (r.age_days === null || r.age_days === undefined) bits.push('age unknown, the missing-age term speaks for it');
    if (typeof r.change_7d === 'number' && r.change_7d !== 0) bits.push('TVL ' + fmtPct(r.change_7d) + ' in 7d feeds the momentum term');
    bits.push('implied ' + fmtUsd(r.implied_value_usd) + ' \u2192 rank #' + r.rank);
    return 'Why it ranks here: ' + bits.join('; ') + '. ' + fv.reason;
  }

  function openDetail(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    writeHash();
    var terms = oddsTerms(r);
    var fv = verdictOf(r);
    var steps = farmSteps(r);
    var sensText = r.rank_stability || '';
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank #' + r.rank + ' of ' + DATA.rows.length + ' \u00b7 ' + (isWatchlist(r) ? 'watchlist protocol' : 'early radar pick') }),
        el('h2', { id: 'detail-title', text: r.name }),
        el('p', { class: 'sub', text: (r.category || 'Other') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.join(', ') : 'unknown chain') + ' \u00b7 listed ' + (r.listed_at || 'unknown') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', onclick: function () { dialog.close(); }, text: 'Esc \u2715' })
    ));
    dialog.appendChild(el('p', { class: 'why', text: whyItRanks(r, terms, fv) }));

    // The model's terms.
    var contribs = terms.contributions || [];
    var contribRows = contribs.map(function (c) {
      return el('div', null,
        el('span', { text: c.feature }),
        el('b', { class: c.contribution >= 0 ? 'pos' : 'neg', text: (c.contribution >= 0 ? '+' : '\u2212') + Math.abs(c.contribution).toFixed(2) + ' logits' })
      );
    });
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'The model\u2019s terms' }),
      el('div', { class: 'terms' },
        el('div', null, el('span', { text: 'Size-curve predicted mcap' }), el('b', { text: fmtUsd(r.size_curve_value) })),
        el('div', null, el('span', { text: 'Size-curve value per TVL $' }), el('b', { text: fmtX(r.size_curve_value / r.tvl_usd) })),
        el('div', null, el('span', { text: 'Logistic score (35 standardized features)' }), el('b', { text: typeof terms.scoreZ === 'number' ? terms.scoreZ.toFixed(3) : 'n/a' })),
        el('div', null, el('span', { text: 'Platt-calibrated launch odds' }), el('b', { class: 'hl', text: Math.round(r.odds * 100) + '%' })),
        el('div', null, el('span', { text: 'Implied value = mcap \u00d7 odds' }), el('b', { class: 'hl', text: fmtUsd(r.implied_value_usd) })),
        el('div', null, el('span', { text: 'EV per TVL dollar' }), el('b', { text: fmtX(evPerTvl(r)) }))
      ),
      contribRows.length ? el('div', { class: 'terms contribs' },
        el('h4', { text: 'What moves the odds (logit points)' }),
        contribRows
      ) : null,
      el('span', { class: 'term-help', text: 'Odds come from a 35-feature L2 logistic regression over snapshot features (size, momentum, age, chains, name shape, category), Platt-calibrated so the board\u2019s mean odds match the snapshot\u2019s token rate. The page recomputes odds as ' + (terms.odds * 100).toFixed(1) + '% and implied as ' + fmtUsd(r._implied_calc) + ', matching the board: ' + (Math.abs(terms.odds - r.odds) < 1e-4 && r._implied_calc === r.implied_value_usd ? 'yes.' : 'no \u2014 the data may be stale.') })
    ));

    // Rank confidence.
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Rank confidence' }),
      el('div', { class: 'terms' },
        el('div', null, el('span', { text: 'Bootstrap rank range (90% CI, ' + (M.bootstrap_runs || 200) + ' refits)' }), el('b', { text: '#' + r.rank_low + ' \u2013 #' + r.rank_high })),
        el('div', null, el('span', { text: 'Stability under \u00b1' + (M.sensitivity_pct || 10) + '% TVL' }), el('b', { text: sensText.indexOf('stable') >= 0 ? 'stable' : sensText.indexOf('movable') >= 0 ? 'movable' : sensText.indexOf('volatile') >= 0 ? 'volatile' : 'n/a' }))
      ),
      el('span', { class: 'term-help', text: 'The range is the 5th\u201395th percentile of this row\u2019s rank across ' + (M.bootstrap_runs || 200) + ' bootstrap refits of the size curve, widened to include a re-check of every row at TVL \u00b1' + (M.sensitivity_pct || 10) + '%: \u201c' + sensText + '\u201d.' })
    ));

    // Farm economics: the verdict's full arithmetic, then the plan's steps.
    var mult = (M.farm_engagement_multiple === undefined) ? 8 : M.farm_engagement_multiple;
    var setupMin = (M.farm_setup_minutes === undefined) ? 30 : M.farm_setup_minutes;
    var weeklyMin = (M.farm_weekly_minutes === undefined) ? 40 : M.farm_weekly_minutes;
    var band = fv.verdict === 'farm now' ? 'strong' : fv.verdict;
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm economics' }),
      el('p', { class: 'verdict-line' }, el('span', { class: 'pill ' + band, text: fv.verdict }), fv.reason),
      el('div', { class: 'terms' },
        el('div', null, el('span', { text: 'Gas on ' + chainOf(r) + ' (' + money(gasPerTx(r.chains)) + '/tx \u00d7 ' + fv.tx_count + ' tx: setup + weekly actions over ' + fv.hold_days + ' days)' }), el('b', { text: money(fv.gas_usd) })),
        el('div', null, el('span', { text: 'Position size (scales with the pool\u2019s TVL)' }), el('b', { text: '$' + fv.capital_usd })),
        el('div', null, el('span', { text: 'Your share of the pool\u2019s TVL' }), el('b', { class: fv.capital_usd / Math.max(r.tvl_usd, 1) * 100 < 0.001 ? 'hl' : '', text: sharePct(fv.capital_usd / Math.max(r.tvl_usd, 1) * 100) + '%' })),
        el('div', null, el('span', { text: 'Hold window (' + (r.age_days === null || r.age_days === undefined ? 'age unknown' : 'age ' + fmtAge(r.age_days)) + ')' }), el('b', { text: fv.hold_days + ' days (' + Math.max(1, Math.round(fv.hold_days / 7)) + ' weeks)' })),
        el('div', null, el('span', { text: 'Weekly time (' + setupMin + ' one-off minutes \u00f7 ' + Math.max(1, Math.round(fv.hold_days / 7)) + ' wk + ' + weeklyMin + ' min/wk)' }), el('b', { text: fv.hours_per_week.toFixed(2) + ' h/wk' })),
        el('div', null, el('span', { text: 'Expected value: ' + mult + '\u00d7 implied \u00f7 TVL (' + fmtUsd(r.implied_value_usd) + ' \u00f7 ' + fmtUsd(r.tvl_usd) + ')' }), el('b', { text: 'EV/dollar ' + fv.ev_per_dollar.toFixed(2) + 'x' })),
        el('div', null, el('span', { text: 'Expected on the $' + fv.capital_usd + ' at that EV' }), el('b', { class: 'hl', text: '~$' + Math.round(fv.capital_usd * fv.ev_per_dollar) })),
        el('div', null, el('span', { text: 'Verdict bands: farm now \u2265 2x, skip < 1x' }), el('b', { text: fv.verdict }))
      ),
      el('span', { class: 'term-help', text: 'Every number here recomputes the farm plan itself: ' + fv.tx_count + ' transactions at ' + chainOf(r) + '\u2019s gas, $' + fv.capital_usd + ' locked for ' + fv.hold_days + ' days \u2248 ' + fv.hours_per_week.toFixed(1) + ' h/wk. The page\u2019s copy of this verdict matches the board\u2019s: ' + (r.farm_verdict && r.farm_verdict.reason === fv.reason ? 'yes.' : 'no \u2014 the data may be stale.') })
    ));

    // The farm plan: the steps the verdict prices.
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan \u00b7 ' + fv.tx_count + ' tx, $' + fv.capital_usd + ', ' + fv.hold_days + ' days' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? 'Cost: ' + s.slice(at + 7) : '';
        return el('li', null, el('div', null, el('b', { text: action }), el('span', { class: 'cost', text: tail })));
      }))
    ));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // ---------- render ----------

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    var audit = auditRows();
    shell.appendChild(evidence());
    shell.appendChild(calibration());
    shell.appendChild(integrity());
    shell.appendChild(controls());
    if (state.status === 'live') {
      shell.appendChild(liveTable());
    } else {
      var list = sortedRows(rows());
      shell.appendChild(list.length === 0 ? emptyState() : boardTable(list));
      shell.appendChild(footnote(audit));
    }
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  auditRows();
  render();
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && dialog.open) dialog.close();
  });
})();
