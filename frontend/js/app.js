// ── Global State ──
var IS_ADMIN = false;
var IHA = [], INDIA = [], USA = [], WOOFLY = [], ALL = [], DELETED = [], BILLS = [], CREDITS = [], BILLING_STATUS = [];
var activeTab = 'dashboard', activeBillAcct = 'IHA', activeCreditsAcct = 'All', pendingDeleteUID = null;
var typeFilter = { iha: 'all', india: 'all', usa: 'all', woofly: 'all', all: 'all' };

// ── Init ──
async function init() {
  checkAdminSession();
  applyRoleUI();
  await fetchData();
  document.getElementById('loading-screen').style.display = 'none';
  rebuildAll(); refreshAll();
  if (typeof refreshActionAccountMap === 'function') refreshActionAccountMap();
  setupDownload(); setupDeleteModal(); setupBillModal();
  setupAdminLogin();
  if (IS_ADMIN) setAdminUI(true);
  document.getElementById('today-date').textContent =
    new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function rebuildAll() {
  IHA.forEach(function(s, i)    { s.sno = i + 1; });
  INDIA.forEach(function(s, i)  { s.sno = i + 1; });
  USA.forEach(function(s, i)    { s.sno = i + 1; });
  WOOFLY.forEach(function(s, i) { s.sno = i + 1; });
  ALL = IHA.concat(INDIA).concat(USA).concat(WOOFLY);
  ALL.forEach(function(s, i)    { s.gsno = i + 1; });
}

function markChanged() {}

function refreshAll()   { rebuildAll(); refreshHeader(); refreshKPI(); refreshTabs(); renderContent(activeTab); }
function refreshHeader() {
  document.getElementById('server-count-p').innerHTML =
    ALL.length + ' Servers &middot; 4 Accounts &middot; Grand Total: <strong style="color:#fbbf24">' + fmt(sumCost(ALL)) + '</strong>/month';
}
function refreshKPI() {
  var rows = [
    { label: 'IHA Account',    val: IHA.length    + ' servers', cost: fmt(sumCost(IHA)),    c: '#5b21b6', icon: '🟣', extra: IHA.filter(function(s){return s.state==='running';}).length + ' running / ' + IHA.filter(function(s){return s.state==='stopped';}).length + ' stopped' },
    { label: 'India Account',  val: INDIA.length  + ' servers', cost: fmt(sumCost(INDIA)),  c: '#92400e', icon: '🟡', extra: INDIA.filter(function(s){return s.state==='running';}).length + ' running / ' + INDIA.filter(function(s){return s.state==='stopped';}).length + ' stopped' },
    { label: 'USA Account',    val: USA.length    + ' servers', cost: fmt(sumCost(USA)),    c: '#1d4ed8', icon: '🔵', extra: USA.filter(function(s){return s.state==='running';}).length + ' running / ' + USA.filter(function(s){return s.state==='stopped';}).length + ' stopped' },
    { label: 'Woofly Account', val: WOOFLY.length + ' servers', cost: fmt(sumCost(WOOFLY)), c: '#065f46', icon: '🟢', extra: WOOFLY.filter(function(s){return s.state==='running';}).length + ' running / ' + WOOFLY.filter(function(s){return s.state==='stopped';}).length + ' stopped' },
    { label: 'Grand Total',    val: ALL.length    + ' servers', cost: fmt(sumCost(ALL)) + '/mo', c: '#be123c', icon: '💰' },
    { label: 'Monthly Bills',  val: BILLS.length  + ' entries', cost: '4 Accounts',         c: '#0369a1', icon: '🧾' }
  ];
  document.getElementById('kpi-grid').innerHTML = rows.map(function(k) {
    return '<div class="kpi" style="border-left:4px solid ' + k.c + '">' +
           '<div class="icon">' + k.icon + '</div>' +
           '<div class="label">' + k.label + '</div>' +
           '<div class="val" style="color:' + k.c + '">' + k.val + '</div>' +
           '<div class="cost">' + k.cost + '</div>' +
           (k.extra ? '<div style="font-size:10px;color:#94a3b8;margin-top:2px;">' + k.extra + '</div>' : '') +
           '</div>';
  }).join('');
}
function refreshTabs() {
  var defs = [
    { id: 'dashboard', label: '📊 Dashboard',                                c: '#7c3aed' },
    { id: 'iha',       label: '🟣 IHA ('    + IHA.length    + ')',          c: '#5b21b6' },
    { id: 'india',     label: '🟡 India ('  + INDIA.length  + ')',          c: '#92400e' },
    { id: 'usa',       label: '🔵 USA ('    + USA.length    + ')',          c: '#1d4ed8' },
    { id: 'woofly',    label: '🟢 Woofly (' + WOOFLY.length + ')',          c: '#065f46' },
    { id: 'all',       label: '🌐 All ('    + ALL.length    + ')',          c: '#0f172a' },
    { id: 'deleted',   label: '🗑️ Bin ('   + DELETED.length + ')',         c: '#dc2626' },
    { id: 'monthly',   label: '🧾 Monthly Bills (' + BILLS.length + ')',    c: '#0369a1' },
    { id: 'costopt',   label: '💡 Cost Optimization',                        c: '#d97706' }
  ];
  document.getElementById('tabs').innerHTML = defs.map(function(t) {
    var a = t.id === activeTab;
    return '<button class="tab-btn' + (a ? ' active' : '') + '" style="' +
           (a ? 'border-bottom-color:' + t.c + ';color:' + t.c + ';' : '') +
           '" data-tab="' + t.id + '">' + t.label + '</button>';
  }).join('');
  document.querySelectorAll('.tab-btn').forEach(function(b) {
    b.addEventListener('click', function() { activeTab = b.dataset.tab; refreshTabs(); renderContent(activeTab); });
  });
}

// ── Tab Rendering ──
function setTypeFilter(tabId, type) { typeFilter[tabId] = type; renderContent(tabId); }

// Quick filter chips → maps status filters to the sub-tab system
window.applyQuickFilter = function (filter) {
  var tab = activeTab;
  if (!tab || ['dashboard','monthly','costopt','monitoring','schedules','deleted'].indexOf(tab) !== -1) return;
  var stateMap = { running: 'running', stopped: 'stopped', warning: 'stopped' };
  if (filter === 'all') {
    setTypeFilter(tab, 'all');
  } else if (stateMap[filter]) {
    setTypeFilter(tab, stateMap[filter]);
  }
};

function renderContent(id) {
  var el = document.getElementById('tab-content');
  // Update quick filter strip visibility
  if (typeof window.updateQuickFilterStrip === 'function') window.updateQuickFilterStrip(id);
  if (id === 'dashboard')  { el.innerHTML = renderDashboard(); return; }
  if (id === 'deleted')    { el.innerHTML = renderDeletedTab(); attachBinListeners(); return; }
  if (id === 'monthly')    { el.innerHTML = renderMonthlyBills(); setupMonthlyBillsTab(); return; }
  if (id === 'costopt')    { if (typeof renderCostOptTab === 'function') { renderCostOptTab(el); return; } el.innerHTML = renderCostOptimization(); return; }
  if (id === 'monitoring') { if (typeof renderMonitoringTab === 'function') renderMonitoringTab(el); return; }
  if (id === 'schedules')  { if (typeof renderSchedulesTab  === 'function') renderSchedulesTab(el);  return; }

  var cfgMap = {
    iha:    { data: IHA,    color: '#5b21b6' },
    india:  { data: INDIA,  color: '#92400e' },
    usa:    { data: USA,    color: '#1d4ed8' },
    woofly: { data: WOOFLY, color: '#065f46' },
    all:    { data: ALL,    color: '#0f172a' }
  };
  var cfg = cfgMap[id], isAll = (id === 'all');
  var subTabs = '';
  if (!isAll) {
    var ec2c     = cfg.data.filter(function(s) { return s.type === 'EC2'; }).length;
    var lsc      = cfg.data.filter(function(s) { return s.type === 'Lightsail'; }).length;
    var runningc = cfg.data.filter(function(s) { return s.state === 'running'; }).length;
    var stoppedc = cfg.data.filter(function(s) { return s.state === 'stopped'; }).length;
    var tf = typeFilter[id];
    var bs = function(t) {
      var a = (tf === t);
      return 'padding:6px 16px;border-radius:20px;border:2px solid ' + (a ? cfg.color : '#e2e8f0') +
             ';background:' + (a ? cfg.color : '#fff') + ';color:' + (a ? '#fff' : '#64748b') +
             ';font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;';
    };
    var bsState = function(t, color) {
      var a = (tf === t);
      return 'padding:6px 16px;border-radius:20px;border:2px solid ' + (a ? color : '#e2e8f0') +
             ';background:' + (a ? color : '#fff') + ';color:' + (a ? '#fff' : '#64748b') +
             ';font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;';
    };
    subTabs = '<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center;">' +
      '<button style="' + bs('all')       + '" onclick="setTypeFilter(\'' + id + '\',\'all\')">All (' + cfg.data.length + ')</button>' +
      '<button style="' + bs('EC2')       + '" onclick="setTypeFilter(\'' + id + '\',\'EC2\')">EC2 (' + ec2c + ')</button>' +
      '<button style="' + bs('Lightsail') + '" onclick="setTypeFilter(\'' + id + '\',\'Lightsail\')">Lightsail (' + lsc + ')</button>' +
      '<span style="width:1px;height:20px;background:#e2e8f0;display:inline-block;margin:0 4px;"></span>' +
      '<button style="' + bsState('running', '#16a34a') + '" onclick="setTypeFilter(\'' + id + '\',\'running\')">● Running (' + runningc + ')</button>' +
      '<button style="' + bsState('stopped', '#dc2626') + '" onclick="setTypeFilter(\'' + id + '\',\'stopped\')">● Stopped (' + stoppedc + ')</button>' +
      '</div>';
  }
  var filtered = cfg.data.filter(function(s) {
    var tf = typeFilter[id];
    if (tf === 'all') return true;
    if (tf === 'running' || tf === 'stopped') return s.state === tf;
    return s.type === tf;
  });
  var dispData  = filtered.map(function(s, i) { return Object.assign({}, s, { dsno: i + 1 }); });
  // Show EBS column only when data contains EC2 servers (not pure Lightsail view)
  var showEbs = dispData.some(function(s) { return s.type !== 'Lightsail'; });

  el.innerHTML = subTabs +
    '<div class="search-bar"><input type="text" id="search-' + id + '" placeholder="🔍 Search any column..."' +
    ' autocomplete="new-password" readonly onfocus="this.removeAttribute(\'readonly\')">' +
    '<span id="count-' + id + '" style="font-size:12px;color:#64748b;">' + dispData.length + ' servers</span>' +
    '<span id="total-' + id + '" style="margin-left:auto;font-weight:700;font-size:13px;color:' + cfg.color + ';">Total: ' + fmt(sumCost(dispData)) + '</span></div>' +
    '<div class="table-wrap"><table><thead><tr style="background:' + cfg.color + '">' + buildHeaders(isAll, showEbs) + '</tr></thead>' +
    '<tbody id="tbody-' + id + '">' + buildRows(dispData, isAll, showEbs) + '</tbody></table></div>';

  // Clear any browser-autofilled value immediately after render
  var searchEl = document.getElementById('search-' + id);
  searchEl.value = '';

  searchEl.addEventListener('input', function(e) {
    var q  = e.target.value.toLowerCase();
    var f  = q ? dispData.filter(function(r) { return Object.values(r).some(function(v) { return String(v).toLowerCase().includes(q); }); }) : dispData;
    var rn = f.map(function(s, i) { return Object.assign({}, s, { dsno: i + 1 }); });
    document.getElementById('tbody-' + id).innerHTML = buildRows(rn, isAll, showEbs);
    document.getElementById('count-' + id).textContent = rn.length + ' of ' + dispData.length + ' servers';
    document.getElementById('total-' + id).textContent = 'Total: ' + fmt(sumCost(rn));
    attachEditListeners(); attachDeleteListeners();
    if (typeof attachActionListeners === 'function') attachActionListeners();
  });
  attachEditListeners(); attachDeleteListeners();
  if (typeof attachActionListeners === 'function') attachActionListeners();
}

function buildHeaders(sa, showEbs, tabId) {
  var specHeader = showEbs ? 'Spec + EBS' : 'Spec';
  var cbHead = '<th style="width:32px;"><input type="checkbox" class="sel-all-cb" title="Select all" style="width:14px;height:14px;cursor:pointer;"></th>';
  var c = sa
    ? ['#', 'Account', 'Name', 'Instance ID', 'IP Address', specHeader, 'OS', 'Type', 'Service', 'Region', 'Key Pair', 'Project', 'Domain', 'Cost', 'State', '', '', 'Actions']
    : ['#', 'Name', 'Instance ID', 'IP Address', specHeader, 'OS', 'Type', 'Service', 'Region', 'Key Pair', 'Project', 'Domain', 'Cost', 'State', '', '', 'Actions'];
  return cbHead + c.map(function(h) { return '<th>' + h + '</th>'; }).join('');
}

function buildRows(data, sa, showEbs) {
  return data.map(function(r) {
    var ac  = sa ? '<td>' + acctChip(r.account) + '</td>' : '';
    var dn  = r.dsno !== undefined ? r.dsno : r.sno;
    var specEbs = (r.type === 'Lightsail' || !r.ebs) ? (r.spec || '—') : (r.spec + ' + ' + r.ebs);
    var isEC2 = r.type !== 'Lightsail';
    var isRunning = r.state === 'running';
    var isStopped = r.state === 'stopped';
    var isPending = r.state === 'pending' || r.state === 'stopping';
    var stateDotColor = isRunning ? '#16a34a' : (isStopped ? '#94a3b8' : '#f59e0b');
    var stateDotClass = isPending ? ' pulsing-dot' : '';

    // Checkbox td
    var cbTd = '<td style="width:32px;text-align:center;">' +
      '<input type="checkbox" class="srv-cb"' +
        ' data-uid="'     + r.uid              + '"' +
        ' data-iid="'     + (r.instance_id||'')+ '"' +
        ' data-account="' + (r.account||'')    + '"' +
        ' data-region="'  + (r.region||'')     + '"' +
        ' data-state="'   + (r.state||'')      + '"' +
        ' data-ip="'      + (r.ip||'')         + '"' +
        ' data-name="'    + (r.name||'').replace(/"/g,'&quot;') + '"' +
        ' data-type="'    + (r.type||'')       + '">' +
      '</td>';

    // Single "···" actions menu button
    var actionsTd = '<td style="text-align:center;">' +
      '<button class="act-btn more-btn" data-uid="' + r.uid + '" title="Actions" ' +
      'style="padding:3px 10px;font-size:16px;font-weight:700;letter-spacing:1px;line-height:1;">···</button>' +
      '</td>';

    var editCols = IS_ADMIN
      ? '<td><button class="btn btn-gray edit-btn" style="padding:3px 8px;font-size:11px;" data-uid="' + r.uid + '">✏️</button></td>' +
        '<td></td>'
      : '<td></td><td></td>';
    var saveCols = IS_ADMIN
      ? '<td><button class="btn btn-green save-edit-btn" style="padding:3px 8px;font-size:11px;" data-uid="' + r.uid + '" data-acct="' + r.account + '">✅</button></td>' +
        '<td><button class="btn btn-gray cancel-btn" style="padding:3px 8px;font-size:11px;" data-uid="' + r.uid + '">✖</button></td>'
      : '<td></td><td></td>';

    return '<tr id="view-' + r.uid + '">' + cbTd + '<td style="color:#94a3b8;font-size:11px">' + dn + '</td>' + ac +
      '<td style="font-weight:600;color:#1e293b;">' + r.name + '</td>' +
      '<td style="font-family:monospace;color:#94a3b8;font-size:11px">' + (r.instance_id || '—') + '</td>' +
      '<td style="font-family:monospace;color:#475569;font-size:11px">' + (r.ip || '—') + '</td>' +
      '<td style="color:#475569;font-size:12px">' + specEbs + '</td>' +
      '<td>' + osChip(r.os) + '</td>' +
      '<td>' + typeChip(r.type) + '</td>' +
      '<td>' + serviceChip(r.service) + '</td>' +
      '<td style="color:#475569">' + (r.region || '—') + '</td>' +
      '<td style="color:#64748b;font-size:11px">' + (r.key_pair || '—') + '</td>' +
      '<td style="color:#475569">' + (r.project || '—') + '</td>' +
      '<td style="color:#64748b;font-size:11px">' + (r.domain || '—') + '</td>' +
      '<td style="font-weight:700;color:#0369a1">' + fmt(r.cost) + '</td>' +
      '<td><span style="display:inline-flex;align-items:center;gap:5px;">' +
        '<span class="' + stateDotClass + '" style="width:8px;height:8px;border-radius:50%;background:' + stateDotColor + ';display:inline-block;"></span>' +
        stateChip(r.state) + '</span></td>' +
      editCols + actionsTd + '</tr>' +
      '<tr id="edit-' + r.uid + '" style="display:none;" class="edit-row"><td></td><td style="color:#94a3b8;font-size:11px">' + r.sno + '</td>' + ac +
      '<td><input class="edit-input" id="en-'   + r.uid + '" value="' + r.name + '"></td>' +
      '<td style="color:#94a3b8;font-size:11px">' + (r.instance_id || '') + '</td>' +
      '<td><input class="edit-input" id="ei-'   + r.uid + '" value="' + (r.ip || '') + '"></td>' +
      '<td><input class="edit-input" id="es-'   + r.uid + '" value="' + (r.spec || '') + '"></td>' +
      '<td><input class="edit-input" id="eo-'   + r.uid + '" value="' + (r.os || '') + '"></td>' +
      '<td><input class="edit-input" id="et-'   + r.uid + '" value="' + (r.type || '') + '" style="width:70px"></td>' +
      '<td style="color:#64748b;font-size:11px">' + (r.service || '—') + '</td>' +
      '<td><input class="edit-input" id="er-'   + r.uid + '" value="' + (r.region || '') + '"></td>' +
      '<td><input class="edit-input" id="ekp-'  + r.uid + '" value="' + (r.key_pair || '') + '"></td>' +
      '<td><input class="edit-input" id="eproj-'+ r.uid + '" value="' + (r.project || '') + '"></td>' +
      '<td><input class="edit-input" id="ed-'   + r.uid + '" value="' + (r.domain || '') + '"></td>' +
      '<td><input class="edit-input" id="ep-'   + r.uid + '" value="' + r.cost + '" type="number" style="width:70px"></td>' +
      '<td><select class="edit-input" id="est-' + r.uid + '" style="width:90px">' +
        ['running','stopped','pending','stopping','terminated'].map(function(v) {
          return '<option value="' + v + '"' + (r.state === v ? ' selected' : '') + '>' + v + '</option>';
        }).join('') + '</select></td>' +
      saveCols + '<td></td></tr>';
  }).join('');
}

// ── Edit / Delete Listeners ──
function attachEditListeners() {
  document.querySelectorAll('.edit-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      document.getElementById('view-' + b.dataset.uid).style.display = 'none';
      document.getElementById('edit-' + b.dataset.uid).style.display = '';
    });
  });
  document.querySelectorAll('.cancel-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      document.getElementById('edit-' + b.dataset.uid).style.display = 'none';
      document.getElementById('view-' + b.dataset.uid).style.display = '';
    });
  });
  document.querySelectorAll('.save-edit-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      var uid = b.dataset.uid, acct = b.dataset.acct;
      function upd(o) {
        o.name     = document.getElementById('en-'   + uid).value;
        o.ip       = document.getElementById('ei-'   + uid).value;
        o.spec     = document.getElementById('es-'   + uid).value;
        o.os       = document.getElementById('eo-'   + uid).value;
        o.type     = document.getElementById('et-'   + uid).value;
        o.region   = document.getElementById('er-'   + uid).value;
        o.key_pair = document.getElementById('ekp-'  + uid).value;
        o.project  = document.getElementById('eproj-'+ uid).value;
        o.domain   = document.getElementById('ed-'   + uid).value;
        o.cost     = parseFloat(document.getElementById('ep-' + uid).value) || 0;
        o.state    = document.getElementById('est-'  + uid).value;
      }
      var map = { IHA: IHA, India: INDIA, USA: USA, Woofly: WOOFLY };
      var idx = map[acct].findIndex(function(s) { return s.uid === uid; }); if (idx >= 0) upd(map[acct][idx]);
      var ai  = ALL.findIndex(function(s) { return s.uid === uid; });       if (ai  >= 0) upd(ALL[ai]);
      markChanged(); refreshAll();
    });
  });
}

