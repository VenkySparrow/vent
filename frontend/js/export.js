/**
 * export.js
 * Server data export — Excel (.xlsx) and PDF.
 * Opened via window.openExportModal() from the Export button.
 */
(function () {
  'use strict';

  /* ── Column definitions ─────────────────────────────────────────────────── */
  var COLUMNS = [
    { key: 'sno',         label: 'S.No',        wch: 5  },
    { key: 'account',     label: 'Account',      wch: 10 },
    { key: 'name',        label: 'Name',         wch: 30 },
    { key: 'instance_id', label: 'Instance ID',  wch: 22 },
    { key: 'ip',          label: 'IP Address',   wch: 16 },
    { key: '_spec',       label: 'Spec / EBS',   wch: 28 },
    { key: 'os',          label: 'OS',           wch: 16 },
    { key: 'type',        label: 'Type',         wch: 11 },
    { key: 'service',     label: 'Service',      wch: 12 },
    { key: 'region',      label: 'Region',       wch: 16 },
    { key: 'key_pair',    label: 'Key Pair',     wch: 18 },
    { key: 'project',     label: 'Project',      wch: 18 },
    { key: 'domain',      label: 'Domain',       wch: 28 },
    { key: 'cost',        label: 'Cost (USD/mo)',wch: 14 },
    { key: 'state',       label: 'State',        wch: 12 },
  ];

  /* ── Helpers ────────────────────────────────────────────────────────────── */
  function _getArrays() {
    return {
      IHA:    typeof IHA    !== 'undefined' ? IHA    : [],
      India:  typeof INDIA  !== 'undefined' ? INDIA  : [],
      USA:    typeof USA    !== 'undefined' ? USA    : [],
      Woofly: typeof WOOFLY !== 'undefined' ? WOOFLY : [],
    };
  }

  function _getSelected() {
    var accts = [];
    ['iha','india','usa','woofly'].forEach(function (id) {
      var cb = document.getElementById('exp-cb-' + id);
      if (cb && cb.checked) accts.push(cb.value);
    });
    return accts;
  }

  function _getTypeFilter() {
    var radios = document.querySelectorAll('input[name="exp-type"]');
    for (var i = 0; i < radios.length; i++) {
      if (radios[i].checked) return radios[i].value;
    }
    return 'all';
  }

  function _includeDeleted() {
    var cb = document.getElementById('exp-cb-deleted');
    return cb && cb.checked;
  }

  function _buildRows(accts, typeFilter) {
    var arrays = _getArrays();
    var out = [];
    accts.forEach(function (acct) {
      var arr = arrays[acct] || [];
      arr.forEach(function (s) {
        if (typeFilter !== 'all' && s.type !== typeFilter) return;
        out.push(s);
      });
    });
    if (_includeDeleted() && typeof DELETED !== 'undefined') {
      DELETED.forEach(function (s) {
        if (!accts.includes(s.account)) return;
        if (typeFilter !== 'all' && s.type !== typeFilter) return;
        out.push(s);
      });
    }
    // Re-number
    out.forEach(function (s, i) { s._expSno = i + 1; });
    return out;
  }

  function _rowValues(s) {
    var spec = s.ebs ? (s.spec || '') + ' + ' + s.ebs : (s.spec || '');
    return COLUMNS.map(function (c) {
      if (c.key === '_spec')  return spec;
      if (c.key === 'sno')    return s._expSno || s.sno || '';
      if (c.key === 'cost')   return typeof s.cost === 'number' ? s.cost : parseFloat(s.cost) || 0;
      return s[c.key] || '';
    });
  }

  function _sumCost(rows) {
    return rows.reduce(function (t, r) {
      return t + (typeof r.cost === 'number' ? r.cost : parseFloat(r.cost) || 0);
    }, 0);
  }

  function _filename(ext) {
    var accts = _getSelected().join('-') || 'All';
    var date  = new Date().toISOString().slice(0, 10);
    return 'IHA-Servers-' + accts + '-' + date + '.' + ext;
  }

  /* ── Preview count update ───────────────────────────────────────────────── */
  function _updatePreview() {
    var accts      = _getSelected();
    var typeFilter = _getTypeFilter();
    var rows       = _buildRows(accts, typeFilter);
    var el         = document.getElementById('expPreviewCount');
    if (!el) return;
    if (!accts.length) {
      el.textContent = '⚠️ Please select at least one account.';
      el.style.background = '#fff7ed'; el.style.borderColor = '#fed7aa'; el.style.color = '#c2410c';
      return;
    }
    var ec2c = rows.filter(function (s) { return s.type === 'EC2'; }).length;
    var lsc  = rows.filter(function (s) { return s.type === 'Lightsail'; }).length;
    el.style.background = '#eff6ff'; el.style.borderColor = '#bfdbfe'; el.style.color = '#0369a1';
    el.textContent = 'ℹ️  ' + rows.length + ' server' + (rows.length !== 1 ? 's' : '') +
      ' will be exported — EC2: ' + ec2c + ',  Lightsail: ' + lsc +
      ',  Total Cost: $' + _sumCost(rows).toFixed(2) + '/mo';
  }

  /* ── Open / Close modal ─────────────────────────────────────────────────── */
  window.openExportModal = function () {
    var modal = document.getElementById('exportModal');
    if (!modal) return;
    modal.style.display = 'flex';
    _updatePreview();

    // Attach change listeners once
    if (!modal._listenersSet) {
      modal._listenersSet = true;
      modal.querySelectorAll('input[type=checkbox], input[type=radio]').forEach(function (inp) {
        inp.addEventListener('change', _updatePreview);
      });
    }
  };

  window.closeExportModal = function () {
    var modal = document.getElementById('exportModal');
    if (modal) modal.style.display = 'none';
  };

  /* ── Excel export ───────────────────────────────────────────────────────── */
  window.exportExcel = function () {
    var accts      = _getSelected();
    var typeFilter = _getTypeFilter();
    if (!accts.length) { alert('Please select at least one account.'); return; }
    if (typeof window.logActivity === 'function') window.logActivity('Exported Excel', accts.join(', ') + ' · ' + typeFilter, '');

    var btn = document.getElementById('expExcelBtn');
    if (btn) { btn.textContent = '⏳ Building…'; btn.disabled = true; }

    setTimeout(function () {
      try {
        var wb   = XLSX.utils.book_new();
        var hdrs = COLUMNS.map(function (c) { return c.label; });
        var cols = COLUMNS.map(function (c) { return { wch: c.wch }; });

        // Per-account sheets
        var arrays = _getArrays();
        accts.forEach(function (acct) {
          var arr = (arrays[acct] || []).filter(function (s) {
            return typeFilter === 'all' || s.type === typeFilter;
          });
          if (!arr.length) return;
          arr.forEach(function (s, i) { s._expSno = i + 1; });

          var aoa = [
            ['IHA Cloud Dashboard — ' + acct + ' Servers'],
            ['Generated: ' + new Date().toLocaleString()],
            [],
            hdrs,
          ].concat(arr.map(_rowValues))
           .concat([
             [],
             Array(COLUMNS.length - 2).fill('').concat(['Total Cost (USD/mo)', _sumCost(arr).toFixed(2)]),
           ]);

          var ws = XLSX.utils.aoa_to_sheet(aoa);
          ws['!cols'] = cols;
          // Bold header row (row index 3)
          XLSX.utils.book_append_sheet(wb, ws, acct + ' Servers');
        });

        // Summary sheet (all selected)
        var allRows = _buildRows(accts, typeFilter);
        var aoa = [
          ['IHA Cloud Dashboard — Summary (' + accts.join(', ') + ')'],
          ['Generated: ' + new Date().toLocaleString()],
          [],
          hdrs,
        ].concat(allRows.map(_rowValues))
         .concat([
           [],
           Array(COLUMNS.length - 2).fill('').concat(['Total Cost (USD/mo)', _sumCost(allRows).toFixed(2)]),
         ]);
        var ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = cols;
        XLSX.utils.book_append_sheet(wb, ws, 'Summary');

        // Deleted sheet
        if (_includeDeleted() && typeof DELETED !== 'undefined' && DELETED.length) {
          var del = DELETED.filter(function (s) {
            return accts.includes(s.account) && (typeFilter === 'all' || s.type === typeFilter);
          });
          if (del.length) {
            del.forEach(function (s, i) { s._expSno = i + 1; });
            var daoa = [['IHA Cloud Dashboard — Deleted Servers'], ['Generated: ' + new Date().toLocaleString()], [], hdrs]
              .concat(del.map(_rowValues));
            var dws = XLSX.utils.aoa_to_sheet(daoa);
            dws['!cols'] = cols;
            XLSX.utils.book_append_sheet(wb, dws, 'Deleted');
          }
        }

        XLSX.writeFile(wb, _filename('xlsx'));
        window.closeExportModal();
      } catch (e) {
        alert('Export failed: ' + e.message);
      } finally {
        if (btn) { btn.textContent = '📊 Export Excel (.xlsx)'; btn.disabled = false; }
      }
    }, 80);
  };

  /* ── PDF export ─────────────────────────────────────────────────────────── */
  window.exportPDF = function () {
    var accts      = _getSelected();
    var typeFilter = _getTypeFilter();
    if (!accts.length) { alert('Please select at least one account.'); return; }

    var btn = document.getElementById('expPdfBtn');
    if (btn) { btn.textContent = '⏳ Building…'; btn.disabled = true; }

    setTimeout(function () {
      try {
        var jsPDF = window.jspdf ? window.jspdf.jsPDF : (window.jsPDF || null);
        if (!jsPDF) throw new Error('jsPDF library not loaded. Check your internet connection.');

        var doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
        var pageW    = doc.internal.pageSize.getWidth();
        var generated = new Date().toLocaleString();

        // Thin columns for PDF — keep it readable
        var pdfCols = [
          { header: '#',           dataKey: '_sno'   },
          { header: 'Account',     dataKey: 'account'},
          { header: 'Name',        dataKey: 'name'   },
          { header: 'Instance ID', dataKey: 'iid'    },
          { header: 'IP',          dataKey: 'ip'     },
          { header: 'Spec',        dataKey: 'spec'   },
          { header: 'OS',          dataKey: 'os'     },
          { header: 'Type',        dataKey: 'type'   },
          { header: 'Region',      dataKey: 'region' },
          { header: 'Project',     dataKey: 'project'},
          { header: 'Cost/mo',     dataKey: 'cost'   },
          { header: 'State',       dataKey: 'state'  },
        ];

        var arrays = _getArrays();
        var isFirst = true;

        accts.forEach(function (acct) {
          var arr = (arrays[acct] || []).filter(function (s) {
            return typeFilter === 'all' || s.type === typeFilter;
          });
          if (!arr.length) return;

          if (!isFirst) doc.addPage();
          isFirst = false;

          // Page title
          doc.setFontSize(14);
          doc.setTextColor(40, 40, 40);
          doc.text('IHA Cloud Dashboard — ' + acct + ' Servers', 14, 14);
          doc.setFontSize(8);
          doc.setTextColor(100, 100, 100);
          doc.text('Generated: ' + generated, 14, 20);
          doc.text('Total: ' + arr.length + ' servers   |   Cost: $' + _sumCost(arr).toFixed(2) + '/mo', pageW - 14, 20, { align: 'right' });

          var tableData = arr.map(function (s, i) {
            var spec = s.ebs ? (s.spec || '') + ' + ' + s.ebs : (s.spec || '');
            return {
              _sno:    i + 1,
              account: s.account || '',
              name:    s.name    || '',
              iid:     s.instance_id || '',
              ip:      s.ip      || '',
              spec:    spec,
              os:      s.os      || '',
              type:    s.type    || '',
              region:  s.region  || '',
              project: s.project || '',
              cost:    '$' + (parseFloat(s.cost) || 0).toFixed(2),
              state:   (s.state  || '').toUpperCase(),
            };
          });

          // Account colour for header
          var acctColors = {
            IHA:    [91, 33, 182],
            India:  [146, 64, 14],
            USA:    [29, 78, 216],
            Woofly: [6, 95, 70],
          };
          var hColor = acctColors[acct] || [30, 30, 30];

          doc.autoTable({
            startY:    24,
            columns:   pdfCols,
            body:      tableData,
            theme:     'grid',
            styles:    { fontSize: 7, cellPadding: 2, overflow: 'ellipsize' },
            headStyles:{ fillColor: hColor, textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: {
              _sno:   { cellWidth: 8 },
              account:{ cellWidth: 16 },
              name:   { cellWidth: 38 },
              iid:    { cellWidth: 28 },
              ip:     { cellWidth: 22 },
              spec:   { cellWidth: 30 },
              os:     { cellWidth: 20 },
              type:   { cellWidth: 16 },
              region: { cellWidth: 22 },
              project:{ cellWidth: 22 },
              cost:   { cellWidth: 16, halign: 'right' },
              state:  { cellWidth: 16 },
            },
            didDrawPage: function (data) {
              // Footer on every page
              doc.setFontSize(7);
              doc.setTextColor(150, 150, 150);
              doc.text(
                'IHA Cloud Dashboard  |  Page ' + doc.getCurrentPageInfo().pageNumber,
                pageW / 2, doc.internal.pageSize.getHeight() - 6,
                { align: 'center' }
              );
            },
          });
        });

        // Summary page (all selected together)
        var allRows = _buildRows(accts, typeFilter);
        if (allRows.length) {
          doc.addPage();
          doc.setFontSize(14); doc.setTextColor(40, 40, 40);
          doc.text('Summary — ' + accts.join(', '), 14, 14);
          doc.setFontSize(8); doc.setTextColor(100, 100, 100);
          doc.text('Generated: ' + generated, 14, 20);
          doc.text('Total: ' + allRows.length + ' servers   |   Cost: $' + _sumCost(allRows).toFixed(2) + '/mo', pageW - 14, 20, { align: 'right' });

          var sumData = allRows.map(function (s, i) {
            var spec = s.ebs ? (s.spec || '') + ' + ' + s.ebs : (s.spec || '');
            return {
              _sno: i + 1, account: s.account || '', name: s.name || '',
              iid: s.instance_id || '', ip: s.ip || '', spec: spec,
              os: s.os || '', type: s.type || '', region: s.region || '',
              project: s.project || '',
              cost: '$' + (parseFloat(s.cost) || 0).toFixed(2),
              state: (s.state || '').toUpperCase(),
            };
          });

          doc.autoTable({
            startY: 24, columns: pdfCols, body: sumData, theme: 'grid',
            styles: { fontSize: 7, cellPadding: 2, overflow: 'ellipsize' },
            headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: {
              _sno: { cellWidth: 8 }, account: { cellWidth: 16 }, name: { cellWidth: 38 },
              iid: { cellWidth: 28 }, ip: { cellWidth: 22 }, spec: { cellWidth: 30 },
              os: { cellWidth: 20 }, type: { cellWidth: 16 }, region: { cellWidth: 22 },
              project: { cellWidth: 22 }, cost: { cellWidth: 16, halign: 'right' }, state: { cellWidth: 16 },
            },
            didDrawPage: function () {
              doc.setFontSize(7); doc.setTextColor(150, 150, 150);
              doc.text('IHA Cloud Dashboard  |  Page ' + doc.getCurrentPageInfo().pageNumber,
                pageW / 2, doc.internal.pageSize.getHeight() - 6, { align: 'center' });
            },
          });
        }

        doc.save(_filename('pdf'));
        window.closeExportModal();
      } catch (e) {
        alert('PDF export failed: ' + e.message);
      } finally {
        if (btn) { btn.textContent = '📄 Export PDF'; btn.disabled = false; }
      }
    }, 80);
  };

})();
