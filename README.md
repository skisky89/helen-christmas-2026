# Family Holiday Hub

A static, encrypted family travel web app designed for GitHub Pages.

## Privacy & Architecture

- **Search-Engine Blocked:** `robots.txt` (`Disallow: /`) and `<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">`.
- **Client-Side AES-256-GCM Encryption:** All private trip details are encrypted at build time into `data/family.enc.json` and `data/parents.enc.json` via PBKDF2-SHA256 + AES-256-GCM (`scripts/encrypt-data.mjs`). Plaintext source files live in `private-src/`, which is gitignored and never committed.
- **Spoiler Vault:** Parent logistics and gift notes live in a separate encrypted payload (`data/parents.enc.json`) unlocked strictly in-memory by the Parents PIN.
- **Zero-Friction Access:** Share a magic link (`https://<user>.github.io/<repo>/#key=<family-passcode>`) with family members—the page decrypts automatically, caches the family key locally on that device, and cleans the URL hash immediately.

## Connecting Live Cross-Device Sync (Google Sheet + Apps Script)

Check-ins, family polls, meal sign-ups, and shared notes work offline/locally out of the box, or sync live across everyone's phones using a free Google Sheet:

1. Create a Google Sheet at [sheets.new](https://sheets.new).
2. Open **Extensions → Apps Script** and paste [`google-apps-script/Code.gs`](google-apps-script/Code.gs).
3. Click **Deploy → New deployment → Web app**, set **Execute as: Me** and **Who has access: Anyone**, authorize, and copy the `/exec` URL.
4. Open the **Parents** tab inside the unlocked app, paste the `/exec` URL, click **Save & Test**, then copy the generated **Magic Family Invite Link** (`#key=...&sync=...`) to share in the family chat.

## Updating Encrypted Data Locally

1. Edit `private-src/family-data.json` or `private-src/parents-data.json`.
2. Re-encrypt and run the privacy & Web Crypto verification suite:
   ```bash
   node scripts/encrypt-data.mjs && node scripts/verify-crypto.mjs
   ```
3. Commit only the updated `data/*.enc.json` files and push.
