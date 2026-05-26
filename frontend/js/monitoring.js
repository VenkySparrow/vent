/**
 * monitoring.js
 * Monitoring & Alerts section — 4 panels:
 *  1. Server Health     (CloudWatch CPU / Memory / Disk)
 *  2. CloudWatch Alarms (DescribeAlarms)
 *  3. Uptime & SLA      (StatusCheckFailed, 30 days + sparklines)
 *  4. Cost Anomalies    (Cost Explorer GetAnomalies)
 */
(function () {
  'use strict';

  // ── State ────────────────────────────────────────────────────────────────
  var _data = {
    health:    null,   // { servers: [...], total: N }
    alarms:    null,   // { alarms: [...],  total: N }
    uptime:    null,   // { accounts: [...] }
    anomalies: null,   // { anomalies: [...], total: N }
  };
  var _loading = { health: false, alarms: false, uptime: false, anomalies: false };

  // Filter state
  var _healthFilter  = { account: 'all', region: 'all', state: 'all' };
  var _alarmFilter   = 'all';   // 'all' | 'ALARM' | 'OK' | 'INSUFFICIENT_DATA'
  var _alarmPage     = 1;
  var _alarmPageSize = 20;

  // Chart instances
  var _sparkCharts = {};   // account -> Chart instance

  // Auto-refresh timer
  var _refreshTimer = null;

  // ── Public entry point ───────────────────────────────────────────────────

  window.renderMonitoringTab = function (container) {
    container.innerHTML = _buildSkeleton();
    _loadAll();
    _startAutoRefresh();
  };

  // ── Load all 4 panels ────────────────────────────────────────────────────

  function _loadAll() {
    _fetchHealth();
    _fetchAlarms();
    _fetchUptime();
    _fetchAnomalies();
    _setUpdatedAt('Loading…');
  }

  function _startAutoRefresh() {
    clearInterval(_refreshTimer);
    _refreshTimer = setInterval(function () {
      if (document.getElementById('mon-root')) {
        _loadAll();
      } else {
        clearInterval(_refreshTimer);
      }
    }, 60000);  // 60 seconds
  }

  // ── API fetchers ─────────────────────────────────────────────────────────

  function _fetchHealth() {
    _loading.health = true;
    _setSection('mon-health-body', _skeletonRows(5, 7));
    apiFetch('/api/monitoring/health')
      .then(function (r) { return r.json(); })
      .then(function (d) { _data.health = d; _renderHealth(); })
      .catch(function (e) { _setSection('mon-health-body', _errHtml('health', e)); })
      .finally(function () { _loading.health = false; _trySetUpdated(); });
  }

  function _fetchAlarms() {
    _loading.alarms = true;
    _setSection('mon-alarms-body', _skeletonRows(4, 7));
    apiFetch('/api/monitoring/alarms')
      .then(function (r) { return r.json(); })
      .then(function (d) { _data.alarms = d; _renderAlarms(); _updateAlarmBadge(); })
      .catch(function (e) { _setSection('mon-alarms-body', _errHtml('alarms', e)); })
      .finally(function () { _loading.alarms = false; _trySetUpdated(); });
  }

  function _fetchUptime() {
    _loading.uptime = true;
    _setSection('mon-uptime-body', _skeletonCards(4));
    apiFetch('/api/monitoring/uptime')
      .then(function (r) { return r.json(); })
      .then(function (d) { _data.uptime = d; _renderUptime(); })
      .catch(function (e) { _setSection('mon-uptime-body', _errHtml('uptime', e)); })
      .finally(function () { _loading.uptime = false; _trySetUpdated(); });
  }

  function _fetchAnomalies() {
    _loading.anomalies = true;
    _setSection('mon-anomalies-body', _skeletonCards(3));
    apiFetch('/api/monitoring/anomalies')
      .then(function (r) { return r.json(); })
      .then(function (d) { _data.anomalies = d; _renderAnomalies(); })
      .catch(function (e) { _setSection('mon-anomalies-body', _errHtml('anomalies', e)); })
      .finally(function () { _loading.anomalies = false; _trySetUpdated(); });
  }

  // ── Section 1: Server Health ─────────────────────────────────────────────

  function _renderHealth() {
    var servers = (_data.health && _data.health.servers) || [];

    // Build filter options
    var accounts = _uniq(servers.map(function (s) { return s.account; }));
    var regions  = _uniq(servers.map(function (s) { return s.region; }));

    // Apply filters
    var filtered = servers.filter(function (s) {
      return (_healthFilter.account === 'all' || s.account === _healthFilter.account) &&
             (_healthFilter.region  === 'all' || s.region  === _healthFilter.region)  &&
             (_healthFilter.state   === 'all' || s.state   === _healthFilter.state);
    });

    var filterBar =
      '<div class="mon-filter-bar">' +
        _filterSelect('mon-h-acct',   'Account', ['all'].concat(accounts), _healthFilter.account,
          'window._monHealthFilter("account", this.value)') +
        _filterSelect('mon-h-region', 'Region',  ['all'].concat(regions),  _healthFilter.region,
          'window._monHealthFilter("region", this.value)') +
        _filterSelect('mon-h-state',  'State',
          ['all', 'running', 'stopped', 'warning'],
          _healthFilter.state, 'window._monHealthFilter("state", this.value)') +
        '<span style="margin-left:auto;font-size:12px;color:#64748b;">' +
          filtered.length + ' server' + (filtered.length !== 1 ? 's' : '') + '</span>' +
      '</div>';

    if (!filtered.length) {
      _setSection('mon-health-body', filterBar + '<div class="mon-empty">No servers match the selected filters.</div>');
      return;
    }

    var rows = filtered.map(function (s) {
      var warn = _healthWarn(s);
      return '<tr>' +
        '<td style="font-weight:600;color:#1e293b;">' + _esc(s.name) + '</td>' +
        '<td style="font-family:monospace;font-size:11px;color:#64748b;">' + _esc(s.instance_id) + '</td>' +
        '<td>' + _acctBadge(s.account) + '</td>' +
        '<td style="font-size:12px;color:#475569;">' + _esc(s.region) + '</td>' +
        '<td>' + _progressBar(s.cpu,    'CPU',    '%') + '</td>' +
        '<td>' + _progressBar(s.memory, 'Mem',    '%') + '</td>' +
        '<td>' + _progressBar(s.disk,   'Disk',   '%') + '</td>' +
        '<td>' + _stateDot(s.state, warn) + '</td>' +
        '</tr>';
    }).join('');

    var html =
      filterBar +
      '<div class="mon-table-wrap"><table class="mon-table">' +
        '<thead><tr>' +
          '<th>Name</th><th>Instance ID</th><th>Account</th><th>Region</th>' +
          '<th>CPU</th><th>Memory</th><th>Disk</th><th>Status</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';

    _setSection('mon-health-body', html);
  }

  window._monHealthFilter = function (key, val) {
    _healthFilter[key] = val;
    _renderHealth();
  };

  // ── Section 2: CloudWatch Alarms ─────────────────────────────────────────

  function _renderAlarms() {
    var alarms = (_data.alarms && _data.alarms.alarms) || [];

    var filtered = alarms.filter(function (a) {
      return _alarmFilter === 'all' || a.state === _alarmFilter;
    });

    var totalPages = Math.max(1, Math.ceil(filtered.length / _alarmPageSize));
    if (_alarmPage > totalPages) _alarmPage = 1;
    var paged = filtered.slice((_alarmPage - 1) * _alarmPageSize, _alarmPage * _alarmPageSize);

    var filters =
      '<div class="mon-filter-bar">' +
        ['all', 'ALARM', 'OK', 'INSUFFICIENT_DATA'].map(function (f) {
          var active = f === _alarmFilter;
          var color  = f === 'ALARM' ? '#dc2626' : f === 'OK' ? '#16a34a' : '#64748b';
          return '<button onclick="window._monAlarmFilter(\'' + f + '\')" style="' +
            'padding:5px 14px;border-radius:16px;border:2px solid ' +
            (active ? color : '#e2e8f0') + ';background:' +
            (active ? color : '#fff') + ';color:' +
            (active ? '#fff' : '#64748b') + ';font-size:12px;font-weight:600;cursor:pointer;">' +
            (f === 'all' ? 'All (' + alarms.length + ')' :
             f === 'ALARM' ? '🔴 ALARM (' + alarms.filter(function(a){return a.state==='ALARM';}).length + ')' :
             f === 'OK'    ? '🟢 OK ('    + alarms.filter(function(a){return a.state==='OK';}).length    + ')' :
             '⚪ Insufficient (' + alarms.filter(function(a){return a.state==='INSUFFICIENT_DATA';}).length + ')') +
            '</button>';
        }).join('') +
      '</div>';

    if (!filtered.length) {
      _setSection('mon-alarms-body', filters + '<div class="mon-empty">No alarms match the selected filter.</div>');
      return;
    }

    var rows = paged.map(function (a) {
      var rowStyle = a.state === 'ALARM' ? 'background:#fff5f5;' : '';
      return '<tr style="' + rowStyle + '">' +
        '<td style="font-weight:600;color:#1e293b;max-width:260px;word-break:break-word;">' + _esc(a.alarm_name) + '</td>' +
        '<td>' + _acctBadge(a.account) + '</td>' +
        '<td style="font-size:12px;color:#475569;">' + _esc(a.region) + '</td>' +
        '<td>' + _alarmStateBadge(a.state) + '</td>' +
        '<td style="font-size:12px;color:#475569;">' + _esc(a.metric_name) + '</td>' +
        '<td style="font-size:12px;color:#475569;">' +
          (a.threshold != null ? _fmt2(a.threshold) + ' (' + _shortComp(a.comparison) + ')' : '—') +
        '</td>' +
        '<td style="font-size:11px;color:#94a3b8;">' + _fmtTs(a.updated_at) + '</td>' +
        '</tr>';
    }).join('');

    var pagination = totalPages > 1 ? _buildPagination(totalPages, '_monAlarmPage') : '';

    _setSection('mon-alarms-body',
      filters +
      '<div class="mon-table-wrap"><table class="mon-table">' +
        '<thead><tr>' +
          '<th>Alarm Name</th><th>Account</th><th>Region</th>' +
          '<th>State</th><th>Metric</th><th>Threshold</th><th>Updated</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
      pagination
    );
  }

  window._monAlarmFilter = function (f) { _alarmFilter = f; _alarmPage = 1; _renderAlarms(); };
  window._monAlarmPage   = function (p) { _alarmPage   = p; _renderAlarms(); };

  // ── Section 3: Uptime & SLA ──────────────────────────────────────────────

  function _renderUptime() {
    var accounts = (_data.uptime && _data.uptime.accounts) || [];

    // Destroy old Chart instances
    Object.keys(_sparkCharts).forEach(function (k) {
      try { _sparkCharts[k].destroy(); } catch (e) {}
      delete _sparkCharts[k];
    });

    if (!accounts.length) {
      _setSection('mon-uptime-body', '<div class="mon-empty">No uptime data available.</div>');
      return;
    }

    var cards = accounts.map(function (a, idx) {
      var pct     = a.uptime_pct;
      var pctStr  = pct != null ? pct.toFixed(2) + '%' : 'N/A';
      var breach  = a.sla_breach;
      var canvasId = 'spark-' + idx;
      var color   = _acctColor(a.account);

      var slaBar = '';
      if (pct != null) {
        var barColor = breach ? '#dc2626' : (pct >= 99.95 ? '#16a34a' : '#f59e0b');
        slaBar =
          '<div style="margin:10px 0 6px;">' +
            '<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;">' +
              '<span style="color:#64748b;">Uptime</span>' +
              '<span style="font-weight:700;color:' + barColor + ';">' + pctStr + '</span>' +
            '</div>' +
            '<div style="height:6px;background:#e2e8f0;border-radius:3px;">' +
              '<div style="height:6px;background:' + barColor + ';border-radius:3px;width:' +
                Math.min(pct, 100).toFixed(3) + '%;transition:width 0.4s;"></div>' +
            '</div>' +
          '</div>';
      }

      var slaBadge = breach
        ? '<span style="background:#fef2f2;color:#dc2626;border:1px solid #fca5a5;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">⚠ SLA BREACH (< ' + a.sla_target + '%)</span>'
        : (pct != null ? '<span style="background:#f0fdf4;color:#16a34a;border:1px solid #86efac;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">✓ SLA Met (' + a.sla_target + '%)</span>' : '');

      return '<div class="mon-uptime-card" style="border-top:3px solid ' + color + ';">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;">' +
          '<div>' +
            '<div style="font-size:13px;font-weight:700;color:#1e293b;">' + _acctBadge(a.account) + '</div>' +
            '<div style="font-size:11px;color:#64748b;margin-top:4px;">' + a.server_count + ' EC2 instance' + (a.server_count !== 1 ? 's' : '') + ' · ' +
              (a.downtime_min ? a.downtime_min + ' min downtime' : '0 min downtime') + ' this month</div>' +
          '</div>' +
          slaBadge +
        '</div>' +
        slaBar +
        '<div style="margin-top:8px;">' +
          '<div style="font-size:10px;color:#94a3b8;margin-bottom:4px;">30-day uptime %</div>' +
          '<canvas id="' + canvasId + '" height="50"></canvas>' +
        '</div>' +
        (a.error ? '<div style="font-size:11px;color:#dc2626;margin-top:6px;">⚠ ' + _esc(a.error) + '</div>' : '') +
      '</div>';
    }).join('');

    _setSection('mon-uptime-body',
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;">' +
      cards + '</div>'
    );

    // Draw sparklines after DOM is ready
    requestAnimationFrame(function () {
      accounts.forEach(function (a, idx) {
        var canvas = document.getElementById('spark-' + idx);
        if (!canvas || typeof Chart === 'undefined') return;
        var labels = Array.from({length: 30}, function (_, i) {
          var d = new Date(); d.setDate(d.getDate() - (29 - i));
          return d.toLocaleDateString('en-GB', {day:'2-digit', month:'short'});
        });
        var spark = a.sparkline || Array(30).fill(100);
        var color = _acctColor(a.account);
        _sparkCharts['spark-' + idx] = new Chart(canvas, {
          type: 'line',
          data: {
            labels: labels,
            datasets: [{
              data:            spark,
              borderColor:     color,
              backgroundColor: color + '22',
              borderWidth:     1.5,
              pointRadius:     0,
              fill:            true,
              tension:         0.3,
            }]
          },
          options: {
            responsive: true,
            animation:  false,
            plugins:    { legend: { display: false }, tooltip: {
              callbacks: { label: function (ctx) { return ctx.parsed.y.toFixed(2) + '%'; } }
            }},
            scales: {
              x: { display: false },
              y: {
                display: true,
                min:     98,
                max:     100.1,
                ticks:   { font: { size: 9 }, callback: function (v) { return v + '%'; } },
                grid:    { color: '#f1f5f9' },
              }
            }
          }
        });
      });
    });
  }

  // ── Section 4: Cost Anomalies ─────────────────────────────────────────────

  function _renderAnomalies() {
    var anomalies = (_data.anomalies && _data.anomalies.anomalies) || [];

    if (!anomalies.length) {
      _setSection('mon-anomalies-body',
        '<div style="display:flex;align-items:center;gap:10px;background:#f0fdf4;' +
        'border:1px solid #86efac;border-radius:8px;padding:16px 20px;">' +
          '<span style="font-size:22px;">✅</span>' +
          '<div><div style="font-weight:700;color:#15803d;font-size:14px;">No anomalies detected</div>' +
          '<div style="font-size:12px;color:#16a34a;margin-top:2px;">All accounts are within expected spend for the last 30 days.</div></div>' +
        '</div>'
      );
      return;
    }

    var cards = anomalies.map(function (a) {
      var sevColor = { HIGH: '#dc2626', MEDIUM: '#f59e0b', LOW: '#0369a1' }[a.severity] || '#64748b';
      var sevBg    = { HIGH: '#fef2f2', MEDIUM: '#fffbeb', LOW: '#eff6ff'  }[a.severity] || '#f8fafc';
      var statusColor = a.status === 'OPEN' ? '#dc2626' : '#16a34a';

      return '<div class="mon-anomaly-card" style="border-left:4px solid ' + sevColor + ';">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;">' +
          '<div>' +
            _acctBadge(a.account) +
            '<span style="margin-left:6px;font-size:12px;font-weight:600;color:#1e293b;">' + _esc(a.service) + '</span>' +
            (a.region ? '<span style="font-size:11px;color:#94a3b8;margin-left:6px;">' + _esc(a.region) + '</span>' : '') +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            '<span style="background:' + sevBg + ';color:' + sevColor + ';border:1px solid ' + sevColor + '44;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">' + a.severity + '</span>' +
            '<span style="background:' + (a.status === 'OPEN' ? '#fef2f2' : '#f0fdf4') + ';color:' + statusColor + ';padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">' + a.status + '</span>' +
          '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;">' +
          '<div><div style="font-size:10px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Expected</div>' +
            '<div style="font-weight:700;color:#475569;font-size:15px;">$' + _fmt2(a.expected) + '</div></div>' +
          '<div><div style="font-size:10px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Actual</div>' +
            '<div style="font-weight:700;color:#1e293b;font-size:15px;">$' + _fmt2(a.actual) + '</div></div>' +
          '<div><div style="font-size:10px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.04em;">Impact</div>' +
            '<div style="font-weight:700;color:#dc2626;font-size:15px;">+$' + _fmt2(a.impact) + '</div></div>' +
        '</div>' +
        '<div style="margin-top:8px;font-size:11px;color:#94a3b8;">Detected: ' + _fmtDate(a.detected_at) + '</div>' +
      '</div>';
    }).join('');

    _setSection('mon-anomalies-body',
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px;">' +
      cards + '</div>'
    );
  }

  // ── Alarm badge (sidebar) ────────────────────────────────────────────────

  function _updateAlarmBadge() {
    var alarms = (_data.alarms && _data.alarms.alarms) || [];
    var active = alarms.filter(function (a) { return a.state === 'ALARM'; }).length;
    var badge  = document.getElementById('mon-alarm-badge');
    if (badge) {
      badge.textContent     = active || '';
      badge.style.display   = active > 0 ? 'inline-block' : 'none';
    }
  }

  // ── Skeleton / loading HTML ───────────────────────────────────────────────

  function _buildSkeleton() {
    return '<div id="mon-root" style="padding:0 0 32px;">' +

      // Header
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">' +
        '<div>' +
          '<h2 style="font-size:20px;font-weight:800;color:#1e293b;margin:0;">🔔 Monitoring & Alerts</h2>' +
          '<div style="font-size:12px;color:#64748b;margin-top:3px;">CloudWatch metrics · Alarms · SLA · Cost anomalies</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:12px;">' +
          '<span id="mon-updated" style="font-size:12px;color:#94a3b8;"></span>' +
          '<button onclick="window._monRefresh()" style="' +
            'padding:7px 16px;background:#f97316;color:#fff;border:none;border-radius:6px;' +
            'font-size:12px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:6px;">' +
            '⟳ Sync Now</button>' +
        '</div>' +
      '</div>' +

      // Section 1: Health
      _sectionCard('mon-health-body',  '🖥 Server Health',
        'CPU · Memory · Disk — last 1 hour (CWAgent required for Mem/Disk)',
        _skeletonRows(5, 7)) +

      // Section 2: Alarms
      _sectionCard('mon-alarms-body',  '🚨 CloudWatch Alarms',
        'All MetricAlarms across connected accounts',
        _skeletonRows(4, 7)) +

      // Section 3: Uptime
      _sectionCard('mon-uptime-body',  '⏱ Uptime & SLA',
        'StatusCheckFailed — last 30 days · SLA target: 99.9%',
        _skeletonCards(4)) +

      // Section 4: Anomalies
      _sectionCard('mon-anomalies-body', '💸 Cost Anomaly Detection',
        'AWS Cost Explorer · last 30 days',
        _skeletonCards(3)) +

    '</div>';
  }

  function _sectionCard(bodyId, title, subtitle, content) {
    return '<div style="background:#fff;border-radius:10px;border:1px solid #e2e8f0;' +
      'margin-bottom:20px;overflow:hidden;">' +
      '<div style="padding:16px 20px 12px;border-bottom:1px solid #f1f5f9;">' +
        '<div style="font-size:15px;font-weight:700;color:#1e293b;">' + title + '</div>' +
        '<div style="font-size:11px;color:#94a3b8;margin-top:2px;">' + subtitle + '</div>' +
      '</div>' +
      '<div id="' + bodyId + '" style="padding:16px 20px;">' + content + '</div>' +
    '</div>';
  }

  function _skeletonRows(n, cols) {
    var row = '<tr>' + Array(cols).fill('<td><div style="height:14px;background:#f1f5f9;border-radius:4px;animation:pulse 1.2s ease-in-out infinite;"></div></td>').join('') + '</tr>';
    return '<table style="width:100%;border-collapse:collapse;"><tbody>' + Array(n).fill(row).join('') + '</tbody></table>' +
      '<style>@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}</style>';
  }

  function _skeletonCards(n) {
    var card = '<div style="height:120px;background:#f1f5f9;border-radius:8px;animation:pulse 1.2s ease-in-out infinite;"></div>';
    return '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;">' +
      Array(n).fill(card).join('') + '</div>';
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  function _setSection(id, html) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }

  function _setUpdatedAt(txt) {
    var el = document.getElementById('mon-updated');
    if (el) el.textContent = txt;
  }

  function _trySetUpdated() {
    if (!_loading.health && !_loading.alarms && !_loading.uptime && !_loading.anomalies) {
      _setUpdatedAt('Updated: ' + new Date().toLocaleTimeString());
    }
  }

  function _progressBar(val, label, unit) {
    if (val == null) {
      return '<div style="font-size:11px;color:#cbd5e1;text-align:center;">N/A</div>';
    }
    var color = val < 60 ? '#16a34a' : (val <= 85 ? '#f59e0b' : '#dc2626');
    return '<div style="min-width:80px;">' +
      '<div style="display:flex;justify-content:space-between;font-size:10px;margin-bottom:2px;">' +
        '<span style="color:#64748b;">' + label + '</span>' +
        '<span style="font-weight:700;color:' + color + ';">' + val + unit + '</span>' +
      '</div>' +
      '<div style="height:5px;background:#e2e8f0;border-radius:3px;">' +
        '<div style="height:5px;background:' + color + ';border-radius:3px;width:' + Math.min(val, 100) + '%;"></div>' +
      '</div>' +
    '</div>';
  }

  function _healthWarn(s) {
    return (s.cpu    != null && s.cpu    > 85) ||
           (s.memory != null && s.memory > 85) ||
           (s.disk   != null && s.disk   > 85);
  }

  function _stateDot(state, warn) {
    var color = warn ? '#f59e0b' :
                state === 'running' ? '#16a34a' :
                state === 'stopped' ? '#dc2626' : '#94a3b8';
    var label = warn ? 'warning' : (state || '—');
    return '<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;">' +
      '<span style="width:8px;height:8px;border-radius:50%;background:' + color + ';display:inline-block;"></span>' +
      '<span style="color:#475569;">' + label + '</span></span>';
  }

  function _alarmStateBadge(state) {
    var map = {
      ALARM:             { bg: '#fef2f2', color: '#dc2626', border: '#fca5a5' },
      OK:                { bg: '#f0fdf4', color: '#16a34a', border: '#86efac' },
      INSUFFICIENT_DATA: { bg: '#f8fafc', color: '#64748b', border: '#cbd5e1' },
    };
    var s = map[state] || map.INSUFFICIENT_DATA;
    return '<span style="background:' + s.bg + ';color:' + s.color + ';border:1px solid ' + s.border + ';' +
      'padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">' + (state || '—') + '</span>';
  }

  function _acctBadge(account) {
    var cfg = {
      IHA:    { bg: '#ede9fe', color: '#5b21b6' },
      India:  { bg: '#fef3c7', color: '#92400e' },
      USA:    { bg: '#dbeafe', color: '#1d4ed8' },
      Woofly: { bg: '#d1fae5', color: '#065f46' },
    };
    var c = cfg[account] || { bg: '#f1f5f9', color: '#475569' };
    return '<span style="background:' + c.bg + ';color:' + c.color + ';padding:2px 8px;border-radius:8px;' +
      'font-size:11px;font-weight:700;">' + _esc(account) + '</span>';
  }

  function _acctColor(account) {
    var map = { IHA: '#5b21b6', India: '#b45309', USA: '#1d4ed8', Woofly: '#065f46' };
    return map[account] || '#64748b';
  }

  function _filterSelect(id, label, options, selected, onchange) {
    return '<div style="display:flex;align-items:center;gap:6px;">' +
      '<label style="font-size:11px;color:#64748b;font-weight:600;white-space:nowrap;">' + label + ':</label>' +
      '<select id="' + id + '" onchange="' + onchange + '" ' +
        'style="font-size:12px;padding:4px 8px;border:1px solid #e2e8f0;border-radius:6px;color:#1e293b;background:#fff;">' +
        options.map(function (o) {
          return '<option value="' + o + '"' + (o === selected ? ' selected' : '') + '>' +
            (o === 'all' ? 'All' : o) + '</option>';
        }).join('') +
      '</select></div>';
  }

  function _buildPagination(totalPages, fnName) {
    var btns = '';
    for (var i = 1; i <= totalPages; i++) {
      var active = i === _alarmPage;
      btns += '<button onclick="window.' + fnName + '(' + i + ')" style="' +
        'padding:4px 10px;border-radius:5px;border:1px solid ' + (active ? '#0369a1' : '#e2e8f0') + ';' +
        'background:' + (active ? '#0369a1' : '#fff') + ';color:' + (active ? '#fff' : '#475569') + ';' +
        'font-size:12px;cursor:pointer;">' + i + '</button>';
    }
    return '<div style="display:flex;gap:6px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap;">' + btns + '</div>';
  }

  function _shortComp(comp) {
    var map = {
      GreaterThanOrEqualToThreshold: '≥',
      GreaterThanThreshold:          '>',
      LessThanOrEqualToThreshold:    '≤',
      LessThanThreshold:             '<',
    };
    return map[comp] || comp || '';
  }

  function _errHtml(section, err) {
    return '<div style="display:flex;align-items:center;gap:10px;background:#fef2f2;' +
      'border:1px solid #fca5a5;border-radius:8px;padding:14px 16px;">' +
      '<span style="font-size:18px;">⚠️</span>' +
      '<div>' +
        '<div style="font-weight:700;color:#dc2626;font-size:13px;">Unable to fetch ' + section + ' data</div>' +
        '<div style="font-size:12px;color:#ef4444;margin-top:2px;">' + _esc(String(err)) + '</div>' +
      '</div>' +
      '<button onclick="window._monRefreshSection(\'' + section + '\')" style="margin-left:auto;' +
        'padding:5px 12px;background:#dc2626;color:#fff;border:none;border-radius:5px;' +
        'font-size:12px;cursor:pointer;">⟳ Retry</button>' +
    '</div>';
  }

  function _fmt2(n) { return parseFloat(n || 0).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}); }

  function _fmtTs(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }); }
    catch (e) { return iso; }
  }

  function _fmtDate(str) {
    if (!str) return '—';
    try { return new Date(str).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }); }
    catch (e) { return str; }
  }

  function _esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function _uniq(arr) {
    return arr.filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort();
  }

  // ── Public callbacks ──────────────────────────────────────────────────────

  window._monRefresh = function () { _loadAll(); };

  window._monRefreshSection = function (section) {
    var fn = { health: _fetchHealth, alarms: _fetchAlarms, uptime: _fetchUptime, anomalies: _fetchAnomalies };
    if (fn[section]) fn[section]();
  };

  // Inline styles for reusable card classes
  (function _injectStyles() {
    if (document.getElementById('mon-styles')) return;
    var style = document.createElement('style');
    style.id = 'mon-styles';
    style.textContent =
      '.mon-filter-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px;}' +
      '.mon-table{width:100%;border-collapse:collapse;font-size:13px;}' +
      '.mon-table th{background:#f8fafc;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;' +
        'letter-spacing:.04em;padding:8px 10px;text-align:left;border-bottom:2px solid #e2e8f0;}' +
      '.mon-table td{padding:9px 10px;border-bottom:1px solid #f1f5f9;vertical-align:middle;}' +
      '.mon-table tr:hover td{background:#f8fafc;}' +
      '.mon-table-wrap{overflow-x:auto;}' +
      '.mon-empty{text-align:center;padding:32px;color:#94a3b8;font-size:13px;}' +
      '.mon-uptime-card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:16px;}' +
      '.mon-anomaly-card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:16px;}' +
      '@media(max-width:640px){.mon-filter-bar{flex-direction:column;align-items:flex-start;}}';
    document.head.appendChild(style);
  }());

})();
