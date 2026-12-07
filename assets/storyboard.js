/* AWS storyboard: turn rough sketches into clean, consistent storyboard frames, scene by scene.
 * Sketches and frames are saved encrypted (core.js); the OpenAI image API is called from the browser.
 * Consistency comes from passing references with each sketch: the characters in the shot and up to
 * two approved frames chosen as style references.
 */
(function () {
  'use strict';
  var A = window.AWS, $ = A.$, esc = A.esc;
  var PRESETS = {
    quick: { label: 'Quick draft', model: 'gpt-image-2.6-flare', quality: 'low', est: 0.02 },
    better: { label: 'Better', model: 'gpt-image-2.6-flare', quality: 'medium', est: 0.06 },
    best: { label: 'Best (slower)', model: 'gpt-image-2.6-sunburst', quality: 'high', est: 0.2 }
  };
  var STYLES = {
    pencil: { label: 'Pencil storyboard, black and white', text: 'a clean professional film storyboard drawing: confident pencil and ink linework, grey tonal shading, plain white paper, no colour' },
    ink: { label: 'Ink and grey marker', text: 'an inked storyboard frame with grey marker wash: strong blacks, clear silhouettes, simple readable shapes, no colour' },
    marker: { label: 'Colour marker', text: 'a storyboard frame in muted colour marker: loose but clean lines, limited natural palette, readable shapes' },
    cinematic: { label: 'Cinematic colour frame', text: 'a cinematic colour concept frame: natural light, film-still composition, painterly but clear' }
  };
  var ASPECTS = { '16:9': '1536x864', '2.39:1': '1536x640', '1.85:1': '1536x832', '4:3': '1024x768', '1:1': '1024x1024', '9:16': '864x1536' };
  var SHOTS = ['', 'Extreme wide', 'Wide', 'Full', 'Medium wide', 'Medium', 'Medium close-up', 'Close-up', 'Extreme close-up', 'Over the shoulder', 'Two-shot', 'Point of view', 'Insert', 'Aerial'];
  var MOVES = ['', 'Static', 'Pan', 'Tilt', 'Push in', 'Pull out', 'Tracking', 'Handheld', 'Crane', 'Zoom', 'Whip pan'];
  var doc, cur = null, busy = {}, quiet = false;

  // ---------- data ----------
  function settings() { return Object.assign({ style: 'pencil', styleText: '', aspect: '16:9', preset: 'quick', styleRefs: [] }, doc.get('set:main') || {}); }
  function putSettings(s) { var o = Object.assign({}, s); delete o.key; doc.put('set:main', o); }
  function scenes() { return doc.all('scene:').sort(function (a, b) { return (a.order || 0) - (b.order || 0); }); }
  function panels(sceneId) { return doc.all('panel:').filter(function (p) { return p.scene === sceneId; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); }); }
  function chars() { return doc.all('char:').sort(function (a, b) { return (a.order || 0) - (b.order || 0) || (a.name || '').localeCompare(b.name || ''); }); }
  function id(o) { return o.key.slice(o.key.indexOf(':') + 1); }
  function sceneName(s) { return (s.num ? s.num + ' · ' : '') + (s.title || s.heading || 'Untitled scene'); }
  function panelNo(p, list) { return p.label || String((list || panels(p.scene)).findIndex(function (x) { return x.key === p.key; }) + 1); }
  function shown(p) { return p.pick || (p.versions && p.versions.length ? p.versions[p.versions.length - 1].id : '') || p.sketch || ''; }
  function money(n) { return '$' + (n < 0.995 ? n.toFixed(2) : n.toFixed(2)); }
  function monthCost() {
    var ym = new Date().toISOString().slice(0, 7), t = 0, n = 0;
    doc.all('panel:').forEach(function (p) { (p.versions || []).forEach(function (v) { if ((v.at || '').slice(0, 7) === ym) { t += v.cost || 0; n++; } }); });
    doc.all('char:').forEach(function (c) { if (c.cost && (c.at || '').slice(0, 7) === ym) { t += c.cost; n++; } });
    return { cost: t, n: n };
  }

  // ---------- images ----------
  function setImg(img, imageId) {
    if (!imageId) { img.removeAttribute('src'); img.classList.add('none'); return; }
    img.classList.remove('none'); img.dataset.id = imageId;
    A.blobs.url(imageId).then(function (u) { if (img.dataset.id === imageId) img.src = u; }, function (e) { img.alt = e.message; img.classList.add('missing'); });
  }
  function fillImages(root) { (root || document).querySelectorAll('img[data-img]').forEach(function (im) { setImg(im, im.getAttribute('data-img')); }); }
  function readImage(file) {   // downscale to 1600 px on the long side, flatten onto white, save as JPEG
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var s = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * s), h = Math.round(im.naturalHeight * s);
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('Could not read that image.')); }, 'image/jpeg', 0.9);
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('That file is not an image this browser can open.')); };
      im.src = url;
    });
  }
  function dataUrl(imageId) {
    return A.blobs.get(imageId).then(function (b) { return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.readAsDataURL(b); }); });
  }
  function download(imageId, name) {
    A.blobs.get(imageId).then(function (b) {
      var a = document.createElement('a'), ext = (b.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      a.href = URL.createObjectURL(b); a.download = name.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_') + '.' + ext;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    });
  }

  // ---------- generation ----------
  function buildPrompt(p, sc, st, refs, hasSketch, extra) {
    var style = (STYLES[st.style] || STYLES.pencil).text + (st.styleText ? '. ' + st.styleText : '');
    var lines = [];
    if (hasSketch) lines.push('Redraw the first image, a rough storyboard sketch, as one clean, finished storyboard frame for a feature film. Keep the composition, camera angle, framing, horizon line, the number of people and their positions and poses exactly as in the sketch; improve only the drawing, proportions, perspective and clarity.');
    else lines.push('Draw one clean, finished storyboard frame for a feature film.');
    lines.push('Style: ' + style + '.');
    lines.push('Frame: ' + st.aspect + ' landscape film frame filling the whole image.'.replace(' landscape', st.aspect === '9:16' ? ' vertical' : ' landscape'));
    if (sc && (sc.heading || sc.title)) lines.push('Scene: ' + [sc.heading, sc.title].filter(Boolean).join(', ') + '.');
    if (p.shot || p.move) lines.push('Shot: ' + [p.shot, p.move && p.move !== 'Static' ? 'camera ' + p.move.toLowerCase() : ''].filter(Boolean).join(', ') + '.');
    if (p.action) lines.push('What happens: ' + p.action);
    var cs = (p.chars || []).map(function (cid) { return doc.get('char:' + cid); }).filter(Boolean);
    if (cs.length) lines.push('Characters in the shot: ' + cs.map(function (c) { return c.name + (c.desc ? ' (' + c.desc + ')' : ''); }).join('; ') + '.');
    refs.forEach(function (r) { lines.push('Image ' + r.n + ' is ' + r.what + '.'); });
    if (refs.some(function (r) { return r.style; })) lines.push('Match the style reference closely: line quality, shading, level of detail and how the characters are drawn.');
    if (extra) lines.push(extra);
    lines.push('Do not add any text, captions, speech bubbles, panel numbers, borders, arrows or watermarks.');
    return lines.join('\n');
  }
  function generate(pkey, opts) {
    var key = A.openaiKey(); if (!key) { A.toast('Add an OpenAI key in Settings first'); return Promise.resolve(); }
    var p = doc.get(pkey); if (!p || busy[pkey]) return Promise.resolve();
    var st = settings(), sc = doc.get('scene:' + p.scene), preset = PRESETS[opts.preset || st.preset] || PRESETS.quick;
    var useSketch = !!p.sketch && !opts.fromText, refs = [], images = [];
    busy[pkey] = Date.now(); paintBusy();
    var jobs = [];
    if (useSketch) jobs.push(dataUrl(p.sketch).then(function (u) { images[0] = u; }));
    var n = useSketch ? 2 : 1;
    (p.chars || []).forEach(function (cid) { var c = doc.get('char:' + cid); if (c && c.img && refs.length < 6) { refs.push({ n: n++, what: 'a reference for ' + c.name + ': keep the face, hair, build and costume consistent', img: c.img }); } });
    (st.styleRefs || []).filter(function (r) { return r !== shown(p); }).slice(-2).forEach(function (r) { refs.push({ n: n++, what: 'a style reference: an approved frame from this storyboard', img: r, style: true }); });
    refs.forEach(function (r) { jobs.push(dataUrl(r.img).then(function (u) { r.url = u; }, function () { r.url = ''; })); });
    var t0 = Date.now();
    return Promise.all(jobs).then(function () {
      refs = refs.filter(function (r) { return r.url; });
      refs.forEach(function (r, i) { r.n = i + (useSketch ? 2 : 1); });
      var body = { model: preset.model, prompt: buildPrompt(p, sc, st, refs, useSketch, opts.extra), size: ASPECTS[st.aspect] || ASPECTS['16:9'], quality: preset.quality, output_format: 'webp', output_compression: 82, n: 1 };
      var list = (useSketch ? [images[0]] : []).concat(refs.map(function (r) { return r.url; }));
      var url = 'https://api.openai.com/v1/images/' + (list.length ? 'edits' : 'generations');
      if (list.length) body.images = list.map(function (u) { return { image_url: u }; });
      return fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var m = (j.error && j.error.message) || ('OpenAI answered ' + r.status);
          if (r.status === 401) m = 'OpenAI refused the key. Check it in Settings.';
          else if (r.status === 429) m = 'OpenAI says the limit or the credit has run out: ' + m;
          throw new Error(m);
        }
        var u = j.usage || {}, d = u.input_tokens_details || {};
        var cost = (d.text_tokens || 0) * 5e-6 + (d.image_tokens || 0) * 8e-6 + (u.output_tokens || 0) * 30e-6;
        var bytes = A.unb64(j.data[0].b64_json), vid = A.uid();
        return A.blobs.put(vid, new Blob([bytes], { type: 'image/webp' })).then(function () {
          var now = doc.get(pkey) || p, versions = (now.versions || []).concat([{ id: vid, at: new Date().toISOString(), model: preset.model, quality: preset.quality, cost: Math.round(cost * 1000) / 1000, secs: Math.round((Date.now() - t0) / 1000), from: useSketch ? 'sketch' : 'text' }]);
          doc.put(pkey, Object.assign({}, now, { versions: versions, pick: vid }));
          return vid;
        });
      });
    }).catch(function (e) { A.toast(e.message.slice(0, 160)); }).then(function (v) { delete busy[pkey]; paintBusy(); renderMain(); return v; });
  }
  function paintBusy() {
    document.querySelectorAll('[data-panel]').forEach(function (c) { c.classList.toggle('busy', !!busy[c.getAttribute('data-panel')]); });
    var g = document.querySelector('.dlg.panel'); if (g) g.classList.toggle('busy', !!busy[g.getAttribute('data-key')]);
  }

  // ---------- sidebar ----------
  function renderSide() {
    var list = scenes(), mc = monthCost();
    $('side').innerHTML = '<button class="btn primary wide" id="newScene">+ New scene</button><div class="slist">' +
      (list.length ? list.map(function (s) {
        var n = panels(id(s)).length;
        return '<button class="sitem' + (cur === id(s) ? ' on' : '') + '" data-scene="' + esc(id(s)) + '"><b>' + esc(sceneName(s)) + '</b><span>' + n + ' panel' + (n === 1 ? '' : 's') + '</span></button>';
      }).join('') : '<p class="hint">No scenes yet. Make one, then add sketches.</p>') + '</div>' +
      '<div class="sfoot"><button class="btn wide" id="styleBtn">Style and characters</button><button class="btn wide" id="printAll"' + (list.length ? '' : ' disabled') + '>Print all scenes</button>' +
      '<p class="hint">Image generation this month: ' + mc.n + ' frame' + (mc.n === 1 ? '' : 's') + ', about ' + money(mc.cost) + '.</p></div>';
  }

  // ---------- main ----------
  function renderMain() {
    var main = $('sbMain'), s = cur && doc.get('scene:' + cur);
    if (!s) {
      var list = scenes();
      main.innerHTML = '<div class="intro"><h1>Storyboard</h1><p>Upload rough sketches, one per shot. Each becomes a clean frame in a single consistent style, kept scene by scene, ready to print for the cast and crew.</p>' +
        '<ol><li><b>New scene</b>, then <b>Add sketches</b> (or drag photos of the pages in, or paste a screenshot).</li><li>Press <b>Clean up</b> on a panel, or <b>Clean up all</b>. A quick draft costs about 2 cents and takes about 10 seconds.</li>' +
        '<li>In <b>Style and characters</b>, add a picture for each character and mark a frame you like as a <b>style reference</b>: every new frame is matched to them.</li><li><b>Print</b> a scene or everything, and save it as a PDF to send.</li></ol>' +
        (list.length ? '<p>Pick a scene on the left.</p>' : '<button class="btn primary" id="newScene2">+ New scene</button>') + '</div>';
      var b = $('newScene2'); if (b) b.onclick = newScene;
      return;
    }
    var ps = panels(cur), st = settings(), pending = ps.filter(function (p) { return p.sketch && !(p.versions || []).length; }).length;
    var h = '<div class="shead"><div class="sfields"><input class="num" id="sNum" value="' + esc(s.num || '') + '" placeholder="#" title="Scene number">' +
      '<input class="ttl" id="sTitle" value="' + esc(s.title || '') + '" placeholder="Scene title">' +
      '<input class="hd" id="sHead" value="' + esc(s.heading || '') + '" placeholder="INT. DINER – NIGHT"></div>' +
      '<textarea id="sNotes" rows="2" placeholder="Scene notes">' + esc(s.notes || '') + '</textarea>' +
      '<div class="sacts"><label class="btn primary file">Add sketches<input type="file" id="addFiles" accept="image/*" multiple hidden></label>' +
      '<button class="btn" id="addText">Add a panel without a sketch</button>' +
      '<button class="btn" id="cleanAll"' + (pending ? '' : ' disabled') + ' title="Clean up every sketch that has no frame yet">Clean up all' + (pending ? ' (' + pending + ')' : '') + '</button>' +
      '<select id="preset" title="Quality">' + Object.keys(PRESETS).map(function (k) { return '<option value="' + k + '"' + (st.preset === k ? ' selected' : '') + '>' + PRESETS[k].label + ' · about ' + money(PRESETS[k].est) + '</option>'; }).join('') + '</select>' +
      '<span class="sp"></span><button class="btn" id="printScene"' + (ps.length ? '' : ' disabled') + '>Print / PDF</button><button class="ib" id="sceneUp" title="Move scene up">↑</button><button class="ib" id="sceneDown" title="Move scene down">↓</button><button class="ib" id="delScene" title="Delete scene">🗑</button></div></div>';
    h += '<div class="grid" id="drop">' + ps.map(function (p) {
      var img = shown(p), gen = (p.versions || []).length;
      return '<div class="card' + (busy[p.key] ? ' busy' : '') + '" data-panel="' + esc(p.key) + '"><div class="frame"><img data-img="' + esc(img) + '" alt="">' + (!gen && p.sketch ? '<span class="tag">Sketch</span>' : '') + '<div class="spin"></div></div>' +
        '<div class="cb"><b>' + esc(panelNo(p, ps)) + '</b><span>' + esc([p.shot, p.move].filter(Boolean).join(' · ')) + '</span></div>' +
        '<p>' + esc(p.action || (p.dialogue ? '“' + p.dialogue + '”' : '')) + '</p>' +
        '<div class="ca">' + (p.sketch || p.action ? '<button class="btn sm" data-gen="' + esc(p.key) + '">' + (gen ? 'Try again' : 'Clean up') + '</button>' : '') + '<button class="btn sm" data-open="' + esc(p.key) + '">Open</button></div></div>';
    }).join('') + '<label class="card add file"><input type="file" accept="image/*" multiple hidden data-add><span>+</span>Add sketches<small>or drop images here, or paste</small></label></div>';
    main.innerHTML = h;
    fillImages(main);
    ['sNum', 'sTitle', 'sHead', 'sNotes'].forEach(function (f) {
      $(f).addEventListener('change', function () { var now = doc.get('scene:' + cur); if (!now) return; var o = {}; o[{ sNum: 'num', sTitle: 'title', sHead: 'heading', sNotes: 'notes' }[f]] = $(f).value.trim(); quiet = true; try { doc.put('scene:' + cur, Object.assign({}, now, o)); } finally { quiet = false; } renderSide(); });
    });
    $('addFiles').onchange = function () { addFiles(this.files); this.value = ''; };
    main.querySelector('[data-add]').onchange = function () { addFiles(this.files); this.value = ''; };
    $('addText').onclick = function () { var k = addPanel({}); openPanel(k); };
    $('cleanAll').onclick = function () { panels(cur).filter(function (p) { return p.sketch && !(p.versions || []).length; }).forEach(function (p, i) { setTimeout(function () { generate(p.key, {}); }, i * 400); }); };
    $('preset').onchange = function () { var s2 = settings(); s2.preset = $('preset').value; putSettings(s2); };
    $('printScene').onclick = function () { print([cur]); };
    $('sceneUp').onclick = function () { moveScene(-1); }; $('sceneDown').onclick = function () { moveScene(1); };
    $('delScene').onclick = function () {
      var sc = doc.get('scene:' + cur), ps2 = panels(cur), keep = { s: sc, p: ps2 };
      ps2.forEach(function (p) { doc.del(p.key); }); doc.del('scene:' + cur); cur = (scenes()[0] && id(scenes()[0])) || null; renderAll();
      A.toast('Scene deleted', 'Undo', function () { doc.put(keep.s.key, keep.s); keep.p.forEach(function (p) { doc.put(p.key, p); }); cur = id(keep.s); renderAll(); });
    };
  }
  function renderAll() { renderSide(); renderMain(); }

  function newScene() {
    var list = scenes(), max = 0;
    list.forEach(function (s) { var n = parseInt(s.num, 10); if (n > max) max = n; });
    var k = A.uid(); doc.put('scene:' + k, { num: String(max + 1), title: '', heading: '', notes: '', order: (list.length ? (list[list.length - 1].order || 0) : 0) + 1 });
    cur = k; renderAll(); setTimeout(function () { var t = $('sTitle'); if (t) t.focus(); }, 30);
  }
  function moveScene(dir) {
    var list = scenes(), i = list.findIndex(function (s) { return id(s) === cur; }), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var a = list[i], b = list[j], oa = a.order || i, ob = b.order || j;
    doc.put(a.key, Object.assign({}, a, { order: ob === oa ? ob + dir : ob })); doc.put(b.key, Object.assign({}, b, { order: oa })); renderSide();
  }
  function addPanel(fields, after) {
    var ps = panels(cur), order = ps.length ? (ps[ps.length - 1].order || 0) + 1 : 1;
    if (after) { var i = ps.findIndex(function (p) { return p.key === after; }); if (i >= 0) order = i + 1 < ps.length ? ((ps[i].order || 0) + (ps[i + 1].order || 0)) / 2 : (ps[i].order || 0) + 1; }
    var k = 'panel:' + A.uid();
    doc.put(k, Object.assign({ scene: cur, order: order, label: '', shot: '', move: '', chars: [], action: '', dialogue: '', notes: '', sketch: '', versions: [], pick: '' }, fields));
    return k;
  }
  function addFiles(files) {
    if (!cur) { A.toast('Make or pick a scene first'); return; }
    var list = Array.prototype.filter.call(files || [], function (f) { return /^image\//.test(f.type); });
    if (!list.length) return;
    list.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    list.reduce(function (p, f) {
      return p.then(function () { return readImage(f); }).then(function (blob) {
        var sid = A.uid(); return A.blobs.put(sid, blob).then(function () { addPanel({ sketch: sid }); });
      }).catch(function (e) { A.toast(e.message); });
    }, Promise.resolve()).then(function () { renderAll(); A.toast(list.length + ' sketch' + (list.length === 1 ? '' : 'es') + ' added'); });
  }

  // ---------- one panel ----------
  function openPanel(pkey) {
    var p = doc.get(pkey); if (!p) return;
    var ps = panels(p.scene), sc = doc.get('scene:' + p.scene), st = settings(), view = shown(p);
    var cs = chars();
    function strip(p) {
      var items = (p.sketch ? [{ id: p.sketch, sketch: true }] : []).concat((p.versions || []).slice().reverse());
      return items.map(function (v) {
        return '<button class="ver' + (v.id === view ? ' on' : '') + (v.id === p.pick ? ' pick' : '') + '" data-ver="' + esc(v.id) + '"><img data-img="' + esc(v.id) + '" alt=""><span>' + (v.sketch ? 'Sketch' : (v.quality || '') + (v.cost ? ' · ' + money(v.cost) : '')) + '</span></button>';
      }).join('');
    }
    var m = A.modal('<div class="ph2"><h3>' + esc(sceneName(sc || {})) + ' · panel ' + esc(panelNo(p, ps)) + '</h3><button class="ib" data-close title="Close">✕</button></div>' +
      '<div class="pbody"><div class="pview"><div class="big"><img id="bigImg" data-img="' + esc(view) + '" alt=""><div class="spin"></div></div><div class="vers" id="vers">' + strip(p) + '</div>' +
      '<div class="vacts"><button class="btn sm" id="vUse">Use this one</button><button class="btn sm" id="vDl">Download</button><button class="btn sm" id="vStyle">Style reference</button><select id="vChar"><option value="">Use as a character picture…</option>' + cs.map(function (c) { return '<option value="' + esc(id(c)) + '">' + esc(c.name) + '</option>'; }).join('') + '</select><button class="btn sm" id="vDel">Remove</button></div>' +
      '<div class="gen"><label class="file btn sm">Replace sketch<input type="file" id="newSketch" accept="image/*" hidden></label>' +
      '<input id="extra" placeholder="Extra direction for the next try (optional), e.g. low angle, dusk light">' +
      '<select id="pPreset">' + Object.keys(PRESETS).map(function (k) { return '<option value="' + k + '"' + (st.preset === k ? ' selected' : '') + '>' + PRESETS[k].label + ' · about ' + money(PRESETS[k].est) + '</option>'; }).join('') + '</select>' +
      (p.sketch ? '<button class="btn primary" id="genSketch">Clean up the sketch</button>' : '') + '<button class="btn' + (p.sketch ? '' : ' primary') + '" id="genText">Draw from the description</button></div></div>' +
      '<div class="pform"><div class="r2"><label>Panel<input id="pLabel" value="' + esc(p.label || '') + '" placeholder="' + esc(panelNo(Object.assign({}, p, { label: '' }), ps)) + '"></label>' +
      '<label>Shot<select id="pShot">' + SHOTS.map(function (s) { return '<option' + (s === (p.shot || '') ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></label>' +
      '<label>Camera<select id="pMove">' + MOVES.map(function (s) { return '<option' + (s === (p.move || '') ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></label></div>' +
      '<label>Action, what we see<textarea id="pAction" rows="3">' + esc(p.action || '') + '</textarea></label>' +
      '<label>Dialogue<textarea id="pDia" rows="2">' + esc(p.dialogue || '') + '</textarea></label>' +
      '<label>Notes (sound, lens, light…)<textarea id="pNotes" rows="2">' + esc(p.notes || '') + '</textarea></label>' +
      (cs.length ? '<div class="who"><span>Characters in the shot</span>' + cs.map(function (c) { return '<label class="chk"><input type="checkbox" data-char="' + esc(id(c)) + '"' + ((p.chars || []).indexOf(id(c)) >= 0 ? ' checked' : '') + '> ' + esc(c.name) + '</label>'; }).join('') + '</div>' : '<p class="hint">Add characters in <b>Style and characters</b> to keep faces and costumes consistent.</p>') +
      '<div class="row"><button class="ib" id="pLeft" title="Move earlier">←</button><button class="ib" id="pRight" title="Move later">→</button><button class="btn sm" id="pInsert">Insert a panel after</button><span class="sp"></span><button class="btn sm danger" id="pDel">Delete panel</button></div></div></div>', 'panel');
    var el = m.el; el.setAttribute('data-key', pkey); fillImages(el); paintBusy();
    function fresh() { return doc.get(pkey); }
    function save(fields) { var now = fresh(); if (now) doc.put(pkey, Object.assign({}, now, fields)); }
    function show(vid) { view = vid; var big = $('bigImg'); big.setAttribute('data-img', vid); setImg(big, vid); el.querySelectorAll('.ver').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-ver') === vid); }); syncActs(); }
    function syncActs() { var p2 = fresh() || p, isSketch = view === p2.sketch; $('vUse').disabled = view === p2.pick || !view; $('vStyle').textContent = (settings().styleRefs || []).indexOf(view) >= 0 ? 'Style reference ✓' : 'Style reference'; $('vStyle').disabled = !view || isSketch; $('vDel').disabled = !view || isSketch; $('vDl').disabled = !view; }
    function restrip() { var p2 = fresh(); if (!p2) return; $('vers').innerHTML = strip(p2); fillImages($('vers')); }
    syncActs();
    el.querySelector('#vers').addEventListener('click', function (e) { var b = e.target.closest('[data-ver]'); if (b) show(b.getAttribute('data-ver')); });
    $('vUse').onclick = function () { save({ pick: view }); restrip(); syncActs(); };
    $('vDl').onclick = function () { download(view, 'Scene ' + ((sc && sc.num) || '') + ' panel ' + panelNo(fresh() || p, panels(p.scene))); };
    $('vStyle').onclick = function () { var s2 = settings(), r = s2.styleRefs || [], i = r.indexOf(view); if (i >= 0) r.splice(i, 1); else r.push(view); s2.styleRefs = r.slice(-4); putSettings(s2); syncActs(); A.toast(i >= 0 ? 'No longer a style reference' : 'New frames will match this one'); };
    $('vChar').onchange = function () { var cid = this.value; if (!cid || !view) return; var c = doc.get('char:' + cid); doc.put('char:' + cid, Object.assign({}, c, { img: view })); A.toast(c.name + ' now uses this picture'); this.value = ''; };
    $('vDel').onclick = function () { var p2 = fresh(), vs = (p2.versions || []).filter(function (v) { return v.id !== view; }); save({ versions: vs, pick: p2.pick === view ? (vs.length ? vs[vs.length - 1].id : '') : p2.pick }); show(shown(fresh())); restrip(); };
    $('newSketch').onchange = function () { var f = this.files[0]; if (!f) return; readImage(f).then(function (b) { var sid = A.uid(); return A.blobs.put(sid, b).then(function () { save({ sketch: sid }); show(sid); restrip(); }); }, function (e) { A.toast(e.message); }); };
    function go(fromText) { saveFields(); var pr = $('pPreset').value; generate(pkey, { fromText: fromText, extra: $('extra').value.trim(), preset: pr, pickNew: true }).then(function (vid) { if (vid && document.body.contains(el)) { restrip(); show(vid); } }); paintBusy(); }
    var gs = $('genSketch'); if (gs) gs.onclick = function () { go(false); };
    $('genText').onclick = function () { if (!($('pAction').value.trim())) { A.toast('Write what we see first'); return; } go(true); };
    function saveFields() {
      var charsOn = Array.prototype.map.call(el.querySelectorAll('[data-char]:checked'), function (c) { return c.getAttribute('data-char'); });
      save({ label: $('pLabel').value.trim(), shot: $('pShot').value, move: $('pMove').value, action: $('pAction').value.trim(), dialogue: $('pDia').value.trim(), notes: $('pNotes').value.trim(), chars: charsOn });
    }
    el.querySelector('.pform').addEventListener('change', saveFields);
    $('pLeft').onclick = function () { nudge(pkey, -1); }; $('pRight').onclick = function () { nudge(pkey, 1); };
    $('pInsert').onclick = function () { saveFields(); var k = addPanel({}, pkey); m.close(); openPanel(k); };
    $('pDel').onclick = function () { var copy = fresh(); doc.del(pkey); m.close(); renderAll(); A.toast('Panel deleted', 'Undo', function () { doc.put(copy.key, copy); renderAll(); }); };
    var obs = new MutationObserver(function () { if (!document.body.contains(el)) { obs.disconnect(); saveFieldsQuiet(); renderAll(); } });
    function saveFieldsQuiet() { try { if (fresh()) saveFields(); } catch (e) {} }
    obs.observe(document.body, { childList: true });
  }
  function nudge(pkey, dir) {
    var p = doc.get(pkey), ps = panels(p.scene), i = ps.findIndex(function (x) { return x.key === pkey; }), j = i + dir;
    if (j < 0 || j >= ps.length) return;
    var a = ps[i], b = ps[j], oa = a.order || i, ob = b.order || j;
    doc.put(a.key, Object.assign({}, a, { order: ob === oa ? ob + dir : ob })); doc.put(b.key, Object.assign({}, b, { order: oa }));
    A.toast('Moved ' + (dir < 0 ? 'earlier' : 'later'));
  }

  // ---------- style and characters ----------
  function styleDialog() {
    var st = settings(), cs = chars();
    var m = A.modal('<h3>Style and characters</h3>' +
      '<div class="r2"><label>Drawing style<select id="stStyle">' + Object.keys(STYLES).map(function (k) { return '<option value="' + k + '"' + (st.style === k ? ' selected' : '') + '>' + STYLES[k].label + '</option>'; }).join('') + '</select></label>' +
      '<label>Frame<select id="stAspect">' + Object.keys(ASPECTS).map(function (k) { return '<option' + (st.aspect === k ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="fld">Anything else about the look (applies to every frame)<input id="stText" value="' + esc(st.styleText || '') + '" placeholder="e.g. 1970s Alberta, dusty, low sun, wide lenses"></label>' +
      '<h4>Style references</h4><p class="hint">Frames you marked with “Style reference”. The two most recent go with every new frame.</p><div class="refs">' +
      ((st.styleRefs || []).length ? st.styleRefs.map(function (r) { return '<div class="ref"><img data-img="' + esc(r) + '" alt=""><button class="ib sm" data-unref="' + esc(r) + '" title="Remove">✕</button></div>'; }).join('') : '<p class="hint">None yet: open a panel and press “Style reference” on a frame you like.</p>') + '</div>' +
      '<h4>Characters</h4><p class="hint">A picture and a few words for each recurring character. Tick them in a panel and they are drawn to match.</p><div class="chars" id="charList">' +
      cs.map(function (c) {
        return '<div class="char" data-cid="' + esc(id(c)) + '"><div class="cimg">' + (c.img ? '<img data-img="' + esc(c.img) + '" alt="">' : '<span>No picture</span>') + '</div><div class="cf"><input data-f="name" value="' + esc(c.name || '') + '" placeholder="Name"><input data-f="desc" value="' + esc(c.desc || '') + '" placeholder="e.g. 40s, grey beard, worn brown coat, cowboy hat">' +
          '<div class="row"><label class="btn sm file">Upload picture<input type="file" accept="image/*" hidden data-cup></label><button class="btn sm" data-cgen>Draw from words</button><span class="sp"></span><button class="ib sm" data-cdel title="Delete">🗑</button></div></div></div>';
      }).join('') + '</div><button class="btn" id="addChar">+ Add a character</button>' +
      '<div class="row end"><button class="btn primary" data-close>Done</button></div>', 'style');
    var el = m.el; fillImages(el);
    function saveSt() { var s2 = settings(); s2.style = $('stStyle').value; s2.aspect = $('stAspect').value; s2.styleText = $('stText').value.trim(); putSettings(s2); }
    ['stStyle', 'stAspect', 'stText'].forEach(function (f) { $(f).addEventListener('change', saveSt); });
    el.addEventListener('click', function (e) {
      var u = e.target.closest('[data-unref]');
      if (u) { var s2 = settings(); s2.styleRefs = (s2.styleRefs || []).filter(function (r) { return r !== u.getAttribute('data-unref'); }); putSettings(s2); u.parentNode.remove(); return; }
      var row = e.target.closest('[data-cid]'); if (!row) return;
      var cid = row.getAttribute('data-cid'), c = doc.get('char:' + cid);
      if (e.target.closest('[data-cdel]')) { doc.del('char:' + cid); row.remove(); }
      if (e.target.closest('[data-cgen]')) charPicture(cid, row);
    });
    el.addEventListener('change', function (e) {
      var row = e.target.closest('[data-cid]'); if (!row) return;
      var cid = row.getAttribute('data-cid'), c = doc.get('char:' + cid); if (!c) return;
      var f = e.target.getAttribute('data-f');
      if (f) { var o = {}; o[f] = e.target.value.trim(); doc.put('char:' + cid, Object.assign({}, c, o)); }
      if (e.target.hasAttribute('data-cup') && e.target.files[0]) readImage(e.target.files[0]).then(function (b) { var iid = A.uid(); return A.blobs.put(iid, b).then(function () { doc.put('char:' + cid, Object.assign({}, doc.get('char:' + cid), { img: iid })); row.querySelector('.cimg').innerHTML = '<img data-img="' + iid + '" alt="">'; fillImages(row); }); });
    });
    $('addChar').onclick = function () { var cid = A.uid(); doc.put('char:' + cid, { name: '', desc: '', img: '', order: chars().length + 1 }); m.close(); styleDialog(); };
  }
  function charPicture(cid, row) {
    var key = A.openaiKey(), c = doc.get('char:' + cid); if (!key) { A.toast('Add an OpenAI key in Settings first'); return; }
    if (!c.name && !c.desc) { A.toast('Describe the character first'); return; }
    var st = settings(); row.classList.add('busy');
    fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: PRESETS.quick.model, quality: 'low', size: '1024x1024', output_format: 'webp', output_compression: 82, n: 1,
        prompt: 'A character reference sheet for a film storyboard: ' + (c.name || 'a character') + (c.desc ? ', ' + c.desc : '') + '. Full figure, front view and a head close-up side by side, neutral pose, plain white background. Style: ' + (STYLES[st.style] || STYLES.pencil).text + '. No text or labels.' }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j.error && j.error.message) || 'OpenAI answered ' + r.status); return j; }); })
      .then(function (j) {
        var u = j.usage || {}, d = u.input_tokens_details || {}, cost = (d.text_tokens || 0) * 5e-6 + (d.image_tokens || 0) * 8e-6 + (u.output_tokens || 0) * 30e-6, iid = A.uid();
        return A.blobs.put(iid, new Blob([A.unb64(j.data[0].b64_json)], { type: 'image/webp' })).then(function () {
          doc.put('char:' + cid, Object.assign({}, doc.get('char:' + cid), { img: iid, cost: Math.round(cost * 1000) / 1000, at: new Date().toISOString() }));
          row.querySelector('.cimg').innerHTML = '<img data-img="' + iid + '" alt="">'; fillImages(row);
        });
      }).catch(function (e) { A.toast(e.message.slice(0, 160)); }).then(function () { row.classList.remove('busy'); });
  }

  // ---------- print ----------
  function print(ids) {
    var area = $('printArea'), h = '';
    ids.forEach(function (sid) {
      var s = doc.get('scene:' + sid), ps = panels(sid); if (!s || !ps.length) return;
      h += '<section class="psheet"><header><b>' + esc(sceneName(s)) + '</b>' + (s.heading ? '<span>' + esc(s.heading) + '</span>' : '') + '<em>AWS · storyboard · confidential</em></header>' + (s.notes ? '<p class="pnotes">' + esc(s.notes) + '</p>' : '') + '<div class="pgrid">' +
        ps.map(function (p) {
          return '<figure><div class="pf"><img data-img="' + esc(shown(p)) + '" alt=""></div><figcaption><b>' + esc((s.num ? s.num + '-' : '') + panelNo(p, ps)) + '</b> ' + esc([p.shot, p.move].filter(Boolean).join(' · ')) +
            (p.action ? '<span>' + esc(p.action) + '</span>' : '') + (p.dialogue ? '<span class="dia">“' + esc(p.dialogue) + '”</span>' : '') + (p.notes ? '<span class="nt">' + esc(p.notes) + '</span>' : '') + '</figcaption></figure>';
        }).join('') + '</div></section>';
    });
    if (!h) { A.toast('Nothing to print yet'); return; }
    area.innerHTML = h;
    var imgs = Array.prototype.slice.call(area.querySelectorAll('img[data-img]'));
    A.toast('Preparing ' + imgs.length + ' frame' + (imgs.length === 1 ? '' : 's') + '…');
    Promise.all(imgs.map(function (im) {
      var iid = im.getAttribute('data-img'); if (!iid) return Promise.resolve();
      return A.blobs.url(iid).then(function (u) { return new Promise(function (res) { im.onload = im.onerror = res; im.src = u; }); }, function () {});
    })).then(function () { window.print(); });
  }

  // ---------- page wiring ----------
  A.boot(function () {
    doc = A.doc('storyboard', 'Storyboard');
    var last = A.load('awsfilm-sb-scene', null);
    doc.on(function () {
      if (cur && !doc.get('scene:' + cur)) cur = null;
      if (!cur && scenes().length) cur = id(scenes()[0]);
      renderSide();
      var ae = document.activeElement; if (!quiet && !document.querySelector('.modal') && !(ae && ae.closest && ae.closest('.shead'))) renderMain();
    });
    cur = last && doc.get('scene:' + last) ? last : (scenes()[0] ? id(scenes()[0]) : null);
    renderAll();
    $('side').addEventListener('click', function (e) {
      var s = e.target.closest('[data-scene]');
      if (s) { cur = s.getAttribute('data-scene'); A.store('awsfilm-sb-scene', cur); renderAll(); if (window.innerWidth < 900) document.body.classList.remove('side-open'); return; }
      if (e.target.closest('#newScene')) newScene();
      if (e.target.closest('#styleBtn')) styleDialog();
      if (e.target.closest('#printAll')) print(scenes().map(id));
    });
    $('sbMain').addEventListener('click', function (e) {
      var g = e.target.closest('[data-gen]'); if (g) { generate(g.getAttribute('data-gen'), {}); return; }
      var o = e.target.closest('[data-open]') || (e.target.closest('.card .frame') && e.target.closest('[data-panel]'));
      if (o) openPanel(o.getAttribute('data-open') || o.getAttribute('data-panel'));
    });
    var main = $('sbMain');
    main.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) { e.preventDefault(); main.classList.add('dropping'); } });
    main.addEventListener('dragleave', function (e) { if (e.target === main) main.classList.remove('dropping'); });
    main.addEventListener('drop', function (e) { e.preventDefault(); main.classList.remove('dropping'); addFiles(e.dataTransfer.files); });
    document.addEventListener('paste', function (e) {
      if (e.target.closest && e.target.closest('input,textarea')) return;
      var files = Array.prototype.filter.call((e.clipboardData && e.clipboardData.files) || [], function (f) { return /^image\//.test(f.type); });
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
    $('menuBtn').onclick = function () { document.body.classList.toggle('side-open'); };
    if (window.innerWidth >= 900) document.body.classList.add('side-open');
    window.addEventListener('beforeunload', function (e) { if (Object.keys(busy).length) { e.preventDefault(); e.returnValue = ''; } });
  });
})();
