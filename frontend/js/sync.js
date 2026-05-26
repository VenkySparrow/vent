/**
 * sync.js
 * Handles the "Sync Now" button when USE_BACKEND = true.
 * Starts a backend sync job and polls for completion.
 */

(function () {
  'use strict';

  var _pollTimer  = null;
  var _currentJob = null;

  // ── Wire up the Sync button ────────────────────────────────
  function initSync() {
    if (!CONFIG.USE_BACKEND) return;   // no-op in static mode

    var btn = document.getElementById('btnSyncNow');
    if (!btn) return;

    btn.addEventListener('click', startSync);
  }

  // ── Start a sync job ──────────────────────────────────────
  async function startSync() {
    if (_currentJob && _currentJob.status === 'running') {
      showSyncMsg('A sync is already running…', 'info');
      return;
    }

    setSyncBtnState(true);
    showSyncMsg('Starting sync…', 'info');

    try {
      var res = await apiFetch('/api/sync/run', { method: 'POST' });
      var data = await res.json();

      if (!res.ok) {
        showSyncMsg(data.detail || 'Sync failed to start', 'error');
        setSyncBtnState(false);
        return;
      }

      _currentJob = data;
      showSyncMsg('Sync queued (' + data.accounts + ' accounts)…', 'info');
      _pollTimer = setInterval(function () { pollJob(_currentJob.job_id); }, 2000);

    } catch (e) {
      showSyncMsg('Error: ' + e.message, 'error');
      setSyncBtnState(false);
    }
  }

  // ── Poll job status ────────────────────────────────────────
  async function pollJob(jobId) {
    try {
      var res  = await apiFetch('/api/sync/status/' + jobId);
      var job  = await res.json();
      _currentJob = job;

      var msg = 'Sync ' + job.status;
      if (job.stats) {
        msg += ' — ' + (job.stats.servers_found || 0) + ' servers, '
             + (job.stats.bills_updated || 0) + ' bill months';
      }

      if (job.status === 'running') {
        showSyncMsg(msg + '…', 'info');
        return;
      }

      // Done
      clearInterval(_pollTimer);
      _pollTimer = null;
      setSyncBtnState(false);

      if (job.status === 'success' || job.status === 'partial') {
        showSyncMsg(msg, job.status === 'success' ? 'success' : 'warning');
        // Reload dashboard data
        await fetchData();
        if (typeof renderCurrentTab === 'function') renderCurrentTab();
        if (typeof window.sidebarRefreshBadges === 'function') window.sidebarRefreshBadges();
      } else {
        showSyncMsg('Sync failed: ' + (job.error || 'unknown error'), 'error');
      }

    } catch (e) {
      clearInterval(_pollTimer);
      _pollTimer = null;
      setSyncBtnState(false);
      showSyncMsg('Poll error: ' + e.message, 'error');
    }
  }

  // ── UI helpers ────────────────────────────────────────────
  function setSyncBtnState(busy) {
    var btn = document.getElementById('btnSyncNow');
    if (!btn) return;
    btn.disabled   = busy;
    btn.textContent = busy ? 'Syncing…' : 'Sync Now';
  }

  function showSyncMsg(text, type) {
    var el = document.getElementById('sync-status-msg');
    if (!el) return;
    el.textContent  = text;
    el.className    = 'sync-msg sync-msg--' + (type || 'info');
    el.style.display = 'inline-block';
    if (type === 'success' || type === 'error') {
      setTimeout(function () { el.style.display = 'none'; }, 5000);
    }
  }

  // Boot
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSync);
  } else {
    initSync();
  }
})();
