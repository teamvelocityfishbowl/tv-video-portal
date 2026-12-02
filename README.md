# Team Velocity Video Portal

A Team Velocity-branded page for recording one video from a prompt. Use it for Employee Awards,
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

**The sheet**
- **Campaigns** is the control panel. It has one row per video project with its Prompt, Talking Points,
  Questions, **Format**, Time Limit, Default Orientation and Closes date. Each row also has links:
  **→ Open tab**, **📁 Drive folder**, **Progress** ("3 of 12 received") and **👀 Preview**.
- **Campaign tabs.** Each campaign gets its own tab, such as **Employee Awards 2026** or
  **Dealer Testimonial**, listing the people recording for it.
  - To add a campaign, use 🎬 Video Portal → **🆕 New campaign…**.
  - Renaming a campaign on the Campaigns tab renames its tab too.
- **Prompt Library** holds reusable prompts and question sets, such as the three awards and "Dealer: before
  and after". You pick one per person in a campaign tab's **Prompt** column. The Employee Awards tab calls
  that column **Award**. Each campaign's dropdown only shows the presets whose **For Campaign** matches it.
- **Archive** is where finished people go, so the campaign tabs stay short.

**Formats** (set on a campaign; a preset can override it)
- **One video:** a single take. If Questions are listed, they show one at a time with a **Next question**
  button. The **Question Times** column then records when each answer starts (`Q1 0:01 · Q2 1:12 …`), so
  you can cut to each lower third.
- **Question by question:** works like the Fishbowl. Each question is its own record, review and save, and
  people can redo any answer.
  - The Time Limit applies to each answer.
  - Answers go to `<Campaign>/<Award - Name>/<Award - Name - Q2>.mp4`.
  - The row shows "Answered 3 of 6" until every answer is in, then turns **Received ✅**.

**Prompts are live.** Edit them in the sheet and the page shows the change the next time someone opens
their link. You can use `{first}` and `{company}` in a prompt. Add ` | hint` after a question to show a
small hint under it.

**Inviting and recording**
1. Add people with ➕ Add a person…, or type them onto the campaign's tab.
2. Tick **Send?**, then choose **Send invites** while you're on that tab. Each person gets an all-day
   calendar event and an email with their private link.
3. They do a camera check, read the prompt or questions, record, watch it back, and then use it or redo it.
4. Videos land in `Team Velocity Videos/<Campaign>/`. A new take replaces the old one (the old one goes to
   Drive's trash). After someone is Received, any new take adds a note to their row and sends you an email.

**Reminders** (daily, for every campaign that isn't archived): a morning-of email, then a nudge every 2
business days, up to 3. After that the row is flagged "Needs a human".

**Archive** (🎬 Video Portal → 🗄️ Archive; it only happens when you click):
- **Archive selected rows**, or everyone on the tab whose video is in. The rows move to the Archive tab
  with everything kept.
- **Archive this whole campaign** hides its tab.
- Archived people can still watch their video, but can't redo it and get no reminders.
- **Restore** brings either kind back.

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
