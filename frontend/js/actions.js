/**
 * actions.js
 * Server Actions & Controls:
 *  - Toast notifications (success / error / info)
 *  - EC2 Start / Stop / Reboot with spinner + confirmation modal
 *  - SSH link helper
 *  - CloudWatch Logs link helper
 *  - Bulk operations (checkbox select-all + floating action bar)
 *  - Tag editor modal
 *  - Schedule modal + Schedules tab
 */
(function () {
  'use strict';

  /* ─── account registry: label → { id, region } ─────────────────────────── */
  // Populated by refreshActionAccountMap() called after data loads.
  var _accountMap = {};   // label → { id, region }

  window.refreshActionAccountMap = function () {
    _accountMap = {};
    // IHA / INDIA / USA / WOOFLY arrays exist in global scope (app.js)
    var sets = [
      { arr: (typeof IHA    !== 'undefined' ? IHA    : []), label: 'IHA'    },
      { arr: (typeof INDIA  !== 'undefined' ? INDIA  : []), label: 'India'  },
      { arr: (typeof USA    !== 'undefined' ? USA    : []), label: 'USA'    },
      { arr: (typeof WOOFLY !== 'undefined' ? WOOFLY : []), label: 'Woofly' },
    ];
    sets.forEach(function (s) {
      s.arr.forEach(function (srv) {
        if (srv.account_id && !_accountMap[s.label]) {
          _accountMap[s.label] = { id: srv.account_id, region: srv.region };
        }
      });
    });
  };

  /* ─── Toast ─────────────────────────────────────────────────────────────── */
  function toast(msg, type) {
    // type: 'success' | 'error' | 'info'
    var colors = { success: '#16a34a', error: '#dc2626', info: '#0369a1' };
    var icons  = { success: '✓', error: '✕', info: 'ℹ' };
    var color  = colors[type] || colors.info;
    var icon   = icons[type]  || icons.info;

    var el = document.createElement('div');
    el.style.cssText =
      'position:fixed;bottom:' + (20 + _toastCount() * 64) + 'px;right:20px;' +
      'background:#fff;border-left:4px solid ' + color + ';border-radius:6px;' +
      'box-shadow:0 4px 16px rgba(0,0,0,.15);padding:12px 16px;' +
      'display:flex;align-items:center;gap:10px;z-index:99999;' +
      'min-width:280px;max-width:420px;animation:toastIn .25s ease;';
    el.className = 'iha-toast';
    el.innerHTML =
      '<span style="color:' + color + ';font-weight:700;font-size:15px;">' + icon + '</span>' +
      '<span style="font-size:13px;color:#1e293b;flex:1;">' + _esc(msg) + '</span>' +
      '<button onclick="this.parentNode.remove()" style="background:none;border:none;cursor:pointer;' +
        'color:#94a3b8;font-size:16px;padding:0;line-height:1;">×</button>';
    document.body.appendChild(el);

    setTimeout(function () {
      if (el.parentNode) {
        el.style.animation = 'toastOut .25s ease forwards';
        setTimeout(function () { el.remove(); }, 250);
      }
    }, 4000);
  }

  function _toastCount() {
    return document.querySelectorAll('.iha-toast').length;
  }

  /* ─── Confirm modal ─────────────────────────────────────────────────────── */
  var _confirmResolve = null;

  function confirm(title, body) {
    return new Promise(function (resolve) {
      _confirmResolve = resolve;
      document.getElementById('actConfirmTitle').textContent  = title;
      document.getElementById('actConfirmBody').textContent   = body;
      document.getElementById('actConfirmModal').style.display = 'flex';
    });
  }

  window._actConfirmOk = function () {
    document.getElementById('actConfirmModal').style.display = 'none';
    if (_confirmResolve) { _confirmResolve(true);  _confirmResolve = null; }
  };
  window._actConfirmCancel = function () {
    document.getElementById('actConfirmModal').style.display = 'none';
    if (_confirmResolve) { _confirmResolve(false); _confirmResolve = null; }
  };

  /* ─── Row lock helpers ───────────────────────────────────────────────────── */
  function _lockRow(uid) {
    var row = document.getElementById('view-' + uid);
    if (!row) return;
    row.querySelectorAll('.more-btn,.edit-btn').forEach(function (b) { b.disabled = true; });
  }
  function _unlockRow(uid) {
    var row = document.getElementById('view-' + uid);
    if (!row) return;
    row.querySelectorAll('.more-btn,.edit-btn').forEach(function (b) { b.disabled = false; });
  }
  function _setSpinner(btn, on) {
    if (on) {
      btn.dataset.origText = btn.innerHTML;
      btn.innerHTML = '<span style="display:inline-block;width:12px;height:12px;border:2px solid #fff;' +
        'border-top-color:transparent;border-radius:50%;animation:spin .6s linear infinite;"></span>';
    } else {
      btn.innerHTML = btn.dataset.origText || btn.innerHTML;
    }
  }

  /* ─── Look-up server info from global arrays ─────────────────────────────── */
  function _findServer(uid) {
    var all = (typeof ALL !== 'undefined' ? ALL : []);
    return all.find(function (s) { return s.uid === uid; }) || null;
  }
  function _findAccountId(label) {
    // Try _accountMap first; fall back to checking DATA if available
    if (_accountMap[label]) return _accountMap[label].id;
    // If DATA contains aws_accounts list (from dashboard summary), try that
    if (typeof DATA !== 'undefined' && DATA.aws_accounts) {
      var acct = DATA.aws_accounts.find(function (a) { return a.label === label; });
      return acct ? acct.id : null;
    }
    return null;
  }

  /* ─── EC2 action (single server) ────────────────────────────────────────── */
  async function doEC2Action(uid, action) {
    var srv = _findServer(uid);
    if (!srv) { toast('Server not found in local data', 'error'); return; }
    if (srv.type === 'Lightsail') { toast('Lightsail servers are managed via the Lightsail console.', 'info'); return; }

    var accountId = _findAccountId(srv.account);
    if (!accountId) { toast('Account ID not found — please sync first', 'error'); return; }

    // Confirmation for stop / reboot
    if (action === 'stop' || action === 'reboot') {
      var ok = await confirm(
        (action === 'stop' ? '⏹ Stop Server' : '🔄 Reboot Server'),
        'Are you sure you want to ' + action + ' ' + srv.instance_id + ' (' + srv.name + ')?'
      );
      if (!ok) return;
    }

    var btn = document.querySelector('#view-' + uid + ' .more-btn');
    _lockRow(uid);
    if (btn) _setSpinner(btn, true);

    try {
      var res = await apiFetch('/api/actions/ec2', {
        method:  'POST',
        body: JSON.stringify({
          action:      action,
          instance_id: srv.instance_id,
          account_id:  accountId,
          region:      srv.region,
        }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.detail || JSON.stringify(data));

      toast('Server ' + srv.instance_id + ' ' + action + 'd successfully', 'success');
      if (typeof window.logActivity === 'function') {
        var aLabel = action.charAt(0).toUpperCase() + action.slice(1) + 'ed server';
        window.logActivity(aLabel, srv.name + ' (' + srv.instance_id + ')', srv.account || '');
      }

      // Update local state and re-render row after short delay
      setTimeout(function () { _refreshServerState(uid, srv, accountId); }, 2500);

    } catch (e) {
      toast(e.message || 'Action failed', 'error');
    } finally {
      if (btn) _setSpinner(btn, false);
      _unlockRow(uid);
    }
  }

  async function _refreshServerState(uid, srv, accountId) {
    try {
      var r = await apiFetch('/api/actions/state?' + new URLSearchParams({
        instance_id: srv.instance_id,
        account_id:  accountId,
        region:      srv.region,
      }));
      if (!r.ok) return;
      var d = await r.json();
      // Update local arrays
      var all = (typeof ALL !== 'undefined' ? ALL : []);
      var s   = all.find(function (x) { return x.uid === uid; });
      if (s) { s.state = d.state; if (d.ip) s.ip = d.ip; }
      var maps = { IHA: (typeof IHA !== 'undefined' ? IHA : []),
                   India: (typeof INDIA !== 'undefined' ? INDIA : []),
                   USA: (typeof USA !== 'undefined' ? USA : []),
                   Woofly: (typeof WOOFLY !== 'undefined' ? WOOFLY : []) };
      var arr = maps[srv.account] || [];
      var ls  = arr.find(function (x) { return x.uid === uid; });
      if (ls) { ls.state = d.state; if (d.ip) ls.ip = d.ip; }
      if (typeof refreshAll === 'function') refreshAll();
    } catch (e) { /* silent */ }
  }

  /* ─── SSH link ───────────────────────────────────────────────────────────── */
  function doSSH(uid) {
    var srv = _findServer(uid);
    if (!srv || !srv.ip) { toast('No public IP available for SSH', 'error'); return; }
    window.open('ssh://ec2-user@' + srv.ip, '_blank');
  }

  /* ─── CloudWatch Logs ────────────────────────────────────────────────────── */
  function doLogs(uid) {
    var srv = _findServer(uid);
    if (!srv) return;
    var url = 'https://console.aws.amazon.com/cloudwatch/home?region=' +
              encodeURIComponent(srv.region) +
              '#logsV2:log-groups$3FlogGroupNameFilter$3D' +
              encodeURIComponent(srv.instance_id);
    window.open(url, '_blank');
  }

  /* ─── Dropdown action menu ───────────────────────────────────────────────── */
  var _activeDropdown = null;

  function _closeDropdown() {
    if (_activeDropdown) { _activeDropdown.remove(); _activeDropdown = null; }
  }

  function _openDropdown(uid, btn) {
    _closeDropdown();
    var srv = _findServer(uid);
    if (!srv) return;

    var isEC2     = srv.type !== 'Lightsail';
    var isRunning = srv.state === 'running';
    var isStopped = srv.state === 'stopped';
    var hasIP     = !!srv.ip;

    var items = [
      { label: '▶  Start',      action: 'start',     disabled: isRunning || !isEC2 },
      { label: '⏹  Stop',       action: 'stop',      disabled: isStopped || !isEC2 },
      { label: '🔄  Restart',   action: 'reboot',    disabled: !isRunning || !isEC2 },
      { label: '☠  Terminate',  action: 'terminate', disabled: !isEC2, danger: true },
      { divider: true },
      { label: '🖥  SSH',       action: 'ssh',       disabled: !hasIP },
      { label: '🏷  Tags',      action: 'tags',      disabled: !isEC2 },
      { label: '🕐  Schedule',  action: 'sched',     disabled: !isEC2 },
      { label: '📋  Logs',      action: 'logs' },
    ];

    var menu = document.createElement('div');
    menu.style.cssText =
      'position:fixed;background:#fff;border:1px solid #e2e8f0;border-radius:8px;' +
      'box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:99998;min-width:170px;padding:4px 0;';

    menu.innerHTML = items.map(function (item) {
      if (item.divider) return '<div style="border-top:1px solid #f1f5f9;margin:3px 0;"></div>';
      var dis   = item.disabled ? 'opacity:.35;pointer-events:none;' : 'cursor:pointer;';
      var color = item.danger   ? 'color:#dc2626;' : 'color:#1e293b;';
      return '<div class="dd-item" data-action="' + item.action + '" data-uid="' + uid + '" ' +
        'style="padding:9px 16px;font-size:13px;' + color + dis + 'display:flex;align-items:center;gap:8px;white-space:nowrap;">' +
        item.label + '</div>';
    }).join('');

    document.body.appendChild(menu);
    _activeDropdown = menu;

    // Position below button (fixed coords)
    var rect = btn.getBoundingClientRect();
    var top  = rect.bottom + 4;
    var left = rect.left;
    if (left + 175 > window.innerWidth)  left = window.innerWidth  - 180;
    if (top  + 290 > window.innerHeight) top  = rect.top - 294;
    menu.style.top  = top  + 'px';
    menu.style.left = left + 'px';

    menu.querySelectorAll('.dd-item').forEach(function (item) {
      item.addEventListener('mouseenter', function () { item.style.background = '#f8fafc'; });
      item.addEventListener('mouseleave', function () { item.style.background = ''; });
      item.addEventListener('click', function () {
        _closeDropdown();
        var action = item.dataset.action, u = item.dataset.uid;
        if      (action === 'ssh')       doSSH(u);
        else if (action === 'logs')      doLogs(u);
        else if (action === 'tags')      openTagModal(u);
        else if (action === 'sched')     openScheduleModal(u);
        else if (action === 'terminate') doTerminate(u);
        else                             doEC2Action(u, action);
      });
    });

    setTimeout(function () {
      document.addEventListener('click', function onOut(e) {
        if (!menu.contains(e.target)) { _closeDropdown(); document.removeEventListener('click', onOut); }
      });
    }, 50);
  }

  /* ─── Terminate ──────────────────────────────────────────────────────────── */
  async function doTerminate(uid) {
    var srv = _findServer(uid);
    if (!srv) { toast('Server not found', 'error'); return; }
    if (srv.type === 'Lightsail') { toast('Lightsail termination must be done via the Lightsail console.', 'info'); return; }

    var accountId = _findAccountId(srv.account);
    if (!accountId) { toast('Account ID not found — please sync first', 'error'); return; }

    var ok = await confirm(
      '⚠️ Terminate Server',
      'WARNING: This will permanently terminate ' + srv.name + ' (' + srv.instance_id + '). ' +
      'The instance will be moved to the Deleted Bin. This cannot be undone in AWS.'
    );
    if (!ok) return;

    var btn = document.querySelector('#view-' + uid + ' .more-btn');
    _lockRow(uid);
    if (btn) _setSpinner(btn, true);

    try {
      var res  = await apiFetch('/api/actions/ec2', {
        method: 'POST',
        body:   JSON.stringify({ action: 'terminate', instance_id: srv.instance_id, account_id: accountId, region: srv.region }),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.detail || JSON.stringify(data));

      // Remove from live arrays + push to DELETED
      _removeFromArrays(uid, srv);
      toast(srv.name + ' terminated and moved to Deleted Bin', 'success');
      if (typeof window.logActivity === 'function')
        window.logActivity('Terminated server', srv.name + ' (' + srv.instance_id + ')', srv.account || '');
      if (typeof refreshAll === 'function') refreshAll();

    } catch (e) {
      toast(e.message || 'Terminate failed', 'error');
      if (btn) _setSpinner(btn, false);
      _unlockRow(uid);
    }
  }

  function _removeFromArrays(uid, srv) {
    var maps = [
      (typeof IHA    !== 'undefined' ? IHA    : []),
      (typeof INDIA  !== 'undefined' ? INDIA  : []),
      (typeof USA    !== 'undefined' ? USA    : []),
      (typeof WOOFLY !== 'undefined' ? WOOFLY : []),
    ];
    maps.forEach(function (arr) {
      var idx = arr.findIndex(function (s) { return s.uid === uid; });
      if (idx >= 0) arr.splice(idx, 1);
    });
    // Push to deleted bin with today's date
    if (typeof DELETED !== 'undefined' && srv) {
      var del    = Object.assign({}, srv);
      del.deletedOn = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      DELETED.push(del);
    }
  }

  /* ─── Action button listener attachment ─────────────────────────────────── */
  window.attachActionListeners = function () {
    // Re-attach to fresh clones to avoid duplicate listeners
    document.querySelectorAll('.more-btn').forEach(function (btn) {
      var fresh = btn.cloneNode(true);
      btn.parentNode.replaceChild(fresh, btn);
    });
    document.querySelectorAll('.more-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        _openDropdown(btn.dataset.uid, btn);
      });
    });

    // Checkbox listeners
    document.querySelectorAll('.srv-cb').forEach(function (cb) {
      cb.addEventListener('change', _onCheckboxChange);
    });
    document.querySelectorAll('.sel-all-cb').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var checked = cb.checked;
        document.querySelectorAll('.srv-cb').forEach(function (c) { c.checked = checked; });
        _onCheckboxChange();
      });
    });
  };

  /* ─── Bulk / floating action bar ────────────────────────────────────────── */
  var _bulkBar = null;

  function _onCheckboxChange() {
    var selected = _getSelected();
    if (selected.length > 0) _showBulkBar(selected);
    else                      _hideBulkBar();
  }

  function _getSelected() {
    var out = [];
    document.querySelectorAll('.srv-cb:checked').forEach(function (cb) {
      out.push({
        uid:       cb.dataset.uid,
        iid:       cb.dataset.iid,
        account:   cb.dataset.account,
        region:    cb.dataset.region,
        state:     cb.dataset.state,
        ip:        cb.dataset.ip,
        name:      cb.dataset.name,
        type:      cb.dataset.type,
      });
    });
    return out;
  }

  function _showBulkBar(selected) {
    if (!_bulkBar) {
      _bulkBar = document.getElementById('bulkBar');
    }
    if (!_bulkBar) return;
    var hasRunning = selected.some(function (s) { return s.state === 'running'; });
    var hasStopped = selected.some(function (s) { return s.state === 'stopped'; });
    var ec2Only    = selected.filter(function (s) { return s.type !== 'Lightsail'; });

    _bulkBar.innerHTML =
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">' +
        '<span style="font-weight:700;color:#fff;font-size:13px;">' +
          selected.length + ' server' + (selected.length > 1 ? 's' : '') + ' selected</span>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          _bbtn('▶ Start All',    '_bulkAction("start")',
            hasStopped && ec2Only.length > 0 ? '' : 'opacity:.4;pointer-events:none;') +
          _bbtn('⏹ Stop All',     '_bulkAction("stop")',
            hasRunning && ec2Only.length > 0 ? '' : 'opacity:.4;pointer-events:none;') +
          _bbtn('🔄 Reboot All',  '_bulkAction("reboot")',
            ec2Only.length > 0 ? '' : 'opacity:.4;pointer-events:none;') +
          _bbtn('🏷 Add Tag',     '_bulkTagModal()', '') +
          _bbtn('📥 Export CSV',  '_bulkExportCSV()', '') +
        '</div>' +
        '<button onclick="_hideBulkBar()" style="margin-left:auto;background:rgba(255,255,255,.15);' +
          'color:#fff;border:none;border-radius:5px;padding:6px 12px;cursor:pointer;font-size:12px;">✕ Clear</button>' +
      '</div>';
    _bulkBar.style.display = 'block';
  }

  function _bbtn(label, fn, extraStyle) {
    return '<button onclick="window.' + fn + '" style="padding:7px 14px;background:rgba(255,255,255,.15);' +
      'color:#fff;border:1px solid rgba(255,255,255,.3);border-radius:6px;font-size:12px;' +
      'font-weight:600;cursor:pointer;' + extraStyle + '">' + label + '</button>';
  }

  function _hideBulkBar() {
    document.querySelectorAll('.srv-cb,.sel-all-cb').forEach(function (c) {
      c.checked = false;
    });
    var bar = document.getElementById('bulkBar');
    if (bar) bar.style.display = 'none';
  }
  window._hideBulkBar = _hideBulkBar;

  /* ─── Bulk action ────────────────────────────────────────────────────────── */
  window._bulkAction = async function (action) {
    var selected = _getSelected().filter(function (s) { return s.type !== 'Lightsail'; });
    if (!selected.length) return;

    if (action === 'stop' || action === 'reboot') {
      var ok = await confirm(
        (action === 'stop' ? '⏹ Stop ' : '🔄 Reboot ') + selected.length + ' servers',
        'This will ' + action + ' ' + selected.length + ' server(s). Continue?'
      );
      if (!ok) return;
    }

    // Show progress modal
    _showBulkProgress('Starting ' + action + ' on ' + selected.length + ' servers…', 0, selected.length);

    var done = 0, failed = 0;
    var batchSize = 10;

    for (var i = 0; i < selected.length; i += batchSize) {
      var batch = selected.slice(i, i + batchSize);
      await Promise.all(batch.map(async function (srv) {
        var accountId = _findAccountId(srv.account);
        if (!accountId) { failed++; return; }
        try {
          var res = await apiFetch('/api/actions/ec2', {
            method: 'POST',
            body: JSON.stringify({
              action: action, instance_id: srv.iid,
              account_id: accountId, region: srv.region,
            }),
          });
          if (res.ok) done++;
          else failed++;
        } catch (e) { failed++; }
      }));
      _showBulkProgress(
        action.charAt(0).toUpperCase() + action.slice(1) + 'ing servers…',
        Math.min(i + batchSize, selected.length), selected.length
      );
    }

    _hideBulkProgress();
    toast(
      done + ' server(s) ' + action + 'ed' + (failed ? ', ' + failed + ' failed' : ''),
      failed ? 'error' : 'success'
    );
    _hideBulkBar();
    setTimeout(function () { if (typeof refreshAll === 'function') refreshAll(); }, 3000);
  };

  /* ─── Bulk progress bar ──────────────────────────────────────────────────── */
  function _showBulkProgress(label, done, total) {
    var modal = document.getElementById('bulkProgressModal');
    if (!modal) return;
    var pct = total > 0 ? Math.round((done / total) * 100) : 0;
    document.getElementById('bulkProgressLabel').textContent = label;
    document.getElementById('bulkProgressBar').style.width   = pct + '%';
    document.getElementById('bulkProgressText').textContent  = done + ' / ' + total;
    modal.style.display = 'flex';
  }
  function _hideBulkProgress() {
    var modal = document.getElementById('bulkProgressModal');
    if (modal) modal.style.display = 'none';
  }

  /* ─── Bulk CSV export ────────────────────────────────────────────────────── */
  window._bulkExportCSV = function () {
    var selected = _getSelected();
    if (!selected.length) return;
    var headers = ['Name', 'Instance ID', 'Account', 'Region', 'State', 'IP', 'Type'];
    var rows    = selected.map(function (s) {
      return [s.name, s.iid, s.account, s.region, s.state, s.ip, s.type]
        .map(function (v) { return '"' + (v || '').replace(/"/g, '""') + '"'; })
        .join(',');
    });
    var csv  = [headers.join(',')].concat(rows).join('\n');
    var blob = new Blob([csv], { type: 'text/csv' });
    var url  = URL.createObjectURL(blob);
    var a    = document.createElement('a');
    a.href   = url;
    a.download = 'servers-' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ─── Tag modal ──────────────────────────────────────────────────────────── */
  var _tagUid = null;

  async function openTagModal(uid) {
    var srv = _findServer(uid);
    if (!srv) return;
    _tagUid = uid;

    var modal = document.getElementById('tagModal');
    document.getElementById('tagModalTitle').textContent =
      '🏷 Tags — ' + srv.name + ' (' + srv.instance_id + ')';
    document.getElementById('tagModalBody').innerHTML =
      '<div style="text-align:center;padding:20px;color:#94a3b8;">Loading tags…</div>';
    modal.style.display = 'flex';

    var accountId = _findAccountId(srv.account);
    if (!accountId) {
      document.getElementById('tagModalBody').innerHTML =
        '<div style="color:#dc2626;padding:12px;">Account ID not found — please sync first.</div>';
      return;
    }

    try {
      var r = await apiFetch('/api/actions/tags?' + new URLSearchParams({
        instance_id: srv.instance_id, account_id: accountId, region: srv.region,
      }));
      var d = await r.json();
      _renderTagEditor(d.tags || [], srv, accountId);
    } catch (e) {
      document.getElementById('tagModalBody').innerHTML =
        '<div style="color:#dc2626;padding:12px;">Failed to load tags: ' + _esc(e.message) + '</div>';
    }
  }

  function _renderTagEditor(tags, srv, accountId) {
    var rows = tags.map(function (t, i) {
      return '<tr id="tagrow-' + i + '">' +
        '<td><input class="tag-key-inp" data-idx="' + i + '" value="' + _esc(t.key) +
          '" style="width:120px;padding:4px 7px;border:1px solid #e2e8f0;border-radius:4px;font-size:12px;"></td>' +
        '<td><input class="tag-val-inp" data-idx="' + i + '" value="' + _esc(t.value) +
          '" style="width:180px;padding:4px 7px;border:1px solid #e2e8f0;border-radius:4px;font-size:12px;"></td>' +
        '<td><button onclick="document.getElementById(\'tagrow-' + i + '\').remove()" ' +
          'style="background:none;border:none;cursor:pointer;color:#dc2626;font-size:14px;">×</button></td>' +
        '</tr>';
    }).join('');

    document.getElementById('tagModalBody').innerHTML =
      '<div style="overflow-x:auto;">' +
        '<table style="width:100%;border-collapse:collapse;">' +
          '<thead><tr><th style="text-align:left;padding:6px 8px;font-size:11px;color:#64748b;">Key</th>' +
            '<th style="text-align:left;padding:6px 8px;font-size:11px;color:#64748b;">Value</th>' +
            '<th></th></tr></thead>' +
          '<tbody id="tagTableBody">' + rows + '</tbody>' +
        '</table>' +
      '</div>' +
      '<button onclick="window._addTagRow()" style="margin-top:10px;padding:5px 12px;' +
        'background:#0369a1;color:#fff;border:none;border-radius:5px;font-size:12px;cursor:pointer;">' +
        '+ Add Tag</button>' +
      '<div id="tagSaveErr" style="color:#dc2626;font-size:12px;margin-top:6px;"></div>';

    // Store for save
    document.getElementById('tagModal').dataset.accountId   = accountId;
    document.getElementById('tagModal').dataset.instanceId  = srv.instance_id;
    document.getElementById('tagModal').dataset.region      = srv.region;
    document.getElementById('tagModal').dataset.origKeys    = JSON.stringify(tags.map(function(t){return t.key;}));
  }

  window._addTagRow = function () {
    var tbody = document.getElementById('tagTableBody');
    if (!tbody) return;
    var idx = tbody.querySelectorAll('tr').length;
    var tr  = document.createElement('tr');
    tr.id   = 'tagrow-new-' + idx;
    tr.innerHTML =
      '<td><input class="tag-key-inp" value="" style="width:120px;padding:4px 7px;border:1px solid #e2e8f0;border-radius:4px;font-size:12px;" placeholder="Key"></td>' +
      '<td><input class="tag-val-inp" value="" style="width:180px;padding:4px 7px;border:1px solid #e2e8f0;border-radius:4px;font-size:12px;" placeholder="Value"></td>' +
      '<td><button onclick="this.closest(\'tr\').remove()" style="background:none;border:none;cursor:pointer;color:#dc2626;font-size:14px;">×</button></td>';
    tbody.appendChild(tr);
  };

  window.saveTagModal = async function () {
    var modal     = document.getElementById('tagModal');
    var accountId = modal.dataset.accountId;
    var iid       = modal.dataset.instanceId;
    var region    = modal.dataset.region;
    var origKeys  = JSON.parse(modal.dataset.origKeys || '[]');

    var tbody = document.getElementById('tagTableBody');
    var keys  = [], vals = [], add = [];
    tbody.querySelectorAll('tr').forEach(function (tr) {
      var k = tr.querySelector('.tag-key-inp');
      var v = tr.querySelector('.tag-val-inp');
      if (k && v && k.value.trim()) {
        keys.push(k.value.trim());
        add.push({ key: k.value.trim(), value: v.value });
      }
    });
    var remove = origKeys.filter(function (k) { return !keys.includes(k); });

    var saveBtn = document.getElementById('tagSaveBtn');
    if (saveBtn) saveBtn.disabled = true;

    try {
      var res = await apiFetch('/api/actions/tags', {
        method: 'POST',
        body:   JSON.stringify({ instance_id: iid, account_id: accountId, region: region, add: add, remove: remove }),
      });
      if (!res.ok) { var e = await res.json(); throw new Error(e.detail); }
      toast('Tags saved for ' + iid, 'success');
      document.getElementById('tagModal').style.display = 'none';
    } catch (e) {
      document.getElementById('tagSaveErr').textContent = 'Error: ' + e.message;
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  };

  window.closeTagModal = function () {
    document.getElementById('tagModal').style.display = 'none';
  };

  /* ─── Bulk tag modal ─────────────────────────────────────────────────────── */
  window._bulkTagModal = function () {
    var selected = _getSelected();
    if (!selected.length) return;
    document.getElementById('bulkTagCount').textContent = selected.length + ' server(s)';
    document.getElementById('bulkTagKey').value         = '';
    document.getElementById('bulkTagVal').value         = '';
    document.getElementById('bulkTagErr').textContent   = '';
    document.getElementById('bulkTagModal').style.display = 'flex';
  };

  window.saveBulkTag = async function () {
    var key      = document.getElementById('bulkTagKey').value.trim();
    var val      = document.getElementById('bulkTagVal').value;
    if (!key) { document.getElementById('bulkTagErr').textContent = 'Key is required.'; return; }

    var selected = _getSelected();
    var done = 0, failed = 0;

    for (var i = 0; i < selected.length; i++) {
      var srv = selected[i];
      var accountId = _findAccountId(srv.account);
      if (!accountId) { failed++; continue; }
      try {
        var res = await apiFetch('/api/actions/tags', {
          method: 'POST',
          body: JSON.stringify({
            instance_id: srv.iid, account_id: accountId, region: srv.region,
            add: [{ key: key, value: val }], remove: [],
          }),
        });
        if (res.ok) done++; else failed++;
      } catch (e) { failed++; }
    }

    document.getElementById('bulkTagModal').style.display = 'none';
    toast(done + ' server(s) tagged' + (failed ? ', ' + failed + ' failed' : ''), failed ? 'error' : 'success');
    _hideBulkBar();
  };

  window.closeBulkTagModal = function () {
    document.getElementById('bulkTagModal').style.display = 'none';
  };

  /* ─── Schedule modal ─────────────────────────────────────────────────────── */
  var _schedUid = null;

  function openScheduleModal(uid) {
    var srv = _findServer(uid);
    if (!srv) return;
    _schedUid = uid;

    document.getElementById('schedInstance').textContent =
      srv.name + ' (' + srv.instance_id + ')';
    document.getElementById('schedName').value     = 'Schedule for ' + srv.name;
    document.getElementById('schedAction').value   = 'stop';
    document.getElementById('schedFreq').value     = 'daily';
    document.getElementById('schedTime').value     = '22:00';
    document.getElementById('schedTz').value       = 'Asia/Kolkata';
    document.getElementById('schedEnabled').checked = true;
    document.getElementById('schedErr').textContent = '';
    _toggleSchedFreqFields();
    document.getElementById('schedModal').style.display = 'flex';
  }

  window._toggleSchedFreqFields = function () {
    var freq = document.getElementById('schedFreq').value;
    document.getElementById('schedDayWrap').style.display  = freq === 'weekly'  ? '' : 'none';
    document.getElementById('schedCronWrap').style.display = freq === 'custom'  ? '' : 'none';
    document.getElementById('schedTimeWrap').style.display = freq === 'once'    ? 'none' : '';
    document.getElementById('schedOnceWrap').style.display = freq === 'once'    ? '' : 'none';
  };

  window.saveScheduleModal = async function () {
    var srv = _findServer(_schedUid);
    if (!srv) return;
    var accountId = _findAccountId(srv.account);
    if (!accountId) {
      document.getElementById('schedErr').textContent = 'Account ID not found.';
      return;
    }
    var freq = document.getElementById('schedFreq').value;
    var body = {
      name:        document.getElementById('schedName').value.trim(),
      instance_id: srv.instance_id,
      server_name: srv.name,
      account_id:  accountId,
      region:      srv.region,
      action:      document.getElementById('schedAction').value,
      frequency:   freq,
      run_time:    document.getElementById('schedTime').value || null,
      run_day:     document.getElementById('schedDay').value  || null,
      cron_expr:   document.getElementById('schedCron').value || null,
      timezone:    document.getElementById('schedTz').value,
      enabled:     document.getElementById('schedEnabled').checked,
    };
    if (freq === 'once') {
      body.run_date = document.getElementById('schedOnceDate').value || null;
      body.run_time = null;
    }
    if (!body.name) { document.getElementById('schedErr').textContent = 'Name is required.'; return; }

    var saveBtn = document.getElementById('schedSaveBtn');
    if (saveBtn) saveBtn.disabled = true;
    try {
      var res = await apiFetch('/api/actions/schedules', { method: 'POST', body: JSON.stringify(body) });
      if (!res.ok) { var e = await res.json(); throw new Error(e.detail); }
      toast('Schedule created for ' + srv.name, 'success');
      document.getElementById('schedModal').style.display = 'none';
      window._schedulesRefresh && window._schedulesRefresh();
    } catch (e) {
      document.getElementById('schedErr').textContent = 'Error: ' + e.message;
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  };

  window.closeScheduleModal = function () {
    document.getElementById('schedModal').style.display = 'none';
  };

  /* ─── Schedules tab renderer ─────────────────────────────────────────────── */
  window.renderSchedulesTab = async function (container) {
    container.innerHTML =
      '<div style="padding:0 0 24px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">' +
          '<h2 style="font-size:18px;font-weight:800;color:#1e293b;margin:0;">🕐 Server Schedules</h2>' +
          '<button onclick="window._schedulesRefresh()" style="padding:7px 16px;background:#f97316;' +
            'color:#fff;border:none;border-radius:6px;font-size:12px;font-weight:700;cursor:pointer;">⟳ Refresh</button>' +
        '</div>' +
        '<div id="schedsBody"><div style="text-align:center;padding:30px;color:#94a3b8;">Loading…</div></div>' +
      '</div>';
    window._schedulesRefresh();
  };

  window._schedulesRefresh = async function () {
    var body = document.getElementById('schedsBody');
    if (!body) return;
    try {
      var r = await apiFetch('/api/actions/schedules');
      var d = await r.json();
      var scheds = d.schedules || [];
      if (!scheds.length) {
        body.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">No schedules yet. Use the 🕐 button on any server row to create one.</div>';
        return;
      }
      var rows = scheds.map(function (s) {
        var actionColor = s.action === 'start' ? '#16a34a' : '#dc2626';
        var enabledBadge = s.enabled
          ? '<span style="background:#d1fae5;color:#065f46;padding:2px 7px;border-radius:8px;font-size:11px;font-weight:700;">Active</span>'
          : '<span style="background:#f1f5f9;color:#94a3b8;padding:2px 7px;border-radius:8px;font-size:11px;">Disabled</span>';
        return '<tr>' +
          '<td style="font-weight:600;color:#1e293b;">' + _esc(s.name) + '</td>' +
          '<td style="font-size:12px;color:#64748b;font-family:monospace;">' + _esc(s.instance_id) + '<br>' +
            '<span style="font-size:11px;">' + _esc(s.server_name || '') + '</span></td>' +
          '<td><span style="background:' + (s.account_label ? '#ede9fe' : '#f1f5f9') + ';color:#5b21b6;' +
            'padding:2px 8px;border-radius:8px;font-size:11px;font-weight:700;">' + _esc(s.account_label || '') + '</span></td>' +
          '<td><span style="background:' + actionColor + '22;color:' + actionColor + ';border:1px solid ' + actionColor + '44;' +
            'padding:2px 8px;border-radius:8px;font-size:12px;font-weight:700;text-transform:uppercase;">' + _esc(s.action) + '</span></td>' +
          '<td style="font-size:12px;color:#475569;">' + _esc(s.frequency) +
            (s.run_time ? ' @ ' + s.run_time : '') + '<br>' +
            '<span style="font-size:11px;color:#94a3b8;">' + _esc(s.timezone || '') + '</span></td>' +
          '<td style="font-size:12px;color:#475569;">' + _fmtDt(s.next_run_at) + '</td>' +
          '<td>' + enabledBadge + '</td>' +
          '<td>' +
            '<button onclick="window._toggleSched(\'' + s.id + '\',' + !s.enabled + ')" ' +
              'style="padding:3px 8px;border:1px solid #e2e8f0;border-radius:4px;background:#fff;' +
              'font-size:11px;cursor:pointer;margin-right:4px;">' + (s.enabled ? 'Disable' : 'Enable') + '</button>' +
            '<button onclick="window._deleteSched(\'' + s.id + '\')" ' +
              'style="padding:3px 8px;background:#dc2626;color:#fff;border:none;border-radius:4px;' +
              'font-size:11px;cursor:pointer;">🗑</button>' +
          '</td>' +
          '</tr>';
      }).join('');
      body.innerHTML =
        '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;">' +
          '<thead><tr style="background:#f8fafc;">' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Name</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Instance</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Account</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Action</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Schedule</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Next Run</th>' +
            '<th style="padding:8px 10px;text-align:left;font-size:11px;color:#64748b;border-bottom:2px solid #e2e8f0;">Status</th>' +
            '<th style="padding:8px 10px;border-bottom:2px solid #e2e8f0;"></th>' +
          '</tr></thead><tbody>' + rows + '</tbody></table></div>';
    } catch (e) {
      body.innerHTML = '<div style="color:#dc2626;padding:16px;">Failed to load schedules: ' + _esc(e.message) + '</div>';
    }
  };

  window._toggleSched = async function (id, enabled) {
    try {
      await apiFetch('/api/actions/schedules/' + id, { method: 'PUT', body: JSON.stringify({ enabled: enabled }) });
      window._schedulesRefresh();
    } catch (e) { toast('Failed: ' + e.message, 'error'); }
  };

  window._deleteSched = async function (id) {
    var ok = await confirm('🗑 Delete Schedule', 'Are you sure you want to delete this schedule?');
    if (!ok) return;
    try {
      await apiFetch('/api/actions/schedules/' + id, { method: 'DELETE' });
      toast('Schedule deleted', 'success');
      window._schedulesRefresh();
    } catch (e) { toast('Failed: ' + e.message, 'error'); }
  };

  /* ─── Helpers ────────────────────────────────────────────────────────────── */
  function _esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function _fmtDt(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('en-GB', {
        day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
      });
    } catch(e) { return iso; }
  }

  /* ─── Close dropdown on Escape ──────────────────────────────────────────── */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') _closeDropdown();
  });

  /* ─── Inject CSS (spinner + toast animation) ─────────────────────────────── */
  (function _injectStyles() {
    if (document.getElementById('act-styles')) return;
    var s = document.createElement('style');
    s.id = 'act-styles';
    s.textContent =
      '@keyframes spin{to{transform:rotate(360deg)}}' +
      '@keyframes toastIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}' +
      '@keyframes toastOut{to{opacity:0;transform:translateY(10px)}}' +
      '.act-btn{padding:3px 7px;border-radius:4px;border:1px solid #e2e8f0;background:#f8fafc;' +
        'font-size:12px;cursor:pointer;transition:background .15s;}' +
      '.act-btn:hover{background:#e2e8f0;}' +
      '.act-btn:disabled{opacity:.45;cursor:not-allowed;}' +
      '.more-btn{color:#475569;border-color:#cbd5e1;font-size:16px !important;}' +
      '.more-btn:hover{background:#e2e8f0;border-color:#94a3b8;}' +
      '.srv-cb{width:14px;height:14px;cursor:pointer;}' +
      '#bulkBar{position:fixed;bottom:0;left:0;right:0;background:#1e293b;padding:14px 20px;' +
        'z-index:9000;display:none;border-top:2px solid #f97316;}' +
      '.pulsing-dot{animation:pulseOpacity 1s ease-in-out infinite;}' +
      '@keyframes pulseOpacity{0%,100%{opacity:1}50%{opacity:.35}}';
    document.head.appendChild(s);
  }());

})();