function attachDeleteListeners() {
  document.querySelectorAll('.delete-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      pendingDeleteUID = b.dataset.uid;
      document.getElementById('deleteModalMsg').textContent = 'Move "' + b.dataset.name + '" to Deleted Bin?';
      document.getElementById('deleteModal').style.display = 'flex';
    });
  });
}

function setupDeleteModal() {
  document.getElementById('modalCancel').addEventListener('click', function() {
    document.getElementById('deleteModal').style.display = 'none'; pendingDeleteUID = null;
  });
  document.getElementById('modalConfirm').addEventListener('click', function() {
    if (!pendingDeleteUID) return;
    var uid = pendingDeleteUID;
    var ai  = ALL.findIndex(function(s) { return s.uid === uid; }); if (ai < 0) return;
    var srv = Object.assign({}, ALL[ai]);
    srv.deletedOn = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    DELETED.push(srv);
    var map = { IHA: IHA, India: INDIA, USA: USA, Woofly: WOOFLY };
    var arr = map[srv.account];
    var idx = arr.findIndex(function(s) { return s.uid === uid; }); if (idx >= 0) arr.splice(idx, 1);
    document.getElementById('deleteModal').style.display = 'none'; pendingDeleteUID = null;
    markChanged(); refreshAll();
  });
}

