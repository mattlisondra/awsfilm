/* AWS calendar: a Google-Calendar-style page for the film's timeline notes.
 * Month, week, day and schedule views; all-day, timed and multi-day events with notes;
 * click or drag to create, drag to move, drag the bottom edge to resize; several calendars.
 * Saved through core.js (shared, encrypted). Opens on May 2027 unless the address says otherwise.
 */
(function () {
  'use strict';
  var A = window.AWS, $ = A.$, esc = A.esc;
  var COLORS = [['tomato', 'Tomato', '#d50000'], ['flamingo', 'Flamingo', '#e67c73'], ['tangerine', 'Tangerine', '#f4511e'], ['banana', 'Banana', '#f6bf26'], ['sage', 'Sage', '#33b679'], ['basil', 'Basil', '#0b8043'], ['peacock', 'Peacock', '#039be5'], ['blueberry', 'Blueberry', '#3f51b5'], ['lavender', 'Lavender', '#7986cb'], ['grape', 'Grape', '#8e24aa'], ['graphite', 'Graphite', '#616161']];
  var HEX = {}; COLORS.forEach(function (c) { HEX[c[0]] = c[2]; });
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var HOUR = 48, SNAP = 15, LINE = 22;
  var START = '2027-05-01';
  var doc, state = { view: 'month', date: null, query: '', mini: null, allOpen: false }, hidden = A.load('awsfilm-cal-hidden', {});

  // ---------- dates (all local, no time zones stored) ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function ymdhm(d) { return ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function hm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function parse(s) { var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0) : null; }
  function day0(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function addMin(d, n) { return new Date(d.getTime() + n * 60000); }
  function between(a, b) { return Math.round((day0(b) - day0(a)) / 864e5); }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function weekStart(d) { return addDays(day0(d), -d.getDay()); }
  function mins(d) { return d.getHours() * 60 + d.getMinutes(); }
  function withMins(day, m) { var d = day0(day); d.setMinutes(m); return d; }
  function fmtTime(d) { var h = d.getHours(), m = d.getMinutes(), ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return h + (m ? ':' + pad(m) : '') + ap; }
  function fmtRange(s, e) { var a = fmtTime(s), b = fmtTime(e); if (sameDay(s, e) && (s.getHours() < 12) === (e.getHours() < 12)) a = a.replace(/[ap]m$/, ''); return a + ' – ' + b; }
  function mon3(d) { return MONTHS[d.getMonth()].slice(0, 3); }
  function longDay(d) { return DOW[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate(); }
  function shortDay(d, withYear) { return mon3(d) + ' ' + d.getDate() + (withYear ? ', ' + d.getFullYear() : ''); }

  // ---------- data ----------
  function cals() { return doc.all('cal:').sort(function (a, b) { return (a.order || 0) - (b.order || 0) || (a.name || '').localeCompare(b.name || ''); }); }
  function calId(c) { return c.key.slice(4); }
  function calOf(id) { return doc.get('cal:' + id) || cals()[0] || { name: 'Calendar', color: 'peacock' }; }
  function colorOf(e) { return HEX[e.color] || HEX[calOf(e.cal).color] || HEX.peacock; }
  function light(hex) { var n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 170; }
  function title(e) { return e.title || '(No title)'; }
  function norm(e) {
    var s = parse(e.start), en = parse(e.end || e.start);
    if (!s) return null;
    if (e.allDay) { s = day0(s); en = en ? day0(en) : s; if (en < s) en = s; }
    else if (!en || en <= s) en = addMin(s, 60);
    var bar = !!e.allDay || (en - s) >= 864e5;
    return { e: e, s: s, en: en, allDay: !!e.allDay, bar: bar, sDay: day0(s), eDay: e.allDay ? en : day0(new Date(en.getTime() - 1)) };
  }
  function events() {
    return doc.all('ev:').filter(function (e) { return !hidden[e.cal]; }).map(norm).filter(Boolean)
      .sort(function (a, b) { return a.s - b.s || (b.en - b.s) - (a.en - a.s) || title(a.e).localeCompare(title(b.e)); });
  }
  function when(x) {
    if (x.allDay) return sameDay(x.s, x.en) ? longDay(x.s) : (x.s.getFullYear() === x.en.getFullYear() ? shortDay(x.s) : shortDay(x.s, true)) + ' – ' + shortDay(x.en, true);
    if (sameDay(x.s, x.en) || (x.en - x.s) <= 864e5 && sameDay(x.s, new Date(x.en - 1)) ) return longDay(x.s) + ' · ' + fmtRange(x.s, x.en);
    return shortDay(x.s) + ', ' + fmtTime(x.s) + ' – ' + shortDay(x.en) + ', ' + fmtTime(x.en);
  }

  // ---------- packing events into lanes (month rows and the all-day strip) ----------
  function segments(list, ws, n) {
    var we = addDays(ws, n - 1), segs = [];
    list.forEach(function (x) {
      if (x.bar ? (x.eDay < ws || x.sDay > we) : (x.sDay < ws || x.sDay > we)) return;
      var s = x.sDay < ws ? ws : x.sDay, e = x.bar ? (x.eDay > we ? we : x.eDay) : s;
      segs.push({ x: x, c0: between(ws, s), c1: between(ws, e), cl: x.bar && x.sDay < ws, cr: x.bar && x.eDay > we });
    });
    segs.sort(function (a, b) {
      if (a.x.bar !== b.x.bar) return a.x.bar ? -1 : 1;
      if (a.c0 !== b.c0) return a.c0 - b.c0;
      var la = a.c1 - a.c0, lb = b.c1 - b.c0; if (la !== lb) return lb - la;
      return a.x.s - b.x.s || title(a.x.e).localeCompare(title(b.x.e));
    });
    var lanes = [];
    segs.forEach(function (sg) {
      for (var L = 0; ; L++) {
        var row = lanes[L] = lanes[L] || [], free = true, c;
        for (c = sg.c0; c <= sg.c1; c++) if (row[c]) { free = false; break; }
        if (free) { for (c = sg.c0; c <= sg.c1; c++) row[c] = 1; sg.lane = L; break; }
      }
    });
    segs.lanes = lanes.length;
    return segs;
  }
  function chip(sg, extra) {
    var x = sg.x, col = colorOf(x.e), pos = 'grid-column:' + (sg.c0 + 1) + ' / span ' + (sg.c1 - sg.c0 + 1) + ';grid-row:' + (sg.lane + 1) + ';';
    if (x.bar) {
      return '<div class="chip bar' + (sg.cl ? ' cl' : '') + (sg.cr ? ' cr' : '') + (light(col) ? ' ink' : '') + '" style="' + pos + 'background:' + col + '" data-ev="' + esc(x.e.key) + '" title="' + esc(title(x.e)) + '">' +
        (!x.allDay && !sg.cl ? '<b>' + fmtTime(x.s) + '</b> ' : '') + esc(title(x.e)) + (extra || '') + '</div>';
    }
    return '<div class="chip dot" style="' + pos + '" data-ev="' + esc(x.e.key) + '" title="' + esc(title(x.e)) + '"><i style="background:' + col + '"></i><b>' + fmtTime(x.s) + '</b> ' + esc(title(x.e)) + '</div>';
  }

  // ---------- header ----------
  function setTitle() {
    var d = state.date, t;
    if (state.query) t = 'Search: ' + state.query;
    else if (state.view === 'month') t = MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    else if (state.view === 'day') t = MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
    else if (state.view === 'week') {
      var a = weekStart(d), b = addDays(a, 6);
      t = a.getMonth() === b.getMonth() ? MONTHS[a.getMonth()] + ' ' + a.getDate() + ' – ' + b.getDate() + ', ' + b.getFullYear()
        : a.getFullYear() === b.getFullYear() ? mon3(a) + ' ' + a.getDate() + ' – ' + mon3(b) + ' ' + b.getDate() + ', ' + b.getFullYear()
        : shortDay(a, true) + ' – ' + shortDay(b, true);
    } else t = 'From ' + longDay(d) + ', ' + d.getFullYear();
    $('calTitle').textContent = t;
    document.title = t + ' | AWS Calendar';
    $('viewSel').value = state.view;
  }

  // ---------- month view ----------
  function renderMonth() {
    var host = $('view'), first = new Date(state.date.getFullYear(), state.date.getMonth(), 1);
    var ws0 = weekStart(first), last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    var weeks = Math.ceil((between(ws0, last) + 1) / 7), today = day0(new Date());
    host.className = 'view v-month';
    var rowH = Math.max(76, Math.floor((host.clientHeight - 26) / weeks));
    var lines = Math.max(1, Math.floor((rowH - 28) / LINE));
    var evs = events(), h = '<div class="mhead">' + DOW.map(function (n) { return '<div>' + n.slice(0, 3).toUpperCase() + '</div>'; }).join('') + '</div><div class="mgrid" style="grid-template-rows:repeat(' + weeks + ',1fr)">';
    for (var w = 0; w < weeks; w++) {
      var ws = addDays(ws0, w * 7), segs = segments(evs, ws, 7);
      h += '<div class="mweek">';
      for (var c = 0; c < 7; c++) {
        var d = addDays(ws, c), lab = d.getDate() === 1 ? mon3(d) + ' 1' : d.getDate();
        h += '<div class="mcell' + (d.getMonth() !== first.getMonth() ? ' out' : '') + (sameDay(d, today) ? ' today' : '') + '" data-date="' + ymd(d) + '" style="grid-column:' + (c + 1) + '"><button class="dnum" data-goday="' + ymd(d) + '" title="' + esc(longDay(d)) + '">' + lab + '</button></div>';
      }
      var over = segs.lanes > lines, vis = over ? lines - 1 : lines;
      h += '<div class="mev" style="grid-template-rows:repeat(' + lines + ',' + LINE + 'px)">';
      segs.forEach(function (sg) { if (sg.lane < vis) h += chip(sg); });
      if (over) for (c = 0; c < 7; c++) {
        var k = segs.filter(function (sg) { return sg.lane >= vis && sg.c0 <= c && c <= sg.c1; }).length;
        if (k) h += '<button class="more" style="grid-column:' + (c + 1) + ';grid-row:' + lines + '" data-more="' + ymd(addDays(ws, c)) + '">' + k + ' more</button>';
      }
      h += '</div></div>';
    }
    host.innerHTML = h + '</div>';
  }

  // ---------- week and day views ----------
  function renderGrid(n) {
    var host = $('view'), ws = n === 7 ? weekStart(state.date) : day0(state.date), days = [], i, today = day0(new Date());
    for (i = 0; i < n; i++) days.push(addDays(ws, i));
    var oldSc = $('gscroll'), keep = oldSc ? oldSc.scrollTop : null;
    host.className = 'view v-grid' + (n === 1 ? ' one' : '');
    var evs = events(), bars = evs.filter(function (x) { return x.bar; }), segs = segments(bars, ws, n);
    var cap = state.allOpen ? segs.lanes : Math.min(segs.lanes, 3), over = segs.lanes > cap;
    var rows = Math.max(1, over ? cap + 1 : cap);
    var h = '<div class="ghead" style="--n:' + n + '"><div class="gut"></div>' + days.map(function (d) {
      return '<div class="gday' + (sameDay(d, today) ? ' today' : '') + '"><span>' + DOW[d.getDay()].slice(0, 3).toUpperCase() + '</span><button class="dnum" data-goday="' + ymd(d) + '">' + d.getDate() + '</button></div>';
    }).join('') + '</div>';
    h += '<div class="gall" style="--n:' + n + '"><div class="gut">' + (segs.lanes > 3 ? '<button class="lnk" id="allTog">' + (state.allOpen ? 'Less' : 'All ' + segs.lanes) + '</button>' : '<span>All day</span>') + '</div>' +
      '<div class="gallgrid" style="grid-template-rows:repeat(' + rows + ',' + LINE + 'px)">' +
      days.map(function (d, c) { return '<div class="gacell" data-date="' + ymd(d) + '" style="grid-column:' + (c + 1) + ';grid-row:1 / span ' + rows + '"></div>'; }).join('');
    var vis = over ? cap : segs.lanes;
    segs.forEach(function (sg) { if (sg.lane < vis) h += chip(sg); });
    if (over) for (i = 0; i < n; i++) {
      var k = segs.filter(function (sg) { return sg.lane >= vis && sg.c0 <= i && i <= sg.c1; }).length;
      if (k) h += '<button class="more" style="grid-column:' + (i + 1) + ';grid-row:' + rows + '" data-more="' + ymd(days[i]) + '">' + k + ' more</button>';
    }
    h += '</div></div><div class="gscroll" id="gscroll"><div class="gbody" style="--n:' + n + ';height:' + (24 * HOUR) + 'px"><div class="gut">';
    for (i = 1; i < 24; i++) h += '<span style="top:' + (i * HOUR) + 'px">' + (i % 12 || 12) + (i < 12 ? ' AM' : ' PM') + '</span>';
    h += '</div><div class="gcols">';
    days.forEach(function (d) {
      var items = [], start = day0(d), end = addDays(start, 1);
      evs.forEach(function (x) {
        if (x.bar || x.en <= start || x.s >= end) return;
        var s = x.s < start ? start : x.s, e = x.en > end ? end : x.en;
        items.push({ x: x, st: (s - start) / 60000, et: (e - start) / 60000, cut0: x.s < start, cut1: x.en > end });
      });
      layout(items);
      h += '<div class="gcol' + (sameDay(d, today) ? ' today' : '') + '" data-date="' + ymd(d) + '">';
      items.forEach(function (it) {
        var x = it.x, col = colorOf(x.e), top = it.st * HOUR / 60, ht = Math.max(18, (it.et - it.st) * HOUR / 60 - 2);
        var w = 100 / it.ncol, left = it.col * w;
        h += '<div class="tev' + (light(col) ? ' ink' : '') + (ht < 34 ? ' short' : '') + '" data-ev="' + esc(x.e.key) + '" style="top:' + top + 'px;height:' + ht + 'px;left:calc(' + left + '% + 1px);width:calc(' + (it.ncol > 1 ? w * 1.0 : 100) + '% - ' + (it.ncol > 1 ? 3 : 8) + 'px);background:' + col + '">' +
          '<b>' + esc(title(x.e)) + '</b><span>' + (it.cut0 ? '… ' : '') + fmtRange(x.s, x.en) + '</span>' + (!it.cut1 && !it.cut0 ? '<i class="rs" data-resize="' + esc(x.e.key) + '"></i>' : '') + '</div>';
      });
      if (sameDay(d, new Date())) h += '<div class="now" style="top:' + (mins(new Date()) * HOUR / 60) + 'px"></div>';
      h += '</div>';
    });
    host.innerHTML = h + '</div></div></div>';
    var sc = $('gscroll'), first = 24 * 60, gkey = n + ymd(ws);
    evs.forEach(function (x) { if (!x.bar && x.s >= ws && x.s < addDays(ws, n)) first = Math.min(first, mins(x.s)); });
    sc.scrollTop = keep != null && state.gridKey === gkey ? keep : Math.max(0, (Math.min(first, 8 * 60) - 30) * HOUR / 60);
    state.gridKey = gkey;
    var sbw = sc.offsetWidth - sc.clientWidth; host.querySelector('.ghead').style.paddingRight = host.querySelector('.gall').style.paddingRight = sbw + 'px';
    var tog = $('allTog'); if (tog) tog.onclick = function () { state.allOpen = !state.allOpen; render(); };
  }
  function layout(items) {
    items.sort(function (a, b) { return a.st - b.st || b.et - a.et; });
    var cluster = [], end = -1;
    function close() { var cols = []; cluster.forEach(function (it) { for (var c = 0; ; c++) if (cols[c] == null || cols[c] <= it.st) { cols[c] = Math.max(it.et, it.st + 20); it.col = c; break; } }); cluster.forEach(function (it) { it.ncol = cols.length; }); }
    items.forEach(function (it) { if (cluster.length && it.st >= end) { close(); cluster = []; end = -1; } cluster.push(it); end = Math.max(end, it.et, it.st + 20); });
    if (cluster.length) close();
  }

  // ---------- schedule (list) view ----------
  function renderList() {
    var host = $('view'), q = state.query.toLowerCase(), from = day0(state.date), evs = events(), list;
    host.className = 'view v-list';
    if (q) list = evs.filter(function (x) { return (title(x.e) + ' ' + (x.e.notes || '') + ' ' + calOf(x.e.cal).name).toLowerCase().indexOf(q) >= 0; });
    else { var to = addDays(from, 120); list = evs.filter(function (x) { return x.eDay >= from && x.sDay < to; }); }
    if (!list.length) { host.innerHTML = '<div class="empty">' + (q ? 'Nothing matches “' + esc(state.query) + '”.' : 'Nothing in the next four months. Click <b>Create</b> to add a note.') + '</div>'; return; }
    var groups = {}, order = [];
    list.forEach(function (x) { var d = q ? x.sDay : (x.sDay < from ? from : x.sDay), k = ymd(d); if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(x); });
    order.sort();
    var today = day0(new Date());
    host.innerHTML = '<div class="list">' + order.map(function (k) {
      var d = parse(k);
      return '<div class="lday' + (sameDay(d, today) ? ' today' : '') + '"><button class="ldate" data-goday="' + k + '"><b>' + d.getDate() + '</b><span>' + mon3(d).toUpperCase() + ', ' + DOW[d.getDay()].slice(0, 3).toUpperCase() + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '') + '</span></button><div class="litems">' +
        groups[k].map(function (x) {
          return '<button class="litem" data-ev="' + esc(x.e.key) + '"><i style="background:' + colorOf(x.e) + '"></i><span class="lt">' + (x.allDay ? (sameDay(x.s, x.en) ? 'All day' : shortDay(x.s) + ' – ' + shortDay(x.en)) : fmtRange(x.s, x.en)) + '</span><span class="ln"><b>' + esc(title(x.e)) + '</b>' + (x.e.notes ? '<em>' + esc(x.e.notes.split('\n')[0].slice(0, 140)) + '</em>' : '') + '</span></button>';
        }).join('') + '</div></div>';
    }).join('') + '</div>';
  }

  // ---------- sidebar ----------
  function renderSide() {
    var m = state.mini, first = new Date(m.getFullYear(), m.getMonth(), 1), ws = weekStart(first), today = day0(new Date());
    var vs, ve;
    if (state.view === 'day') { vs = ve = day0(state.date); }
    else if (state.view === 'week') { vs = weekStart(state.date); ve = addDays(vs, 6); }
    var h = '<div class="mini"><div class="mini-h"><b>' + MONTHS[m.getMonth()] + ' ' + m.getFullYear() + '</b><button class="ib" data-mini="-1" aria-label="Previous month">‹</button><button class="ib" data-mini="1" aria-label="Next month">›</button></div><div class="mini-g">' +
      DOW.map(function (n) { return '<span>' + n[0] + '</span>'; }).join('');
    for (var i = 0; i < 42; i++) {
      var d = addDays(ws, i), on = vs && d >= vs && d <= ve;
      h += '<button class="' + (d.getMonth() !== m.getMonth() ? 'o ' : '') + (sameDay(d, today) ? 't ' : '') + (sameDay(d, state.date) ? 's ' : '') + (on ? 'r' : '') + '" data-pick="' + ymd(d) + '">' + d.getDate() + '</button>';
    }
    h += '</div></div><div class="cals"><div class="cals-h"><b>Calendars</b><button class="ib" id="addCal" title="Add a calendar">+</button></div>' +
      cals().map(function (c) {
        var id = calId(c);
        return '<div class="cal"><label><input type="checkbox" data-vis="' + esc(id) + '"' + (hidden[id] ? '' : ' checked') + ' style="accent-color:' + (HEX[c.color] || HEX.peacock) + '"> ' + esc(c.name) + '</label><button class="ib sm" data-editcal="' + esc(id) + '" title="Rename or recolour">⋯</button></div>';
      }).join('') + '</div><p class="hint">Click a day or drag across days to add a note. Drag a note to move it. Shortcuts: <b>c</b> create, <b>t</b> today, <b>d</b> <b>w</b> <b>m</b> <b>a</b> views, <b>←</b> <b>→</b> move.</p>';
    $('side').innerHTML = h;
  }

  // ---------- render and navigation ----------
  function render() {
    closePop();
    setTitle();
    if (state.query || state.view === 'schedule') renderList();
    else if (state.view === 'month') renderMonth();
    else renderGrid(state.view === 'week' ? 7 : 1);
    renderSide();
    var hash = '#/' + state.view + '/' + ymd(state.date);
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }
  function go(view, date) { if (view) state.view = view; if (date) { state.date = day0(date); state.mini = new Date(state.date.getFullYear(), state.date.getMonth(), 1); } state.query = ''; $('q').value = ''; render(); }
  function step(dir) {
    var d = state.date, v = state.view;
    if (v === 'month') d = new Date(d.getFullYear(), d.getMonth() + dir, 1);
    else if (v === 'week') d = addDays(d, 7 * dir);
    else if (v === 'day') d = addDays(d, dir);
    else d = addDays(d, 30 * dir);
    go(null, d);
  }

  // ---------- popovers ----------
  var pop = null;
  function closePop(keepSel) {
    if (pop) { pop.remove(); pop = null; }
    if (keepSel) return;
    document.querySelectorAll('.sel').forEach(function (c) { c.classList.remove('sel'); }); var g = $('ghostSel'); if (g) g.remove();
  }
  function openPop(html, x, y, cls) {
    closePop(cls === 'quick');
    pop = document.createElement('div'); pop.className = 'pop ' + (cls || ''); pop.innerHTML = html;
    document.body.appendChild(pop);
    var r = pop.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    if (W < 640) { pop.classList.add('sheet'); }
    else {
      var left = Math.min(Math.max(8, x + 12), W - r.width - 8), top = Math.min(Math.max(8, y - 40), H - r.height - 8);
      if (x + 12 + r.width > W - 8 && x - r.width - 12 > 8) left = x - r.width - 12;
      pop.style.left = left + 'px'; pop.style.top = top + 'px';
    }
    var f = pop.querySelector('[autofocus]'); if (f) setTimeout(function () { f.focus(); }, 20);
    return pop;
  }
  document.addEventListener('mousedown', function (e) { if (pop && !pop.contains(e.target) && !e.target.closest('[data-ev],.more,.mcell,.gcol,.gacell,.litem')) closePop(); });

  function calOptions(sel) { return cals().map(function (c) { var id = calId(c); return '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join(''); }
  function defaultCal() { var c = cals().filter(function (c) { return !hidden[calId(c)]; })[0] || cals()[0]; return c ? calId(c) : ''; }

  function detail(key, x, y) {
    var e = doc.get(key); if (!e) return;
    var n = norm(e), c = calOf(e.cal);
    var p = openPop('<div class="ph"><button class="ib" data-act="edit" title="Edit">✎</button><button class="ib" data-act="dup" title="Duplicate">⧉</button><button class="ib" data-act="del" title="Delete">🗑</button><button class="ib" data-act="x" title="Close">✕</button></div>' +
      '<div class="pd"><i class="sq" style="background:' + colorOf(e) + '"></i><div><h3>' + esc(title(e)) + '</h3><p class="pw">' + esc(when(n)) + '</p></div></div>' +
      (e.notes ? '<div class="pn">' + A.linkify(e.notes) + '</div>' : '') +
      '<div class="pc"><i class="sq sm" style="background:' + (HEX[c.color] || HEX.peacock) + '"></i>' + esc(c.name || '') + '</div>', x, y, 'detail');
    p.querySelector('[data-act=x]').onclick = closePop;
    p.querySelector('[data-act=edit]').onclick = function () { closePop(); editor(e); };
    p.querySelector('[data-act=dup]').onclick = function () { var copy = Object.assign({}, e); delete copy.key; doc.put('ev:' + A.uid(), copy); closePop(); A.toast('Duplicated'); };
    p.querySelector('[data-act=del]').onclick = function () { remove(e); };
  }
  function remove(e) {
    var copy = Object.assign({}, e); delete copy.key;
    doc.del(e.key); closePop(); render();
    A.toast('Note deleted', 'Undo', function () { doc.put(e.key, copy); });
  }

  function dayList(k, x, y) {
    var d = parse(k), evs = events().filter(function (v) { return v.sDay <= d && v.eDay >= d; });
    var p = openPop('<div class="ph"><b class="pt">' + esc(longDay(d)) + '</b><button class="ib" data-act="x">✕</button></div><div class="dl">' +
      evs.map(function (v) { var col = colorOf(v.e); return v.bar ? '<button class="chip bar' + (light(col) ? ' ink' : '') + '" style="background:' + col + '" data-ev="' + esc(v.e.key) + '">' + esc(title(v.e)) + '</button>' : '<button class="chip dot" data-ev="' + esc(v.e.key) + '"><i style="background:' + col + '"></i><b>' + fmtTime(v.s) + '</b> ' + esc(title(v.e)) + '</button>'; }).join('') + '</div>', x, y, 'daylist');
    p.querySelector('[data-act=x]').onclick = closePop;
  }

  // Quick create: a small popover with the essentials, like Google Calendar's.
  function quick(draft, x, y) {
    var p = openPop('<div class="ph"><span></span><button class="ib" data-act="x">✕</button></div>' +
      '<input class="qt" id="qTitle" placeholder="Add title" autofocus value="' + esc(draft.title || '') + '">' +
      timeFields(draft, 'q') +
      '<label class="row2"><span>Calendar</span><select id="qCal">' + calOptions(draft.cal || defaultCal()) + '</select></label>' +
      '<textarea id="qNotes" rows="3" placeholder="Add notes">' + esc(draft.notes || '') + '</textarea>' +
      '<div class="pf"><button class="btn" data-act="more">More options</button><button class="btn primary" data-act="save">Save</button></div>', x, y, 'quick');
    wireTime(p, 'q');
    function read() { return readTime(p, 'q', { title: p.querySelector('#qTitle').value.trim(), cal: p.querySelector('#qCal').value, notes: p.querySelector('#qNotes').value }); }
    p.querySelector('[data-act=x]').onclick = closePop;
    p.querySelector('[data-act=save]').onclick = function () { var d = read(); if (d) { save(null, d); closePop(); } };
    p.querySelector('[data-act=more]').onclick = function () { var d = read(); if (d) { closePop(); editor(d); } };
    p.querySelector('#qTitle').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); p.querySelector('[data-act=save]').click(); } });
  }
  function timeFields(d, px) {
    var s = parse(d.start) || day0(state.date), e = parse(d.end) || s;
    if (!d.allDay && e <= s) e = addMin(s, 60);
    var sT = d.allDay ? '09:00' : hm(s), eT = d.allDay ? '10:00' : hm(e);
    return '<div class="tf"><label class="chk"><input type="checkbox" id="' + px + 'All"' + (d.allDay ? ' checked' : '') + '> All day</label>' +
      '<div class="tfr"><input type="date" id="' + px + 'SD" value="' + ymd(s) + '"><input type="time" id="' + px + 'ST" step="900" value="' + sT + '"><span>to</span><input type="time" id="' + px + 'ET" step="900" value="' + eT + '"><input type="date" id="' + px + 'ED" value="' + ymd(e) + '"></div></div>';
  }
  function wireTime(root, px) {
    var all = root.querySelector('#' + px + 'All'), st = root.querySelector('#' + px + 'ST'), et = root.querySelector('#' + px + 'ET');
    function sync() { root.querySelector('.tf').classList.toggle('allday', all.checked); }
    all.onchange = sync; sync();
    var sd = root.querySelector('#' + px + 'SD'), ed = root.querySelector('#' + px + 'ED'), lastS = parse(sd.value);
    sd.onchange = function () { var ns = parse(sd.value), ne = parse(ed.value); if (ns && lastS && ne) ed.value = ymd(addDays(ne, between(lastS, ns))); lastS = ns; };
    var lastT = st.value;
    st.onchange = function () { var a = toMin(lastT), b = toMin(et.value), c = toMin(st.value); if (a != null && b != null && c != null) { var e = c + (b - a); if (e > c && e < 24 * 60) et.value = pad(Math.floor(e / 60)) + ':' + pad(e % 60); } lastT = st.value; };
  }
  function toMin(v) { var m = /^(\d\d):(\d\d)/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; }
  function readTime(root, px, base) {
    var all = root.querySelector('#' + px + 'All').checked, sd = root.querySelector('#' + px + 'SD').value, ed = root.querySelector('#' + px + 'ED').value || sd;
    var st = root.querySelector('#' + px + 'ST').value || '09:00', et = root.querySelector('#' + px + 'ET').value || '10:00';
    if (!sd) { A.toast('Pick a date'); return null; }
    var out = Object.assign({}, base, { allDay: all });
    if (all) { if (ed < sd) ed = sd; out.start = sd; out.end = ed; }
    else {
      var s = parse(sd + 'T' + st), e = parse(ed + 'T' + et);
      if (e <= s) { if (ed === sd && toMin(et) <= toMin(st)) e = addMin(s, 60); else { A.toast('The end is before the start'); return null; } }
      out.start = ymdhm(s); out.end = ymdhm(e);
    }
    return out;
  }
  function save(key, d) {
    var rec = { title: d.title || '', start: d.start, end: d.end, allDay: !!d.allDay, cal: d.cal || defaultCal(), notes: d.notes || '' };
    if (d.color) rec.color = d.color;
    doc.put(key || ('ev:' + A.uid()), rec);
    render();
  }

  // The full editor.
  function editor(e) {
    var key = e.key || null, color = e.color || '';
    var m = A.modal('<h3>' + (key ? 'Edit note' : 'New note') + '</h3>' +
      '<input class="qt big" id="eTitle" placeholder="Add title" value="' + esc(e.title || '') + '">' + timeFields(e, 'e') +
      '<label class="row2"><span>Calendar</span><select id="eCal">' + calOptions(e.cal || defaultCal()) + '</select></label>' +
      '<div class="row2"><span>Colour</span><div class="swatches"><button type="button" class="sw def' + (!color ? ' on' : '') + '" data-c="" title="Calendar colour">Default</button>' +
      COLORS.map(function (c) { return '<button type="button" class="sw' + (color === c[0] ? ' on' : '') + '" data-c="' + c[0] + '" title="' + c[1] + '" style="background:' + c[2] + '"></button>'; }).join('') + '</div></div>' +
      '<textarea id="eNotes" rows="8" placeholder="Notes: what happens, who is in it, anything to remember">' + esc(e.notes || '') + '</textarea>' +
      '<div class="row end">' + (key ? '<button class="btn danger" data-act="del">Delete</button><span class="sp"></span>' : '') + '<button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button></div>', 'editor');
    var el = m.el; wireTime(el, 'e');
    el.querySelectorAll('.sw').forEach(function (b) { b.onclick = function () { color = b.getAttribute('data-c'); el.querySelectorAll('.sw').forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
    el.querySelector('[data-act=save]').onclick = function () {
      var d = readTime(el, 'e', { title: el.querySelector('#eTitle').value.trim(), cal: el.querySelector('#eCal').value, notes: el.querySelector('#eNotes').value, color: color });
      if (d) { save(key, d); m.close(); }
    };
    var del = el.querySelector('[data-act=del]'); if (del) del.onclick = function () { m.close(); remove(doc.get(key)); };
  }

  // Calendars: add, rename, recolour, delete.
  function calDialog(id) {
    var c = id ? doc.get('cal:' + id) : { name: '', color: 'basil' }, color = c.color;
    var count = id ? doc.all('ev:').filter(function (e) { return e.cal === id; }).length : 0;
    var m = A.modal('<h3>' + (id ? 'Calendar' : 'New calendar') + '</h3><label class="fld">Name<input id="cName" value="' + esc(c.name) + '" placeholder="For example: Shoot days"></label>' +
      '<div class="row2"><span>Colour</span><div class="swatches">' + COLORS.map(function (x) { return '<button type="button" class="sw' + (color === x[0] ? ' on' : '') + '" data-c="' + x[0] + '" title="' + x[1] + '" style="background:' + x[2] + '"></button>'; }).join('') + '</div></div>' +
      (id ? '<p class="hint">' + count + ' note' + (count === 1 ? '' : 's') + ' in this calendar.' + (count ? ' Move or delete them before deleting the calendar.' : '') + '</p>' : '') +
      '<div class="row end">' + (id && !count && cals().length > 1 ? '<button class="btn danger" data-act="del">Delete</button><span class="sp"></span>' : '') + '<button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button></div>');
    var el = m.el;
    el.querySelectorAll('.sw').forEach(function (b) { b.onclick = function () { color = b.getAttribute('data-c'); el.querySelectorAll('.sw').forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
    el.querySelector('[data-act=save]').onclick = function () {
      var name = el.querySelector('#cName').value.trim(); if (!name) { A.toast('Give it a name'); return; }
      doc.put('cal:' + (id || A.uid()), { name: name, color: color, order: c.order || cals().length + 1 }); m.close(); render();
    };
    var d = el.querySelector('[data-act=del]'); if (d) d.onclick = function () { doc.del('cal:' + id); m.close(); render(); };
  }

  // ---------- pointer interactions ----------
  function cellAt(x, y, sel) { var els = document.elementsFromPoint(x, y); for (var i = 0; i < els.length; i++) if (els[i].matches && els[i].matches(sel)) return els[i]; return null; }
  function d0end(d) { return d.end0; }
  function snap(m) { return Math.round(m / SNAP) * SNAP; }
  function colMinutes(col, y) { var r = col.getBoundingClientRect(); return Math.max(0, Math.min(24 * 60, (y - r.top) * 60 / HOUR)); }

  var drag = null;
  $('view').addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    var t = e.target;
    if (t.closest('.dnum,.more,.lnk,.ldate,.litem')) return;
    var rs = t.closest('[data-resize]'), ev = t.closest('[data-ev]');
    if (rs) { var xr = norm(doc.get(rs.getAttribute('data-resize'))); drag = { kind: 'resize', key: rs.getAttribute('data-resize'), x0: e.clientX, y0: e.clientY, el: rs.parentNode, end0: xr ? (xr.en - day0(xr.s)) / 60000 : 0 }; e.preventDefault(); return; }
    if (ev) {
      var cell = cellAt(e.clientX, e.clientY, '[data-date]');
      drag = { kind: 'move', key: ev.getAttribute('data-ev'), x0: e.clientX, y0: e.clientY, el: ev, from: cell && cell.getAttribute('data-date'), timed: ev.classList.contains('tev') };
      if (drag.timed) { var col = ev.closest('.gcol'); drag.m0 = colMinutes(col, e.clientY); }
      return;
    }
    var mc = t.closest('.mcell,.gacell'), gc = t.closest('.gcol');
    if (mc) { drag = { kind: 'days', a: mc.getAttribute('data-date'), b: mc.getAttribute('data-date'), x0: e.clientX, y0: e.clientY, sel: mc.classList.contains('gacell') ? '.gacell' : '.mcell' }; mark(); e.preventDefault(); return; }
    if (gc) {
      var m0 = Math.floor(colMinutes(gc, e.clientY) / SNAP) * SNAP;
      drag = { kind: 'time', col: gc, day: gc.getAttribute('data-date'), a: m0, b: m0 + SNAP, x0: e.clientX, y0: e.clientY, moved: false };
      ghost(); e.preventDefault();
    }
  });
  function mark() {
    var a = drag.a < drag.b ? drag.a : drag.b, b = drag.a < drag.b ? drag.b : drag.a;
    document.querySelectorAll(drag.sel).forEach(function (c) { var d = c.getAttribute('data-date'); c.classList.toggle('sel', d >= a && d <= b); });
  }
  function ghost() {
    var g = $('ghostSel'); if (!g) { g = document.createElement('div'); g.id = 'ghostSel'; g.className = 'ghostsel'; }
    if (g.parentNode !== drag.col) drag.col.appendChild(g);
    var a = Math.min(drag.a, drag.b), b = Math.max(drag.a, drag.b);
    g.style.top = a * HOUR / 60 + 'px'; g.style.height = Math.max(SNAP, b - a) * HOUR / 60 + 'px';
    g.textContent = fmtRange(withMins(parse(drag.day), a), withMins(parse(drag.day), Math.max(a + SNAP, b)));
  }
  window.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var far = Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 4;
    if (drag.kind === 'days') { var c = cellAt(e.clientX, e.clientY, drag.sel); if (c) { drag.b = c.getAttribute('data-date'); mark(); } }
    else if (drag.kind === 'time') { if (far) drag.moved = true; var m = snap(colMinutes(drag.col, e.clientY)); drag.b = m > drag.a ? m : drag.a + SNAP; if (m <= drag.a) { drag.b = drag.a + SNAP; } ghost(); }
    else if (drag.kind === 'move' && far) {
      drag.moving = true; drag.el.classList.add('dragging');
      if (drag.timed) {
        var col = cellAt(e.clientX, e.clientY, '.gcol');
        if (col) { if (drag.el.parentNode !== col) col.appendChild(drag.el); var dm = snap(colMinutes(col, e.clientY) - drag.m0); drag.dm = dm; drag.to = col.getAttribute('data-date');
          var x = norm(doc.get(drag.key)); if (x) { var st = mins(x.s) + dm; drag.el.style.top = st * HOUR / 60 + 'px'; drag.el.style.left = '1px'; drag.el.style.width = 'calc(100% - 8px)'; } }
      } else {
        var cell = cellAt(e.clientX, e.clientY, '[data-date]');
        document.querySelectorAll('.drop').forEach(function (c) { c.classList.remove('drop'); });
        if (cell) { cell.classList.add('drop'); drag.to = cell.getAttribute('data-date'); }
      }
    } else if (drag.kind === 'resize') {
      var col2 = drag.el.parentNode, x2 = norm(doc.get(drag.key)); if (!x2) return;
      var end = Math.min(24 * 60, Math.max(mins(x2.s) + SNAP, d0end(drag) + snap((e.clientY - drag.y0) * 60 / HOUR)));
      drag.end = end; drag.el.style.height = (end - mins(x2.s)) * HOUR / 60 - 2 + 'px';
    }
  });
  window.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag; drag = null;
    document.querySelectorAll('.drop').forEach(function (c) { c.classList.remove('drop'); });
    if (d.kind === 'days') {
      var a = d.a < d.b ? d.a : d.b, b = d.a < d.b ? d.b : d.a;
      quick({ allDay: true, start: a, end: b }, e.clientX, e.clientY);
    } else if (d.kind === 'time') {
      var a2 = Math.min(d.a, d.b), b2 = d.moved ? Math.max(d.a, d.b) : a2 + 60;
      if (b2 > 24 * 60) b2 = 24 * 60;
      var day = parse(d.day), s = withMins(day, a2), en = b2 >= 24 * 60 ? addDays(day, 1) : withMins(day, b2);
      quick({ allDay: false, start: ymdhm(s), end: ymdhm(en) }, e.clientX, e.clientY);
    } else if (d.kind === 'move') {
      if (!d.moving) { detail(d.key, e.clientX, e.clientY); return; }
      var ev = doc.get(d.key); if (!ev) return render();
      var x = norm(ev), shift = d.to && d.from ? between(parse(d.from), parse(d.to)) : 0;
      if (d.timed) {
        var dm = d.dm || 0, ns = addMin(addDays(x.s, shift), dm), ne = addMin(addDays(x.en, shift), dm);
        doc.put(d.key, Object.assign({}, ev, { start: ymdhm(ns), end: ymdhm(ne) }));
      } else if (shift) {
        doc.put(d.key, Object.assign({}, ev, ev.allDay ? { start: ymd(addDays(x.s, shift)), end: ymd(addDays(x.en, shift)) } : { start: ymdhm(addDays(x.s, shift)), end: ymdhm(addDays(x.en, shift)) }));
      }
      render();
    } else if (d.kind === 'resize') {
      var ev2 = doc.get(d.key); if (!ev2 || d.end == null) return render();
      var x3 = norm(ev2); doc.put(d.key, Object.assign({}, ev2, { end: ymdhm(d.end >= 24 * 60 ? addDays(day0(x3.s), 1) : withMins(x3.s, d.end)) })); render();
    }
  });

  $('view').addEventListener('click', function (e) {
    var g = e.target.closest('[data-goday]'); if (g) { go('day', parse(g.getAttribute('data-goday'))); return; }
    var more = e.target.closest('[data-more]'); if (more) { dayList(more.getAttribute('data-more'), e.clientX, e.clientY); return; }
    var li = e.target.closest('.litem'); if (li) { detail(li.getAttribute('data-ev'), e.clientX, e.clientY); }
  });
  document.addEventListener('click', function (e) {
    var c = e.target.closest('.pop.daylist [data-ev]'); if (c) detail(c.getAttribute('data-ev'), e.clientX, e.clientY);
  });
  $('side').addEventListener('click', function (e) {
    var t = e.target, v;
    if ((v = t.closest('[data-mini]'))) { state.mini = new Date(state.mini.getFullYear(), state.mini.getMonth() + +v.getAttribute('data-mini'), 1); renderSide(); return; }
    if ((v = t.closest('[data-pick]'))) { var d = parse(v.getAttribute('data-pick')); go(null, d); if (window.innerWidth < 900) document.body.classList.remove('side-open'); return; }
    if ((v = t.closest('[data-editcal]'))) { calDialog(v.getAttribute('data-editcal')); return; }
    if (t.closest('#addCal')) calDialog(null);
  });
  $('side').addEventListener('change', function (e) {
    var id = e.target.getAttribute('data-vis'); if (id == null) return;
    if (e.target.checked) delete hidden[id]; else hidden[id] = 1;
    A.store('awsfilm-cal-hidden', hidden); render();
  });

  // ---------- top bar, keyboard ----------
  function wire() {
    $('todayBtn').onclick = function () { go(null, new Date()); };
    $('prevBtn').onclick = function () { step(-1); };
    $('nextBtn').onclick = function () { step(1); };
    $('viewSel').onchange = function () { go($('viewSel').value); };
    $('createBtn').onclick = function (e) {
      var d = state.date;
      quick({ allDay: state.view === 'month' || state.view === 'schedule', start: state.view === 'month' || state.view === 'schedule' ? ymd(d) : ymdhm(withMins(d, 9 * 60)), end: state.view === 'month' || state.view === 'schedule' ? ymd(d) : ymdhm(withMins(d, 10 * 60)) }, e.clientX, e.clientY + 30);
    };
    $('menuBtn').onclick = function () { document.body.classList.toggle('side-open'); setTimeout(render, 220); };
    $('printBtn').onclick = function () { window.print(); };
    var q = $('q');
    q.addEventListener('input', function () { state.query = q.value.trim(); render(); });
    q.addEventListener('keydown', function (e) { if (e.key === 'Escape') { q.value = ''; state.query = ''; q.blur(); render(); } });
    document.addEventListener('keydown', function (e) {
      if (e.target.closest('input,textarea,select,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.modal')) { if (e.key === 'Escape') closePop(); return; }
      var k = e.key;
      if (k === 'Escape') closePop();
      else if (k === 'c') { e.preventDefault(); $('createBtn').click(); }
      else if (k === 't') go(null, new Date());
      else if (k === 'd') go('day'); else if (k === 'w') go('week'); else if (k === 'm') go('month'); else if (k === 'a') go('schedule');
      else if (k === 'ArrowRight' || k === 'j' || k === 'n') step(1);
      else if (k === 'ArrowLeft' || k === 'k' || k === 'p') step(-1);
      else if (k === '/') { e.preventDefault(); q.focus(); }
    });
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (!pop) render(); }, 150); });
    window.addEventListener('hashchange', function () { fromHash() && render(); });
  }
  function fromHash() {
    var m = /^#\/(month|week|day|schedule)\/(\d{4}-\d\d-\d\d)$/.exec(location.hash);
    if (!m) return false;
    state.view = m[1]; state.date = parse(m[2]); state.mini = new Date(state.date.getFullYear(), state.date.getMonth(), 1);
    return true;
  }

  A.boot(function () {
    doc = A.doc('calendar', 'Calendar');
    state.date = parse((A.site().calendarStart) || START);
    state.mini = new Date(state.date.getFullYear(), state.date.getMonth(), 1);
    fromHash();
    if (window.innerWidth < 900) document.body.classList.remove('side-open'); else document.body.classList.add('side-open');
    wire();
    doc.on(function () { if (!drag && !document.querySelector('.modal') && !(pop && pop.classList.contains('quick'))) render(); });
    render();
    if (!doc.all('cal:').length) {   // a brand-new calendar: make the two starting calendars once the shared copy has loaded
      setTimeout(function () { if (!doc.all('cal:').length) { doc.put('cal:story', { name: 'Story timeline', color: 'peacock', order: 1 }); doc.put('cal:prod', { name: 'Production', color: 'tomato', order: 2 }); } }, 4000);
    }
  });
})();
