// ── Dashboard / Charts Rendering ──

function renderDashboard() {
  var gt = sumCost(ALL); if (!gt) gt = 1;
  var accts = [
    { a: 'IHA',    t: sumCost(IHA),    c: '#5b21b6' },
    { a: 'India',  t: sumCost(INDIA),  c: '#b45309' },
    { a: 'USA',    t: sumCost(USA),    c: '#1d4ed8' },
    { a: 'Woofly', t: sumCost(WOOFLY), c: '#065f46' }
  ];
  var regMap = {};
  ALL.forEach(function(s) { regMap[s.region] = (regMap[s.region] || 0) + 1; });

  var ec2 = ALL.filter(function(s) { return s.type === 'EC2'; });
  var ls  = ALL.filter(function(s) { return s.type === 'Lightsail'; });

  var catMap = {};
  ALL.forEach(function(s) { catMap[s.category] = (catMap[s.category] || 0) + s.cost; });
  var topC = Object.entries(catMap).sort(function(a, b) { return b[1] - a[1]; }).slice(0, 6);
  var cc = ['#5b21b6', '#b45309', '#1d4ed8', '#0369a1', '#16a34a', '#dc2626'];

  var latestBills = {};
  CONFIG.ACCOUNTS.forEach(function(acct) {
    var ab = BILLS.filter(function(b) { return b.account === acct; })
                  .sort(function(a, b) { return b.year - a.year || CONFIG.MONTHS.indexOf(b.month) - CONFIG.MONTHS.indexOf(a.month); });
    if (ab.length) latestBills[acct] = ab[0];
  });

  var billCards = Object.entries(latestBills).map(function(e) {
    var acct = e[0], bill = e[1], cfg = CONFIG.ACCT_CFG[acct];
    return '<div class="dash-card"><h3>🧾 ' + cfg.emoji + ' ' + acct + ' — ' + bill.month + ' ' + bill.year + '</h3>' +
      bill.services.slice(0, 5).map(function(s) {
        var cls = s.compare > 0 ? 'trend-up' : s.compare < 0 ? 'trend-down' : '';
        var txt = s.compare > 0 ? '▲' + s.compare.toFixed(2) : s.compare < 0 ? '▼' + Math.abs(s.compare).toFixed(2) : '—';
        return '<div class="bar-row"><div class="bar-label"><span style="font-weight:600;color:' + cfg.color + ';font-size:11px">' + s.name + '</span>' +
               '<span style="font-weight:700;font-size:11px">' + fmt(s.cost) + ' <span class="' + cls + '">' + txt + '</span></span></div></div>';
      }).join('') +
      '<div style="margin-top:10px;padding-top:10px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-weight:800;font-size:13px;">' +
      '<span>Total</span><span style="color:' + cfg.color + '">' + fmt(bill.total) + '</span></div></div>';
  }).join('');

  return '<div class="dashboard-grid">' +
    // Cost share card
    '<div class="dash-card"><h3>💰 Cost Share by Account</h3>' +
    accts.map(function(r) {
      return '<div class="bar-row"><div class="bar-label">' +
             '<span style="font-weight:600;color:' + r.c + '">' + r.a + '</span>' +
             '<span style="font-weight:700">' + fmt(r.t) + ' (' + ((r.t / gt) * 100).toFixed(1) + '%)</span></div>' +
             '<div class="bar-bg"><div class="bar-fill" style="background:' + r.c + ';width:' + ((r.t / gt) * 100) + '%"></div></div></div>';
    }).join('') +
    '<div class="dash-total"><span>Grand Total</span><span style="color:#be123c">' + fmt(gt) + '/mo</span></div>' +
    '<div style="margin-top:8px;font-size:11px;color:#64748b;">Annual estimate: <strong>' + fmt(gt * 12) + '</strong></div></div>' +

    // Type & Region card
    '<div class="dash-card"><h3>🖥️ By Type & Region</h3>' +
    '<div class="type-row"><span style="font-size:12px;font-weight:600;color:#0369a1">EC2</span>' +
    '<span><strong style="color:#0369a1">' + ec2.length + '</strong> · <strong>' + fmt(sumCost(ec2)) + '</strong></span></div>' +
    '<div class="type-row" style="margin-bottom:12px"><span style="font-size:12px;font-weight:600;color:#7c3aed">Lightsail</span>' +
    '<span><strong style="color:#7c3aed">' + ls.length + '</strong> · <strong>' + fmt(sumCost(ls)) + '</strong></span></div>' +
    Object.entries(regMap).map(function(e) {
      return '<div class="region-row"><span>' + e[0] + '</span><strong>' + e[1] + '</strong></div>';
    }).join('') + '</div>' +

    // Top categories card
    '<div class="dash-card"><h3>🏷️ Top Categories by Cost</h3>' +
    topC.map(function(e, i) {
      return '<div class="bar-row"><div class="bar-label">' +
             '<span style="font-weight:600;color:' + cc[i] + '">' + e[0] + '</span>' +
             '<span style="font-weight:700">' + fmt(e[1]) + '</span></div>' +
             '<div class="bar-bg"><div class="bar-fill" style="background:' + cc[i] + ';width:' + ((e[1] / topC[0][1]) * 100) + '%"></div></div></div>';
    }).join('') + '</div>' +

    billCards + '</div>';
}