// ── Deleted Bin ──
function renderDeletedTab() {
  if (!DELETED.length) return '<div style="text-align:center;padding:40px;color:#94a3b8;"><div style="font-size:40px;">🗑️</div><div style="font-size:14px;font-weight:600;margin-top:12px;">Deleted Bin is empty</div></div>';
  var clearBtn = IS_ADMIN ? '<button class="btn btn-red" id="clearAllDeleted" style="font-size:12px;padding:6px 14px;">🗑️ Clear All (' + DELETED.length + ')</button>' : '';
  return '<div style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
    '<span style="font-size:12px;color:#dc2626;font-weight:600;">🗑️ ' + DELETED.length + ' server(s) in Bin</span>' + clearBtn + '</div>' +
    '<div class="table-wrap"><table><thead><tr style="background:#dc2626">' +
    '<th>#</th><th>Account</th><th>Name</th><th>IP</th><th>OS</th><th>Region</th><th>Cost</th><th>Deleted On</th>' +
    (IS_ADMIN ? '<th>Restore</th><th>Delete</th>' : '') +
    '</tr></thead><tbody>' +
    DELETED.map(function(r, i) {
      var restoreBtn = IS_ADMIN ? '<td><button class="btn btn-yellow restore-btn" style="padding:3px 8px;font-size:11px;white-space:nowrap;" data-uid="' + r.uid + '">♻️ Restore</button></td>' : '';
      var permBtn    = IS_ADMIN ? '<td><button class="btn btn-red perm-del-btn" style="padding:3px 8px;font-size:11px;white-space:nowrap;" data-uid="' + r.uid + '">❌ Delete</button></td>' : '';
      return '<tr style="background:' + (i % 2 === 0 ? '#fff1f2' : '#fff5f5') + '">' +
        '<td style="font-size:11px;color:#94a3b8">' + (i + 1) + '</td>' +
        '<td>' + acctChip(r.account) + '</td>' +
        '<td style="text-decoration:line-through;font-weight:600;color:#9f1239;">' + r.name + '</td>' +
        '<td style="font-family:monospace;font-size:11px;color:#64748b;">' + r.ip + '</td>' +
        '<td>' + osChip(r.os) + '</td>' +
        '<td style="color:#475569;">' + r.region + '</td>' +
        '<td style="font-weight:700;color:#dc2626;">' + fmt(r.cost) + '</td>' +
        '<td style="font-size:11px;color:#64748b;">' + r.deletedOn + '</td>' +
        restoreBtn + permBtn + '</tr>';
    }).join('') + '</tbody></table></div>';
}

