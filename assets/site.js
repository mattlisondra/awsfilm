/* AWS private pages: the password gate and the home page.
 *
 * Everything private is in data/*.json on the producer's computer and is published only
 * encrypted, as data/*.enc.json (made by tools/seal.cjs). The page asks for the password,
 * derives the key (PBKDF2-SHA256), decrypts in the browser (AES-256-GCM) and remembers the
 * key in this browser for 30 days. Every sealed file uses the same salt, so one unlock opens
 * every page of this site.
 *
 * A new page: copy index.html, point SEALED (or a second fetch) at its own data/<name>.enc.json,
 * and add a link to the <nav class="pages"> on every page.
 */
(function () {
  'use strict';
  if (location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) { location.replace('https:' + location.href.slice(5)); return; }

  var SEALED = 'data/site.enc.json';
  var UNLOCK_DAYS = 30;
  var K_UNLOCK = 'awsfilm-unlocked';   // not 'purple-unlocked': both sites share mattlisondra.com's storage

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rich(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); }
  function isUrl(u) { return /^https?:\/\//i.test(String(u || '')); }
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function fetchJson(url) { return fetch(url + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r.json(); }); }

  // ---------- password gate ----------
  function canCrypt() { return !!(window.crypto && crypto.subtle && window.isSecureContext !== false); }
  function b64(buf) { var s = '', a = new Uint8Array(buf); for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  function unb64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function keyFromPassword(pw, box) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(box.salt), iterations: box.iter }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
  }
  function openBox(key, box) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); });
  }
  function gate(start) {
    var root = document.documentElement;
    var f = $('gateForm'), input = $('gatePw'), err = $('gateErr'), btn = f.querySelector('button');
    function go(data) { root.classList.remove('locked'); start(data); }
    function ask(box) {
      root.classList.add('locked');
      if (!canCrypt()) { err.innerHTML = 'This page can only be unlocked over <code>https://</code> or on <code>http://localhost</code>.'; return; }
      setTimeout(function () { input.focus(); }, 50);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        err.textContent = ''; btn.disabled = true; btn.textContent = 'Checking…';
        keyFromPassword(input.value.trim(), box).then(function (key) {
          return openBox(key, box).then(function (data) {
            return crypto.subtle.exportKey('raw', key).then(function (raw) {
              store(K_UNLOCK, { k: b64(raw), salt: box.salt, until: Date.now() + UNLOCK_DAYS * 864e5 });
              return data;
            });
          });
        }).then(function (data) { input.value = ''; btn.disabled = false; btn.textContent = 'Enter'; go(data); },
          function () { btn.disabled = false; btn.textContent = 'Enter'; err.textContent = 'That is not the password.'; input.select(); });
      });
    }
    fetchJson(SEALED).then(function (box) {
      var u = load(K_UNLOCK, null);
      if (!(u && u.k && u.salt === box.salt && u.until > Date.now() && canCrypt())) return ask(box);
      crypto.subtle.importKey('raw', unb64(u.k), 'AES-GCM', false, ['decrypt'])
        .then(function (key) { return openBox(key, box); })
        .then(go, function () { try { localStorage.removeItem(K_UNLOCK); } catch (e) {} ask(box); });
    }, function (e) {
      root.classList.add('locked');
      btn.disabled = true;
      err.innerHTML = location.protocol === 'file:'
        ? 'This page was opened as a file. Double-click <code>preview.bat</code> in this folder, then open <code>http://localhost:8001/</code>.'
        : 'The page could not load (' + esc(e.message) + '). Refresh to try again.';
    });
  }
  function lock() { try { localStorage.removeItem(K_UNLOCK); } catch (e) {} location.reload(); }

  // ---------- home page ----------
  function render(D) {
    document.title = (D.title || 'AWS') + ' | Private';
    var h = '<div class="panel hero"><h1>' + esc(D.title || '') + '</h1>' + (D.subtitle ? '<p class="sub">' + esc(D.subtitle) + '</p>' : '') +
      (D.intro || []).map(function (t) { return '<p>' + rich(t) + '</p>'; }).join('') +
      (D.updated ? '<div class="foot">Updated ' + esc(D.updated) + '</div>' : '') + '</div>';
    (D.sections || []).forEach(function (s) {
      h += '<div class="panel"><h2>' + esc(s.title) + '</h2>' +
        (s.text || []).map(function (t) { return '<p>' + rich(t) + '</p>'; }).join('') +
        ((s.items || []).length ? '<ul>' + s.items.map(function (t) { return '<li>' + rich(t) + '</li>'; }).join('') + '</ul>' : '') +
        ((s.links || []).length ? '<div class="links">' + s.links.filter(function (l) { return isUrl(l.url); }).map(function (l) { return '<a class="lk" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label || l.url) + '</a>'; }).join('') + '</div>' : '') +
        '</div>';
    });
    $('main').innerHTML = h;
  }

  gate(function (data) {
    render(data);
    $('lockBtn').addEventListener('click', lock);
  });
})();
