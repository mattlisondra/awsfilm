# awsfilm

Two private, password-protected pages for a film project, published with GitHub Pages at
https://mattlisondra.com/awsfilm/:

- **Calendar** (`index.html`): month, week, day and schedule views like Google Calendar, for
  timeline notes. All-day, timed and multi-day notes; click or drag to create, drag to move,
  drag the bottom edge to resize; several calendars with colours; search; print.
- **Storyboard** (`storyboard.html`): rough sketches, scene by scene, turned into clean,
  consistent storyboard frames with the OpenAI image API, with character and style references,
  versions, and printable sheets (save as PDF to share).

## How the privacy works

The repository is public (GitHub Pages on the free plan needs that), so nothing private is stored
here in readable form.

- `data/site.enc.json` holds the site settings, encrypted with the password (AES-256-GCM, key from
  PBKDF2-SHA256, 600,000 iterations). The page asks for the password and decrypts in the browser.
  An unlocked browser stays unlocked for 30 days until **Lock** is pressed.
- What people add (calendar notes, storyboards, images) is encrypted in the browser with the same
  key and saved to the **`data` branch** through the GitHub API, using a GitHub key that is itself
  stored encrypted. GitHub Pages does not publish that branch.
- Two people editing at once are merged item by item (the newer edit of an item wins).
- Without a GitHub key (Settings), changes stay in that browser and are sent once a key is added.

## Files

```
index.html            the calendar
storyboard.html       the storyboard
assets/core.js        password gate, encryption, shared saving, settings (both pages)
assets/calendar.js    the calendar
assets/storyboard.js  the storyboard
assets/*.css          the look
data/site.enc.json    encrypted site settings (published)
data/site.json        the same, readable; on the owner's computer only, never published
tools/seal.cjs        encrypts data/*.json into data/*.enc.json
tools/check.cjs       checks nothing private is about to be published
preview.bat           opens the pages on this computer at http://localhost:8001/
```

## Changing something

```
node tools/seal.cjs                 after editing data/site.json (asks for the password)
node tools/check.cjs
git add -A
git commit -m "What changed"
git pull --rebase
git push
```

Changing the password (`node tools/seal.cjs --new-password`) makes everything already saved on the
`data` branch unreadable, because it was encrypted with the old key. Re-encrypt the `data` branch
at the same time.