function attachBinListeners() {
  document.querySelectorAll('.restore-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      var uid = b.dataset.uid;
      var idx = DELETED.findIndex(function(s) { return s.uid === uid; }); if (idx < 0) return;
      var srv = Object.assign({}, DELETED[idx]); delete srv.deletedOn;
      var map = { IHA: IHA, India: INDIA, USA: USA, Woofly: WOOFLY };
      var acct = srv.account; if (!map[acct]) acct = 'IHA';
      map[acct].push(srv); DELETED.splice(idx, 1);
      markChanged(); refreshAll();
      alert('✅ "' + srv.name + '" restored to ' + acct + '!');
    });
  });
  document.querySelectorAll('.perm-del-btn').forEach(function(b) {
    b.addEventListener('click', function() {
      var uid = b.dataset.uid;
      var idx = DELETED.findIndex(function(s) { return s.uid === uid; }); if (idx < 0) return;
      var name = DELETED[idx].name;
      if (!confirm('⚠️ Permanently delete "' + name + '"?\nThis CANNOT be undone!')) return;
      DELETED.splice(idx, 1); markChanged(); refreshAll();
    });
  });
  var clearAll = document.getElementById('clearAllDeleted');
  if (clearAll) {
    clearAll.addEventListener('click', function() {
      if (!confirm('⚠️ Permanently delete ALL ' + DELETED.length + ' servers?\nCannot be undone!')) return;
      DELETED = []; markChanged(); refreshAll();
    });
  }
}

// ── Monthly Bills ──
function renderMonthlyBills() {
  var allBtn = '<button class="acct-tab' + (activeBillAcct === 'All' ? ' active' : '') + '" style="' +
    (activeBillAcct === 'All' ? 'background:#0f172a;border-color:#0f172a;color:#fff' : '') +
    '" onclick="switchBillAcct(\'All\')">🌐 All (' + BILLS.length + ')</button>';
  var acctBtns = allBtn + CONFIG.ACCOUNTS.map(function(a) {
    var n = BILLS.filter(function(b) { return b.account === a; }).length;
    return '<button class="acct-tab' + (activeBillAcct === a ? ' active' : '') + '" style="' +
           (activeBillAcct === a ? 'background:' + CONFIG.ACCT_CFG[a].color + ';border-color:' + CONFIG.ACCT_CFG[a].color + ';color:#fff' : '') +
           '" onclick="switchBillAcct(\'' + a + '\')">' + CONFIG.ACCT_CFG[a].emoji + ' ' + a + ' (' + n + ')</button>';
  }).join('');

  var filtered = (activeBillAcct === 'All' ? BILLS.slice() : BILLS.filter(function(b) { return b.account === activeBillAcct; }))
    .sort(function(a, b) { return b.year - a.year || CONFIG.MONTHS.indexOf(b.month) - CONFIG.MONTHS.indexOf(a.month); });

  var cfg    = activeBillAcct === 'All' ? { color: '#0f172a' } : CONFIG.ACCT_CFG[activeBillAcct];
  var addBtn = IS_ADMIN && activeBillAcct !== 'All'
    ? '<button class="btn btn-indigo" id="btnAddBill" style="padding:8px 16px;">➕ Add ' + activeBillAcct + ' Bill</button>' : '';

  // All-accounts summary bar when viewing All
  var summaryBar = '';
  if (activeBillAcct === 'All' && filtered.length) {
    var grandTotal = filtered.reduce(function(s, b) { return s + b.total; }, 0);
    summaryBar = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding:12px;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">' +
      CONFIG.ACCOUNTS.map(function(a) {
        var acctBills = filtered.filter(function(b) { return b.account === a; });
        if (!acctBills.length) return '';
        var latest = acctBills[0];
        var cfg2 = CONFIG.ACCT_CFG[a];
        return '<div style="flex:1;min-width:120px;text-align:center;padding:8px;background:#fff;border-radius:8px;border-left:3px solid ' + cfg2.color + ';">' +
          '<div style="font-size:11px;color:#64748b;font-weight:600;">' + cfg2.emoji + ' ' + a + '</div>' +
          '<div style="font-size:14px;font-weight:800;color:' + cfg2.color + ';">' + fmt(latest.total) + '</div>' +
          '<div style="font-size:10px;color:#94a3b8;">' + latest.month + ' ' + latest.year + '</div></div>';
      }).join('') +
      '<div style="flex:1;min-width:120px;text-align:center;padding:8px;background:#1e293b;border-radius:8px;">' +
      '<div style="font-size:11px;color:#94a3b8;font-weight:600;">Grand Total</div>' +
      '<div style="font-size:14px;font-weight:800;color:#fbbf24;">' + fmt(grandTotal) + '</div>' +
      '<div style="font-size:10px;color:#64748b;">' + filtered.length + ' bills</div></div></div>';
  }

  return '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:10px;">' +
         '<div class="acct-tabs">' + acctBtns + '</div>' + addBtn + '</div>' + summaryBar +
    (filtered.length === 0
      ? '<div style="text-align:center;padding:40px;color:#94a3b8;border:2px dashed #e2e8f0;border-radius:10px;"><div style="font-size:40px;">🧾</div><div style="font-size:14px;font-weight:600;margin-top:12px;color:' + cfg.color + ';">No bills yet</div></div>'
      : '<div>' + filtered.map(renderBillCard).join('') + '</div>');
}

function switchBillAcct(a) { activeBillAcct = a; renderContent('monthly'); }

// Returns billing_status entry for a given account (or null)
function getAccountCreditsStatus(account) {
  return BILLING_STATUS.find(function(b) { return b.account === account; }) || null;
}

