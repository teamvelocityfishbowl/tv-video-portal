# Team Velocity Video Portal

A Team Velocity-branded page for recording one video from a prompt. Use it for Employee of the Year,
dealer testimonials, or anything else that needs a short talking-head video. A tracker sheet handles the
invites and reminders, and every video lands in Google Drive.

It's built on the same engine as the Fishbowl recorder, but it's a separate system with its own sheet,
script, Drive folder and page.

```
index.html               the recording page (GitHub Pages)
src/app.js               page logic: camera check → prompt → 3-2-1 → record → watch back → upload
src/styles.css           Team Velocity look (navy / light blue / teal, Trebuchet + Open Sans)
src/config.js            ← paste the web-app URL here (backendUrl)
styles/tokens.css        brand colors + fonts
assets/logo-white.svg    optional: drop in the white logo and it replaces the wordmark
backend/TV-Video-Portal.gs   the tracker + upload backend (paste into the sheet's Apps Script)
tools/convert-for-premiere.sh   makes edit-ready H.264 copies (keeps vertical takes vertical)
```

## How it works

1. **Campaigns tab.** One row per video project. Each row has a prompt, talking points, a time limit
   (120 = 2 min), a default orientation and an optional "Closes" date.
2. **People tab.** Each row has a name, email, optional company, campaign, orientation and Record By date.
   Tick **Send?** and choose 🎬 Video Portal → **Send invites**. Each person gets an all-day calendar event
   and an email with their private link.
3. **They record.** They do a camera check, read the prompt, get a 3-2-1 countdown, and record for up to the
   time limit. They can watch it back, then use it or re-record.
4. **It saves.** Videos go to `Team Velocity Videos/<Campaign>/<Name - Company>.mp4`. Vertical takes get
   " (vertical)" added to the name. The row flips to **Received ✅** and gets a ▶ Watch link. If someone
   records a new take, it replaces the old one (the old one goes to Drive's trash), adds a note to the row,
   and emails you.
5. **Reminders.** If you turn on daily reminders, each person gets a morning-of email. After their date
   passes, they get a nudge every 2 business days, up to 3. After that the row is flagged "Needs a human".

### Orientation

| Setting | Phone | Computer |
|---|---|---|
| Horizontal | Won't record until the phone is sideways | Normal webcam |
| Vertical | Won't record until the phone is upright | Webcam with a 9:16 box to stay inside (crop in the edit) |
| Either | Whatever way they hold it | Normal webcam |

Leave a person's Orientation blank to use the campaign's Default Orientation.

## Setup (one time)

1. **Publish the repo.** In GitHub Desktop, choose Publish repository and untick "Keep this code private".
   Then on GitHub go to Settings → Pages → Deploy from branch → `main` / root.
2. **Make the sheet.** While signed in as jake@teamvelocitymarketing.com, create a blank Google Sheet. Open
   Extensions → Apps Script and paste in `backend/TV-Video-Portal.gs`. In `CONFIG`, set `RECORDER_URL` to
   the Pages address. Save.
3. In the Apps Script editor, run **checkFastUpload** once and approve the permissions.
4. Reload the sheet, then choose 🎬 Video Portal → ⚙️ Setup & troubleshooting → **Set up / restyle sheet**.
5. **Deploy the web app.** Choose Deploy → New deployment → Web app, set Execute as: **Me** and Who has
   access: **Anyone**, and copy the URL.
6. Paste that URL into `src/config.js` as `backendUrl`, then commit and push.
7. Test it: ⚙️ → **Send test invite + emails to me**, then open the link in the email (the demo link). Add
   `&o=vertical` to try the vertical flow.

Script changes later: paste the new code, then Deploy → Manage deployments → ✏️ → Version: New version →
Deploy. Doing it this way keeps the same URL.
