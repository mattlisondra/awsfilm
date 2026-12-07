/* AWS private pages: the shared core used by both pages.
 *
 *  - Password gate: data/site.enc.json is decrypted in the browser (PBKDF2-SHA256 -> AES-256-GCM).
 *    The key is remembered in this browser for 30 days, until Lock.
 *  - Shared saving: the calendar and the storyboards are saved, encrypted with the same key, to the
 *    "data" branch of the public repository through the GitHub API, so every device sees the same
 *    thing. Each document is a set of items with a time stamp; two people editing at once are merged
 *    item by item (the newer edit of an item wins), never overwritten wholesale.
 *  - Until a GitHub key is set (Settings), changes are kept in this browser and sent later.
 *  - Images are stored encrypted as data-branch files sb/<id>.bin and cached in this browser.
 */
(function () {
  'use strict';
  if (location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) { location.replace('https:' + location.href.slice(5)); return; }

  var REPO = 'mattlisondra/awsfilm', BRANCH = 'data';
  var API = 'https://api.github.com/repos/' + REPO, RAW = 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH + '/';
  var SEALED = 'data/site.enc.json', UNLOCK_DAYS = 30, POLL_MS = 45000;
  var K_UNLOCK = 'awsfilm-unlocked', K_DEVICE = 'awsfilm-device', K_DOC = 'awsfilm-doc-', DB_NAME = 'awsfilm';
  var TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=AWS+pages&description=Lets+the+AWS+calendar+and+storyboard+pages+save+to+the+awsfilm+repository&target_name=mattlisondra&expires_in=366&contents=write';

  var AWS = window.AWS = {};

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function uid() { var a = crypto.getRandomValues(new Uint8Array(9)), s = ''; for (var i = 0; i < a.length; i++) s += (a[i] % 36).toString(36); return Date.now().toString(36) + s; }
  function linkify(t) { return esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>'); }
  AWS.$ = $; AWS.esc = esc; AWS.load = load; AWS.store = store; AWS.uid = uid; AWS.wait = wait; AWS.linkify = linkify;

  var toastTimer = null;
  AWS.toast = function (text, action, fn) {
    var el = $('toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.innerHTML = '<span>' + esc(text) + '</span>' + (action ? '<button type="button">' + esc(action) + '</button>' : '');
    if (action) el.querySelector('button').onclick = function () { el.classList.remove('on'); fn(); };
    el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('on'); }, action ? 6000 : 2600);
  };

  // ---------- encryption ----------
  var KEY = null, SALT = null, ITER = 0;
  var enc = new TextEncoder(), dec = new TextDecoder();
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { var b = atob(String(s).replace(/\s+/g, '')), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  AWS.b64 = b64; AWS.unb64 = unb64;
  function canCrypt() { return !!(window.crypto && crypto.subtle && window.isSecureContext !== false); }
  function keyFromPassword(pw, box) {
    return crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(box.salt), iterations: box.iter }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    });
  }
  function openWith(key, box) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)).then(function (pt) { return JSON.parse(dec.decode(pt)); }); }
  function openJson(box) {
    if (!box || box.salt !== SALT) return Promise.reject(new Error('This file was saved with a different password.'));
    return openWith(KEY, box);
  }
  function sealJson(obj) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, KEY, enc.encode(JSON.stringify(obj))).then(function (ct) {
      return { v: 1, iter: ITER, salt: SALT, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
    });
  }
  function encBytes(u8) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, KEY, u8).then(function (ct) { var out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12); return out; });
  }
  function decBytes(u8) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12) }, KEY, u8.subarray(12)).then(function (b) { return new Uint8Array(b); }); }

  // ---------- secrets: the site bundle, the shared config and this device ----------
  var SITE = {}, CONFIG = {}, CONFIG_SHA = null, DEVICE = load(K_DEVICE, {});
  function token() { return DEVICE.githubToken || CONFIG.githubToken || SITE.githubToken || ''; }
  AWS.openaiKey = function () { return DEVICE.openaiKey || CONFIG.openaiKey || SITE.openaiKey || ''; };
  AWS.site = function () { return SITE; };
  AWS.sharing = function () { return !!token(); };

  // ---------- GitHub (the "data" branch) ----------
  function gh(path, opts) {
    opts = opts || {};
    var h = { Authorization: 'Bearer ' + (opts.token || token()), Accept: opts.raw ? 'application/vnd.github.raw' : 'application/vnd.github+json' };
    if (opts.body) h['Content-Type'] = 'application/json';
    return fetch(API + path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  }
  function httpError(status, what) {
    var e = new Error(status === 401 ? 'The GitHub key was refused (it may have expired). Open Settings to add a new one.'
      : status === 403 ? 'GitHub refused (the key may lack "Contents: write" on awsfilm, or the hourly limit was reached).'
      : status === 404 ? 'GitHub could not find ' + (what || 'the file') + '. Check the key has access to the awsfilm repository.'
      : 'GitHub answered ' + status + '.');
    e.status = status; return e;
  }
  function getFile(path) {
    if (!token()) {
      return fetch(RAW + path + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        if (r.status === 404) return null;
        if (!r.ok) throw httpError(r.status, path);
        return r.arrayBuffer().then(function (b) { return { sha: null, bytes: new Uint8Array(b) }; });
      });
    }
    return gh('/contents/' + path + '?ref=' + BRANCH).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw httpError(r.status, path);
      return r.json().then(function (j) {
        if (j.content) return { sha: j.sha, bytes: unb64(j.content) };
        return gh('/contents/' + path + '?ref=' + BRANCH, { raw: true }).then(function (r2) {   // files over 1 MB
          if (!r2.ok) throw httpError(r2.status, path);
          return r2.arrayBuffer().then(function (b) { return { sha: j.sha, bytes: new Uint8Array(b) }; });
        });
      });
    });
  }
  function putFile(path, bytes, sha, message, tok) {
    var body = { message: message, content: b64(bytes), branch: BRANCH };
    if (sha) body.sha = sha;
    return gh('/contents/' + path, { method: 'PUT', body: body, token: tok }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, sha: j.content && j.content.sha }; });
    });
  }

  // ---------- shared documents ----------
  var lastStamp = 0;
  function stamp() { var t = Date.now(); if (t <= lastStamp) t = lastStamp + 1; lastStamp = t; return t; }
  function emptyDoc() { return { items: {}, gone: {} }; }
  function norm(d) { d = d || {}; return { items: d.items || {}, gone: d.gone || {} }; }
  function merge(a, b) {
    var out = emptyDoc(), keys = {}, k;
    [a.items, b.items, a.gone, b.gone].forEach(function (m) { for (var x in m) keys[x] = 1; });
    for (k in keys) {
      var x = a.items[k], y = b.items[k], it = !x ? y : !y ? x : (y.u > x.u ? y : x);
      var g = Math.max(a.gone[k] || 0, b.gone[k] || 0);
      if (it && it.u > g) out.items[k] = it; else if (g) out.gone[k] = g;
    }
    return out;
  }
  function same(a, b) {
    var ka = Object.keys(a.items), kb = Object.keys(b.items), i;
    if (ka.length !== kb.length) return false;
    for (i = 0; i < ka.length; i++) { var y = b.items[ka[i]]; if (!y || y.u !== a.items[ka[i]].u) return false; }
    var ga = Object.keys(a.gone), gb = Object.keys(b.gone);
    if (ga.length !== gb.length) return false;
    for (i = 0; i < ga.length; i++) if (b.gone[ga[i]] !== a.gone[ga[i]]) return false;
    return true;
  }
  AWS._merge = merge; AWS._same = same;

  function Doc(name, label) {
    this.name = name; this.label = label || name; this.path = name + '.enc.json';
    var s = load(K_DOC + name, null);
    this.doc = s && s.doc ? norm(s.doc) : emptyDoc();
    this.dirty = !!(s && s.dirty); this.sha = null; this.subs = []; this.loaded = false;
    var self = this; Object.keys(this.doc.items).forEach(function (k) { if (self.doc.items[k].u > lastStamp) lastStamp = self.doc.items[k].u; });
  }
  Doc.prototype.all = function (prefix) { var out = []; for (var k in this.doc.items) if (!prefix || k.indexOf(prefix) === 0) out.push(Object.assign({}, this.doc.items[k], { key: k })); return out; };
  Doc.prototype.get = function (k) { var v = this.doc.items[k]; return v ? Object.assign({}, v, { key: k }) : null; };
  Doc.prototype.put = function (k, v) { var o = Object.assign({}, v); delete o.key; o.u = stamp(); this.doc.items[k] = o; delete this.doc.gone[k]; this.changed(); return Object.assign({}, o, { key: k }); };
  Doc.prototype.del = function (k) { if (!this.doc.items[k]) return; delete this.doc.items[k]; this.doc.gone[k] = stamp(); this.changed(); };
  Doc.prototype.changed = function () { this.dirty = true; this.persist(); this.emit(); Sync.schedule(this); };
  Doc.prototype.persist = function () { store(K_DOC + this.name, { doc: this.doc, dirty: this.dirty }); };
  Doc.prototype.emit = function () { this.subs.forEach(function (f) { try { f(); } catch (e) { console.error(e); } }); };
  Doc.prototype.on = function (f) { this.subs.push(f); };

  function readRemote(doc) {
    return getFile(doc.path).then(function (f) {
      if (!f) return { sha: null, doc: emptyDoc() };
      return openJson(JSON.parse(dec.decode(f.bytes))).then(function (d) { return { sha: f.sha, doc: norm(d) }; });
    });
  }

  // ---------- sync ----------
  var Sync = { docs: [], chain: Promise.resolve(), timers: {}, busy: 0, error: '', last: 0 };
  Sync.run = function (fn) { var p = Sync.chain.catch(function () {}).then(fn); Sync.chain = p.catch(function () {}); return p; };
  Sync.fail = function (e) { Sync.error = (e && e.message) || 'Could not reach GitHub.'; console.warn(e); status(); };
  Sync.schedule = function (doc) { clearTimeout(Sync.timers[doc.name]); if (token()) Sync.timers[doc.name] = setTimeout(function () { Sync.push(doc); }, 1200); status(); };
  Sync.pull = function (doc) {
    Sync.busy++; status();
    return Sync.run(function () {
      return readRemote(doc).then(function (r) {
        var m = merge(doc.doc, r.doc), changed = !same(m, doc.doc);
        doc.doc = m; doc.sha = r.sha; doc.dirty = !same(m, r.doc); doc.loaded = true; doc.persist();
        Sync.error = ''; Sync.last = Date.now();
        if (changed) doc.emit();
        if (doc.dirty) Sync.schedule(doc);
      });
    }).catch(Sync.fail).then(function () { Sync.busy--; status(); });
  };
  Sync.push = function (doc) {
    if (!token()) { status(); return Promise.resolve(); }
    Sync.busy++; status();
    function attempt(n) {
      return readRemote(doc).then(function (r) {
        var m = merge(doc.doc, r.doc);
        if (same(m, r.doc)) { var was = doc.doc; doc.doc = m; doc.sha = r.sha; doc.dirty = false; doc.persist(); if (!same(was, m)) doc.emit(); return; }
        return sealJson(m).then(function (box) { return putFile(doc.path, enc.encode(JSON.stringify(box)), r.sha, doc.label + ' update'); }).then(function (res) {
          if (res.status === 409 || res.status === 422) { if (n < 5) return wait(500 * (n + 1)).then(function () { return attempt(n + 1); }); throw new Error('Someone else was saving at the same moment; trying again shortly.'); }
          if (!res.ok) throw httpError(res.status, doc.path);
          var was = doc.doc; doc.doc = merge(doc.doc, m); doc.sha = res.sha; doc.dirty = !same(doc.doc, m); doc.persist();
          if (!same(was, doc.doc)) doc.emit();
          if (doc.dirty) Sync.schedule(doc);
        });
      });
    }
    return Sync.run(function () { return attempt(0); }).then(function () { Sync.error = ''; Sync.last = Date.now(); }, function (e) { Sync.fail(e); setTimeout(function () { if (doc.dirty) Sync.schedule(doc); }, 30000); })
      .then(function () { Sync.busy--; status(); });
  };
  function pollAll() { if (document.visibilityState !== 'visible') return; Sync.docs.forEach(function (d) { if (!d.dirty) Sync.pull(d); }); Blobs.flush(); }

  AWS.doc = function (name, label) {
    var d = new Doc(name, label); Sync.docs.push(d);
    Sync.pull(d);
    return d;
  };
  AWS.flush = function () { Sync.docs.forEach(function (d) { if (d.dirty) Sync.push(d); }); return Sync.chain; };

  // ---------- images: an IndexedDB cache, uploaded encrypted to sb/<id>.bin ----------
  var Blobs = AWS.blobs = { mem: {}, urls: {}, uploading: false };
  var dbp = null;
  function db() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('blobs', { keyPath: 'id' }); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('blobs', mode), q = fn(tx.objectStore('blobs')), out;
        if (q) q.onsuccess = function () { out = q.result; };
        tx.oncomplete = function () { res(out); }; tx.onerror = function () { rej(tx.error); };
      });
    }).catch(function () { return undefined; });
  }
  function sniff(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xD8) return 'image/jpeg';
    if (u8[0] === 0x89 && u8[1] === 0x50) return 'image/png';
    if (u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return 'image/webp';
    return 'application/octet-stream';
  }
  Blobs.put = function (id, blob) {
    Blobs.mem[id] = blob;
    return idb('readwrite', function (s) { return s.put({ id: id, blob: blob, pending: true }); }).then(function () { Blobs.flush(); });
  };
  Blobs.get = function (id) {
    if (Blobs.mem[id]) return Promise.resolve(Blobs.mem[id]);
    return idb('readonly', function (s) { return s.get(id); }).then(function (rec) {
      if (rec && rec.blob) { Blobs.mem[id] = rec.blob; return rec.blob; }
      return getFile('sb/' + id + '.bin').then(function (f) {
        if (!f) throw new Error('Image not found yet (it may still be uploading from another device).');
        return decBytes(f.bytes).then(function (u8) {
          var blob = new Blob([u8], { type: sniff(u8) }); Blobs.mem[id] = blob;
          idb('readwrite', function (s) { return s.put({ id: id, blob: blob, pending: false }); });
          return blob;
        });
      });
    });
  };
  Blobs.url = function (id) {
    if (Blobs.urls[id]) return Promise.resolve(Blobs.urls[id]);
    return Blobs.get(id).then(function (b) { return (Blobs.urls[id] = URL.createObjectURL(b)); });
  };
  Blobs.pending = function () {
    return idb('readonly', function (s) { return s.getAll(); }).then(function (all) { return (all || []).filter(function (r) { return r.pending; }); });
  };
  Blobs.flush = function () {
    if (!token() || Blobs.uploading) return Promise.resolve();
    Blobs.uploading = true; status();
    return Blobs.pending().then(function (list) {
      return list.reduce(function (p, rec) {
        return p.then(function () {
          return rec.blob.arrayBuffer().then(function (ab) { return encBytes(new Uint8Array(ab)); }).then(function (bytes) {
            return Sync.run(function () { return putFile('sb/' + rec.id + '.bin', bytes, null, 'Storyboard image'); });
          }).then(function (res) {
            if (res.ok || res.status === 422) return idb('readwrite', function (s) { return s.put({ id: rec.id, blob: rec.blob, pending: false }); });
            throw httpError(res.status, 'the image folder');
          });
        });
      }, Promise.resolve());
    }).catch(Sync.fail).then(function () { Blobs.uploading = false; status(); });
  };

  // ---------- the sync pill ----------
  function status() {
    var el = $('syncPill'); if (!el) return;
    var dirty = Sync.docs.some(function (d) { return d.dirty; });
    var s, cls;
    if (!token()) { s = 'Saved on this device only'; cls = 'local'; }
    else if (Sync.error) { s = 'Not saved: ' + Sync.error.split('.')[0]; cls = 'bad'; }
    else if (Sync.busy || Blobs.uploading || dirty) { s = 'Saving…'; cls = 'busy'; }
    else { s = 'Saved'; cls = 'ok'; }
    el.className = 'pill ' + cls; el.textContent = s; el.title = Sync.error || (token() ? 'Shared with everyone who has the password' : 'Open Settings to turn on shared saving');
  }
  AWS.status = status;
  window.addEventListener('beforeunload', function (e) {
    if (token() && (Sync.docs.some(function (d) { return d.dirty; }) || Blobs.uploading)) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- modal helper ----------
  AWS.modal = function (html, cls) {
    var wrap = document.createElement('div'); wrap.className = 'modal on';
    wrap.innerHTML = '<div class="dlg ' + (cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(wrap);
    function close() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); document.removeEventListener('keydown', key); }
    function key(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', key);
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) close(); });
    wrap.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', close); });
    var f = wrap.querySelector('input,textarea,select'); if (f) setTimeout(function () { f.focus(); }, 30);
    return { el: wrap.firstChild, close: close };
  };

  // ---------- settings ----------
  function saveConfig(next, tok) {
    var box;
    return sealJson(next).then(function (b) { box = b; return getFileWith('config.enc.json', tok); }).then(function (f) {
      return putFile('config.enc.json', enc.encode(JSON.stringify(box)), f && f.sha, 'Settings update', tok);
    }).then(function (res) { if (!res.ok) throw httpError(res.status, 'the data branch'); CONFIG = next; CONFIG_SHA = res.sha; });
  }
  function getFileWith(path, tok) {
    return gh('/contents/' + path + '?ref=' + BRANCH, { token: tok }).then(function (r) { if (r.status === 404) return null; if (!r.ok) throw httpError(r.status, path); return r.json(); });
  }
  function checkToken(tok) {
    return gh('', { token: tok }).then(function (r) {
      if (r.status === 401) throw new Error('GitHub did not accept that key. Copy it again (it starts with github_pat_).');
      if (r.status === 404) throw new Error('That key cannot see the awsfilm repository. Under "Repository access", choose "Only select repositories" and pick awsfilm.');
      if (!r.ok) throw httpError(r.status);
      return r.json();
    }).then(function (j) { if (!(j.permissions && j.permissions.push)) throw new Error('That key can read but not save. Under "Permissions", set Contents to "Read and write".'); });
  }
  AWS.settings = function () {
    var on = !!token(), from = DEVICE.githubToken ? 'this device only' : CONFIG.githubToken ? 'everyone with the password' : SITE.githubToken ? 'the site' : '';
    var ok = AWS.openaiKey(), okFrom = DEVICE.openaiKey ? 'this device only' : CONFIG.openaiKey ? 'a key added in Settings' : SITE.openaiKey ? 'the key built into the site' : '';
    var m = AWS.modal(
      '<h3>Settings</h3>' +
      '<section><h4>Shared saving</h4>' +
      (on ? '<p class="ok">On, for ' + esc(from) + '. Changes go to the awsfilm repository, encrypted with the password.</p>'
        : '<p class="warn">Off. Changes are kept in this browser only until a GitHub key is added. It takes two minutes, once, for everyone:</p>' +
          '<ol><li><a href="' + TOKEN_URL + '" target="_blank" rel="noopener">Open this pre-filled GitHub page</a> (signed in as mattlisondra).</li>' +
          '<li>Under <b>Repository access</b> choose <b>Only select repositories</b> and pick <b>awsfilm</b>. Check that <b>Contents</b> says <b>Read and write</b>.</li>' +
          '<li>Click <b>Generate token</b>, copy it, paste it below and press <b>Turn on</b>.</li></ol>') +
      '<label class="fld">GitHub key' + (on ? ' (to replace it)' : '') + '<input id="stTok" type="password" placeholder="github_pat_…" autocomplete="off"></label>' +
      '<label class="chk"><input id="stTokDev" type="checkbox"> Keep it on this device only (others keep their own setting)</label>' +
      '<div class="row"><button class="btn primary" id="stTokSave">' + (on ? 'Replace key' : 'Turn on') + '</button><span class="msg" id="stTokMsg"></span></div></section>' +
      '<section><h4>Image generation (OpenAI)</h4><p>' + (ok ? 'Using ' + esc(okFrom) + ' (ends …' + esc(ok.slice(-4)) + ').' : 'No OpenAI key yet.') + '</p>' +
      '<label class="fld">Use a different OpenAI key<input id="stOai" type="password" placeholder="sk-…" autocomplete="off"></label>' +
      '<div class="row"><button class="btn" id="stOaiSave">Save key</button><span class="msg" id="stOaiMsg"></span></div></section>' +
      '<section><h4>This browser</h4><p>Lock signs this browser out and removes its copies of the calendar, the storyboards and any keys kept on this device.</p>' +
      '<div class="row"><button class="btn danger" id="stLock">Lock and clear this browser</button></div></section>' +
      '<div class="row end"><button class="btn" data-close>Close</button></div>', 'settings');
    var el = m.el;
    el.querySelector('#stTokSave').onclick = function () {
      var tok = el.querySelector('#stTok').value.trim(), dev = el.querySelector('#stTokDev').checked, msg = el.querySelector('#stTokMsg');
      if (!tok) { msg.textContent = 'Paste the key first.'; return; }
      msg.textContent = 'Checking…';
      checkToken(tok).then(function () {
        if (dev) { DEVICE.githubToken = tok; store(K_DEVICE, DEVICE); return; }
        var next = Object.assign({}, CONFIG, { githubToken: tok, updated: new Date().toISOString().slice(0, 10) });
        return saveConfig(next, tok);
      }).then(function () {
        msg.textContent = 'On. Saving everything now…'; Sync.error = '';
        Sync.docs.forEach(function (d) { Sync.push(d); }); Blobs.flush(); status();
        setTimeout(function () { m.close(); AWS.toast('Shared saving is on'); }, 900);
      }, function (e) { msg.textContent = e.message; });
    };
    el.querySelector('#stOaiSave').onclick = function () {
      var k = el.querySelector('#stOai').value.trim(), msg = el.querySelector('#stOaiMsg');
      if (!/^sk-/.test(k)) { msg.textContent = 'OpenAI keys start with sk-.'; return; }
      msg.textContent = 'Checking…';
      fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + k } }).then(function (r) {
        if (!r.ok) throw new Error('OpenAI did not accept that key.');
        if (!token()) { DEVICE.openaiKey = k; store(K_DEVICE, DEVICE); return 'device'; }
        return saveConfig(Object.assign({}, CONFIG, { openaiKey: k }), token()).then(function () { return 'all'; });
      }).then(function (where) { msg.textContent = where === 'all' ? 'Saved for everyone.' : 'Saved on this device.'; }, function (e) { msg.textContent = e.message; });
    };
    el.querySelector('#stLock').onclick = lock;
  };

  function lock() {
    try {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf('awsfilm-') === 0) localStorage.removeItem(k); });
    } catch (e) {}
    try { indexedDB.deleteDatabase(DB_NAME); } catch (e) {}
    location.reload();
  }
  AWS.lock = lock;

  // ---------- the password gate ----------
  function fetchJson(url) { return fetch(url + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r.json(); }); }
  function loadConfig() {
    return getFile('config.enc.json').then(function (f) {
      if (!f) return;
      return openJson(JSON.parse(dec.decode(f.bytes))).then(function (c) { CONFIG = c || {}; CONFIG_SHA = f.sha; });
    }).catch(function (e) { console.warn('settings not loaded', e); });
  }
  AWS.boot = function (start) {
    var root = document.documentElement, f = $('gateForm'), input = $('gatePw'), err = $('gateErr'), btn = f.querySelector('button');
    function go(site) {
      SITE = site || {};
      loadConfig().then(function () {
        root.classList.remove('locked');
        $('lockBtn') && $('lockBtn').addEventListener('click', lock);
        $('settingsBtn') && $('settingsBtn').addEventListener('click', AWS.settings);
        $('syncPill') && $('syncPill').addEventListener('click', AWS.settings);
        start();
        status();
        setInterval(pollAll, POLL_MS);
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') pollAll(); });
        Blobs.flush();
      });
    }
    function ask(box) {
      root.classList.add('locked');
      if (!canCrypt()) { err.innerHTML = 'This page can only be unlocked over <code>https://</code> or on <code>http://localhost</code>.'; return; }
      setTimeout(function () { input.focus(); }, 50);
      f.addEventListener('submit', function (e) {
        e.preventDefault(); if (btn.disabled) return;
        err.textContent = ''; btn.disabled = true; btn.textContent = 'Checking…';
        keyFromPassword(input.value.trim(), box).then(function (key) {
          return openWith(key, box).then(function (site) {
            KEY = key;
            return crypto.subtle.exportKey('raw', key).then(function (raw) { store(K_UNLOCK, { k: b64(new Uint8Array(raw)), salt: box.salt, until: Date.now() + UNLOCK_DAYS * 864e5 }); return site; });
          });
        }).then(function (site) { input.value = ''; btn.disabled = false; btn.textContent = 'Enter'; go(site); },
          function () { btn.disabled = false; btn.textContent = 'Enter'; err.textContent = 'That is not the password.'; input.select(); });
      });
    }
    fetchJson(SEALED).then(function (box) {
      SALT = box.salt; ITER = box.iter;
      var u = load(K_UNLOCK, null);
      if (!(u && u.k && u.salt === box.salt && u.until > Date.now() && canCrypt())) return ask(box);
      crypto.subtle.importKey('raw', unb64(u.k), 'AES-GCM', false, ['encrypt', 'decrypt'])
        .then(function (key) { KEY = key; return openWith(key, box); })
        .then(go, function () { try { localStorage.removeItem(K_UNLOCK); } catch (e) {} ask(box); });
    }, function (e) {
      root.classList.add('locked'); btn.disabled = true;
      err.innerHTML = location.protocol === 'file:'
        ? 'This page was opened as a file. Double-click <code>preview.bat</code> in this folder, then open <code>http://localhost:8001/</code>.'
        : 'The page could not load (' + esc(e.message) + '). Refresh to try again.';
    });
  };
})();