function renderBillCard(bill) {
  var cfg = CONFIG.ACCT_CFG[bill.account] || { color: '#0369a1' };
  function cc(v) { return v > 0 ? '#dc2626' : v < 0 ? '#16a34a' : '#64748b'; }
  function cb(v) { return v > 0 ? '#fff1f2' : v < 0 ? '#f0fdf4' : '#f8fafc'; }
  function ct(v) { return v > 0 ? '+' + v.toFixed(2) : v < 0 ? '' + v.toFixed(2) : '0.00'; }
  var editBtns = IS_ADMIN
    ? '<button class="btn btn-teal" onclick="event.stopPropagation();editBill(\'' + bill.key + '\')" style="padding:4px 10px;font-size:11px;">✏️</button>' +
      '<button class="btn btn-red"  onclick="event.stopPropagation();deleteBill(\'' + bill.key + '\')" style="padding:4px 10px;font-size:11px;">🗑️</button>' : '';

  // Credits remaining for THIS specific bill month
  // Formula: total credits for the month − total bill for the month
  var matchCredit = CREDITS.find(function(c) {
    return c.account === bill.account && c.month === bill.month && c.year === bill.year;
  });
  var creditsForMonth = matchCredit
    ? (parseFloat(matchCredit.savings) || Math.abs(parseFloat(matchCredit.total) || 0))
    : null;
  // Negative = credit surplus (credits cover more than bill) = good
  // Positive = shortfall (bill exceeds credits) = owe money
  var creditsRemaining = creditsForMonth !== null
    ? Math.round((bill.total - creditsForMonth) * 100) / 100
    : null;

  var crColor = creditsRemaining === null ? '#64748b'
              : creditsRemaining <= 0     ? '#15803d'   // surplus = green
              : '#dc2626';                               // shortfall = red

  var creditsMiddle = creditsForMonth !== null
    ? '<div style="flex:1;text-align:center;padding:0 12px;">' +
        '<div style="font-size:10px;color:#64748b;font-weight:700;letter-spacing:0.5px;">🎁 CREDITS REMAINING</div>' +
        '<div style="font-size:17px;font-weight:800;color:' + crColor + ';margin-top:2px;">' +
          (creditsRemaining > 0 ? '+$' + creditsRemaining.toFixed(2) :
           creditsRemaining < 0 ? '-$' + Math.abs(creditsRemaining).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) :
           '$0.00') +
        '</div>' +
        '<div style="font-size:9px;color:#94a3b8;margin-top:1px;">$' +
          creditsForMonth.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) +
          ' credits &minus; $' +
          bill.total.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) +
          ' bill</div>' +
      '</div>'
    : '<div style="flex:1;text-align:center;padding:0 12px;">' +
        '<div style="font-size:10px;color:#cbd5e1;font-weight:700;letter-spacing:0.5px;">🎁 CREDITS REMAINING</div>' +
        '<div style="font-size:14px;color:#cbd5e1;margin-top:2px;">—</div>' +
      '</div>';

  return '<div class="bill-month-card"><div class="bill-month-header" onclick="toggleBillCard(\'' + bill.key + '\')">' +
    '<div style="min-width:0;"><div class="bill-month-title">🧾 ' + bill.account + ' — ' + bill.month + ' ' + bill.year + '</div>' +
    '<div style="font-size:11px;color:#94a3b8;margin-top:2px;">' + bill.services.length + ' services</div></div>' +
    creditsMiddle +
    '<div style="display:flex;align-items:center;gap:10px;flex-shrink:0;"><div class="bill-month-total" style="color:' + cfg.color + '">' + fmt(bill.total) + '</div>' +
    editBtns + '<span id="arrow-' + bill.key + '" style="font-size:16px;color:#64748b;">▼</span></div></div>' +
    '<div class="bill-month-body" id="body-' + bill.key + '">' +
    '<div class="table-wrap"><table style="font-size:12px;"><thead><tr style="background:' + cfg.color + '"><th>#</th><th>Service Name</th><th style="text-align:right">Cost (USD)</th><th style="text-align:right">vs Last Month</th></tr></thead><tbody>' +
    bill.services.map(function(s, i) {
      return '<tr style="background:' + (i % 2 === 0 ? '#fff' : '#f8fafc') + '">' +
        '<td style="color:#94a3b8;text-align:center;font-size:11px">' + (i + 1) + '</td>' +
        '<td style="font-weight:600;color:#1e293b;">' + s.name + '</td>' +
        '<td style="font-weight:700;color:' + cfg.color + ';text-align:right;">' + fmt(s.cost) + '</td>' +
        '<td style="text-align:right;"><span style="padding:2px 8px;border-radius:4px;font-weight:700;font-size:11px;background:' + cb(s.compare) + ';color:' + cc(s.compare) + ';">' + ct(s.compare) + '</span></td></tr>';
    }).join('') +
    '<tr style="background:#1e293b;"><td colspan="2" style="padding:9px 10px;color:#fff;font-weight:800;">💰 Total (Actual Bill)</td>' +
    '<td style="padding:9px 10px;color:#fbbf24;font-weight:800;font-size:14px;text-align:right;">' + fmt(bill.total) + '</td>' +
    '<td style="padding:9px 10px;text-align:right;"><span style="padding:3px 10px;border-radius:4px;font-weight:800;font-size:12px;background:' + cb(bill.totalCompare) + ';color:' + cc(bill.totalCompare) + ';">' + ct(bill.totalCompare) + '</span></td></tr>' +
    '</tbody></table></div></div></div>';
}

function toggleBillCard(key) {
  var b = document.getElementById('body-' + key), a = document.getElementById('arrow-' + key);
  var o = b.classList.contains('open'); b.classList.toggle('open', !o); a.textContent = o ? '▼' : '▲';
}
function deleteBill(key) {
  if (!confirm('Delete this bill?')) return;
  BILLS = BILLS.filter(function(b) { return b.key !== key; }); markChanged(); refreshAll();
}
function editBill(key) {
  var b = BILLS.find(function(b) { return b.key === key; }); if (b) openBillModal(b);
}

