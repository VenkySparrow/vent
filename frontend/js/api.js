// ── Data Fetching ──

// ── Auth helpers (used when USE_BACKEND = true) ──────────────
var AUTH = {
  getToken:    function() { return localStorage.getItem('iha_access_token'); },
  setToken:    function(t) { localStorage.setItem('iha_access_token', t); },
  setRefresh:  function(t) { localStorage.setItem('iha_refresh_token', t); },
  getRefresh:  function() { return localStorage.getItem('iha_refresh_token'); },
  clear:       function() {
    localStorage.removeItem('iha_access_token');
    localStorage.removeItem('iha_refresh_token');
  },
  headers:     function() {
    var t = AUTH.getToken();
    return t ? { 'Authorization': 'Bearer ' + t, 'Content-Type': 'application/json' }
             : { 'Content-Type': 'application/json' };
  },
};

// Low-level backend fetch with automatic token refresh
async function apiFetch(path, opts) {
  opts = opts || {};
  opts.headers = Object.assign({}, AUTH.headers(), opts.headers || {});
  var res = await fetch(CONFIG.API_BASE_URL + path, opts);

  if (res.status === 401 && AUTH.getRefresh()) {
    // Try to refresh the access token once
    var rRes = await fetch(CONFIG.API_BASE_URL + '/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: AUTH.getRefresh() }),
    });
    if (rRes.ok) {
      var rJson = await rRes.json();
      AUTH.setToken(rJson.access_token);
      opts.headers['Authorization'] = 'Bearer ' + rJson.access_token;
      res = await fetch(CONFIG.API_BASE_URL + path, opts);
    } else {
      AUTH.clear();
      window.location.reload();
      return;
    }
  }
  return res;
}

// ── Main data loader ──────────────────────────────────────────
async function fetchData() {
  try {
    if (typeof window.topBarStart === 'function') window.topBarStart();
    document.getElementById('load-msg').textContent = 'Loading data...';
    var json;

    if (CONFIG.USE_BACKEND) {
      // ── Backend mode ──────────────────────────────────────
      var res = await apiFetch('/api/dashboard/summary');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      json = await res.json();
    } else {
      // ── Static data.json mode (default) ──────────────────
      var res = await fetch(CONFIG.DATA_URL + '?cb=' + Date.now());
      if (!res.ok) throw new Error('HTTP ' + res.status);
      json = await res.json();
    }

    IHA     = (json.iha     || []).map(function(s) { var r = Object.assign({}, s); if (!r.uid) r.uid = makeUID(); return r; });
    INDIA   = (json.india   || []).map(function(s) { var r = Object.assign({}, s); if (!r.uid) r.uid = makeUID(); return r; });
    USA     = (json.usa     || []).map(function(s) { var r = Object.assign({}, s); if (!r.uid) r.uid = makeUID(); return r; });
    WOOFLY  = (json.woofly  || []).map(function(s) { var r = Object.assign({}, s); if (!r.uid) r.uid = makeUID(); return r; });
    DELETED = (json.deleted || []).map(function(s) { var r = Object.assign({}, s); if (!r.uid) r.uid = makeUID(); return r; });
    BILLS          = (json.bills          || []).map(function(b) { return Object.assign({}, b); });
    CREDITS        = (json.credits        || []).map(function(c) { return Object.assign({}, c); });
    BILLING_STATUS = (json.billing_status || []).map(function(b) { return Object.assign({}, b); });

    if (json.synced_at) {
      var el = document.getElementById('synced-at');
      if (el) el.textContent = 'Synced: ' + json.synced_at;
    }
    if (typeof window.topBarDone === 'function') window.topBarDone();
  } catch(e) {
    if (typeof window.topBarDone === 'function') window.topBarDone();
    document.getElementById('load-msg').textContent = '⚠️ Could not load: ' + e.message;
    await new Promise(function(r) { setTimeout(r, 2000); });
  }
}
