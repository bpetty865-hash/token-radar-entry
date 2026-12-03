/* Token Radar — the page. No framework, no network: window.RADAR comes from ../data.js. */
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) { document.body.innerHTML = 'no data.js beside the dashboard'; return; }

  var $ = function (id) { return document.getElementById(id); };
  function money(v) {
    if (v === null || v === undefined) return '—';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(v >= 1e10 ? 1 : 2) + 'B';
    if (v >= 1e6) return '$' + Math.round(v / 1e6) + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K';
    return '$' + Math.round(v);
  }
  function age(v) {
    if (v === null || v === undefined) return 'unknown';
    if (v < 90) return v + 'd';
    if (v < 900) return (v / 30.4).toFixed(1) + 'mo';
    return (v / 365).toFixed(1) + 'y';
  }
  function growth(v) {
    if (v === null || v === undefined) return '—';
    var cls = v > 0 ? 'up' : v < 0 ? 'down' : '';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  /* --- header stats and the model's own words --- */
  var c = D.counts;
  $('stats').innerHTML =
    '<div><b>' + c.watchlist + ' / ' + c.watchlist + '</b><span>watchlist covered</span></div>' +
    '<div><b>' + c.board + '</b><span>protocols ranked</span></div>' +
    '<div><b>' + c.below_floor + '</b><span>below the $' + Math.round(D.floor_usd / 1e6) + 'M floor</span></div>' +
    '<div><b>' + D.overall.multiple.toFixed(2) + 'x</b><span>snapshot median multiple</span></div>';
  $('model').innerHTML =
    '<b>peer-multiple/1.</b> A protocol with no token is priced at what its own category already pays: ' +
    '<code>implied = TVL × peer multiple × (1 + 0.5 × 7d growth, clamped ±60%) × age factor</code>. ' +
    'The peer multiple is the median of <code>mcap ÷ TVL</code> across the snapshot\'s protocols in that category whose token ' +
    'does trade (' + D.peers.length + ' categories, ' + D.overall.n + ' traded peers overall). The age factor runs from ' +
    D.tuning.age_floor + ' for a brand-new protocol to ' + D.tuning.age_ceiling + ' for one that has run a long time without a token. ' +
    'Categories with fewer than ' + D.tuning.min_peers + ' traded peers fall back to the snapshot-wide multiple, and each row says which it used. ' +
    'Every number is recomputed on this page from the snapshot figures — open any row to see the arithmetic.';

  /* --- filters --- */
  var cats = {};
  D.rows.forEach(function (r) { if (r.category) cats[r.category] = true; });
  D.live.forEach(function (r) { if (r.category) cats[r.category] = true; });
  var catSel = $('cat');
  catSel.appendChild(el('option', { value: '' }, ['All categories']));
  Object.keys(cats).sort().forEach(function (k) { catSel.appendChild(el('option', { value: k }, [k])); });

  var sort = { key: 'rank', dir: 1 };
  function visible() {
    var q = $('q').value.trim().toLowerCase();
    var cat = catSel.value;
    var st = $('status').value;
    var out = [];
    if (st !== 'live') D.rows.forEach(function (r) {
      if (st === 'pre' && r.mcap_usd !== null) return;
      if (cat && r.category !== cat) return;
      if (q) {
        var hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + (r.symbol || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return;
      }
      out.push({ row: r, live: false });
    });
    if (st !== 'pre') D.live.forEach(function (r) {
      if (cat && r.category !== cat) return;
      if (q) {
        var hay = (r.name + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return;
      }
      out.push({ row: r, live: true });
    });
    var k = sort.key, d = sort.dir;
    out.sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (typeof av === 'string') return av.localeCompare(bv) * d;
      return ((av === null || av === undefined) - (bv === null || bv === undefined)) || (av - bv) * d;
    });
    function val(x) {
      var r = x.row;
      if (k === 'implied') return x.live ? null : r.implied;
      if (k === 'multiple') return x.live ? r.multiple : r.multiple;
      if (k === 'age_days') return r.age_days === undefined ? r.mcap_usd === null ? null : 0 : r.age_days;
      if (k === 'rank') return x.live ? c.board + 1 : r.rank;
      if (k === 'tvl_usd' || k === 'change_7d' || k === 'name') return r[k] === undefined ? (r.mcap_usd || 0) : (k === 'name' ? r.name : r[k]);
      return r[k];
    }
    return out;
  }

  function render() {
    var rows = visible();
    $('count').textContent = rows.length + ' rows';
    var tb = $('rows');
    tb.innerHTML = '';
    var frag = document.createDocumentFragment();
    rows.forEach(function (x, i) {
      var r = x.row;
      var tr = el('tr', { 'data-idx': i });
      var rankCell = x.live
        ? el('td', { class: 'rank' }, ['—'])
        : el('td', { class: 'rank' + (r.rank <= 3 ? ' top' : '') }, [String(r.rank)]);
      frag.appendChild(rankCell);
      frag.appendChild(el('td', {}, [
        el('span', { class: 'proto' }, [r.name]),
        el('div', { class: 'sub' }, [(r.category || 'no category') + ' · ' + (r.chains || []).slice(0, 3).join(', ')])
      ]));
      frag.appendChild(el('td', { class: 'num' }, [money(r.tvl_usd)]));
      frag.appendChild(el('td', { class: 'num', html: growth(r.change_7d) }));
      frag.appendChild(el('td', { class: 'num' }, [age(r.age_days === undefined ? null : r.age_days)]));
      frag.appendChild(el('td', { class: 'num' }, [(r.multiple === undefined ? null : r.multiple).toFixed(2) + 'x']));
      frag.appendChild(el('td', { class: 'num implied' }, [x.live ? money(r.mcap_usd) : money(r.implied)]));
      var badge = x.live ? el('span', { class: 'badge live' }, ['live token'])
        : r.watchlist ? el('span', { class: 'badge wl' }, ['watchlist']) : el('span', { class: 'badge' }, ['pre-token']);
      frag.appendChild(el('td', {}, [badge]));
      tr.replaceChildren(frag);
      tr.addEventListener('click', function () { openDetail(x, tr); });
      $('rows').appendChild(tr);
    });
    document.querySelectorAll('th[data-key]').forEach(function (th) {
      th.setAttribute('aria-sort', th.getAttribute('data-key') === sort.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none');
    });
    if (selectedIdx !== null && selectedIdx < rows.length) openDetail(rows[selectedIdx], $('rows').children[selectedIdx]);
  }

  var selectedIdx = null;
  function openDetail(x, tr) {
    selectedIdx = Array.prototype.indexOf.call($('rows').children, tr);
    Array.prototype.forEach.call($('rows').children, function (t, i) {
      if (i === selectedIdx) t.setAttribute('aria-selected', 'true'); else t.removeAttribute('aria-selected');
    });
    var r = x.row, d = $('detail');
    d.hidden = false;
    d.parentElement.classList.add('detail-open');
    d.innerHTML = '';
    d.appendChild(el('button', { class: 'close', 'aria-label': 'Close detail' }, ['×']));
    d.querySelector('.close').addEventListener('click', function () { d.hidden = true; d.parentElement.classList.remove('detail-open'); selectedIdx = null; });
    d.appendChild(el('h2', {}, [r.name]));
    d.appendChild(el('div', { class: 'sub' }, [(r.category || 'no category') + ' · ' + (r.chains || []).join(', ')]));
    var dl = el('dl');
    var add = function (k, v) { dl.appendChild(el('dt', {}, [k])); dl.appendChild(el('dd', {}, [v])); };
    add('TVL', money(r.tvl_usd));
    add('7d growth', r.change_7d === null || r.change_7d === undefined ? 'unreported' : r.change_7d.toFixed(2) + '%');
    if (x.live) {
      add('Market cap', money(r.mcap_usd));
      add('mcap ÷ TVL', r.multiple.toFixed(3) + 'x');
      d.appendChild(dl);
      d.appendChild(el('p', { class: 'sub' }, ['This protocol\'s token already trades, so the board shows the market\'s own multiple — the same figure the model borrows for its category.']));
      return;
    }
    add('Age with no token', age(r.age_days));
    add('Peer multiple', r.multiple.toFixed(3) + 'x (' + r.multiple_basis + ', n=' + r.peer_count + ')');
    add('Growth factor', r.growth_factor.toFixed(4));
    add('Age factor', r.age_factor.toFixed(4));
    d.appendChild(dl);
    d.appendChild(el('div', { class: 'calc', html:
      money(r.tvl_usd) + ' × ' + r.multiple.toFixed(3) + ' × ' + r.growth_factor.toFixed(4) + ' × ' + r.age_factor.toFixed(4) +
      '<br>= <span class="res">' + money(r.implied) + '</span> implied' }));
    var peers = D.peers.filter(function (p) { return p.category === (r.category || '').toLowerCase(); });
    if (peers.length > 0) {
      var t = el('table');
      t.appendChild(el('thead', {}, [el('tr', {}, [el('th', {}, ['category peers']), el('th', { class: 'num' }, ['median']), el('th', { class: 'num' }, ['n'])])]));
      var tb = el('tbody');
      peers.forEach(function (p) { tb.appendChild(el('tr', {}, [el('td', {}, [p.category]), el('td', { class: 'num' }, [p.multiple.toFixed(3) + 'x']), el('td', { class: 'num' }, [String(p.n)])])); });
      t.appendChild(tb);
      d.appendChild(el('div', { class: 'peers' }, [el('div', { class: 'k' }, ['peer data behind this row']), t]));
    }
    var steps = el('ol', { class: 'steps' });
    r.farm_steps.forEach(function (s) { steps.appendChild(el('li', {}, [s])); });
    d.appendChild(el('div', { class: 'k' }, ['how to farm it']));
    d.appendChild(steps);
    d.scrollIntoView({ block: 'nearest' });
  }

  document.querySelectorAll('th[data-key] button').forEach(function (b) {
    b.addEventListener('click', function () {
      var key = b.parentElement.getAttribute('data-key');
      if (sort.key === key) sort.dir *= -1; else { sort.key = key; sort.dir = key === 'name' ? 1 : -1; }
      render();
    });
  });
  ['q'].forEach(function (id) { $(id).addEventListener('input', render); });
  [catSel, $('status')].forEach(function (s) { s.addEventListener('change', render); });

  render();
})();
