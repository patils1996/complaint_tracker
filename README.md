# RO Complaint Tracker – HPCL Belgaum Retail Region

Tracks non-OEM maintenance complaints from vendor allotment to completion. It has these parts:

- **Notify vendors**: sends each vendor a ready WhatsApp message listing their complaints.
- **Vendor desk**: vendors mark each site Attended / Work in progress / Completed / Cannot attend.
- **Complaint-wise tracking**: every complaint has its full update history.
- **Live dashboard**: main counts, how complaints stand, vendor scorecard, how long complaints have waited, breakdowns by Sales Area and complaint type.
- **Login**: User ID and access token, checked against `users.xlsx`. What each person can see and change depends on their role (admin / engineer / viewer / vendor).
- **Works on phone and desktop**: it can be installed like an app.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The app (login page + all screens) |
| `config.js` | **Edit this:** paste your Google Apps Script Web app URL into `API_URL` |
| `adapter.js` | Login check and connection to the Google Sheet |
| `users.xlsx` | Logins: User ID, Name, Role, Vendor Code, Token Hash, Active. Holds **hashes only** |
| `seed-26nov2026.json` | The 26-Nov-2026 complaint export (282 complaints), loaded with one click |
| `apps-script/Code.gs` | Backend code to paste into Google Apps Script (Google Sheet = database) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Lets the app install on phone and desktop |
| `docs/HPCL-RO-Complaint-Tracker-User-Manual.pdf` | User manual for engineers, vendors and viewers |

## Quick setup

1. **Google Sheet**: create a blank sheet, then go to Extensions → Apps Script. Paste in `apps-script/Code.gs` and change `SETUP_KEY` on line 17. Then Deploy → New deployment → Web app, with Execute as **Me** and Who has access **Anyone**. Copy the `/exec` URL.
2. **config.js**: set `API_URL: 'https://script.google.com/macros/s/…/exec'`.
3. **GitHub**: create a new public repository and upload all files in this folder. Then go to Settings → Pages → Branch **main** / **(root)** → Save.
4. Open `https://<username>.github.io/<repo>/` and log in as **ADMIN**. Go to **Users → Sync users to server** (enter the SETUP_KEY), then **Dashboard → Load the 26-Nov-2026 export**.

If `API_URL` is left empty, the app runs in **demo mode**: data is saved only in that browser.

## Managing users

1. In the app, go to **Users**, enter the User ID, click **Random token**, then **Make hash**.
2. Paste the hash into `users.xlsx` (Token Hash column) and send the token privately to the user.
3. Upload `users.xlsx` to GitHub, wait about a minute, then go to **Users → Sync users to server**.

Never upload real tokens, phone numbers or the SETUP_KEY to GitHub. The repository is public.