// ── Credits ──
function renderCredits() {
  var safeSavings = function(c) { return parseFloat(c.savings) || Math.abs(parseFloat(c.total) || 0); };

  // ── Grand totals ──
  var grandApplied = CREDITS.reduce(function(s, c) { return s + safeSavings(c); }, 0);

  // Per-account data
  var acctCards = CONFIG.ACCOUNTS.map(function(a) {
    var cfg = CONFIG.ACCT_CFG[a];
    var acctCrs = CREDITS.filter(function(c) { return c.account === a; });
    var totalApplied = acctCrs.reduce(function(s, c) { return s + safeSavings(c); }, 0);

    // From BILLING_STATUS
    var bs            = BILLING_STATUS.find(function(b) { return b.account === a; }) || null;
    var totalCredits  = bs && bs.credits_remaining_balance != null ? parseFloat(bs.credits_remaining_balance) : null;
    var spentThisMonth = bs && bs.credits_applied_to_date != null ? Math.abs(parseFloat(bs.credits_applied_to_date) || 0) : null;
    // Remaining this month = total available credits − spent this month
    var remainThisMonth = (totalCredits !== null && spentThisMonth !== null)
      ? Math.round((totalCredits - spentThisMonth) * 100) / 100
      : null;

    var headerBg = cfg ? cfg.color : '#15803d';
    var emoji    = cfg ? cfg.emoji : '🎁';

    // ── Remaining this month (big number) ──
    var remainColor = remainThisMonth !== null ? (remainThisMonth >= 0 ? '#15803d' : '#dc2626') : '#aab7c4';
    var remainBig = remainThisMonth !== null
      ? '<div style="font-size:30px;font-weight:800;color:' + remainColor + ';margin:4px 0 8px;letter-spacing:-0.5px;">' +
          (remainThisMonth >= 0 ? '$' : '-$') +
          Math.abs(remainThisMonth).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) +
        '</div>'
      : '<div style="font-size:22px;font-weight:700;color:#aab7c4;margin:4px 0 8px;">—</div>';

    // ── Formula breakdown ──
    var formulaHtml = (totalCredits !== null && spentThisMonth !== null)
      ? '<div style="background:#f8fafc;border-radius:8px;padding:10px 12px;margin-top:4px;">' +
          '<div style="font-size:10px;color:#687078;font-weight:600;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px;">This month breakdown</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;">' +
            '<span style="font-size:12px;color:#414d5c;">Total credits</span>' +
            '<span style="font-size:12px;font-weight:700;color:#414d5c;">$' +
              totalCredits.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) + '</span>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;">' +
            '<span style="font-size:12px;color:#414d5c;">Credits spent</span>' +
            '<span style="font-size:12px;font-weight:700;color:#dc2626;">-$' +
              spentThisMonth.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) + '</span>' +
          '</div>' +
          '<div style="border-top:1px solid #d5dbdb;margin-top:4px;padding-top:6px;display:flex;justify-content:space-between;">' +
            '<span style="font-size:12px;font-weight:700;color:' + remainColor + ';">Credits remaining</span>' +
            '<span style="font-size:13px;font-weight:800;color:' + remainColor + ';">' +
              (remainThisMonth >= 0 ? '$' : '-$') +
              Math.abs(remainThisMonth).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) +
            '</span>' +
          '</div>' +
        '</div>'
      : '<div style="font-size:10px;color:#aab7c4;margin-top:4px;">Run finops_billing.py to load data</div>';

    return '<div style="background:#fff;border-radius:10px;border:1px solid #d5dbdb;overflow:hidden;flex:1;min-width:230px;">' +
      '<div style="background:' + headerBg + ';padding:12px 16px;display:flex;align-items:center;gap:8px;">' +
        '<span style="font-size:18px;">' + emoji + '</span>' +
        '<span style="font-size:14px;font-weight:700;color:#fff;">' + a + '</span>' +
      '</div>' +
      '<div style="padding:16px;">' +
        '<div style="font-size:11px;color:#687078;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Credits Remaining This Month</div>' +
        remainBig +
        formulaHtml +
      '</div>' +
    '</div>';
  }).join('');

  // ── Grand total bar ──
  var grandBar = '<div style="background:#1b2a32;border-radius:10px;padding:16px 20px;margin-bottom:18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">' +
    '<div>' +
      '<div style="font-size:11px;color:#7d8998;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">AWS Credits</div>' +
      '<div style="font-size:13px;color:#d5dbdb;margin-top:2px;">All accounts — total applied lifetime</div>' +
    '</div>' +
    '<div style="text-align:right;">' +
      '<div style="font-size:11px;color:#7d8998;">Total Credits Applied</div>' +
      '<div style="font-size:26px;font-weight:800;color:#29d348;">-$' +
        grandApplied.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) +
      '</div>' +
    '</div>' +
  '</div>';

  if (!CREDITS.length) {
    return grandBar + '<div style="text-align:center;padding:40px;color:#94a3b8;border:2px dashed #e2e8f0;border-radius:10px;">' +
      '<div style="font-size:40px;">🎁</div>' +
      '<div style="font-size:14px;font-weight:600;margin-top:12px;color:#15803d;">No credits data — run finops_billing.py</div></div>';
  }

  return grandBar +
    '<div style="display:flex;gap:16px;flex-wrap:wrap;">' + acctCards + '</div>';
}

