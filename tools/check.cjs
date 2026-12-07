// Run before every commit:  node tools/check.cjs
// Checks that nothing private is about to be published and that every sealed file opens with the
// same password (same salt). Exit code 1 on any problem.
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..'), DATA = path.join(ROOT, 'data');
const problems = [];

// 1. Plain private files must never be tracked or staged.
let tracked = [];
try { tracked = execSync('git ls-files --cached', { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) { /* not a git repo yet */ }
for (const f of tracked) {
  if (/^data\/.+\.json$/.test(f) && !/\.enc\.json$/.test(f)) problems.push(`${f} is plain data and must not be published (only data/*.enc.json)`);
  if (/\.(pdf|docx?|xlsx?|fdx|fountain|psd|mov|mp4)$/i.test(f)) problems.push(`${f} looks like a private document; keep it out of the repository`);
  if (/^(CLAUDE\.md|private\/)/.test(f)) problems.push(`${f} is local-only notes and must not be published`);
}

// 2. Every sealed file is a sealed box with the same salt; plain copies are newer only if not yet sealed.
let salt = null;
for (const f of fs.readdirSync(DATA).filter(f => f.endsWith('.enc.json'))) {
  try {
    const box = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
    if (!(box.v === 1 && box.iter > 0 && box.salt && box.iv && box.ct)) problems.push(`data/${f}: not a sealed file (run node tools/seal.cjs)`);
    else if (salt && box.salt !== salt) problems.push(`data/${f}: sealed with a different salt; run node tools/seal.cjs so one password opens everything`);
    else salt = salt || box.salt;
    const plain = path.join(DATA, f.replace(/\.enc\.json$/, '.json'));
    if (fs.existsSync(plain) && fs.statSync(plain).mtimeMs > fs.statSync(path.join(DATA, f)).mtimeMs + 1000)
      console.log(`Note: data/${path.basename(plain)} changed after it was sealed. Run node tools/seal.cjs so the pages show the change.`);
  } catch (e) { problems.push(`data/${f}: not valid JSON (${e.message})`); }
}
for (const f of fs.readdirSync(DATA).filter(f => /\.json$/.test(f) && !f.endsWith('.enc.json')))
  if (!fs.existsSync(path.join(DATA, f.replace(/\.json$/, '.enc.json')))) problems.push(`data/${f} has no sealed copy yet (run node tools/seal.cjs)`);

if (problems.length) { console.error(`${problems.length} problem(s):\n` + problems.join('\n')); process.exit(1); }
console.log('OK');
