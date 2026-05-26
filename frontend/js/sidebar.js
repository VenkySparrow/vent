/**
 * sidebar.js
 * Handles sidebar navigation, active states, badge counts, and collapse toggle.
 * Calls the existing renderContent(tabId) from app.js — no logic is duplicated here.
 */

(function () {
  'use strict';

  // ── Badge helpers ─────────────────────────────────────────────────────────

  function getCount(tabId) {
    if (typeof DATA === 'undefined') return '';
    const map = {
      iha:    (DATA.iha    || []).length,
      india:  (DATA.india  || []).length,
      usa:    (DATA.usa    || []).length,
      woofly: (DATA.woofly || []).length,
      all:    ((DATA.iha || []).length + (DATA.india || []).length +
               (DATA.usa || []).length + (DATA.woofly || []).length),
      deleted:(DATA.deleted || []).length,
    };
    return map[tabId] !== undefined ? map[tabId] : '';
  }

  function refreshBadges() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(function (el) {
      const tab = el.getAttribute('data-tab');
      const badge = el.querySelector('.nav-badge');
      if (badge) {
        const count = getCount(tab);
        badge.textContent = count !== '' ? count : '';
        badge.style.display = count !== '' && count > 0 ? 'inline-block' : 'none';
      }
    });
  }

  // ── Active state ──────────────────────────────────────────────────────────

  function setActive(tabId) {
    document.querySelectorAll('.nav-item[data-tab]').forEach(function (el) {
      el.classList.toggle('active', el.getAttribute('data-tab') === tabId);
    });

    // Update topbar title
    var titleMap = {
      dashboard: 'Dashboard',
      all:       'All Servers',
      iha:       'IHA Servers',
      india:     'India Servers',
      usa:       'USA Servers',
      woofly:    'Woofly Servers',
      monthly:   'Monthly Bills',
      credits:   'Credits',
      costopt:   'Cost & Billing',
      deleted:    'Deleted Bin',
      monitoring: 'Monitoring & Alerts',
      schedules:  'Server Schedules',
    };
    var titleEl = document.getElementById('topbar-page-title');
    if (titleEl) titleEl.textContent = titleMap[tabId] || 'IHA Dashboard';
  }

  // ── Navigate ──────────────────────────────────────────────────────────────

  function navigate(tabId) {
    setActive(tabId);
    // Keep global activeTab in sync so refreshAll() re-renders the right view
    if (typeof activeTab !== 'undefined') { activeTab = tabId; }
    if (typeof renderContent === 'function') {
      renderContent(tabId);
    }
    // Close mobile sidebar
    var sidebar = document.querySelector('.sidebar');
    var overlay = document.querySelector('.sidebar-overlay');
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (overlay) overlay.classList.remove('active');
  }

  // ── Collapse toggle ───────────────────────────────────────────────────────

  function initCollapseToggle() {
    var btn = document.getElementById('sidebarToggleBtn');
    var sidebar = document.querySelector('.sidebar');
    if (!btn || !sidebar) return;

    btn.addEventListener('click', function () {
      sidebar.classList.toggle('collapsed');
      var isCollapsed = sidebar.classList.contains('collapsed');
      localStorage.setItem('sidebarCollapsed', isCollapsed ? '1' : '0');
      // Update main-wrapper margin directly (CSS sibling selector as backup)
      var mw = document.querySelector('.main-wrapper');
      if (mw) {
        mw.style.marginLeft = isCollapsed
          ? 'var(--sidebar-collapsed-w)'
          : 'var(--sidebar-w)';
      }
      btn.querySelector('.toggle-label') && (btn.querySelector('.toggle-label').textContent =
        isCollapsed ? 'Expand' : 'Collapse sidebar');
    });

    // Restore saved state (no transition on initial load)
    if (localStorage.getItem('sidebarCollapsed') === '1') {
      sidebar.style.transition = 'none';
      sidebar.classList.add('collapsed');
      var mw = document.querySelector('.main-wrapper');
      if (mw) mw.style.transition = 'none';
      requestAnimationFrame(function() {
        sidebar.style.transition = '';
        if (mw) mw.style.transition = '';
      });
      btn.querySelector('.toggle-label') && (btn.querySelector('.toggle-label').textContent = 'Expand');
    }
  }

  // ── Mobile menu ───────────────────────────────────────────────────────────

  function initMobileMenu() {
    var btn = document.getElementById('mobileMenuBtn');
    var sidebar = document.querySelector('.sidebar');
    var overlay = document.querySelector('.sidebar-overlay');
    if (!btn || !sidebar) return;

    btn.addEventListener('click', function () {
      sidebar.classList.toggle('mobile-open');
      overlay && overlay.classList.toggle('active');
    });

    overlay && overlay.addEventListener('click', function () {
      sidebar.classList.remove('mobile-open');
      overlay.classList.remove('active');
    });
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  function init() {
    // Attach click handlers
    document.querySelectorAll('.nav-item[data-tab]').forEach(function (el) {
      el.addEventListener('click', function () {
        navigate(el.getAttribute('data-tab'));
      });
    });

    initCollapseToggle();
    initMobileMenu();

    // Refresh badges whenever DATA is available (poll briefly)
    var attempts = 0;
    var interval = setInterval(function () {
      attempts++;
      if (typeof DATA !== 'undefined') {
        refreshBadges();
        clearInterval(interval);
      } else if (attempts > 40) {
        clearInterval(interval);
      }
    }, 250);
  }

  // Run after DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expose so app.js can call refreshBadges() after data loads
  window.sidebarRefreshBadges = refreshBadges;
  window.sidebarSetActive = setActive;
  window.sidebarNavigate = navigate;

})();