// ── Cost Optimization ──
function renderCostOptimization() {
  var serverMap = { IHA: IHA, India: INDIA, USA: USA, Woofly: WOOFLY };

  // Per-account: estimated vs actual latest bill
  var acctData = CONFIG.ACCOUNTS.map(function(a) {
    var servers   = serverMap[a] || [];
    var estimated = sumCost(servers);
    var sorted    = BILLS.filter(function(b) { return b.account === a; })
                         .sort(function(x, y) { return y.year - x.year || CONFIG.MONTHS.indexOf(y.month) - CONFIG.MONTHS.indexOf(x.month); });
    var latest    = sorted[0] || null;
    var actual    = latest ? latest.total : null;
    var variance  = actual !== null ? actual - estimated : null;
    return { account: a, estimated: estimated, actual: actual, variance: variance, latest: latest, cfg: CONFIG.ACCT_CFG[a], count: servers.length };
  });

  // All cost spikes (compare > 0) across all bills
  var spikes = [];
  BILLS.forEach(function(b) {
    b.services.forEach(function(s) {
      if (s.compare > 0) spikes.push({ account: b.account, service: s.name, cost: s.cost, spike: s.compare, month: b.month, year: b.year });
    });
  });
  spikes.sort(function(a, b) { return b.spike - a.spike; });
  var topSpikes = spikes.slice(0, 10);

  // Savings recommendations
  var recs = [];
  acctData.forEach(function(d) {
    if (d.variance === null) { recs.push({ type: 'info', account: d.account, msg: 'No bill data added yet — add a monthly bill to compare against server estimates.', cfg: d.cfg }); return; }
    if (d.variance > 50)  recs.push({ type: 'over',  account: d.account, msg: 'Actual bill exceeds estimated cost by ' + fmt(d.variance) + ' — possible untracked or auto-scaled resources.', cfg: d.cfg });
    if (d.variance < -50) recs.push({ type: 'under', account: d.account, msg: 'Server estimates are ' + fmt(Math.abs(d.variance)) + ' above actual bill — some servers may be decommissioned but still listed.', cfg: d.cfg });
    if (d.latest && d.latest.totalCompare > 100) recs.push({ type: 'spike', account: d.account, msg: 'Total bill rose by ' + fmt(d.latest.totalCompare) + ' vs last month in ' + d.latest.month + ' ' + d.latest.year + ' — review high-growth services.', cfg: d.cfg });
  });
  // Repeat spikes (service increased in 2+ months)
  var spikeCount = {};
  spikes.forEach(function(s) { var k = s.account + '|' + s.service; spikeCount[k] = (spikeCount[k] || 0) + 1; });
  Object.entries(spikeCount).forEach(function(e) {
    if (e[1] >= 2) {
      var parts = e[0].split('|');
      recs.push({ type: 'spike', account: parts[0], msg: '"' + parts[1] + '" has increased for ' + e[1] + ' consecutive months — consider rightsizing or reserved instances.', cfg: CONFIG.ACCT_CFG[parts[0]] });
    }
  });

  // Summary cards HTML
  var cards = acctData.map(function(d) {
    var vColor = d.variance === null ? '#64748b' : d.variance > 0 ? '#dc2626' : d.variance < 0 ? '#16a34a' : '#64748b';
    var vLabel = d.variance === null ? '—' : d.variance > 0 ? '⚠️ Overspend' : d.variance < 0 ? '✅ Under budget' : '✅ On target';
    return '<div style="background:#fff;border-radius:12px;padding:16px;border:2px solid ' + d.cfg.color + ';flex:1;min-width:190px;">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;">' +
      '<span style="font-size:22px;">' + d.cfg.emoji + '</span>' +
      '<div><div style="font-size:13px;font-weight:800;color:' + d.cfg.color + ';">' + d.account + '</div>' +
      '<div style="font-size:11px;color:#64748b;">' + d.count + ' servers</div></div></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">' +
      '<div style="background:' + d.cfg.bg + ';border-radius:8px;padding:8px;text-align:center;">' +
      '<div style="font-size:10px;color:#64748b;font-weight:600;">ESTIMATED</div>' +
      '<div style="font-size:14px;font-weight:800;color:' + d.cfg.color + ';">' + fmt(d.estimated) + '</div>' +
      '<div style="font-size:10px;color:#94a3b8;">server records</div></div>' +
      '<div style="background:#f8fafc;border-radius:8px;padding:8px;text-align:center;">' +
      '<div style="font-size:10px;color:#64748b;font-weight:600;">ACTUAL BILL</div>' +
      (d.actual !== null
        ? '<div style="font-size:14px;font-weight:800;color:#0369a1;">' + fmt(d.actual) + '</div>' +
          '<div style="font-size:10px;color:#94a3b8;">' + d.latest.month + ' ' + d.latest.year + '</div>'
        : '<div style="font-size:12px;color:#94a3b8;font-style:italic;padding-top:4px;">No data</div>') +
      '</div></div>' +
      '<div style="border-top:1px solid #e2e8f0;padding-top:8px;display:flex;justify-content:space-between;align-items:center;">' +
      '<span style="font-size:11px;color:#64748b;">Variance</span>' +
      '<span style="font-size:14px;font-weight:800;color:' + vColor + ';">' +
        (d.variance !== null ? (d.variance > 0 ? '+' : '') + fmt(d.variance) : '—') + '</span></div>' +
      '<div style="font-size:10px;color:' + vColor + ';text-align:right;margin-top:2px;">' + vLabel + '</div></div>';
  }).join('');

  // Spikes table HTML
  var spikesHtml = topSpikes.length
    ? '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;">' +
      '<thead><tr style="background:#dc2626;color:#fff;">' +
      '<th style="padding:8px 10px;text-align:left;">Account</th>' +
      '<th style="padding:8px 10px;text-align:left;">Service</th>' +
      '<th style="padding:8px 10px;text-align:left;">Period</th>' +
      '<th style="padding:8px 10px;text-align:right;">Cost</th>' +
      '<th style="padding:8px 10px;text-align:right;">↑ Increase</th></tr></thead><tbody>' +
      topSpikes.map(function(s, i) {
        return '<tr style="background:' + (i % 2 === 0 ? '#fff1f2' : '#fff5f5') + '">' +
          '<td style="padding:7px 10px;">' + acctChip(s.account) + '</td>' +
          '<td style="padding:7px 10px;font-weight:600;color:#1e293b;">' + s.service + '</td>' +
          '<td style="padding:7px 10px;color:#64748b;">' + s.month + ' ' + s.year + '</td>' +
          '<td style="padding:7px 10px;text-align:right;font-weight:700;color:#0369a1;">' + fmt(s.cost) + '</td>' +
          '<td style="padding:7px 10px;text-align:right;"><span style="background:#fee2e2;color:#dc2626;padding:2px 8px;border-radius:4px;font-weight:700;">+' + fmt(s.spike) + '</span></td></tr>';
      }).join('') + '</tbody></table></div>'
    : '<div style="text-align:center;padding:24px;color:#94a3b8;">✅ No cost spikes detected across all bills</div>';

  // Recommendations HTML
  var recsHtml = recs.length
    ? recs.map(function(r) {
        var icon = r.type === 'over' ? '⚠️' : r.type === 'under' ? '💡' : r.type === 'spike' ? '📈' : 'ℹ️';
        var bg   = r.type === 'over' ? '#fff1f2' : r.type === 'under' ? '#f0fdf4' : r.type === 'spike' ? '#fffbeb' : '#eff6ff';
        var bc   = r.type === 'over' ? '#dc2626' : r.type === 'under' ? '#16a34a' : r.type === 'spike' ? '#f59e0b' : '#3b82f6';
        return '<div style="background:' + bg + ';border-left:4px solid ' + bc + ';border-radius:8px;padding:12px 14px;margin-bottom:8px;display:flex;align-items:flex-start;gap:10px;">' +
          '<span style="font-size:18px;flex-shrink:0;">' + icon + '</span>' +
          '<div><div style="margin-bottom:4px;">' + acctChip(r.account) + '</div>' +
          '<div style="font-size:12px;color:#1e293b;">' + r.msg + '</div></div></div>';
      }).join('')
    : '<div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:16px;text-align:center;color:#16a34a;font-weight:600;">✅ Everything looks good — no cost issues detected</div>';

  // Month-over-month trend per account (latest 3 bills each)
  var trendHtml = CONFIG.ACCOUNTS.map(function(a) {
    var ab = BILLS.filter(function(b) { return b.account === a; })
                  .sort(function(x, y) { return y.year - x.year || CONFIG.MONTHS.indexOf(y.month) - CONFIG.MONTHS.indexOf(x.month); })
                  .slice(0, 4);
    if (!ab.length) return '';
    var cfg2 = CONFIG.ACCT_CFG[a];
    var rows = ab.map(function(b) {
      var tc = b.totalCompare;
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #f1f5f9;">' +
        '<span style="font-size:12px;color:#475569;">' + b.month + ' ' + b.year + '</span>' +
        '<span style="font-weight:700;font-size:12px;color:' + cfg2.color + ';">' + fmt(b.total) + '</span>' +
        '<span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:4px;background:' + (tc > 0 ? '#fee2e2' : tc < 0 ? '#dcfce7' : '#f1f5f9') + ';color:' + (tc > 0 ? '#dc2626' : tc < 0 ? '#16a34a' : '#64748b') + ';">' +
        (tc > 0 ? '▲+' : tc < 0 ? '▼' : '') + fmt(Math.abs(tc)) + '</span></div>';
    }).join('');
    return '<div style="background:#fff;border-radius:10px;padding:14px;border-top:3px solid ' + cfg2.color + ';">' +
      '<div style="font-size:12px;font-weight:700;color:' + cfg2.color + ';margin-bottom:8px;">' + cfg2.emoji + ' ' + a + '</div>' +
      rows + '</div>';
  }).filter(Boolean).join('');

  // ── Service breakdown: latest bill for each account with real AWS services ──
  var serviceBreakdownHtml = CONFIG.ACCOUNTS.map(function(a) {
    var cfg3  = CONFIG.ACCT_CFG[a];
    var ab    = BILLS.filter(function(b) { return b.account === a; })
                     .sort(function(x, y) { return y.year - x.year || CONFIG.MONTHS.indexOf(y.month) - CONFIG.MONTHS.indexOf(x.month); });
    var bill  = ab[0];
    if (!bill || !bill.services || !bill.services.length) return '';
    var svcSorted = bill.services.slice().sort(function(a, b) { return b.cost - a.cost; });
    var maxCost = svcSorted[0].cost;
    // Service category icons
    var svcIcon = function(n) {
      n = n.toLowerCase();
      if (n.includes('compute') || n.includes('ec2'))   return '🖥️';
      if (n.includes('lightsail'))                       return '⚡';
      if (n.includes('load balancing') || n.includes('elb')) return '⚖️';
      if (n.includes('vpc') || n.includes('virtual private')) return '🔒';
      if (n.includes('support'))                         return '🎧';
      if (n.includes('directory'))                       return '📂';
      if (n.includes('firewall'))                        return '🛡️';
      if (n.includes('workspace'))                       return '💻';
      if (n.includes('s3') || n.includes('storage'))    return '🗄️';
      if (n.includes('guardduty'))                       return '🔍';
      if (n.includes('connect'))                         return '📞';
      if (n.includes('kinesis'))                         return '📊';
      if (n.includes('kms') || n.includes('key'))        return '🔑';
      if (n.includes('systems manager'))                 return '⚙️';
      if (n.includes('cloudtrail') || n.includes('cloudwatch')) return '📋';
      if (n.includes('cost explorer'))                   return '💰';
      return '☁️';
    };
    var rows = svcSorted.map(function(s) {
      var pct   = maxCost > 0 ? Math.round((s.cost / maxCost) * 100) : 0;
      var totalPct = bill.total > 0 ? ((s.cost / bill.total) * 100).toFixed(1) : '0';
      var chgColor = s.compare > 0 ? '#dc2626' : s.compare < 0 ? '#16a34a' : '#94a3b8';
      var chgBg    = s.compare > 0 ? '#fee2e2' : s.compare < 0 ? '#dcfce7' : '#f1f5f9';
      var chgLabel = s.compare !== 0 ? (s.compare > 0 ? '+' : '') + '$' + Math.abs(s.compare).toFixed(2) : '—';
      return '<div style="padding:7px 0;border-bottom:1px solid #f1f5f9;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
        '<span style="font-size:12px;color:#1e293b;font-weight:600;">' + svcIcon(s.name) + ' ' + s.name + '</span>' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
        '<span style="font-size:11px;color:#64748b;">' + totalPct + '%</span>' +
        '<span style="font-weight:800;font-size:13px;color:#0369a1;min-width:70px;text-align:right;">' + fmt(s.cost) + '</span>' +
        '<span style="font-size:11px;font-weight:700;padding:2px 6px;border-radius:4px;background:' + chgBg + ';color:' + chgColor + ';min-width:58px;text-align:right;">' + chgLabel + '</span>' +
        '</div></div>' +
        '<div style="height:5px;background:#e2e8f0;border-radius:3px;overflow:hidden;">' +
        '<div style="height:100%;width:' + pct + '%;background:' + cfg3.color + ';border-radius:3px;transition:width 0.4s;"></div></div>' +
        '</div>';
    }).join('');
    return '<div style="background:#fff;border-radius:10px;padding:16px;border:1px solid #e2e8f0;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
      '<h3 style="font-size:13px;font-weight:700;color:' + cfg3.color + ';">' + cfg3.emoji + ' ' + a + ' — Service Breakdown</h3>' +
      '<span style="font-size:11px;color:#64748b;">' + bill.month + ' ' + bill.year + ' · Total: <strong>' + fmt(bill.total) + '</strong></span>' +
      '</div>' + rows + '</div>';
  }).filter(Boolean).join('');

  return '<div>' +
    '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">' + cards + '</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px;">' +
      '<div style="background:#fff;border-radius:10px;padding:16px;border:1px solid #e2e8f0;">' +
        '<h3 style="font-size:13px;font-weight:700;color:#1e293b;margin-bottom:12px;">📈 Top Cost Spikes vs Last Month</h3>' +
        spikesHtml + '</div>' +
      '<div style="background:#fff;border-radius:10px;padding:16px;border:1px solid #e2e8f0;">' +
        '<h3 style="font-size:13px;font-weight:700;color:#1e293b;margin-bottom:12px;">💡 Recommendations</h3>' +
        recsHtml + '</div>' +
    '</div>' +
    '<div style="background:#fff;border-radius:10px;padding:16px;border:1px solid #e2e8f0;margin-bottom:16px;">' +
      '<h3 style="font-size:13px;font-weight:700;color:#1e293b;margin-bottom:12px;">🗓️ Month-over-Month Billing Trend</h3>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;">' + trendHtml + '</div></div>' +
    (serviceBreakdownHtml
      ? '<div><h3 style="font-size:14px;font-weight:700;color:#1e293b;margin-bottom:12px;">☁️ Latest Bill — Full Service Breakdown</h3>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px;">' + serviceBreakdownHtml + '</div></div>'
      : '') +
    '</div>';
}

