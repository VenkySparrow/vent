/**
 * search.js
 * Smart global search: dropdown groups, keyboard navigation,
 * recent searches (localStorage), Ctrl+K shortcut, result highlighting.
 */
(function () {
  'use strict';

  var RECENT_KEY = 'iha_recent_searches';
  var MAX_RECENT = 5;
  var debounceTimer = null;
  var currentItems  = [];
  var selectedIdx   = -1;

  var input = document.getElementById('globalSearch');
  var drop  = document.getElementById('searchDrop');
  if (!input || !drop) return;

  // ── Recent searches ────────────────────────────────────────────────

  function getRecent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; }
    catch(e) { return []; }
  }

  function saveRecent(q) {
    if (!q || !q.trim()) return;
    var arr = getRecent().filter(function(s) { return s !== q; });
    arr.unshift(q);
    localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, MAX_RECENT)));
  }

  // ── Helpers ────────────────────────────────────────────────────────

  function highlight(text, query) {
    if (!query || !text) return text || '';
    var idx = (text + '').toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return text;
    return text.slice(0, idx) +
           '<span class="search-hl">' + text.slice(idx, idx + query.length) + '</span>' +
           text.slice(idx + query.length);
  }

  function accountColor(acct) {
    var m = { IHA: '#6366f1', India: '#f97316', USA: '#3b82f6', Woofly: '#22c55e' };
    return m[acct] || '#94a3b8';
  }

  function stateColor(s) {
    if (s === 'running')  return '#22c55e';
    if (s === 'stopped')  return '#ef4444';
    if (s === 'pending')  return '#f59e0b';
    return '#94a3b8';
  }

  function getAllServers() {
    var all = [];
    var pairs = [
      ['IHA',    typeof IHA    !== 'undefined' ? IHA    : []],
      ['India',  typeof INDIA  !== 'undefined' ? INDIA  : []],
      ['USA',    typeof USA    !== 'undefined' ? USA    : []],
      ['Woofly', typeof WOOFLY !== 'undefined' ? WOOFLY : []],
    ];
    pairs.forEach(function(p) {
      p[1].forEach(function(s) {
        all.push(Object.assign({}, s, { _account: p[0] }));
      });
    });
    return all;
  }

  function serverMatches(s, q) {
    var fields = [
      s.name || '', s.instance_id || '', s.ip || '', s.public_ip || '',
      s._account || '', s.region || '', s.spec || '', s.type || '',
      s.category || '', s.domain || '', s.state || '',
    ];
    if (s.tags && typeof s.tags === 'object') {
      Object.keys(s.tags).forEach(function(k) { fields.push(k + '=' + s.tags[k]); });
    }
    return fields.some(function(f) { return (f + '').toLowerCase().indexOf(q) !== -1; });
  }

  // ── Positioning ────────────────────────────────────────────────────

  function positionDrop() {
    var wrap  = input.closest('.aws-search-wrap') || input;
    var rect  = wrap.getBoundingClientRect();
    drop.style.left  = rect.left + 'px';
    drop.style.top   = (rect.bottom + 3) + 'px';
    drop.style.width = Math.max(rect.width, 400) + 'px';
  }

  // ── Render ─────────────────────────────────────────────────────────

  var SECTIONS = [
    { tabId: 'dashboard',  label: 'Dashboard',          icon: '⊞' },
    { tabId: 'all',        label: 'All Servers',         icon: '◈' },
    { tabId: 'monthly',    label: 'Monthly Bills',       icon: '◧' },
    { tabId: 'costopt',    label: 'Cost & Billing',      icon: '⚡' },
    { tabId: 'monitoring', label: 'Monitoring & Alerts', icon: '🔔' },
    { tabId: 'schedules',  label: 'Server Schedules',    icon: '🕐' },
    { tabId: 'deleted',    label: 'Deleted Bin',         icon: '⊘' },
  ];

  var ACCOUNTS = [
    { tabId: 'iha',    label: 'IHA',    data: function() { return typeof IHA    !== 'undefined' ? IHA    : []; } },
    { tabId: 'india',  label: 'India',  data: function() { return typeof INDIA  !== 'undefined' ? INDIA  : []; } },
    { tabId: 'usa',    label: 'USA',    data: function() { return typeof USA    !== 'undefined' ? USA    : []; } },
    { tabId: 'woofly', label: 'Woofly', data: function() { return typeof WOOFLY !== 'undefined' ? WOOFLY : []; } },
  ];

  function renderRecent() {
    var arr = getRecent();
    if (!arr.length) { closeDrop(); return; }
    positionDrop();
    drop.innerHTML =
      '<div class="search-recent-title">Recent Searches</div>' +
      arr.map(function(s) {
        return '<div class="search-recent-item" data-recent="' + encodeURIComponent(s) + '">' +
               '<span>🕐</span><span>' + s + '</span></div>';
      }).join('');
    drop.querySelectorAll('.search-recent-item').forEach(function(el) {
      el.addEventListener('click', function() {
        var q = decodeURIComponent(el.getAttribute('data-recent'));
        input.value = q;
        doSearch(q);
      });
    });
    drop.classList.add('open');
  }

  function renderResults(results, q) {
    if (!results.length) {
      positionDrop();
      drop.innerHTML = '<div class="search-no-results">No results for "' + q + '"</div>';
      drop.classList.add('open');
      return;
    }

    var servers  = results.filter(function(r) { return r._type === 'server';  }).slice(0, 5);
    var sections = results.filter(function(r) { return r._type === 'section'; }).slice(0, 5);
    var accounts = results.filter(function(r) { return r._type === 'account'; }).slice(0, 4);

    currentItems = [];
    var html = '';
    var idx = 0;

    if (servers.length) {
      html += '<div class="search-result-group-title">Servers</div>';
      servers.forEach(function(s) {
        var ac = accountColor(s._account);
        var sc = stateColor(s.state);
        currentItems.push(s);
        html += '<div class="search-result-item" data-item-idx="' + idx + '">' +
          '<span class="sri-icon">🖥</span>' +
          '<div class="sri-main">' +
            '<div class="sri-name">' + highlight(s.name || s.instance_id || '', q) + '</div>' +
            '<div class="sri-sub">' + (s.instance_id || '') + ' · ' + (s.region || '') + '</div>' +
          '</div>' +
          '<span class="sri-badge" style="background:' + ac + '22;color:' + ac + '">' + s._account + '</span>' +
          '<span class="sri-badge" style="background:' + sc + '22;color:' + sc + '">' + (s.state || '?') + '</span>' +
        '</div>';
        idx++;
      });
    }

    if (sections.length) {
      html += '<div class="search-result-group-title">Sections</div>';
      sections.forEach(function(s) {
        currentItems.push(s);
        html += '<div class="search-result-item" data-item-idx="' + idx + '">' +
          '<span class="sri-icon">' + s.icon + '</span>' +
          '<div class="sri-main">' +
            '<div class="sri-name">' + highlight(s.label, q) + '</div>' +
            '<div class="sri-sub">Navigate to section</div>' +
          '</div>' +
        '</div>';
        idx++;
      });
    }

    if (accounts.length) {
      html += '<div class="search-result-group-title">Accounts</div>';
      accounts.forEach(function(a) {
        var c = accountColor(a.label);
        currentItems.push(a);
        html += '<div class="search-result-item" data-item-idx="' + idx + '">' +
          '<span class="sri-icon">◈</span>' +
          '<div class="sri-main">' +
            '<div class="sri-name">' + highlight(a.label, q) + '</div>' +
            '<div class="sri-sub">' + a.count + ' servers</div>' +
          '</div>' +
          '<span class="sri-badge" style="background:' + c + '22;color:' + c + '">' + a.count + '</span>' +
        '</div>';
        idx++;
      });
    }

    positionDrop();
    drop.innerHTML = html;
    drop.classList.add('open');
    selectedIdx = -1;

    drop.querySelectorAll('.search-result-item').forEach(function(el) {
      el.addEventListener('click', function() { activateItem(parseInt(el.getAttribute('data-item-idx'), 10)); });
      el.addEventListener('mouseenter', function() {
        selectedIdx = parseInt(el.getAttribute('data-item-idx'), 10);
        highlightSelected();
      });
    });
  }

  function highlightSelected() {
    drop.querySelectorAll('.search-result-item').forEach(function(el) {
      var i = parseInt(el.getAttribute('data-item-idx'), 10);
      el.style.background = (i === selectedIdx) ? 'rgba(255,255,255,0.07)' : '';
    });
  }

  function activateItem(i) {
    var item = currentItems[i];
    if (!item) return;
    var nav = window.sidebarNavigate;
    if (item._type === 'server') {
      if (nav) nav((item._account || 'iha').toLowerCase());
    } else if (item._type === 'section' || item._type === 'account') {
      if (nav) nav(item.tabId);
    }
    saveRecent(input.value.trim());
    closeDrop();
    input.value = '';
  }

  // ── Search logic ───────────────────────────────────────────────────

  function doSearch(query) {
    var q = (query || '').trim();
    if (!q) { renderRecent(); return; }
    var ql = q.toLowerCase();
    var results = [];

    getAllServers().forEach(function(s) {
      if (serverMatches(s, ql)) results.push(Object.assign({ _type: 'server' }, s));
    });

    SECTIONS.forEach(function(sec) {
      if (sec.label.toLowerCase().indexOf(ql) !== -1)
        results.push({ _type: 'section', tabId: sec.tabId, label: sec.label, icon: sec.icon });
    });

    ACCOUNTS.forEach(function(a) {
      if (a.label.toLowerCase().indexOf(ql) !== -1)
        results.push({ _type: 'account', tabId: a.tabId, label: a.label, count: a.data().length });
    });

    renderResults(results, q);
  }

  // ── Events ─────────────────────────────────────────────────────────

  input.addEventListener('focus', function() {
    if (!input.value.trim()) renderRecent();
  });

  input.addEventListener('input', function() {
    clearTimeout(debounceTimer);
    var q = input.value.trim();
    if (!q) { renderRecent(); return; }
    debounceTimer = setTimeout(function() { doSearch(q); }, 300);
  });

  input.addEventListener('keydown', function(e) {
    var items = drop.querySelectorAll('.search-result-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIdx = Math.min(selectedIdx + 1, items.length - 1);
      highlightSelected();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIdx = Math.max(selectedIdx - 1, 0);
      highlightSelected();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIdx >= 0) {
        activateItem(selectedIdx);
      } else if (input.value.trim()) {
        saveRecent(input.value.trim());
        doSearch(input.value.trim());
      }
    } else if (e.key === 'Escape') {
      closeDrop();
      input.blur();
    }
  });

  document.addEventListener('click', function(e) {
    if (!e.target.closest('#searchDrop') &&
        !e.target.closest('#globalSearch') &&
        !e.target.closest('.aws-search-wrap')) {
      closeDrop();
    }
  });

  function closeDrop() {
    drop.classList.remove('open');
    selectedIdx = -1;
    currentItems = [];
  }

  window.closeSearchDrop = closeDrop;
})();
