/**
 * ux.js
 * Dark mode · Keyboard shortcuts · Command palette · Top progress bar
 * Notifications · Activity log · Toast · Column customizer · Table density
 * Quick filter chips · Filter panel
 */
(function () {
  'use strict';

  /* ════════════════════════════════════════════════════════════
     TOP LOADING PROGRESS BAR
     ════════════════════════════════════════════════════════════ */

  var _bar      = document.getElementById('top-progress-bar');
  var _barTimer = null;
  var _barVal   = 0;

  window.topBarStart = function () {
    if (!_bar) return;
    clearInterval(_barTimer);
    _barVal = 0;
    _bar.style.width = '0%';
    _bar.classList.add('loading');
    _barTimer = setInterval(function () {
      _barVal = Math.min(_barVal + Math.random() * 10, 85);
      _bar.style.width = _barVal + '%';
    }, 220);
  };

  window.topBarDone = function () {
    if (!_bar) return;
    clearInterval(_barTimer);
    _bar.style.width = '100%';
    setTimeout(function () {
      _bar.classList.remove('loading');
      _bar.style.width = '0%';
    }, 380);
  };

  /* ════════════════════════════════════════════════════════════
     TOAST
     ════════════════════════════════════════════════════════════ */

  var _toastWrap = document.getElementById('toastContainer');

  window.showToast = function (msg, type, ms) {
    if (!_toastWrap) return;
    type = type || 'info';
    ms   = ms   || 3500;
    var icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = '<span>' + (icons[type] || 'ℹ️') + '</span><span>' + msg + '</span>';
    _toastWrap.appendChild(el);
    setTimeout(function () {
      el.classList.add('removing');
      setTimeout(function () { el.remove(); }, 260);
    }, ms);
  };

  /* ════════════════════════════════════════════════════════════
     DARK MODE
     ════════════════════════════════════════════════════════════ */

  var THEME_KEY = 'iha_theme';

  function applyTheme(dark) {
    document.body.classList.toggle('dark-mode', !!dark);
    var btn = document.getElementById('btnThemeToggle');
    if (btn) {
      btn.querySelector('.tb-icon').textContent = dark ? '☀' : '🌙';
      btn.querySelector('.tb-label').textContent = dark ? 'Light' : 'Dark';
      btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }
  }

  function isDark() { return document.body.classList.contains('dark-mode'); }

  function toggleTheme() {
    var d = !isDark();
    applyTheme(d);
    localStorage.setItem(THEME_KEY, d ? 'dark' : 'light');
  }

  // Apply saved theme immediately (prevents flash)
  (function () {
    if (localStorage.getItem(THEME_KEY) === 'dark') applyTheme(true);
  })();

  // Sync across tabs
  window.addEventListener('storage', function (e) {
    if (e.key === THEME_KEY) applyTheme(e.newValue === 'dark');
  });

  var btnTheme = document.getElementById('btnThemeToggle');
  if (btnTheme) btnTheme.addEventListener('click', toggleTheme);

  /* ════════════════════════════════════════════════════════════
     ACTIVITY LOG
     ════════════════════════════════════════════════════════════ */

  var ACT_KEY  = 'iha_activity_log';
  var MAX_ACTS = 500;

  function getLog() {
    try { return JSON.parse(localStorage.getItem(ACT_KEY)) || []; }
    catch(e) { return []; }
  }

  function saveLog(arr) {
    localStorage.setItem(ACT_KEY, JSON.stringify(arr.slice(0, MAX_ACTS)));
  }

  window.logActivity = function (action, resource, account) {
    var arr = getLog();
    arr.unshift({
      time:     new Date().toISOString(),
      action:   action   || '',
      resource: resource || '',
      account:  account  || '',
      user:     localStorage.getItem('iha_username') || 'You',
    });
    saveLog(arr);
    _renderActivity();
  };

  function relTime(iso) {
    var d    = new Date(iso);
    var diff = Math.floor((Date.now() - d) / 1000);
    if (diff < 60)    return diff + 's ago';
    if (diff < 3600)  return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  }

  function actionIcon(a) {
    if (/start/i.test(a))     return '▶';
    if (/stop/i.test(a))      return '⏹';
    if (/restart/i.test(a))   return '↺';
    if (/terminate/i.test(a)) return '🗑';
    if (/export/i.test(a))    return '📥';
    if (/sync/i.test(a))      return '⟳';
    if (/budget/i.test(a))    return '💰';
    if (/login/i.test(a))     return '🔓';
    if (/logout/i.test(a))    return '🔒';
    return '•';
  }

  function _renderActivity() {
    var el = document.getElementById('activityLogBody');
    if (!el) return;
    var arr = getLog();
    if (!arr.length) {
      el.innerHTML = '<div class="notif-empty">No activity recorded yet.</div>';
      return;
    }
    el.innerHTML = arr.map(function (e) {
      return '<div class="activity-item">' +
        '<span class="activity-item-icon">' + actionIcon(e.action) + '</span>' +
        '<div class="activity-item-body">' +
          '<div class="activity-item-text">' + e.action +
            (e.resource ? ' <strong>' + e.resource + '</strong>' : '') +
            (e.account  ? ' <span style="color:#94a3b8;">(' + e.account + ')</span>' : '') +
          '</div>' +
          '<div class="activity-item-time">' + relTime(e.time) + ' · ' + e.user + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  window.exportActivityCSV = function () {
    var arr  = getLog();
    var rows = arr.map(function (e) {
      return [e.time, e.action, e.resource, e.account, e.user].map(function (v) {
        return '"' + (v || '').replace(/"/g, '""') + '"';
      }).join(',');
    });
    var csv  = 'Time,Action,Resource,Account,User\n' + rows.join('\n');
    var blob = new Blob([csv], { type: 'text/csv' });
    var url  = URL.createObjectURL(blob);
    var a    = document.createElement('a');
    a.href = url;
    a.download = 'activity-log-' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  var btnExportAct = document.getElementById('btnExportActivity');
  var btnClearAct  = document.getElementById('btnClearActivity');
  if (btnExportAct) btnExportAct.addEventListener('click', window.exportActivityCSV);
  if (btnClearAct)  btnClearAct.addEventListener('click', function () {
    if (!confirm('Clear all activity log entries?')) return;
    localStorage.removeItem(ACT_KEY);
    _renderActivity();
    window.showToast('Activity log cleared', 'info');
  });

  /* ════════════════════════════════════════════════════════════
     NOTIFICATION SYSTEM
     ════════════════════════════════════════════════════════════ */

  var NOTIF_KEY  = 'iha_notifications';
  var MAX_NOTIFS = 100;

  function getNotifs() {
    try { return JSON.parse(localStorage.getItem(NOTIF_KEY)) || []; }
    catch(e) { return []; }
  }

  function saveNotifs(arr) {
    localStorage.setItem(NOTIF_KEY, JSON.stringify(arr.slice(0, MAX_NOTIFS)));
  }

  window.addNotification = function (type, title, desc, account) {
    var arr = getNotifs();
    arr.unshift({
      id:      Date.now() + Math.random(),
      type:    type    || 'info',
      title:   title   || '',
      desc:    desc    || '',
      account: account || '',
      time:    new Date().toISOString(),
      read:    false,
    });
    saveNotifs(arr);
    _updateBadge();
    _renderNotifs();
  };

  function _markAllRead() {
    var arr = getNotifs();
    arr.forEach(function (n) { n.read = true; });
    saveNotifs(arr);
    _updateBadge();
    _renderNotifs();
  }

  function _updateBadge() {
    var count  = getNotifs().filter(function (n) { return !n.read; }).length;
    var badge  = document.getElementById('notifCountBadge');
    if (!badge) return;
    badge.textContent = count > 99 ? '99+' : count;
    badge.classList.toggle('visible', count > 0);
  }

  function notifIcon(type) {
    if (type === 'critical') return '🔴';
    if (type === 'warning')  return '🟡';
    return '🟢';
  }

  function _renderNotifs() {
    var el   = document.getElementById('notifListBody');
    if (!el) return;
    var arr  = getNotifs();
    if (!arr.length) {
      el.innerHTML = '<div class="notif-empty">No notifications.</div>';
      return;
    }
    el.innerHTML = arr.map(function (n) {
      return '<div class="notif-item' + (n.read ? '' : ' unread') + '" data-nid="' + n.id + '">' +
        '<span class="notif-item-icon">' + notifIcon(n.type) + '</span>' +
        '<div class="notif-item-body">' +
          '<div class="notif-item-title">' + n.title + '</div>' +
          '<div class="notif-item-desc">'  + n.desc  + '</div>' +
          '<div class="notif-item-time">'  + relTime(n.time) +
            (n.account ? ' · <span class="notif-acct-badge">' + n.account + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    el.querySelectorAll('.notif-item').forEach(function (item) {
      item.addEventListener('click', function () {
        var id  = parseFloat(item.getAttribute('data-nid'));
        var arr2 = getNotifs();
        arr2.forEach(function (n) { if (n.id === id) n.read = true; });
        saveNotifs(arr2);
        _updateBadge();
        _renderNotifs();
      });
    });
  }

  // ── Drawer open / close ──

  var _notifDrawer  = document.getElementById('notifDrawer');
  var _notifOverlay = document.getElementById('notifOverlay');

  function openNotifDrawer() {
    if (_notifDrawer)  _notifDrawer.classList.add('open');
    if (_notifOverlay) _notifOverlay.classList.add('active');
    _renderNotifs();
    _renderActivity();
  }

  function closeNotifDrawer() {
    if (_notifDrawer)  _notifDrawer.classList.remove('open');
    if (_notifOverlay) _notifOverlay.classList.remove('active');
  }

  var btnNotif    = document.getElementById('btnNotifications');
  var btnNClose   = document.getElementById('notifClose');
  var btnMarkAll  = document.getElementById('notifMarkAll');
  if (btnNotif)   btnNotif.addEventListener('click', openNotifDrawer);
  if (btnNClose)  btnNClose.addEventListener('click', closeNotifDrawer);
  if (_notifOverlay) _notifOverlay.addEventListener('click', closeNotifDrawer);
  if (btnMarkAll) btnMarkAll.addEventListener('click', _markAllRead);

  // Notif tab switching
  document.querySelectorAll('.notif-tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.notif-tab-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      var tab = btn.getAttribute('data-notif-tab');
      var nBody = document.getElementById('notifListBody');
      var aBody = document.getElementById('activityLogBody');
      if (tab === 'activity') {
        if (nBody) nBody.style.display = 'none';
        if (aBody) aBody.style.display = '';
        _renderActivity();
      } else {
        if (nBody) nBody.style.display = '';
        if (aBody) aBody.style.display = 'none';
        _renderNotifs();
      }
    });
  });

  _updateBadge();

  /* ════════════════════════════════════════════════════════════
     KEYBOARD SHORTCUTS MODAL
     ════════════════════════════════════════════════════════════ */

  var _shortcutsModal = document.getElementById('shortcutsModal');

  window.openShortcutsModal = function () {
    if (_shortcutsModal) _shortcutsModal.classList.add('open');
  };

  window.closeShortcutsModal = function () {
    if (_shortcutsModal) _shortcutsModal.classList.remove('open');
  };

  var btnSCClose = document.getElementById('shortcutsClose');
  if (btnSCClose) btnSCClose.addEventListener('click', window.closeShortcutsModal);
  if (_shortcutsModal) _shortcutsModal.addEventListener('click', function (e) {
    if (e.target === _shortcutsModal) window.closeShortcutsModal();
  });

  /* ════════════════════════════════════════════════════════════
     COMMAND PALETTE  (Ctrl+Shift+P)
     ════════════════════════════════════════════════════════════ */

  var _cp       = document.getElementById('commandPalette');
  var _cpInput  = document.getElementById('cpInput');
  var _cpResult = document.getElementById('cpResults');
  var _cpItems  = [];
  var _cpSel    = -1;

  function _cpCommands() {
    function nav(tab) {
      if (typeof window.sidebarNavigate === 'function') window.sidebarNavigate(tab);
      window.closeCommandPalette();
    }
    return [
      { icon: '⊞', label: 'Go to Dashboard',            sub: 'Navigate', fn: function() { nav('dashboard'); } },
      { icon: '◈', label: 'Go to All Servers',           sub: 'Navigate', fn: function() { nav('all'); } },
      { icon: '▸', label: 'Go to IHA Account',           sub: 'Navigate', fn: function() { nav('iha'); } },
      { icon: '▸', label: 'Go to India Account',         sub: 'Navigate', fn: function() { nav('india'); } },
      { icon: '▸', label: 'Go to USA Account',           sub: 'Navigate', fn: function() { nav('usa'); } },
      { icon: '▸', label: 'Go to Woofly Account',        sub: 'Navigate', fn: function() { nav('woofly'); } },
      { icon: '◧', label: 'Go to Monthly Bills',         sub: 'Navigate', fn: function() { nav('monthly'); } },
      { icon: '⚡', label: 'Go to Cost & Billing',       sub: 'Navigate', fn: function() { nav('costopt'); } },
      { icon: '🔔', label: 'Go to Monitoring & Alerts',  sub: 'Navigate', fn: function() { nav('monitoring'); } },
      { icon: '🕐', label: 'Go to Server Schedules',     sub: 'Navigate', fn: function() { nav('schedules'); } },
      { icon: '⊘', label: 'Go to Deleted Bin',           sub: 'Navigate', fn: function() { nav('deleted'); } },
      { icon: '⟳', label: 'Sync / Refresh All Data',    sub: 'Actions',  fn: function() {
          var b = document.getElementById('btnSyncNow');
          if (b && b.style.display !== 'none') b.click();
          else if (typeof refreshAll === 'function') refreshAll();
          window.closeCommandPalette();
        }
      },
      { icon: '📥', label: 'Export Data',                sub: 'Actions',  fn: function() {
          if (typeof window.openExportModal === 'function') window.openExportModal();
          window.closeCommandPalette();
        }
      },
      { icon: isDark() ? '☀' : '🌙', label: 'Toggle Dark / Light Mode', sub: 'Settings', fn: function() {
          toggleTheme();
          window.closeCommandPalette();
        }
      },
      { icon: '⌨', label: 'View Keyboard Shortcuts',    sub: 'Help',     fn: function() {
          window.closeCommandPalette();
          window.openShortcutsModal();
        }
      },
      { icon: '🔔', label: 'View Notifications',         sub: 'Account',  fn: function() {
          window.closeCommandPalette();
          openNotifDrawer();
        }
      },
      { icon: '🔒', label: 'Logout',                     sub: 'Account',  fn: function() {
          var b = document.getElementById('btnAdminLogin-top');
          if (b) b.click();
          window.closeCommandPalette();
        }
      },
    ];
  }

  function _cpRender(q) {
    if (!_cpResult) return;
    var cmds = _cpCommands();
    var ql   = (q || '').toLowerCase().trim();
    _cpItems = ql ? cmds.filter(function (c) {
      return c.label.toLowerCase().indexOf(ql) !== -1 || c.sub.toLowerCase().indexOf(ql) !== -1;
    }) : cmds;
    _cpSel = -1;

    if (!_cpItems.length) {
      _cpResult.innerHTML = '<div class="cp-empty">No commands found.</div>';
      return;
    }

    _cpResult.innerHTML = _cpItems.map(function (c, i) {
      return '<div class="cp-item" data-cp-idx="' + i + '">' +
        '<span class="cp-item-icon">' + c.icon + '</span>' +
        '<span class="cp-item-label">' + c.label + '</span>' +
        '<span class="cp-item-badge">' + c.sub  + '</span>' +
      '</div>';
    }).join('');

    _cpResult.querySelectorAll('.cp-item').forEach(function (el) {
      el.addEventListener('click', function () {
        var i = parseInt(el.getAttribute('data-cp-idx'), 10);
        if (_cpItems[i]) _cpItems[i].fn();
      });
      el.addEventListener('mouseenter', function () {
        _cpSel = parseInt(el.getAttribute('data-cp-idx'), 10);
        _cpHighlight();
      });
    });
  }

  function _cpHighlight() {
    if (!_cpResult) return;
    _cpResult.querySelectorAll('.cp-item').forEach(function (el) {
      var i = parseInt(el.getAttribute('data-cp-idx'), 10);
      el.classList.toggle('cp-selected', i === _cpSel);
    });
  }

  window.openCommandPalette = function () {
    if (!_cp) return;
    _cp.classList.add('open');
    if (_cpInput) { _cpInput.value = ''; _cpInput.focus(); }
    _cpRender('');
  };

  window.closeCommandPalette = function () {
    if (_cp) _cp.classList.remove('open');
  };

  if (_cpInput) {
    _cpInput.addEventListener('input', function () { _cpRender(_cpInput.value); });
    _cpInput.addEventListener('keydown', function (e) {
      var items = _cpResult ? _cpResult.querySelectorAll('.cp-item') : [];
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        _cpSel = Math.min(_cpSel + 1, items.length - 1);
        _cpHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        _cpSel = Math.max(_cpSel - 1, 0);
        _cpHighlight();
      } else if (e.key === 'Enter') {
        if (_cpSel >= 0 && _cpItems[_cpSel]) _cpItems[_cpSel].fn();
      } else if (e.key === 'Escape') {
        window.closeCommandPalette();
      }
    });
  }

  if (_cp) _cp.addEventListener('click', function (e) {
    if (e.target === _cp) window.closeCommandPalette();
  });

  /* ════════════════════════════════════════════════════════════
     GLOBAL KEYBOARD SHORTCUTS
     ════════════════════════════════════════════════════════════ */

  var _gBuf = '';
  var _gTmr = null;

  document.addEventListener('keydown', function (e) {
    var tag     = (document.activeElement || {}).tagName || '';
    var inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    var cpOpen  = _cp && _cp.classList.contains('open');
    var scOpen  = _shortcutsModal && _shortcutsModal.classList.contains('open');

    // Escape — close everything
    if (e.key === 'Escape') {
      window.closeCommandPalette();
      window.closeShortcutsModal();
      closeNotifDrawer();
      if (typeof window.closeSearchDrop === 'function') window.closeSearchDrop();
      return;
    }

    // Ctrl+K → focus search
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      var si = document.getElementById('globalSearch');
      if (si) { si.focus(); si.select(); }
      return;
    }

    // Ctrl+E → export
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'e' && !inInput) {
      e.preventDefault();
      if (typeof window.openExportModal === 'function') window.openExportModal();
      return;
    }

    // Ctrl+/ → shortcuts modal
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      if (scOpen) window.closeShortcutsModal();
      else        window.openShortcutsModal();
      return;
    }

    // Ctrl+Shift+P → command palette
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault();
      if (cpOpen) window.closeCommandPalette();
      else        window.openCommandPalette();
      return;
    }

    // Ctrl+R → Sync / Refresh (only when not in input to avoid clash)
    if ((e.ctrlKey || e.metaKey) && e.key === 'r' && !inInput && !cpOpen) {
      // Let browser default through — intercepting Ctrl+R is disruptive
      return;
    }

    // G-chord navigation (not in input)
    if (!inInput && !cpOpen) {
      if (e.key === 'g' || e.key === 'G') {
        _gBuf = 'g';
        clearTimeout(_gTmr);
        _gTmr = setTimeout(function () { _gBuf = ''; }, 1500);
        return;
      }
      if (_gBuf === 'g') {
        _gBuf = '';
        clearTimeout(_gTmr);
        var MAP = { d: 'dashboard', D: 'dashboard', m: 'monitoring', M: 'monitoring', b: 'monthly', B: 'monthly', c: 'costopt', C: 'costopt' };
        if (MAP[e.key] && typeof window.sidebarNavigate === 'function') {
          e.preventDefault();
          window.sidebarNavigate(MAP[e.key]);
        }
      }
    }
  });

  /* ════════════════════════════════════════════════════════════
     COLUMN CUSTOMIZER
     ════════════════════════════════════════════════════════════ */

  var COL_KEY  = 'iha_hidden_cols';
  var COL_DEFS = [
    { key: 'instance_type', label: 'Instance Type' },
    { key: 'launch_date',   label: 'Launch Date'   },
    { key: 'public_ip',     label: 'Public IP'     },
    { key: 'private_ip',    label: 'Private IP'    },
    { key: 'ami_id',        label: 'AMI ID'        },
    { key: 'tags',          label: 'Tags'          },
    { key: 'monthly_cost',  label: 'Monthly Cost'  },
  ];

  function getHiddenCols() {
    try { return JSON.parse(localStorage.getItem(COL_KEY)) || []; }
    catch(e) { return []; }
  }

  window.isColVisible = function (key) { return getHiddenCols().indexOf(key) === -1; };

  function buildColList() {
    var el = document.getElementById('colCustomizerList');
    if (!el) return;
    var hidden = getHiddenCols();
    el.innerHTML = COL_DEFS.map(function (c) {
      return '<label class="col-cust-item">' +
        '<input type="checkbox" data-col="' + c.key + '"' + (hidden.indexOf(c.key) === -1 ? ' checked' : '') + '>' +
        c.label + '</label>';
    }).join('');
    el.querySelectorAll('input[data-col]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var h = getHiddenCols();
        var k = cb.getAttribute('data-col');
        if (cb.checked) h = h.filter(function (x) { return x !== k; });
        else if (h.indexOf(k) === -1) h.push(k);
        localStorage.setItem(COL_KEY, JSON.stringify(h));
        window.showToast('Column preference saved', 'info', 1500);
      });
    });
  }

  var btnColCust = document.getElementById('btnColCustomizer');
  var colCustEl  = document.getElementById('colCustomizer');
  if (btnColCust && colCustEl) {
    btnColCust.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = colCustEl.classList.toggle('open');
      if (open) buildColList();
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#colCustomizer') && !e.target.closest('#btnColCustomizer'))
        colCustEl.classList.remove('open');
    });
  }

  /* ════════════════════════════════════════════════════════════
     TABLE DENSITY
     ════════════════════════════════════════════════════════════ */

  var DENSITY_KEY = 'iha_density';

  function applyDensity(d) {
    document.body.setAttribute('data-density', d || 'default');
    document.querySelectorAll('.density-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-density') === d);
    });
  }

  applyDensity(localStorage.getItem(DENSITY_KEY) || 'default');

  var densityWrap = document.getElementById('densityWrap');
  var btnDensity  = document.getElementById('btnDensityToggle');
  if (btnDensity && densityWrap) {
    btnDensity.addEventListener('click', function (e) { e.stopPropagation(); densityWrap.classList.toggle('open'); });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#densityWrap') && !e.target.closest('#btnDensityToggle'))
        densityWrap.classList.remove('open');
    });
  }

  document.querySelectorAll('.density-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var d = btn.getAttribute('data-density');
      applyDensity(d);
      localStorage.setItem(DENSITY_KEY, d);
      if (densityWrap) densityWrap.classList.remove('open');
      window.showToast('Density: ' + d, 'info', 1500);
    });
  });

  /* ════════════════════════════════════════════════════════════
     QUICK FILTER CHIPS
     ════════════════════════════════════════════════════════════ */

  var SERVER_TABS = ['iha', 'india', 'usa', 'woofly', 'all'];

  window.updateQuickFilterStrip = function (tabId) {
    var strip = document.getElementById('quick-filter-strip');
    if (!strip) return;
    strip.classList.toggle('visible', SERVER_TABS.indexOf(tabId) !== -1);
    // Reset chips when switching tabs
    document.querySelectorAll('.qf-chip[data-filter="all"]').forEach(function (c) { c.classList.add('active'); });
    document.querySelectorAll('.qf-chip:not([data-filter="all"])').forEach(function (c) { c.classList.remove('active'); });
  };

  document.querySelectorAll('.qf-chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var filter = chip.getAttribute('data-filter');
      var statusFilters = ['running', 'stopped', 'warning'];
      var accountFilters = ['iha', 'india', 'usa', 'woofly'];

      if (filter === 'all') {
        document.querySelectorAll('.qf-chip').forEach(function (c) { c.classList.remove('active'); });
        chip.classList.add('active');
      } else if (statusFilters.indexOf(filter) !== -1) {
        document.querySelectorAll('.qf-chip[data-filter="all"]').forEach(function (c) { c.classList.remove('active'); });
        // Toggle this chip
        chip.classList.toggle('active');
        // Deselect other status chips
        statusFilters.forEach(function (f) {
          if (f !== filter) {
            var c = document.querySelector('.qf-chip[data-filter="' + f + '"]');
            if (c) c.classList.remove('active');
          }
        });
      } else if (accountFilters.indexOf(filter) !== -1) {
        // Account chip — navigate directly
        if (typeof window.sidebarNavigate === 'function') window.sidebarNavigate(filter);
        return;
      }

      // Apply filter to current view via global typeFilter
      var active = document.querySelector('.qf-chip.active[data-filter]');
      var f = active ? active.getAttribute('data-filter') : 'all';
      if (typeof window.applyQuickFilter === 'function') window.applyQuickFilter(f);
    });
  });

  /* ════════════════════════════════════════════════════════════
     FILTER PANEL
     ════════════════════════════════════════════════════════════ */

  var filterPanel = document.getElementById('filterPanel');
  var btnFilter   = document.getElementById('btnFilterPanel');
  var btnClearF   = document.getElementById('btnClearFilters');

  if (btnFilter && filterPanel) {
    btnFilter.addEventListener('click', function () {
      filterPanel.classList.toggle('open');
      // Update badge
      var count = _countActiveFilters();
      var badge = btnFilter.querySelector('.filter-count-badge');
      if (badge) { badge.textContent = count || ''; badge.style.display = count ? '' : 'none'; }
    });
  }

  function _countActiveFilters() {
    if (!filterPanel) return 0;
    var n = 0;
    filterPanel.querySelectorAll('select').forEach(function (s) { if (s.value) n++; });
    filterPanel.querySelectorAll('input[type="text"]').forEach(function (i) { if (i.value.trim()) n++; });
    return n;
  }

  if (btnClearF) {
    btnClearF.addEventListener('click', function () {
      if (filterPanel) {
        filterPanel.querySelectorAll('select').forEach(function (s) { s.selectedIndex = 0; });
        filterPanel.querySelectorAll('input[type="text"]').forEach(function (i) { i.value = ''; });
      }
      document.querySelectorAll('.qf-chip').forEach(function (c) { c.classList.remove('active'); });
      document.querySelector('.qf-chip[data-filter="all"]') && document.querySelector('.qf-chip[data-filter="all"]').classList.add('active');
      var badge = btnFilter && btnFilter.querySelector('.filter-count-badge');
      if (badge) badge.style.display = 'none';
      window.showToast('Filters cleared', 'info', 1500);
    });
  }

  /* ════════════════════════════════════════════════════════════
     INIT — log page load
     ════════════════════════════════════════════════════════════ */

  window.logActivity('Dashboard opened', '', '');

  // Expose API
  window.uxDark  = { toggle: toggleTheme, isDark: isDark };
  window.uxNotif = { add: window.addNotification, refresh: _renderNotifs, badge: _updateBadge };

})();
