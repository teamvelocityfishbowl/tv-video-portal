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

1. **Campaigns tab.** One row per video project. Setup starts you with **Employee Awards 2026** and
   **Dealer Testimonial** (vertical). Each row has a prompt, talking points, a time limit (120 = 2 min),
   a default orientation, an optional "Closes" date, and a **👀 Preview** link that opens the page the way
   people will see it.
   - **Prompt edits are live.** Change the text in the sheet and the recording page shows it the next
     time anyone opens their link. Emails sent after the edit use it too.
   - **Personalize** with `{first}` (their first name) and `{company}` (their Company column), e.g.
     "What has working with Team Velocity meant for {company}?"
   - **One person needs something different?** Use their **Custom Prompt** cell on the People tab. Pick a
     preset from the dropdown, or type your own: the first line is the prompt and any extra lines become
     bullet points.
   - **Question mode.** Fill in a **Questions** column (one question per line, on a campaign or a
     preset) and the page shows one question at a time during a single take. People tap **Next
     question** as they go. The People tab's **Question Times** column records when each answer starts
     (e.g. `Q1 0:01 · Q2 1:12 …`), and its cell note lists each question's text, so you can cut straight
     to each lower third. Add ` | hint` after a question for a small hint under it.
   - **Employee Awards:** the starter presets **Employee of the Year**, **Junkyard Dog** and **Unsung
     Hero** each have last year's six questions. Pick one in each manager's Custom Prompt cell. A
     manager recording for two awards gets two rows. Files are named
     `Junkyard Dog - Mo Diaz.mp4`.
   - **Prompt Library tab.** This is where the presets live. It starts with the three award presets and "Dealer: before and after". Add a row to make a new preset; each one has its own 👀 Preview link.
     Edits are live for everyone using that preset.
2. **People tab.** It's set up for 200 people from the start and grows as needed. Each row has a name, email, optional company, campaign, orientation and Record By date.
   Tick **Send?** and choose 🎬 Video Portal → **Send invites**. Each person gets an all-day calendar event
   and an email with their private link.
3. **They record.** They do a camera check, read the prompt, get a 3-2-1 countdown, and record for up to the
   time limit. They can watch it back, then use it or re-record.
4. **It saves.** Videos go to `Team Velocity Videos/<Campaign>/<Name - Company>.mp4`. Vertical takes get
   " (vertical)" added to the name. The row flips to **Received ✅** and gets a ▶ Watch link. If someone
   records a new take, it replaces the old one (the old one goes to Drive's trash), adds a note to the row,
   and emails you.
5. **Archive.** 🎬 Video Portal → 🗄️ Archive moves finished people to an Archive tab, so People stays
   short. You can archive the selected rows, everyone whose video is in, or a whole campaign.
   - Everything is kept, including the video link, dates and notes.
   - Archived people can still open their link to watch their video, but they can't record a new take
     and they get no reminders.
   - Archiving someone who never recorded closes their link.
   - To bring someone back, select their row on the Archive tab, then choose Restore.
6. **Reminders.** If you turn on daily reminders, each person gets a morning-of email. After their date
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
