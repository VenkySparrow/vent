// ── Utility / Helper Functions ──

function makeUID() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
}

var fmt = function(n) {
  return '$' + Number(n).toFixed(2);
};

var sumCost = function(arr) {
  return arr.reduce(function(s, r) { return s + Number(r.cost || 0); }, 0);
};

function osChip(os) {
  var s = (os || '').toLowerCase(), bg, fg;
  if (s.includes('windows'))     { bg = '#dbeafe'; fg = '#1d4ed8'; }
  else if (s.includes('ubuntu')) { bg = '#fef9c3'; fg = '#854d0e'; }
  else if (s.includes('centos')) { bg = '#fee2e2'; fg = '#991b1b'; }
  else                           { bg = '#dcfce7'; fg = '#166534'; }
  return '<span class="chip" style="background:' + bg + ';color:' + fg + ';">' + os + '</span>';
}

function acctChip(a) {
  var c = CONFIG.ACCT_CFG[a] || { color: '#475569', bg: '#f1f5f9' };
  return '<span class="chip" style="background:' + c.bg + ';color:' + c.color + ';font-weight:700;">' + a + '</span>';
}

function typeChip(t) {
  return '<span class="chip" style="background:' + (t === 'EC2' ? '#e0f2fe' : '#f3e8ff') + ';color:' + (t === 'EC2' ? '#0369a1' : '#6d28d9') + ';">' + t + '</span>';
}

function serviceChip(svc) {
  if (!svc) return '<span style="color:#cbd5e1;font-size:11px;">—</span>';
  var colors = {
    'WordPress':          ['#fce7f3','#9d174d'],
    'WooCommerce':        ['#fce7f3','#9d174d'],
    'VoIP / 3CX':         ['#ede9fe','#5b21b6'],
    'Contact Center':     ['#ede9fe','#5b21b6'],
    'Database':           ['#fef3c7','#92400e'],
    'Web Server':         ['#dbeafe','#1d4ed8'],
    'API / Backend':      ['#d1fae5','#065f46'],
    'OCR Service':        ['#e0f2fe','#0369a1'],
    'Tracking':           ['#fef9c3','#854d0e'],
    'Marketing':          ['#fce7f3','#9d174d'],
    'Training':           ['#f3e8ff','#6d28d9'],
    'VPN':                ['#f1f5f9','#334155'],
    'Proxy':              ['#f1f5f9','#334155'],
    'Monitoring':         ['#ecfdf5','#15803d'],
    'CI/CD':              ['#fff7ed','#c2410c'],
    'Mail Server':        ['#dbeafe','#1e40af'],
    'Kubernetes':         ['#dbeafe','#1d4ed8'],
    'Bastion / Jump':     ['#f1f5f9','#475569'],
    'Node.js / Frontend': ['#d1fae5','#065f46'],
    'Python App':         ['#fef9c3','#854d0e'],
    'Java App':           ['#fef3c7','#92400e'],
    'Management':         ['#f1f5f9','#334155'],
    'Storage / Backup':   ['#e0f2fe','#075985'],
    'Dev / Test':         ['#f8fafc','#64748b'],
  };
  var c = colors[svc] || ['#f1f5f9','#475569'];
  return '<span class="chip" style="background:' + c[0] + ';color:' + c[1] + ';font-size:10px;">' + svc + '</span>';
}

function stateChip(s) {
  var st = (s || 'unknown').toLowerCase();
  var cfg = {
    running:      { bg: '#dcfce7', fg: '#15803d', dot: '#16a34a', label: '● Running'  },
    stopped:      { bg: '#fee2e2', fg: '#b91c1c', dot: '#dc2626', label: '● Stopped'  },
    stopping:     { bg: '#fef9c3', fg: '#92400e', dot: '#f59e0b', label: '● Stopping' },
    pending:      { bg: '#dbeafe', fg: '#1d4ed8', dot: '#3b82f6', label: '● Pending'  },
    terminated:   { bg: '#f1f5f9', fg: '#64748b', dot: '#94a3b8', label: '● Terminated' },
  }[st] || { bg: '#f1f5f9', fg: '#475569', dot: '#94a3b8', label: '● ' + st };
  return '<span class="chip" style="background:' + cfg.bg + ';color:' + cfg.fg + ';font-weight:700;">' + cfg.label + '</span>';
}
