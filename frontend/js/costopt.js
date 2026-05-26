/**
 * costopt.js — Cost & Billing Enhancements
 * Section 1: Cost Trend Charts (12-month grouped bar + service stacked bar)
 * Section 2: Budget Alerts & Forecasting (per-account MTD + EOM forecast)
 * Section 3: Reserved Instance & Savings Plan Utilization
 * Section 4: Cost Optimization Recommendations
 *
 * Entry point: window.renderCostOptTab(containerEl)
 */
(function () {
  'use strict';

  /* ── Constants ──────────────────────────────────────────────────────────── */
  var ACCT_COLORS = {
    IHA:    '#6366f1',
    India:  '#f97316',
    USA:    '#3b82f6',
    Woofly: '#22c55e',
  };
  var SVC_COLORS = {
    EC2:                '#6366f1',
    Lightsail:          '#f97316',
    RDS:                '#3b82f6',
    S3:                 '#22c55e',
    CloudFront:         '#eab308',
    Lambda:             '#ec4899',
    'Network Firewall': '#14b8a6',
    'Directory Service':'#8b5cf6',
    'Data Transfer':    '#f43f5e',
    'Support/Tax':      '#94a3b8',
    Other:              '#cbd5e1',
  };
  var CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

  /* ── Cache helpers ──────────────────────────────────────────────────────── */
  function _cacheSet(key, data) {
    try { sessionStorage.setItem('co_' + key, JSON.stringify({ ts: Date.now(), data: data })); } catch (e) {}
  }
  function _cacheGet(key) {
    try {
      var raw = sessionStorage.getItem('co_' + key);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (Date.now() - obj.ts > CACHE_TTL_MS) { sessionStorage.removeItem('co_' + key); return null; }
      return obj.data;
    } catch (e) { return null; }
  }
  function _cacheAge(key) {
    try {
      var raw = sessionStorage.getItem('co_' + key);
      if (!raw) return null;
      return Math.round((Date.now() - JSON.parse(raw).ts) / 60000);
    } catch (e) { return null; }
  }

  /* ── Number formatting ──────────────────────────────────────────────────── */
  function _usd(n) {
    return '$' + (parseFloat(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function _pct(n) { return (parseFloat(n) || 0).toFixed(1) + '%'; }

  /* ── Skeleton loader ────────────────────────────────────────────────────── */
  function _skel(rows) {
    var bars = '';
    for (var i = 0; i < (rows || 3); i++) {
      bars += '<div style="height:18px;background:linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%);background-size:200%;border-radius:4px;margin-bottom:10px;animation:coSkel 1.4s ease infinite;"></div>';
    }
    return '<div style="padding:20px;">' + bars + '</div>';
  }

  /* ── Section wrappers ───────────────────────────────────────────────────── */
  function _section(title, subtitle, id, content) {
    return '<div style="background:#fff;border-radius:12px;border:1px solid #e2e8f0;margin-bottom:20px;overflow:hidden;" id="cosec-' + id + '">' +
      '<div style="padding:16px 20px;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
        '<div>' +
          '<div style="font-size:15px;font-weight:800;color:#1e293b;">' + title + '</div>' +
          (subtitle ? '<div style="font-size:12px;color:#64748b;margin-top:2px;">' + subtitle + '</div>' : '') +
        '</div>' +
        '<div id="cosec-' + id + '-meta" style="font-size:11px;color:#94a3b8;"></div>' +
      '</div>' +
      '<div style="padding:20px;" id="cosec-' + id + '-body">' + content + '</div>' +
    '</div>';
  }

  /* ── Fetch with cache ───────────────────────────────────────────────────── */
  async function _fetch(url, cacheKey) {
    var cached = _cacheGet(cacheKey);
    if (cached) return cached;
    var r = await apiFetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    var data = await r.json();
    _cacheSet(cacheKey, data);
    return data;
  }

  /* ── Main render ────────────────────────────────────────────────────────── */
  var _charts = {};   // keyed by chart id — destroy before recreate
  var _selMonths   = '12';
  var _selAccount  = 'all';

  window.renderCostOptTab = function (container) {
    // Inject CSS once
    _injectStyles();

    container.innerHTML =
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:18px;">' +
        '<div style="font-size:16px;font-weight:800;color:#1e293b;">💡 Cost & Billing</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto;">' +
          ['3','6','12'].map(function (m) {
            return '<button class="co-period-btn' + (m === _selMonths ? ' active' : '') + '" data-months="' + m + '">' + m + ' Months</button>';
          }).join('') +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          ['all','IHA','India','USA','Woofly'].map(function (a) {
            var color = a === 'all' ? '#1e293b' : ACCT_COLORS[a];
            return '<button class="co-acct-btn' + (a === _selAccount ? ' active' : '') + '" data-acct="' + a + '" style="--co-c:' + color + '">' + (a === 'all' ? 'All' : a) + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +

      _section('📊 Cost Trend', 'Monthly spend by account & service', 'trend',
        '<div style="display:flex;gap:8px;margin-bottom:14px;">' +
          '<button class="co-view-btn active" data-view="account" id="co-view-acct">By Account</button>' +
          '<button class="co-view-btn" data-view="service" id="co-view-svc">By Service</button>' +
        '</div>' +
        '<div style="overflow-x:auto;"><canvas id="co-trend-chart" height="90"></canvas></div>' +
        '<div id="co-trend-table" style="margin-top:16px;"></div>'
      ) +

      _section('🎯 Budget & Forecast', 'Current month spend vs forecast per account', 'forecast',
        '<div id="co-forecast-cards" style="display:flex;gap:14px;flex-wrap:wrap;">' + _skel(1) + '</div>' +
        '<div style="overflow-x:auto;margin-top:16px;"><canvas id="co-forecast-chart" height="80"></canvas></div>' +
        '<div id="co-budget-warning"></div>'
      ) +

      _section('🔒 Reserved Instances & Savings Plans', 'Utilization, coverage and waste', 'ri',
        '<div id="co-ri-cards" style="display:flex;gap:14px;flex-wrap:wrap;">' + _skel(1) + '</div>'
      ) +

      _section('🛠 Optimization Recommendations', 'Rightsizing & idle resource savings', 'recs',
        '<div id="co-recs-banner"></div>' +
        '<div id="co-recs-body">' + _skel(3) + '</div>'
      );

    // Bind toolbar
    container.querySelectorAll('.co-period-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        _selMonths = btn.dataset.months;
        container.querySelectorAll('.co-period-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        _cacheSet('trend_' + _selMonths + '_' + _selAccount, null);
        sessionStorage.removeItem('co_trend_' + _selMonths + '_' + _selAccount);
        _loadTrend();
      });
    });
    container.querySelectorAll('.co-acct-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        _selAccount = btn.dataset.acct;
        container.querySelectorAll('.co-acct-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        sessionStorage.removeItem('co_trend_' + _selMonths + '_' + _selAccount);
        _loadTrend();
      });
    });
    document.getElementById('co-view-acct').addEventListener('click', function () {
      document.getElementById('co-view-acct').classList.add('active');
      document.getElementById('co-view-svc').classList.remove('active');
      _drawTrendChart('account');
    });
    document.getElementById('co-view-svc').addEventListener('click', function () {
      document.getElementById('co-view-svc').classList.add('active');
      document.getElementById('co-view-acct').classList.remove('active');
      _drawTrendChart('service');
    });

    // Load all sections
    _loadTrend();
    _loadForecast();
    _loadRI();
    _loadRecs();
  };

  /* ════════════════════════════════════════════════════════════════
     SECTION 1 — COST TREND
  ════════════════════════════════════════════════════════════════ */
  var _trendData = null;

  function _loadTrend() {
    var body = document.getElementById('cosec-trend-body');
    if (!body) return;
    document.getElementById('cosec-trend-body').querySelector('canvas') &&
      (document.getElementById('cosec-trend-body').querySelector('canvas').getContext('2d').clearRect(0,0,9999,9999));

    var ck = 'trend_' + _selMonths + '_' + _selAccount;
    var url = '/api/costopt/trend?months=' + _selMonths +
              (_selAccount !== 'all' ? '&account_label=' + _selAccount : '');

    _fetch(url, ck).then(function (data) {
      _trendData = data;
      _drawTrendChart('account');
      _renderTrendTable(data);
      var age = _cacheAge(ck);
      var meta = document.getElementById('cosec-trend-meta');
      if (meta && age !== null) meta.textContent = 'Last refreshed: ' + age + ' min ago';
    }).catch(function (e) {
      var b = document.getElementById('cosec-trend-body');
      if (b) b.innerHTML = '<div style="color:#dc2626;padding:12px;">Failed to load trend data: ' + e.message + '</div>';
    });
  }

  function _drawTrendChart(view) {
    if (!_trendData) return;
    var data   = _trendData;
    var labels = data.months || [];
    var ctx    = document.getElementById('co-trend-chart');
    if (!ctx) return;

    if (_charts['trend']) { _charts['trend'].destroy(); }

    var datasets = [];

    if (view === 'account') {
      var byAcct = data.by_account || {};
      Object.keys(ACCT_COLORS).forEach(function (acct) {
        if (!byAcct[acct]) return;
        datasets.push({
          label:           acct,
          data:            byAcct[acct],
          backgroundColor: ACCT_COLORS[acct] + 'cc',
          borderColor:     ACCT_COLORS[acct],
          borderWidth:     1,
          borderRadius:    3,
          type:            'bar',
        });
      });
      // Total line overlay
      if (data.totals && data.totals.length) {
        datasets.push({
          label:       'Total',
          data:        data.totals,
          type:        'line',
          borderColor: '#1e293b',
          borderWidth: 2,
          pointRadius: 3,
          fill:        false,
          tension:     0.3,
          yAxisID:     'y',
        });
      }
    } else {
      // Service stacked bar
      var svcs = data.services || {};
      Object.keys(svcs).sort(function (a, b) {
        var sa = svcs[a].reduce(function (t, v) { return t + v; }, 0);
        var sb = svcs[b].reduce(function (t, v) { return t + v; }, 0);
        return sb - sa;
      }).forEach(function (svc) {
        datasets.push({
          label:           svc,
          data:            svcs[svc],
          backgroundColor: (SVC_COLORS[svc] || '#94a3b8') + 'cc',
          borderColor:     SVC_COLORS[svc] || '#94a3b8',
          borderWidth:     1,
          stack:           'svc',
        });
      });
    }

    _charts['trend'] = new Chart(ctx, {
      type: 'bar',
      data: { labels: labels, datasets: datasets },
      options: {
        responsive: true,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: function (ctx) { return ctx.dataset.label + ': ' + _usd(ctx.raw); },
              footer: function (items) {
                if (view !== 'account') return '';
                var total = items.filter(function (i) { return i.dataset.type !== 'line'; })
                                 .reduce(function (t, i) { return t + (parseFloat(i.raw) || 0); }, 0);
                return 'Total: ' + _usd(total);
              },
            },
          },
        },
        scales: {
          x:  { grid: { display: false }, ticks: { font: { size: 11 } } },
          y:  { ticks: { callback: function (v) { return '$' + v.toLocaleString(); }, font: { size: 11 } }, grid: { color: '#f1f5f9' } },
        },
        stacked: view === 'service',
      },
    });
  }

  function _renderTrendTable(data) {
    var el = document.getElementById('co-trend-table');
    if (!el || !data.summary || !data.summary.length) return;

    var rows = data.summary.map(function (s) {
      var momColor = s.mom_change > 10 ? '#dc2626' : s.mom_change < -5 ? '#16a34a' : '#64748b';
      var momIcon  = s.mom_change > 0 ? '▲' : s.mom_change < 0 ? '▼' : '—';
      return '<tr>' +
        '<td style="font-weight:700;color:' + (ACCT_COLORS[s.account] || '#1e293b') + ';">' + s.account + '</td>' +
        '<td>' + _usd(s.last_month) + '</td>' +
        '<td>' + _usd(s.this_month) + '</td>' +
        '<td style="color:' + momColor + ';font-weight:700;">' + momIcon + ' ' + _pct(Math.abs(s.mom_change)) + '</td>' +
        '<td>' + _usd(s.avg_3m) + '</td>' +
      '</tr>';
    });

    el.innerHTML =
      '<table style="width:100%;border-collapse:collapse;font-size:13px;">' +
        '<thead><tr style="background:#f8fafc;border-bottom:2px solid #e2e8f0;">' +
          '<th style="text-align:left;padding:9px 12px;font-weight:700;color:#475569;">Account</th>' +
          '<th style="text-align:right;padding:9px 12px;font-weight:700;color:#475569;">Last Month</th>' +
          '<th style="text-align:right;padding:9px 12px;font-weight:700;color:#475569;">This Month</th>' +
          '<th style="text-align:right;padding:9px 12px;font-weight:700;color:#475569;">MoM Change</th>' +
          '<th style="text-align:right;padding:9px 12px;font-weight:700;color:#475569;">3-Month Avg</th>' +
        '</tr></thead>' +
        '<tbody style="color:#1e293b;">' + rows.join('') + '</tbody>' +
      '</table>';
    el.querySelectorAll('tbody tr').forEach(function (r, i) {
      r.style.borderBottom = '1px solid #f1f5f9';
      r.querySelectorAll('td').forEach(function (td) { td.style.padding = '9px 12px'; });
      if (i % 2 === 0) r.style.background = '#fafafa';
      r.addEventListener('mouseenter', function () { r.style.background = '#eff6ff'; });
      r.addEventListener('mouseleave', function () { r.style.background = i % 2 === 0 ? '#fafafa' : ''; });
    });

    // CSV export button
    var wrap = document.getElementById('cosec-trend-meta');
    if (wrap && !wrap.querySelector('.co-csv-btn')) {
      var btn = document.createElement('button');
      btn.className = 'co-csv-btn';
      btn.textContent = '📥 CSV';
      btn.addEventListener('click', function () { _exportCSV(data.summary, ['account','last_month','this_month','mom_change','avg_3m'], 'cost_trend'); });
      wrap.appendChild(btn);
    }
  }

  /* ════════════════════════════════════════════════════════════════
     SECTION 2 — BUDGET & FORECAST
  ════════════════════════════════════════════════════════════════ */
  var _forecastData = null;

  function _loadForecast() {
    _fetch('/api/costopt/forecast', 'forecast').then(function (data) {
      _forecastData = data;
      _renderForecastCards(data);
      _drawForecastChart(data);
      var age = _cacheAge('forecast');
      var meta = document.getElementById('cosec-forecast-meta');
      if (meta && age !== null) meta.textContent = 'Last refreshed: ' + age + ' min ago';
    }).catch(function (e) {
      var b = document.getElementById('co-forecast-cards');
      if (b) b.innerHTML = '<div style="color:#dc2626;padding:12px;">Forecast unavailable: ' + e.message + '</div>';
    });
  }

  function _renderForecastCards(data) {
    var cards = document.getElementById('co-forecast-cards');
    if (!cards) return;

    var html = (data.accounts || []).map(function (acct) {
      var budget    = acct.budget || null;
      var actual    = acct.actual_mtd   || 0;
      var forecast  = acct.forecast_eom || actual;
      var color     = ACCT_COLORS[acct.account] || '#6366f1';
      var pctUsed   = budget ? Math.round(actual / budget * 100) : null;
      var pctFcast  = budget ? Math.round(forecast / budget * 100) : null;

      var barColor  = !pctUsed ? '#6366f1' : pctUsed > 90 ? '#dc2626' : pctUsed > 70 ? '#f59e0b' : '#16a34a';
      var status    = !budget ? 'No budget set' :
                      pctFcast > 100 ? '🔴 Over budget' :
                      pctFcast > 90  ? '🟡 At risk' : '🟢 On track';

      var barWidth  = pctUsed ? Math.min(pctUsed, 100) : 0;

      return '<div style="background:#fff;border:2px solid ' + color + '20;border-left:4px solid ' + color + ';border-radius:10px;padding:16px;flex:1;min-width:200px;max-width:260px;">' +
        '<div style="font-size:13px;font-weight:800;color:' + color + ';margin-bottom:10px;">' + acct.account + '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">' +
          '<div><div style="font-size:10px;color:#94a3b8;font-weight:700;text-transform:uppercase;">MTD Actual</div>' +
           '<div style="font-size:16px;font-weight:800;color:#1e293b;">' + _usd(actual) + '</div></div>' +
          '<div><div style="font-size:10px;color:#94a3b8;font-weight:700;text-transform:uppercase;">EOM Forecast</div>' +
           '<div style="font-size:16px;font-weight:800;color:#0369a1;">' + _usd(forecast) + '</div></div>' +
        '</div>' +
        (budget ? (
          '<div style="margin-bottom:8px;">' +
            '<div style="display:flex;justify-content:space-between;font-size:11px;color:#64748b;margin-bottom:4px;">' +
              '<span>Budget: ' + _usd(budget) + '</span><span>' + pctUsed + '% used</span>' +
            '</div>' +
            '<div style="height:8px;background:#f1f5f9;border-radius:4px;overflow:hidden;">' +
              '<div style="height:100%;width:' + barWidth + '%;background:' + barColor + ';border-radius:4px;transition:width .5s;"></div>' +
            '</div>' +
          '</div>'
        ) : '<div style="font-size:11px;color:#94a3b8;margin-bottom:8px;">No budget configured</div>') +
        '<div style="font-size:12px;font-weight:700;">' + status + '</div>' +
      '</div>';
    }).join('');

    cards.innerHTML = html || '<div style="color:#94a3b8;padding:12px;">No forecast data available.</div>';

    // Budget exceeded warning banner
    var warnings = (data.accounts || []).filter(function (a) {
      return a.budget && a.forecast_eom > a.budget;
    });
    var wb = document.getElementById('co-budget-warning');
    if (wb) {
      wb.innerHTML = warnings.map(function (a) {
        var over = a.forecast_eom - a.budget;
        return '<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px 16px;margin-top:12px;color:#dc2626;font-size:13px;font-weight:700;">' +
          '⚠️ ' + a.account + ' account projected to exceed budget by ' + _usd(over) + ' this month</div>';
      }).join('');
    }
  }

  function _drawForecastChart(data) {
    var ctx = document.getElementById('co-forecast-chart');
    if (!ctx || !data.accounts) return;

    // Use first account with data for the forecast chart
    var acct = (data.accounts || []).find(function (a) { return a.daily_actual && a.daily_actual.length; });
    if (!acct) return;

    if (_charts['forecast']) _charts['forecast'].destroy();

    var actualDates   = acct.daily_actual.map(function (d) { return d.date.slice(5); });
    var actualAmounts = acct.daily_actual.map(function (d) { return d.actual; });
    var forecastDates  = (acct.forecast_daily || []).map(function (d) { return d.date.slice(5); });
    var forecastAmounts = (acct.forecast_daily || []).map(function (d) { return d.forecast; });

    var allLabels = actualDates.concat(forecastDates);
    var actualData  = actualAmounts.concat(forecastAmounts.map(function () { return null; }));
    var forecastData = actualDates.map(function () { return null; }).concat(forecastAmounts);

    var color = ACCT_COLORS[acct.account] || '#6366f1';

    var datasets = [
      {
        label:           acct.account + ' Actual',
        data:            actualData,
        borderColor:     color,
        backgroundColor: color + '20',
        borderWidth:     2,
        fill:            true,
        tension:         0.3,
        spanGaps:        false,
      },
      {
        label:           acct.account + ' Forecast',
        data:            forecastData,
        borderColor:     color,
        borderDash:      [6, 4],
        borderWidth:     2,
        fill:            false,
        tension:         0.3,
        spanGaps:        false,
        pointStyle:      'circle',
        pointRadius:     2,
      },
    ];

    if (acct.budget) {
      datasets.push({
        label:       'Budget Limit',
        data:        allLabels.map(function () { return acct.budget / allLabels.length * acct.daily_actual.length; }),
        borderColor: '#dc2626',
        borderWidth: 2,
        borderDash:  [4, 4],
        fill:        false,
        pointRadius: 0,
      });
    }

    _charts['forecast'] = new Chart(ctx, {
      type: 'line',
      data: { labels: allLabels, datasets: datasets },
      options: {
        responsive: true,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
          tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + _usd(c.raw); } } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 } } },
          y: { ticks: { callback: function (v) { return '$' + v; }, font: { size: 11 } }, grid: { color: '#f1f5f9' } },
        },
      },
    });
  }

  /* ════════════════════════════════════════════════════════════════
     SECTION 3 — RESERVED INSTANCES & SAVINGS PLANS
  ════════════════════════════════════════════════════════════════ */

  function _loadRI() {
    _fetch('/api/costopt/reservations', 'reservations').then(function (data) {
      _renderRICards(data);
      var age = _cacheAge('reservations');
      var meta = document.getElementById('cosec-ri-meta');
      if (meta && age !== null) meta.textContent = 'Last refreshed: ' + age + ' min ago';
    }).catch(function (e) {
      var b = document.getElementById('co-ri-cards');
      if (b) b.innerHTML = '<div style="color:#dc2626;padding:12px;">RI/SP data unavailable: ' + e.message + '</div>';
    });
  }

  function _renderRICards(data) {
    var cards = document.getElementById('co-ri-cards');
    if (!cards) return;

    function _utilBadge(pct) {
      var color = pct >= 90 ? '#16a34a' : pct >= 70 ? '#f59e0b' : '#dc2626';
      var label = pct >= 90 ? 'Good' : pct >= 70 ? 'OK' : '⚠ Underutilized';
      return '<span style="background:' + color + '18;color:' + color + ';border:1px solid ' + color + '40;border-radius:20px;padding:2px 9px;font-size:11px;font-weight:700;">' + label + '</span>';
    }

    function _metricCard(label, value, sub, pct) {
      var barColor = pct >= 90 ? '#16a34a' : pct >= 70 ? '#f59e0b' : '#dc2626';
      return '<div style="background:#f8fafc;border-radius:8px;padding:14px;min-width:170px;flex:1;">' +
        '<div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:6px;">' + label + '</div>' +
        '<div style="font-size:20px;font-weight:800;color:#1e293b;">' + value + '</div>' +
        (sub ? '<div style="font-size:11px;color:#94a3b8;margin-top:3px;">' + sub + '</div>' : '') +
        (pct !== undefined ? (
          '<div style="margin-top:8px;height:6px;background:#e2e8f0;border-radius:3px;overflow:hidden;">' +
            '<div style="height:100%;width:' + Math.min(pct, 100) + '%;background:' + barColor + ';border-radius:3px;"></div>' +
          '</div>'
        ) : '') +
      '</div>';
    }

    var html = (data.accounts || []).map(function (acct) {
      var ri = acct.ri_utilization || {};
      var rc = acct.ri_coverage    || {};
      var sp = acct.sp_utilization || {};
      var sc = acct.sp_coverage    || {};
      var color = ACCT_COLORS[acct.account] || '#6366f1';
      var hasAny = ri.pct || sp.pct || rc.pct;

      if (!hasAny) {
        return '<div style="background:#fff;border:1px solid #e2e8f0;border-left:4px solid ' + color + ';border-radius:10px;padding:16px;flex:1;min-width:280px;">' +
          '<div style="font-size:13px;font-weight:800;color:' + color + ';margin-bottom:8px;">' + acct.account + '</div>' +
          '<div style="font-size:12px;color:#94a3b8;">No Reserved Instances or Savings Plans found for this account.</div>' +
        '</div>';
      }

      return '<div style="background:#fff;border:1px solid #e2e8f0;border-left:4px solid ' + color + ';border-radius:10px;padding:16px;flex:1;min-width:280px;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">' +
          '<div style="font-size:13px;font-weight:800;color:' + color + ';">' + acct.account + '</div>' +
          _utilBadge(Math.max(ri.pct || 0, sp.pct || 0)) +
        '</div>' +
        '<div style="margin-bottom:12px;">' +
          '<div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;margin-bottom:8px;">Reserved Instances</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            _metricCard('Utilization', _pct(ri.pct), ri.used_hrs + ' / ' + ri.total_hrs + ' hrs', ri.pct) +
            _metricCard('Coverage', _pct(rc.pct), 'On-demand: ' + _usd(rc.on_demand_cost), rc.pct) +
            _metricCard('Unused Cost', _usd(ri.unused_cost), 'this period', null) +
          '</div>' +
        '</div>' +
        (sp.total_commitment > 0 ? (
          '<div>' +
            '<div style="font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;margin-bottom:8px;">Savings Plans</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
              _metricCard('SP Utilization', _pct(sp.pct), _usd(sp.used_commitment) + ' used', sp.pct) +
              _metricCard('SP Coverage', _pct(sc.pct), null, sc.pct) +
              _metricCard('Unused Cost', _usd(sp.unused_cost), 'wasted commitment', null) +
            '</div>' +
          '</div>'
        ) : '') +
      '</div>';
    }).join('');

    cards.innerHTML = html || '<div style="color:#94a3b8;padding:12px;">No RI/SP data available. Fetch after configuring AWS Cost Explorer access.</div>';
  }

  /* ════════════════════════════════════════════════════════════════
     SECTION 4 — RECOMMENDATIONS
  ════════════════════════════════════════════════════════════════ */
  var _dismissed = JSON.parse(localStorage.getItem('co_dismissed') || '{}');

  function _dismiss(id) {
    _dismissed[id] = true;
    localStorage.setItem('co_dismissed', JSON.stringify(_dismissed));
  }

  function _loadRecs() {
    _fetch('/api/costopt/recommendations', 'recommendations').then(function (data) {
      _renderRecs(data);
      var age = _cacheAge('recommendations');
      var meta = document.getElementById('cosec-recs-meta');
      if (meta && age !== null) meta.textContent = 'Last refreshed: ' + age + ' min ago';
    }).catch(function (e) {
      var b = document.getElementById('co-recs-body');
      if (b) b.innerHTML = '<div style="color:#dc2626;padding:12px;">Recommendations unavailable: ' + e.message + '</div>';
    });
  }

  function _renderRecs(data) {
    var banner = document.getElementById('co-recs-banner');
    var body   = document.getElementById('co-recs-body');
    if (!body) return;

    var total = data.total_savings || 0;
    if (banner) {
      banner.innerHTML = total > 0
        ? '<div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:12px 16px;margin-bottom:14px;font-size:14px;font-weight:700;color:#15803d;">💡 You could save up to ' + _usd(total) + '/month with these optimizations</div>'
        : '';
    }

    var rightsizing   = (data.rightsizing    || []).filter(function (r) { return !_dismissed[r.instance_id]; });
    var idleResources = (data.idle_resources || []).filter(function (r) { return !_dismissed[r.resource_id || r.check]; });

    var html = '';

    // ── Rightsizing ──────────────────────────────────────────────
    if (rightsizing.length) {
      html += '<div style="font-size:13px;font-weight:800;color:#1e293b;margin-bottom:10px;">🔄 Rightsizing Opportunities</div>';
      html += '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;">' +
        '<thead><tr style="background:#f8fafc;border-bottom:2px solid #e2e8f0;">' +
          '<th style="text-align:left;padding:9px 12px;font-weight:700;color:#475569;">Instance</th>' +
          '<th style="text-align:left;padding:9px 12px;font-weight:700;color:#475569;">Account</th>' +
          '<th style="text-align:left;padding:9px 12px;font-weight:700;color:#475569;">Current Type</th>' +
          '<th style="text-align:left;padding:9px 12px;font-weight:700;color:#475569;">Recommended</th>' +
          '<th style="text-align:right;padding:9px 12px;font-weight:700;color:#475569;">Est. Savings/mo</th>' +
          '<th style="text-align:center;padding:9px 12px;font-weight:700;color:#475569;">Risk</th>' +
          '<th style="padding:9px 12px;"></th>' +
        '</tr></thead><tbody>';

      rightsizing.forEach(function (r, i) {
        var riskColor = r.risk === 'Low' ? '#16a34a' : '#f59e0b';
        html += '<tr style="border-bottom:1px solid #f1f5f9;' + (i % 2 === 0 ? 'background:#fafafa;' : '') + '">' +
          '<td style="padding:9px 12px;font-family:monospace;font-size:11px;">' +
            (r.instance_name || r.instance_id) + '<br>' +
            '<span style="color:#94a3b8;">' + r.instance_id + '</span></td>' +
          '<td style="padding:9px 12px;font-weight:700;color:' + (ACCT_COLORS[r.account] || '#64748b') + ';">' + r.account + '</td>' +
          '<td style="padding:9px 12px;font-family:monospace;font-size:11px;">' + r.current_type + '</td>' +
          '<td style="padding:9px 12px;font-family:monospace;font-size:11px;color:#16a34a;font-weight:700;">→ ' + r.recommended_type + '</td>' +
          '<td style="padding:9px 12px;text-align:right;font-weight:700;color:#16a34a;">' + _usd(r.estimated_savings) + '</td>' +
          '<td style="padding:9px 12px;text-align:center;"><span style="background:' + riskColor + '18;color:' + riskColor + ';border-radius:20px;padding:2px 8px;font-size:11px;font-weight:700;">' + r.risk + '</span></td>' +
          '<td style="padding:9px 12px;text-align:right;"><button class="co-dim-btn" data-dismiss="' + r.instance_id + '">Dismiss</button></td>' +
        '</tr>';
      });
      html += '</tbody></table></div>';
    }

    // ── Idle Resources ───────────────────────────────────────────
    if (idleResources.length) {
      html += '<div style="font-size:13px;font-weight:800;color:#1e293b;margin:18px 0 10px;">💤 Idle & Unused Resources</div>';
      html += '<div style="display:flex;flex-direction:column;gap:8px;">';
      idleResources.forEach(function (r) {
        var did = r.resource_id || r.check;
        html += '<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
          '<div>' +
            '<div style="font-size:12px;font-weight:700;color:#c2410c;">' + r.check + '</div>' +
            '<div style="font-size:11px;color:#92400e;margin-top:2px;">' +
              r.resource_id + (r.region ? ' — ' + r.region : '') +
              (r.detail ? ' — ' + r.detail : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            '<span style="font-size:11px;font-weight:700;color:' + (ACCT_COLORS[r.account] || '#64748b') + ';">' + r.account + '</span>' +
            '<button class="co-dim-btn" data-dismiss="' + did + '">Dismiss</button>' +
          '</div>' +
        '</div>';
      });
      html += '</div>';
    }

    if (!rightsizing.length && !idleResources.length) {
      html = '<div style="text-align:center;padding:32px;color:#94a3b8;">' +
        '<div style="font-size:36px;margin-bottom:10px;">✅</div>' +
        '<div style="font-size:14px;font-weight:700;">No recommendations found</div>' +
        '<div style="font-size:12px;margin-top:6px;">Compute Optimizer may need 14+ days of CloudWatch data.<br>Trusted Advisor requires AWS Business/Enterprise Support plan.</div>' +
      '</div>';
    } else {
      // Export CSV button
      html += '<div style="margin-top:14px;display:flex;gap:8px;">' +
        '<button class="co-csv-btn" id="co-recs-export">📥 Export Recommendations CSV</button>' +
      '</div>';
    }

    body.innerHTML = html;

    // Dismiss buttons
    body.querySelectorAll('.co-dim-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        _dismiss(btn.dataset.dismiss);
        btn.closest('tr,div[style*="border"]').style.opacity = '0.3';
        setTimeout(function () { _renderRecs(data); }, 400);
      });
    });

    // CSV export
    var expBtn = document.getElementById('co-recs-export');
    if (expBtn) {
      expBtn.addEventListener('click', function () {
        var rows = rightsizing.map(function (r) {
          return [r.account, r.instance_id, r.instance_name, r.current_type, r.recommended_type, r.estimated_savings, r.risk];
        });
        _exportCSV(rows, ['Account','Instance ID','Name','Current Type','Recommended','Savings/mo','Risk'], 'recommendations');
      });
    }
  }

  /* ── CSV export helper ──────────────────────────────────────────────────── */
  function _exportCSV(rows, headers, filename) {
    var lines = [headers.join(',')].concat(rows.map(function (r) {
      var arr = Array.isArray(r) ? r : Object.values(r);
      return arr.map(function (v) { return '"' + String(v || '').replace(/"/g, '""') + '"'; }).join(',');
    }));
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var url  = URL.createObjectURL(blob);
    var a    = document.createElement('a');
    a.href   = url;
    a.download = 'iha_' + filename + '_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  /* ── CSS injection ──────────────────────────────────────────────────────── */
  function _injectStyles() {
    if (document.getElementById('co-styles')) return;
    var s = document.createElement('style');
    s.id  = 'co-styles';
    s.textContent =
      '@keyframes coSkel{0%,100%{background-position:200% 0}50%{background-position:-200% 0}}' +
      '.co-period-btn,.co-acct-btn{padding:6px 14px;border-radius:20px;border:2px solid #e2e8f0;background:#fff;color:#64748b;font-size:12px;font-weight:700;cursor:pointer;transition:all .15s;font-family:inherit;}' +
      '.co-period-btn:hover,.co-acct-btn:hover{border-color:#cbd5e1;background:#f8fafc;}' +
      '.co-period-btn.active{background:#1e293b;color:#fff;border-color:#1e293b;}' +
      '.co-acct-btn.active{background:var(--co-c);color:#fff;border-color:var(--co-c);}' +
      '.co-view-btn{padding:6px 14px;border-radius:6px;border:1px solid #e2e8f0;background:#fff;color:#64748b;font-size:12px;font-weight:700;cursor:pointer;transition:all .15s;font-family:inherit;}' +
      '.co-view-btn.active{background:#1e293b;color:#fff;border-color:#1e293b;}' +
      '.co-dim-btn{padding:4px 10px;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:4px;font-size:11px;color:#64748b;cursor:pointer;font-family:inherit;}' +
      '.co-dim-btn:hover{background:#e2e8f0;}' +
      '.co-csv-btn{padding:6px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-size:12px;color:#475569;cursor:pointer;font-family:inherit;font-weight:600;}' +
      '.co-csv-btn:hover{background:#e2e8f0;}';
    document.head.appendChild(s);
  }

})();