function setupBillModal() {
  document.getElementById('bmCancel').addEventListener('click', function() { document.getElementById('addBillModal').style.display = 'none'; });
  document.getElementById('bmAddRow').addEventListener('click', function() {
    var l = document.getElementById('bm-services-list');
    var i = l.querySelectorAll('.bm-row').length;
    var d = document.createElement('div'); d.innerHTML = buildModalRow({ name: '', cost: '', compare: '' }, i);
    l.appendChild(d.firstElementChild);
  });
  document.getElementById('bmSave').addEventListener('click', function() {
    var acct  = document.getElementById('bm-account').value;
    var month = document.getElementById('bm-month').value;
    var year  = parseInt(document.getElementById('bm-year').value) || new Date().getFullYear();
    var key   = acct + '-' + month + '-' + year;
    var rows  = document.querySelectorAll('#bm-services-list .bm-row');
    var services = [];
    rows.forEach(function(row) {
      var n = row.querySelector('.bm-name').value.trim();
      var c = parseFloat(row.querySelector('.bm-cost').value) || 0;
      var cp= parseFloat(row.querySelector('.bm-cmp').value)  || 0;
      if (n) services.push({ name: n, cost: c, compare: cp });
    });
    if (!services.length) { alert('Add at least one service!'); return; }
    var total        = parseFloat(services.reduce(function(s, r) { return s + r.cost;    }, 0).toFixed(2));
    var totalCompare = parseFloat(services.reduce(function(s, r) { return s + r.compare; }, 0).toFixed(2));
    BILLS = BILLS.filter(function(b) { return b.key !== key; });
    BILLS.push({ key: key, account: acct, month: month, year: year, services: services, total: total, totalCompare: totalCompare });
    activeBillAcct = acct;
    document.getElementById('addBillModal').style.display = 'none';
    markChanged(); refreshAll();
    setTimeout(function() {
      var b = document.getElementById('body-' + key); if (b) { b.classList.add('open'); var a = document.getElementById('arrow-' + key); if (a) a.textContent = '▲'; }
    }, 100);
  });
}
function setupMonthlyBillsTab() {
  var btn = document.getElementById('btnAddBill');
  if (btn) btn.addEventListener('click', function() { openBillModal(null); });
}
function openBillModal(bill) {
  document.getElementById('bm-account').value = bill ? bill.account : activeBillAcct;
  document.getElementById('bm-year').value    = bill ? bill.year    : new Date().getFullYear();
  document.getElementById('bm-month').value   = bill ? bill.month   : CONFIG.MONTHS[new Date().getMonth()];
  var def = ['Elastic Compute Cloud','Lightsail','Amazon Connect','Contact Center Telecommunications','Data Transfer','Kinesis','Secrets Manager','Simple Storage Service (S3)','Virtual Private Cloud','Elastic Load Balancing','Business Support+','Key Management Service','Q'];
  var rows = bill ? bill.services : def.map(function(n) { return { name: n, cost: '', compare: '' }; });
  document.getElementById('bm-services-list').innerHTML = rows.map(buildModalRow).join('');
  document.getElementById('billModalTitle').textContent = bill ? '✏️ Edit Bill' : '📋 Add Monthly Bill';
  document.getElementById('addBillModal').style.display = 'flex';
}
function buildModalRow(s, i) {
  return '<div class="bm-row" style="display:grid;grid-template-columns:26px 1fr 100px 100px 28px;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid #f1f5f9;">' +
    '<span style="font-size:11px;color:#94a3b8;text-align:center;">' + (i + 1) + '</span>' +
    '<input class="bill-input bm-name" placeholder="Service name" value="' + (s.name || '') + '">' +
    '<input class="bill-input bm-cost" placeholder="0.00" type="number" step="0.01" value="' + (s.cost || '') + '">' +
    '<input class="bill-input bm-cmp"  placeholder="±0.00" type="number" step="0.01" value="' + (s.compare !== undefined && s.compare !== '' ? s.compare : '') + '">' +
    '<button onclick="this.closest(\'.bm-row\').remove()" style="border:none;background:none;cursor:pointer;color:#dc2626;font-size:14px;padding:2px;">✕</button></div>';
}

// ── Download / Export — opens the new export modal ──
function setupDownload() {
  ['btnDownload', 'btnDownload-top'].forEach(function(id) {
    var btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', function() {
      if (typeof window.openExportModal === 'function') window.openExportModal();
    });
  });
}

init();
