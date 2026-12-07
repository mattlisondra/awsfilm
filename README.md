# awsfilm

Private, password-protected pages for a film project, published with GitHub Pages at
https://mattlisondra.com/awsfilm/.

The repository is public (GitHub Pages on the free plan needs that), so nothing private is
stored here in readable form. Each page's content lives in `data/<name>.json` on the owner's
computer and is published only encrypted, as `data/<name>.enc.json` (AES-256-GCM, key from
PBKDF2-SHA256, the same salt for every file so one password opens every page). The page asks
for the password and decrypts in the browser; an unlocked browser stays unlocked for 30 days
until **Lock** is pressed. The password itself is not stored anywhere in the repository.

## Files

```
index.html          the home page (password gate, then the content)
assets/site.js      the password gate and the home page
assets/site.css     the look (colours at the top)
data/*.enc.json     encrypted content (published)
data/*.json         the same, readable; on the owner's computer only, never published
tools/seal.cjs      encrypts every data/*.json into data/*.enc.json
tools/check.cjs     checks nothing private is about to be published
preview.bat         opens the pages on this computer at http://localhost:8001/
```

## Changing something

```
node tools/seal.cjs                 after editing data/*.json (asks for the password)
node tools/seal.cjs --new-password  to change the password
node tools/check.cjs
git add -A
git commit -m "What changed"
git pull --rebase
git push
```

The pages update a minute or two after a push. Opening the HTML file directly does not work
(browsers do not let a page opened as a file read its data); use `preview.bat`.
