/**
 * TEAM VELOCITY VIDEO PORTAL: tracker + recording backend
 * ------------------------------------------------------------
 * Paste this into a new Google Sheet (signed in as jake@teamvelocitymarketing.com):
 * Extensions → Apps Script. Save, reload the sheet, then 🎬 Video Portal → ⚙️ Setup & troubleshooting
 * → Set up / restyle sheet. Then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone)
 * and paste that URL into the recording page's src/config.js.
 *
 * What it does:
 *   1. Campaigns tab: one row per video project (e.g. "Employee Awards 2026", "Dealer Testimonials"),
 *      with the prompt, talking points, time limit, default orientation and closing date.
 *   2. People tab: who records what. Each person gets a private recording link, an all-day calendar
 *      invite on their Record By date, a morning-of email, then a few nudges if it passes.
 *   3. Orientation per person (Horizontal / Vertical / Either, or the campaign's default). On phones the
 *      recording page won't start until the phone is held the right way.
 *   4. Every video lands in Drive: Team Velocity Videos/<Campaign>/<Name - Company>.mp4, and the row
 *      flips to Received ✅ with a ▶ Watch link. A new take replaces the old one (old one → Drive trash).
 */

// ============ CONFIG: edit these ============
const CONFIG = {
  SHEET_NAME: 'People',
  CAMPAIGN_SHEET: 'Campaigns',
  LIBRARY_SHEET: 'Prompt Library',

  // The recording page on GitHub Pages. Fill in after publishing the repo (Settings → Pages).
  RECORDER_URL: 'https://teamvelocityfishbowl.github.io/tv-video-portal/',

  // Google Drive folder (in this account's Drive) where videos are saved, one subfolder per campaign.
  DRIVE_FOLDER_NAME: 'Team Velocity Videos',

  // Who gets escalations, new-take alerts and the Monday summary. Blank = the account running the script.
  ADMIN_EMAIL: '',

  // Shown as the sender name on emails.
  SENDER_NAME: 'Team Velocity',

  // true = also send an all-day calendar invite on their Record By date (shows up even when email doesn't).
  SEND_CALENDAR_INVITE: true,

  // Nagging rules
  REMINDER_EVERY_BUSINESS_DAYS: 2, // gap between nudges after a missed Record By date
  MAX_REMINDERS: 3,                // after this many, flag "Needs a human"

  // Hour (0-23) the daily check runs, in the script's time zone.
  DAILY_CHECK_HOUR: 6,

  // Optional extra line in every invite/reminder
  EXTRA_NOTE: '',
};
// ============================================

const COL = {
  SEND: 'Send?',
  NAME: 'Name',
  EMAIL: 'Email',
  COMPANY: 'Company',
  CAMPAIGN: 'Campaign',
  ORIENT: 'Orientation',
  PROMPT: 'Custom Prompt',
  DATE: 'Record By',
  STATUS: 'Status',
  SENT: 'Invited',
  RECEIVED: 'Video Received',
  REMINDERS: 'Reminders Sent',
  LAST: 'Last Reminder',
  VIDEO: 'Video',
  TIMES: 'Question Times',
  EVENT_ID: 'Event ID',
  TOKEN: 'Link Token',
};

const CAMP = {
  NAME: 'Campaign',
  PROMPT: 'Prompt',
  POINTS: 'Talking Points',
  QUESTIONS: 'Questions',
  SECONDS: 'Time Limit (sec)',
  ORIENT: 'Default Orientation',
  CLOSES: 'Closes',
  FOLDER: 'Drive Folder',
  PREVIEW: 'Preview',
};

const ORIENTATIONS = ['Horizontal', 'Vertical', 'Either'];

const STATUS = {
  NOT_INVITED: 'Not invited',
  INVITED: 'Invited',
  DAY_OF: 'Day-of email sent',
  NEEDS_HUMAN: 'Needs a human',
  RECEIVED: 'Received ✅',
  NEW_TAKE: 'New take requested',
};

// Team Velocity palette (Brand Guidelines, July 2024)
const THEME = {
  FONT: 'Open Sans',
  NAVY: '#082642',      // tracking headers, body text
  TEAL_DARK: '#156785', // people headers ("Teal Blue")
  TEAL: '#0090b2',      // scheduling headers, tab color ("Light Blue")
  AQUA: '#8FD6EA',      // the "Send?" action column
  BAND: '#F2F4F8',      // alternating rows ("Light Gray")
  LINE: '#DCE3EA',
  // [row tint, status-cell fill, status-cell text]
  RECEIVED: ['#E3F6EA', '#BFE8CF', '#1E6B3A'],
  WAITING:  ['#FFF6DD', '#FFE59A', '#7A5A00'],
  HUMAN:    ['#FDE7E6', '#F7BDB8', '#8A1C14'],
  INVITED:  [null,      '#D6EEF6', '#0B5F7A'],
  NOT_YET:  [null,      null,      '#8A97A0'],
};

// Display order + header group + column width
const LAYOUT = [
  [COL.SEND,      'action', 64],
  [COL.NAME,      'people', 170],
  [COL.EMAIL,     'people', 250],
  [COL.COMPANY,   'people', 160],
  [COL.CAMPAIGN,  'schedule', 200],
  [COL.ORIENT,    'schedule', 115],
  [COL.PROMPT,    'schedule', 240],
  [COL.DATE,      'schedule', 140],
  [COL.STATUS,    'track', 170],
  [COL.SENT,      'track', 100],
  [COL.RECEIVED,  'track', 120],
  [COL.REMINDERS, 'track', 105],
  [COL.LAST,      'track', 115],
  [COL.VIDEO,     'track', 110],
  [COL.TIMES,     'track', 300],
  [COL.EVENT_ID,  'track', 100],
  [COL.TOKEN,     'track', 100],
];

const CAMP_LAYOUT = [
  [CAMP.NAME, 220], [CAMP.PROMPT, 380], [CAMP.POINTS, 300], [CAMP.QUESTIONS, 380], [CAMP.SECONDS, 120],
  [CAMP.ORIENT, 150], [CAMP.CLOSES, 120], [CAMP.FOLDER, 120], [CAMP.PREVIEW, 110],
];

// The campaigns every sheet starts with. Set up / restyle adds any that are missing (by name) and never
// overwrites one you've edited. Name | Prompt | Talking Points | Time Limit | Default Orientation
const SEED_CAMPAIGNS = [
  ['Employee Awards 2026',
   'Thanks for helping us celebrate this year\'s award winners! Answer each question in your own words.',
   '',
   600, 'Either'],
  ['Dealer Testimonial',
   'In your own words, what has working with Team Velocity meant for {company}?',
   'Your name, title and dealership\nWhat things looked like before Team Velocity\nA result or moment that stood out\nWhat you would tell another dealer thinking about us',
   120, 'Vertical'],
];
const SEED_CAMPAIGN = SEED_CAMPAIGNS[0];
// Old campaign names that Set up / restyle renames automatically (People rows + Drive folder follow).
const LEGACY_CAMPAIGNS = { 'employee of the year 2026': 'Employee Awards 2026' };

// Prompt Library: saved prompts you can pick per person from the People tab's Custom Prompt dropdown.
// Add your own rows any time. Setup adds these starters if they're missing and never overwrites edits.
// Preset name | For campaign (just a label) | Prompt | Talking Points | Questions
// Questions (one per line) turn on question mode: one take, one question on screen at a time, a
// "Next question" button, and a list of when each question starts (the "Question Times" column).
// Add " | hint" after a question for a small hint under it.
const LIB = { NAME: 'Preset', FOR: 'For Campaign', PROMPT: 'Prompt', POINTS: 'Talking Points', QUESTIONS: 'Questions', PREVIEW: 'Preview' };
const LIB_LAYOUT = [[LIB.NAME, 190], [LIB.FOR, 170], [LIB.PROMPT, 300], [LIB.POINTS, 240], [LIB.QUESTIONS, 420], [LIB.PREVIEW, 110]];
const CORE_VALUES_HINT = 'Teamwork · Empower · Accountability · Mutual Respect · Serve';
const awardQuestions_ = why => [
  'What makes this person a great team member?',
  why,
  'What do you admire most about this person?',
  'What is your fondest memory of this person?',
  'Which of our core values does this person display? | ' + CORE_VALUES_HINT,
  'What song, motto or character best describes this person?',
].join('\n');
const AWARD_INTRO = 'Take your time and talk naturally. Tap Next question whenever you\'re ready to move on.';
const SEED_PRESETS = [
  ['Employee of the Year', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person be Employee of the Year?')],
  ['Junkyard Dog', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person receive the Junkyard Dog Award?')],
  ['Unsung Hero', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person be the Unsung Hero?')],
  ['Dealer: before and after', 'Dealer Testimonial',
   'What changed at {company} after you started working with Team Velocity?',
   'Your name, title and dealership\nWhat was hard before\nWhat is different now\nOne result you are proud of', ''],
];

// ------------------------------------------------------------
// Menu
// ------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎬 Video Portal')
    .addItem('➕ Add a person…', 'showAddPerson')
    .addItem('📨 Send invites to ticked rows', 'sendInvites')
    .addSeparator()
    .addItem('Show recording link for selected row', 'showSelectedLink')
    .addItem('Mark selected row(s) as received', 'markSelectedReceived')
    .addItem('🔁 Ask selected person for a new take…', 'showRequestRedo')
    .addSubMenu(SpreadsheetApp.getUi().createMenu('🗄️ Archive')
      .addItem('Archive selected row(s)', 'archiveSelected')
      .addItem('Archive everyone whose video is in', 'archiveReceived')
      .addItem('Archive a whole campaign…', 'archiveCampaign')
      .addSeparator()
      .addItem('Restore selected row(s) from the Archive tab', 'restoreSelected'))
    .addSeparator()
    .addItem('Turn on daily reminders', 'installDailyTrigger')
    .addItem('Turn off daily reminders', 'turnOffReminders')
    .addItem('Run reminder check now', 'runReminderCheckNow')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('⚙️ Setup & troubleshooting')
      .addItem('Set up / restyle sheet', 'setupColumns')
      .addItem('Send test invite + emails to me', 'sendTestToMe')
      .addItem('Run diagnostics (email + calendar check)', 'testDiagnostics')
      .addSeparator()
      .addItem('Test: make selected row due for its next reminder', 'testMakeDue'))
    .addToUi();
}

// ------------------------------------------------------------
// 1. Setup + styling (safe to re-run any time)
// ------------------------------------------------------------
function setupColumns() {
  if (!checkSender_()) return;
  ensureTabs_();
  const seeded = seedCampaigns_().concat(seedLibrary_());
  styleCampaigns_();
  styleLibrary_();
  styleArchive_();
  styleSheet_();
  const fixed = seeded.concat(repairLinks_());
  if (fixed.length) SpreadsheetApp.getUi().alert('🎬 Sheet updated', fixed.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
  toast_('Sheet is set up. Prompts live on the Campaigns tab (edits go live right away; 👀 Preview to check). Add people, tick Send?, then 🎬 Video Portal → Send invites.');
}

/** Makes the People and Campaigns tabs (renaming a fresh sheet's "Sheet1"). */
function ensureTabs_() {
  const ss = SpreadsheetApp.getActive();
  if (!ss.getSheetByName(CONFIG.SHEET_NAME)) {
    const first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0 && first.getName() !== CONFIG.CAMPAIGN_SHEET) first.setName(CONFIG.SHEET_NAME);
    else ss.insertSheet(CONFIG.SHEET_NAME, 0);
  }
  let camp = ss.getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (!camp) {
    camp = ss.insertSheet(CONFIG.CAMPAIGN_SHEET, 1);
    camp.getRange(1, 1, 1, CAMP_LAYOUT.length).setValues([CAMP_LAYOUT.map(c => c[0])]);
  }
  const people = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (people.getLastRow() === 0) people.getRange(2, 1, 1, LAYOUT.length).setValues([LAYOUT.map(c => c[0])]);
  ss.setActiveSheet(people);
}

/**
 * Makes sure the standard campaigns exist (Employee Awards 2026, Dealer Testimonial), adding any that are
 * missing at the bottom. Never touches a campaign that's already there, so your prompt edits are safe.
 * Also renames old campaign names (see LEGACY_CAMPAIGNS) everywhere they're used. Returns what it did.
 */
function seedCampaigns_() {
  const done = [];
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  let map = headerMapAt_(sh, 1);
  CAMP_LAYOUT.forEach(([h]) => { if (map[norm_(h)] === undefined) { sh.getRange(1, sh.getLastColumn() + 1).setValue(h); map = headerMapAt_(sh, 1); } });
  const nameCol = map[norm_(CAMP.NAME)] + 1;
  const last = sh.getLastRow();
  const names = last >= 2 ? sh.getRange(2, nameCol, last - 1, 1).getValues().map(r => String(r[0] || '').trim()) : [];
  const has = n => names.some(x => norm_(x) === norm_(n));
  names.forEach((n, i) => {
    const to = LEGACY_CAMPAIGNS[norm_(n)];
    if (!to || has(to)) return;
    sh.getRange(i + 2, nameCol).setValue(to);
    names[i] = to;
    const moved = renameCampaign_(n, to);
    done.push('Renamed campaign "' + n + '" → "' + to + '"' + (moved ? ' (' + moved + ' People row(s) and the Drive folder updated)' : ''));
  });
  SEED_CAMPAIGNS.forEach(seed => {
    if (has(seed[0])) return;
    let lastUsed = -1;
    names.forEach((n, i) => { if (n) lastUsed = i; });
    const row = lastUsed + 3;
    [CAMP.NAME, CAMP.PROMPT, CAMP.POINTS, CAMP.SECONDS, CAMP.ORIENT].forEach((h, i) => sh.getRange(row, map[norm_(h)] + 1).setValue(seed[i]));
    while (names.length < row - 1) names.push('');
    names[row - 2] = seed[0];
    if (last >= 2) done.push('Added the "' + seed[0] + '" campaign (edit its prompt on the Campaigns tab)');
  });
  return done;
}

/** Points People rows and the campaign's Drive folder at a campaign's new name. Returns rows changed. */
function renameCampaign_(from, to) {
  let n = 0;
  try {
    rows_(getSheet_()).forEach(r => { if (norm_(r.get(COL.CAMPAIGN)) === norm_(from)) { r.set(COL.CAMPAIGN, to); n++; } });
  } catch (err) { /* People tab not set up yet */ }
  const props = PropertiesService.getScriptProperties();
  const oldKey = 'CFOLDER_' + norm_(safeName_(from)), newKey = 'CFOLDER_' + norm_(safeName_(to));
  const id = props.getProperty(oldKey);
  if (id && !props.getProperty(newKey)) {
    try { DriveApp.getFolderById(id).setName(safeName_(to)); props.setProperty(newKey, id); props.deleteProperty(oldKey); } catch (err) {}
  }
  try { const c = CacheService.getScriptCache(); rows_(getSheet_()).forEach(r => c.remove('who_' + String(r.get(COL.TOKEN) || ''))); } catch (e) {}
  return n;
}

const QUESTIONS_NOTE = 'Optional. One question per line. Filling this in turns on question mode:\n' +
  '• one continuous take (up to the campaign\'s time limit)\n' +
  '• one question on screen at a time, with a "Next question" button\n' +
  '• the People tab\'s Question Times column shows when each answer starts, for cutting\n\n' +
  'Add " | hint" after a question to show a small hint under it, e.g.\n' +
  'Which of our core values does this person display? | Teamwork · Empower · Accountability · Mutual Respect · Serve';

/** Adds any missing headers (row 1) and puts columns in the layout's order. Safe on tabs without merges. */
function orderColumns_(sh, layout) {
  let map = headerMapAt_(sh, 1);
  layout.forEach(([h]) => { if (map[norm_(h)] === undefined) { sh.getRange(1, Math.max(sh.getLastColumn(), 0) + 1).setValue(h); map = headerMapAt_(sh, 1); } });
  layout.forEach(([h], i) => { const cur = headerMapAt_(sh, 1)[norm_(h)] + 1; if (cur !== i + 1) sh.moveColumns(sh.getRange(1, cur), i + 1); });
}

/** "Question? | hint" lines → [{q, hint}] */
function parseQuestions_(text) {
  return String(text || '').split(/\r?\n/).map(line => {
    const parts = line.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').split(' | ');
    return { q: parts[0].trim(), hint: parts.slice(1).join(' | ').trim() };
  }).filter(x => x.q).slice(0, 20);
}

/** Makes the Prompt Library tab and adds any starter presets that are missing. Returns what it did. */
function seedLibrary_() {
  const done = [];
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(CONFIG.LIBRARY_SHEET);
  const isNew = !sh;
  if (!sh) {
    const camp = ss.getSheetByName(CONFIG.CAMPAIGN_SHEET);
    sh = ss.insertSheet(CONFIG.LIBRARY_SHEET, camp ? camp.getIndex() : ss.getNumSheets());
    sh.getRange(1, 1, 1, LIB_LAYOUT.length).setValues([LIB_LAYOUT.map(c => c[0])]);
  }
  let map = headerMapAt_(sh, 1);
  LIB_LAYOUT.forEach(([h]) => { if (map[norm_(h)] === undefined) { sh.getRange(1, sh.getLastColumn() + 1).setValue(h); map = headerMapAt_(sh, 1); } });
  const nameCol = map[norm_(LIB.NAME)] + 1;
  const last = sh.getLastRow();
  const names = last >= 2 ? sh.getRange(2, nameCol, last - 1, 1).getValues().map(r => String(r[0] || '').trim()) : [];
  SEED_PRESETS.forEach(seed => {
    if (names.some(n => norm_(n) === norm_(seed[0]))) return;
    let lastUsed = -1;
    names.forEach((n, i) => { if (n) lastUsed = i; });
    const row = lastUsed + 3;
    [LIB.NAME, LIB.FOR, LIB.PROMPT, LIB.POINTS, LIB.QUESTIONS].forEach((h, i) => sh.getRange(row, map[norm_(h)] + 1).setValue(seed[i]));
    while (names.length < row - 1) names.push('');
    names[row - 2] = seed[0];
    if (!isNew) done.push('Added the "' + seed[0] + '" preset to the Prompt Library');
  });
  if (isNew) done.push('Added a Prompt Library tab with starter presets. Pick them per person in the People tab\'s Custom Prompt column.');
  return done;
}

function styleLibrary_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.LIBRARY_SHEET);
  if (!sh) return;
  orderColumns_(sh, LIB_LAYOUT);
  const map = headerMapAt_(sh, 1);
  const rows = Math.max(sh.getMaxRows(), 50);
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  sh.setHiddenGridlines(true);
  sh.setTabColor(THEME.TEAL);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, rows, LIB_LAYOUT.length).setFontFamily(THEME.FONT).setFontSize(10).setVerticalAlignment('top').setFontColor(THEME.NAVY);
  sh.getRange(1, 1, 1, LIB_LAYOUT.length).setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setVerticalAlignment('middle');
  sh.setRowHeight(1, 38);
  LIB_LAYOUT.forEach(([h, w]) => sh.setColumnWidth(map[norm_(h)] + 1, w));
  const col = h => sh.getRange(2, map[norm_(h)] + 1, rows - 1, 1);
  col(LIB.NAME).setFontWeight('bold');
  col(LIB.PROMPT).setWrap(true);
  col(LIB.POINTS).setWrap(true);
  col(LIB.QUESTIONS).setWrap(true);
  const camp = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (camp) col(LIB.FOR).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(camp.getRange('A2:A'), true).setAllowInvalid(true).build());
  sh.getBandings().forEach(b => b.remove());
  sh.getRange(2, 1, rows - 1, LIB_LAYOUT.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false)
    .setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);
  const note = (h, t) => sh.getRange(1, map[norm_(h)] + 1).setNote(t);
  note(LIB.NAME, 'Saved prompts you can reuse. Add a row to make a new preset.\n\nTo use one: on the People tab, pick it in that person\'s Custom Prompt dropdown.\n\nRenaming a preset? Re-pick it for anyone already using it.');
  note(LIB.FOR, 'Optional label to remind you which campaign this preset is for. It doesn\'t limit where you use it.');
  note(LIB.PROMPT, 'The question shown big on the recording page and in emails. {first} and {company} work here.\n\nLive: edits show up the next time anyone using this preset opens their link.');
  note(LIB.POINTS, 'Optional. One per line, shown as bullet points.');
  note(LIB.QUESTIONS, QUESTIONS_NOTE);
  note(LIB.PREVIEW, 'Opens the recording page with this preset (demo mode: nothing is tracked).');
  const base = String(CONFIG.RECORDER_URL).replace(/[?#].*$/, '').replace(/\/?$/, '/') + '?t=' + DEMO_TOKEN;
  const A = columnLetter_(map[norm_(LIB.NAME)] + 1), B = columnLetter_(map[norm_(LIB.FOR)] + 1);
  const formulas = [];
  for (let r = 2; r <= rows; r++) {
    formulas.push(['=IF($' + A + r + '="","",HYPERLINK("' + base + '&p="&ENCODEURL($' + A + r + ')&IF($' + B + r + '="","","&c="&ENCODEURL($' + B + r + ')),"👀 Preview"))']);
  }
  col(LIB.PREVIEW).setFormulas(formulas).setHorizontalAlignment('center').setFontWeight('bold');
}

/** All presets on the Prompt Library tab. */
function presets_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.LIBRARY_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const map = headerMapAt_(sh, 1);
  if (map[norm_(LIB.NAME)] === undefined) return [];
  const get = (v, h) => map[norm_(h)] === undefined ? '' : v[map[norm_(h)]];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().map(v => ({
    name: String(get(v, LIB.NAME) || '').trim(),
    prompt: String(get(v, LIB.PROMPT) || '').trim(),
    points: String(get(v, LIB.POINTS) || '').split(/\r?\n/).map(x => x.replace(/^[-•*\s]+/, '').trim()).filter(Boolean),
    questions: parseQuestions_(get(v, LIB.QUESTIONS)),
  })).filter(x => x.name && (x.prompt || x.questions.length));
}

function styleCampaigns_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  orderColumns_(sh, CAMP_LAYOUT);
  let map = headerMapAt_(sh, 1);
  const rows = Math.max(sh.getMaxRows(), 30);
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  sh.setHiddenGridlines(true);
  sh.setTabColor(THEME.TEAL_DARK);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, rows, CAMP_LAYOUT.length).setFontFamily(THEME.FONT).setFontSize(10).setVerticalAlignment('top').setFontColor(THEME.NAVY);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setVerticalAlignment('middle');
  sh.setRowHeight(1, 38);
  CAMP_LAYOUT.forEach(([h, w]) => sh.setColumnWidth(map[norm_(h)] + 1, w));
  const col = h => sh.getRange(2, map[norm_(h)] + 1, rows - 1, 1);
  col(CAMP.NAME).setFontWeight('bold');
  col(CAMP.PROMPT).setWrap(true);
  col(CAMP.POINTS).setWrap(true);
  col(CAMP.QUESTIONS).setWrap(true);
  col(CAMP.SECONDS).setNumberFormat('0').setHorizontalAlignment('center');
  col(CAMP.ORIENT).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ORIENTATIONS, true).setAllowInvalid(false).build());
  col(CAMP.CLOSES).setNumberFormat('ddd m/d/yyyy').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true).build());
  sh.getBandings().forEach(b => b.remove());
  sh.getRange(2, 1, rows - 1, CAMP_LAYOUT.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false)
    .setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);
  const note = (h, t) => sh.getRange(1, map[norm_(h)] + 1).setNote(t);
  note(CAMP.NAME, 'One row per video project. The name becomes the Drive folder and shows at the top of the recording page. People pick a campaign on the People tab.\n\nRenaming one? Re-pick the new name in the People tab\'s Campaign column too.');
  note(CAMP.PROMPT, 'What you want them to talk about. Shown big on the recording page and in every email.\n\n✏️ Edits are LIVE: the recording page shows the new text the next time anyone opens their link, and every email sent after that uses it. No redeploy needed. Click 👀 Preview to check it.\n\nPersonalize with:\n{first} = their first name\n{company} = their Company column\ne.g. "What has working with Team Velocity meant for {company}?"');
  note(CAMP.POINTS, 'Optional. One per line. Shown as bullet points under the prompt. {first} and {company} work here too.');
  note(CAMP.PREVIEW, 'Opens the recording page exactly as people will see this campaign (demo mode: nothing is tracked, test videos go to _Demo Recordings). Edit the prompt, then click again.');
  // 👀 Preview: a live link per campaign row (updates as you type a name or change the orientation)
  const base = String(CONFIG.RECORDER_URL).replace(/[?#].*$/, '').replace(/\/?$/, '/') + '?t=' + DEMO_TOKEN;
  const A = columnLetter_(map[norm_(CAMP.NAME)] + 1), E = columnLetter_(map[norm_(CAMP.ORIENT)] + 1);
  const formulas = [];
  for (let r = 2; r <= rows; r++) {
    formulas.push(['=IF($' + A + r + '="","",HYPERLINK("' + base + '&c="&ENCODEURL($' + A + r + ')&IF($' + E + r + '="","","&o="&LOWER($' + E + r + ')),"👀 Preview"))']);
  }
  col(CAMP.PREVIEW).setFormulas(formulas).setHorizontalAlignment('center').setFontWeight('bold');
  note(CAMP.SECONDS, 'Recording cap in seconds. 120 = 2 minutes, 600 = 10 minutes (the most). They can stop earlier.');
  note(CAMP.QUESTIONS, QUESTIONS_NOTE);
  note(CAMP.ORIENT, 'Used when a person\'s own Orientation is blank.\nHorizontal = landscape (laptop or phone sideways)\nVertical = portrait (phone upright)\nEither = whatever they have');
  note(CAMP.CLOSES, 'Optional. After this day, people who already sent a video can watch it but not record a new take (unless you ask them for one).');
  note(CAMP.FOLDER, 'Filled in automatically when the first video arrives.');
}

/** Columns, colors, checkboxes and the banner for 200 rows (or everyone listed + 25 spare). Safe to re-run. */
function styleSheet_() {
  const sh = getSheet_();
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(tz_());
  ss.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.HOUR); // keeps the status banner fresh
  if (headerRow_(sh) === 1) { sh.insertRowBefore(1); } // make room for the status banner
  const HR = headerRow_(sh);
  // Unmerge the banner first: Sheets won't move a column (e.g. a newly added one) across merged cells.
  // buildBanner_ below puts it back together.
  sh.getRange(1, 1, 1, Math.max(sh.getMaxColumns(), 1)).breakApart();

  let map = headerMap_(sh);
  LAYOUT.forEach(([h]) => {
    if (map[norm_(h)] === undefined) {
      sh.getRange(HR, sh.getLastColumn() + 1).setValue(h);
      map = headerMap_(sh);
    }
  });
  LAYOUT.forEach(([h], i) => {
    const cur = headerMap_(sh)[norm_(h)] + 1;
    if (cur !== i + 1) sh.moveColumns(sh.getRange(HR, cur), i + 1);
  });
  map = headerMap_(sh);
  const c = h => map[norm_(h)] + 1;
  const letter = h => columnLetter_(c(h));

  const named = rows_(sh);
  const lastRow = Math.max(HR + START_ROWS, (named.length ? named[named.length - 1].row : HR) + SPARE_ROWS);
  if (sh.getMaxRows() < lastRow) sh.insertRowsAfter(sh.getMaxRows(), lastRow - sh.getMaxRows());
  PropertiesService.getScriptProperties().setProperty('STYLED_TO', String(lastRow));
  const first = HR + 1;
  const n = lastRow - HR;
  const width = LAYOUT.length;
  const body = sh.getRange(first, 1, n, width);

  sh.setHiddenGridlines(true);
  sh.setTabColor(THEME.TEAL);
  sh.getRange(1, 1, lastRow, width).setFontFamily(THEME.FONT).setVerticalAlignment('middle');
  body.setFontColor(THEME.NAVY).setFontSize(10)
      .setBorder(null, null, true, null, null, true, THEME.LINE, SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeights(first, n, 30);

  const groupColor = { action: [THEME.AQUA, THEME.NAVY], people: [THEME.TEAL_DARK, '#FFFFFF'],
                       schedule: [THEME.TEAL, '#FFFFFF'], track: [THEME.NAVY, '#FFFFFF'] };
  sh.setRowHeight(HR, 42);
  LAYOUT.forEach(([h, group, w]) => {
    const [bg, fg] = groupColor[group];
    sh.getRange(HR, c(h)).setBackground(bg).setFontColor(fg).setFontWeight('bold').setFontSize(10)
      .setWrap(true).setHorizontalAlignment(h === COL.SEND ? 'center' : 'left');
    sh.setColumnWidth(c(h), w);
  });
  sh.setFrozenRows(HR);
  sh.setFrozenColumns(c(COL.NAME));

  sh.getBandings().forEach(b => b.remove());
  body.applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false)
      .setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);

  const col = h => sh.getRange(first, c(h), n, 1);
  col(COL.SEND).insertCheckboxes().setHorizontalAlignment('center');
  col(COL.NAME).setFontWeight('bold');
  col(COL.DATE).setNumberFormat('ddd m/d/yyyy').setHorizontalAlignment('center')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true)
      .setHelpText('Double-click for a calendar').build());
  [COL.SENT, COL.RECEIVED, COL.LAST].forEach(h => col(h).setNumberFormat('m/d/yyyy').setHorizontalAlignment('center'));
  col(COL.REMINDERS).setNumberFormat('0').setHorizontalAlignment('center');
  col(COL.STATUS).setFontWeight('bold');
  col(COL.EMAIL).setDataValidation(SpreadsheetApp.newDataValidation().requireTextIsEmail().setAllowInvalid(true).build());
  const campSheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (campSheet) col(COL.CAMPAIGN).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(campSheet.getRange('A2:A'), true).setAllowInvalid(true).build());
  col(COL.ORIENT).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(ORIENTATIONS, true).setAllowInvalid(false).build()).setHorizontalAlignment('center');
  sh.hideColumns(c(COL.EVENT_ID));
  sh.hideColumns(c(COL.TOKEN));
  col(COL.VIDEO).setHorizontalAlignment('center');

  sh.getRange(HR, c(COL.SEND)).setNote('Tick the people to invite, then 🎬 Video Portal → 📨 Send invites to ticked rows. Nothing sends until then. Boxes clear once sent.');
  sh.getRange(HR, c(COL.STATUS)).setNote('Updated automatically.\n\n🟢 Green row = video received\n🟡 Yellow row = reminders going out, or a new take requested\n🔴 Red row = got every reminder, needs a personal ping\n🔵 Blue status = invited, waiting');
  sh.getRange(HR, c(COL.DATE)).setNote('The day you need their video by. They get an all-day calendar event + a morning email that day, and can record anytime before. Leave it blank and Send will ask for one date for everyone ticked.');
  sh.getRange(HR, c(COL.ORIENT)).setNote('How they should hold the camera.\nHorizontal = landscape (laptop, or phone sideways)\nVertical = portrait (phone upright; on a computer they get a 9:16 box to stay inside)\nEither = whatever they have\nBlank = the campaign\'s Default Orientation.\n\nOn phones, the recording page won\'t start until the phone is held the right way.');
  sh.getRange(HR, c(COL.CAMPAIGN)).setNote('Which video project they\'re recording for. Pick from the Campaigns tab (prompt, time limit, default orientation live there).');
  col(COL.PROMPT).setWrap(false);
  const lib = SpreadsheetApp.getActive().getSheetByName(CONFIG.LIBRARY_SHEET);
  if (lib) col(COL.PROMPT).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(lib.getRange('A2:A'), true).setAllowInvalid(true)
    .setHelpText('Pick a preset from the Prompt Library tab, or type your own prompt (first line = prompt, extra lines = bullet points). Blank = the campaign\'s prompt.').build());
  sh.getRange(HR, c(COL.PROMPT)).setNote('Optional. Gives just this person their own prompt instead of the campaign\'s.\n\n▾ Pick a preset from the dropdown (they live on the Prompt Library tab, add your own there), or type your own.\nFirst line = the prompt; any extra lines (Ctrl/⌘+Enter) = bullet points.\n{first} and {company} work here too.\n\ne.g. for a manager: "Tell us why Maria Lopez earned Rookie of the Year."\n\nLive: shows the next time they open their link.');
  sh.getRange(HR, c(COL.COMPANY)).setNote('Optional. Added to their file name (e.g. "Pat Lee - Sunrise Toyota.mp4"). Handy for dealer testimonials.');

  const S = letter(COL.STATUS);
  const statusCell = col(COL.STATUS);
  const f = formula => '=' + formula.replace(/@/g, '$' + S + first);
  const groups = [
    [THEME.RECEIVED, 'LEFT(@,8)="Received"'],
    [THEME.HUMAN,    'OR(@="' + STATUS.NEEDS_HUMAN + '",LEFT(@,13)="Invite failed")'],
    [THEME.WAITING,  'OR(LEFT(@,8)="Reminder",LEFT(@,8)="New take")'],
    [THEME.INVITED,  'OR(@="' + STATUS.INVITED + '",@="' + STATUS.DAY_OF + '")'],
    [THEME.NOT_YET,  '@="' + STATUS.NOT_INVITED + '"'],
  ];
  const rules = [];
  groups.forEach(([colors, formula]) => {
    const b = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f(formula))
      .setFontColor(colors[2]).setRanges([statusCell]);
    if (colors[1]) b.setBackground(colors[1]);
    rules.push(b.build());
  });
  groups.forEach(([colors, formula]) => {
    if (!colors[0]) return;
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f(formula))
      .setBackground(colors[0]).setRanges([body]).build());
  });
  const bannerRules = buildBanner_(sh, c, letter, first);
  sh.setConditionalFormatRules(bannerRules.concat(rules));

  rows_(sh).forEach(r => { if (!r.get(COL.STATUS)) r.set(COL.STATUS, STATUS.NOT_INVITED); });
}

const START_ROWS = 200; // the People tab is always ready for at least this many people
const SPARE_ROWS = 25;  // ...and always keeps this many styled rows free below the last person

/** Row 1 banner: title + live status (reminders on/off, videos received). */
function buildBanner_(sh, c, letter, first) {
  const lastVisible = c(COL.TIMES);
  const stampCol = c(COL.EVENT_ID);
  const stamp = '$' + letter(COL.EVENT_ID) + '$1';
  sh.getRange(1, 1, 1, lastVisible).breakApart();
  sh.setRowHeight(1, 38);
  sh.getRange(1, 1, 1, 2).merge().setValue('🎬  TEAM VELOCITY VIDEOS')
    .setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(12)
    .setHorizontalAlignment('left').setVerticalAlignment('middle');
  const bannerCell = sh.getRange(1, 3, 1, lastVisible - 2).merge();
  const S = letter(COL.STATUS), N = letter(COL.NAME);
  const progress = '"     ·     " & COUNTIF(' + S + first + ':' + S + ',"Received*") & " of " & COUNTA(' + N + first + ':' + N + ') & " videos received"';
  bannerCell.setFormula('=IF(' + stamp + '="", "⚠️  Daily reminders are OFF  ·  🎬 Video Portal → Turn on daily reminders", ' +
      'IF(NOW()-' + stamp + '>1.5, "⚠️  Daily reminders may have stopped  ·  last ran " & TEXT(' + stamp + ',"ddd m/d h:mm AM/PM") & "  ·  🎬 Video Portal → Turn on daily reminders", ' +
      '"✅  Daily reminders are ON  ·  last ran " & TEXT(' + stamp + ',"ddd m/d h:mm AM/PM"))) & ' + progress)
    .setBackground('#FFE59A').setFontColor(THEME.NAVY).setFontWeight('bold').setFontSize(10)
    .setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.getRange(1, stampCol).setNumberFormat('m/d/yyyy h:mm:ss');
  return [SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(' + stamp + '<>"",NOW()-' + stamp + '<=1.5)')
    .setBackground(THEME.TEAL).setFontColor('#FFFFFF').setRanges([bannerCell]).build()];
}

function stampHeartbeat_(clear) {
  try {
    const sh = getSheet_();
    if (headerRow_(sh) !== 2) return;
    const col = headerMap_(sh)[norm_(COL.EVENT_ID)];
    if (col === undefined) return;
    sh.getRange(1, col + 1).setValue(clear ? '' : new Date());
  } catch (err) { /* never block the reminders */ }
}

// ------------------------------------------------------------
// 2. Test
// ------------------------------------------------------------
function sendTestToMe() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const me = adminEmail_();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const camp = campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
  const person = { name: 'Test Person', first: 'Test', email: me, company: '', campaign: camp.name, orient: '', day: start, token: DEMO_TOKEN };
  const results = [];
  if (CONFIG.SEND_CALENDAR_INVITE) {
    try { createInvite_(person); results.push('✅ All-day calendar event created for ' + fmt_(start)); }
    catch (err) { results.push('❌ Calendar invite failed: ' + err.message); }
  }
  try {
    sendEmail_(person, 'dayof', 0);
    for (let n = 1; n <= CONFIG.MAX_REMINDERS; n++) sendEmail_(person, 'reminder', n);
    results.push('✅ ' + (CONFIG.MAX_REMINDERS + 1) + ' sample emails sent');
  } catch (err) { results.push('❌ Emails failed: ' + err.message); }
  ui.alert('Test sent to ' + me, results.join('\n') + '\n\nThe links in them open the demo page (videos go to a _Demo Recordings folder).', ui.ButtonSet.OK);
}

// ------------------------------------------------------------
// 3. Send invites to ticked rows
// ------------------------------------------------------------
function sendInvites() {
  checkConfig_();
  if (!checkSender_()) return;
  repairLinks_();
  const ui = SpreadsheetApp.getUi();
  const sh = getSheet_();
  const picked = rows_(sh).filter(r => r.get(COL.SEND) === true);
  if (!picked.length) {
    ui.alert('No rows ticked', 'Tick the "Send?" box on the people you want to invite, then try again.', ui.ButtonSet.OK);
    return;
  }

  const undated = picked.filter(r => r.get(COL.EMAIL) && !dayOf_(r) && !r.get(COL.SENT) && !r.get(COL.RECEIVED));
  if (undated.length) {
    const soon = addBusinessDays_(new Date(), 5);
    const a = ui.prompt(undated.length + ' row(s) have no Record By date',
      'When do you need their videos by? (M/D/YYYY)\n\nLeave blank for ' + fmt_(soon) +
      ' (a week from now). Click Cancel to skip these rows.', ui.ButtonSet.OK_CANCEL);
    if (a.getSelectedButton() === ui.Button.OK) {
      const txt = a.getResponseText().trim();
      const day = txt ? new Date(txt) : soon;
      if (isNaN(day)) { ui.alert('Could not read that date. Try e.g. 12/12/2026'); return; }
      undated.forEach(r => r.set(COL.DATE, new Date(day.getFullYear(), day.getMonth(), day.getDate())));
    }
  }

  const names = campaigns_().map(cp => norm_(cp.name));
  const whyNot = r => !r.get(COL.EMAIL) ? 'no email' : !dayOf_(r) ? 'no Record By date' :
    !r.get(COL.CAMPAIGN) ? 'no Campaign' : names.indexOf(norm_(r.get(COL.CAMPAIGN))) === -1 ? 'Campaign not found on the Campaigns tab' :
    r.get(COL.RECEIVED) ? 'already received' : r.get(COL.SENT) ? 'already invited' : '';
  const ready = picked.filter(r => !whyNot(r));
  const skipped = picked.filter(r => whyNot(r));
  const skipText = skipped.length ? '\n\nSkipping ' + skipped.length + ':\n' +
    skipped.slice(0, 10).map(r => '• ' + r.get(COL.NAME) + ' (' + whyNot(r) + ')').join('\n') : '';

  if (!ready.length) { ui.alert('Nothing to send', 'None of those rows are ready.' + skipText, ui.ButtonSet.OK); return; }

  const list = ready.slice(0, 15).map(r => '• ' + r.get(COL.NAME) + ': ' + r.get(COL.CAMPAIGN) + ', by ' + fmt_(dayOf_(r)) +
    ' (' + orientOf_(r) + ')').join('\n');
  const ok = ui.alert('Send ' + ready.length + ' invite(s)?',
    list + (ready.length > 15 ? '\n…and ' + (ready.length - 15) + ' more' : '') + skipText, ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  let sent = 0;
  ready.forEach(r => { if (inviteRow_(r)) sent++; });
  toast_('Sent ' + sent + ' invite(s).');
}

/** Sends one row's invite (calendar event + email) and updates its tracking columns. */
function inviteRow_(r) {
  try {
    const p = personFromRow_(r);
    if (CONFIG.SEND_CALENDAR_INVITE) r.set(COL.EVENT_ID, createInvite_(p));
    sendEmail_(p, 'invite', 0);
    r.set(COL.SENT, new Date());
    r.set(COL.STATUS, STATUS.INVITED);
    r.set(COL.REMINDERS, 0);
    if (r.get(COL.SEND) === true) r.set(COL.SEND, false);
    return true;
  } catch (err) {
    r.set(COL.STATUS, 'Invite failed: ' + err.message);
    return false;
  }
}

/** The orientation a row will record in (its own, else the campaign's, else Either). */
function orientOf_(r) {
  const own = String(r.get(COL.ORIENT) || '').trim();
  if (own) return own;
  const cp = campaignFor_(r.get(COL.CAMPAIGN));
  return cp && cp.orientation ? cp.orientation : 'Either';
}

// ------------------------------------------------------------
// ➕ Add a person (form dialog)
// ------------------------------------------------------------
function showAddPerson() {
  const camps = campaigns_().map(cp => cp.name);
  const presets = presets_().map(x => x.name);
  const html = `<!doctype html><html><head><base target="_top"><style>
    body{font-family:'Open Sans',Arial,sans-serif;margin:0;padding:18px 20px;color:${THEME.NAVY}}
    p.sub{margin:0 0 6px;color:#5b6b75;font-size:13px}
    label{display:block;font-size:12px;font-weight:700;margin:12px 0 4px;letter-spacing:.02em}
    label span{font-weight:400;color:#7a8a94}
    input,select,textarea{width:100%;font-family:inherit;box-sizing:border-box;background:#fff;padding:9px 10px;border:1px solid #c9d7e1;border-radius:8px;font-size:14px;color:${THEME.NAVY}}
    input:focus,select:focus,textarea:focus{outline:2px solid ${THEME.AQUA};border-color:${THEME.TEAL}}
    .row{display:flex;gap:10px}.row>div{flex:1}
    .btns{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
    button{border:0;border-radius:20px;padding:10px 18px;font-size:14px;font-weight:700;cursor:pointer}
    .go{background:${THEME.TEAL};color:#fff}.go:disabled{opacity:.6;cursor:default}
    .cancel{background:#eef3f6;color:${THEME.NAVY}}
    #msg{margin-top:12px;font-size:13px;min-height:18px}.err{color:#b3261e}
  </style></head><body>
    <p class="sub">Adds them to the bottom of the People tab. Tick their Send? box when you're ready to invite them.</p>
    <label>Name</label><input id="name" placeholder="First Last" autofocus>
    <label>Email</label><input id="email" type="email" placeholder="name@company.com">
    <label>Company <span>(optional, added to the file name)</span></label><input id="company">
    <label>Campaign</label><select id="campaign">${camps.map(n => `<option>${esc_(n)}</option>`).join('')}</select>
    <div class="row">
      <div><label>Orientation</label><select id="orient"><option value="">Campaign default</option>${ORIENTATIONS.map(o => `<option>${o}</option>`).join('')}</select></div>
      <div><label>Record by</label><input id="date" type="date"></div>
    </div>
    <label>Prompt</label>
    <select id="preset" onchange="document.getElementById('own').style.display=this.value==='__own'?'block':'none'">
      <option value="">The campaign's prompt</option>
      ${presets.length ? '<optgroup label="Prompt Library">' + presets.map(n => `<option>${esc_(n)}</option>`).join('') + '</optgroup>' : ''}
      <option value="__own">✏️ Write my own…</option>
    </select>
    <textarea id="own" rows="2" style="display:none;margin-top:6px" placeholder="e.g. Tell us why Maria Lopez earned Rookie of the Year."></textarea>
    <div id="msg"></div>
    <div class="btns"><button class="cancel" onclick="google.script.host.close()">Cancel</button>
      <button class="go" id="go" onclick="submitForm()">Add person</button></div>
  <script>
    function v(id){return document.getElementById(id).value.trim()}
    function submitForm(){
      const msg=document.getElementById('msg'), go=document.getElementById('go');
      const data={name:v('name'),email:v('email'),company:v('company'),campaign:v('campaign'),orient:v('orient'),date:v('date'),custom:(v('preset')==='__own'?v('own'):v('preset'))};
      const missing=[['name','Name'],['email','Email'],['campaign','Campaign'],['date','Record by']].filter(f=>!data[f[0]]).map(f=>f[1]);
      if(missing.length){msg.className='err';msg.textContent='Please fill in: '+missing.join(', ')+'.';return}
      go.disabled=true;msg.className='';msg.textContent='Adding…';
      google.script.run
        .withSuccessHandler(function(res){if(res.ok){google.script.host.close()}else{go.disabled=false;msg.className='err';msg.textContent=res.message}})
        .withFailureHandler(function(e){go.disabled=false;msg.className='err';msg.textContent=/authoriz/i.test(e.message)?'Google ran this as a different signed-in account. Try again from an Incognito window signed in only as the sheet owner, or type the row straight into the sheet.':e.message})
        .addPerson(data);
    }
    document.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.tagName!=='TEXTAREA')submitForm()});
  </script></body></html>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(460).setHeight(600), '🎬 Add a person');
}

/** Called from the dialog. Returns {ok, message}. */
function addPerson(data) {
  const name = String(data.name || '').trim();
  const email = String(data.email || '').trim();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, message: 'Please enter a name and a valid email.' };
  if (!data.campaign || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))) return { ok: false, message: 'Please pick a Campaign and a Record by date.' };
  if (data.orient && ORIENTATIONS.indexOf(data.orient) === -1) return { ok: false, message: 'Pick an orientation from the list.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = getSheet_();
    const existing = rows_(sh);
    const dupe = existing.find(r => norm_(r.get(COL.EMAIL)) === norm_(email) && norm_(r.get(COL.CAMPAIGN)) === norm_(data.campaign) &&
      norm_(r.get(COL.PROMPT)) === norm_(data.custom));
    if (dupe) return { ok: false, message: email + ' is already on the list for ' + data.campaign + (data.custom ? ' / ' + data.custom : '') + ' (row ' + dupe.row + ').' };

    const map = headerMap_(sh);
    if (map[norm_(COL.SEND)] === undefined) return { ok: false, message: 'Run ⚙️ Setup & troubleshooting → Set up / restyle sheet first.' };
    const HR = headerRow_(sh);
    const row = (existing.length ? existing[existing.length - 1].row : HR) + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), SPARE_ROWS);
    const width = sh.getLastColumn();
    if (row > HR + 1) sh.getRange(row - 1, 1, 1, width).copyTo(sh.getRange(row, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    const sendCell = sh.getRange(row, map[norm_(COL.SEND)] + 1);
    if (!sendCell.getDataValidation()) sendCell.insertCheckboxes();

    const put = (h, v) => sh.getRange(row, map[norm_(h)] + 1).setValue(v);
    put(COL.SEND, false);
    put(COL.NAME, name);
    put(COL.EMAIL, email);
    put(COL.COMPANY, String(data.company || '').trim());
    put(COL.CAMPAIGN, data.campaign);
    put(COL.ORIENT, data.orient || '');
    if (map[norm_(COL.PROMPT)] !== undefined) put(COL.PROMPT, String(data.custom || '').trim().slice(0, 2000));
    const [y, m, d] = String(data.date).split('-').map(Number);
    put(COL.DATE, new Date(y, m - 1, d));
    put(COL.STATUS, STATUS.NOT_INVITED);
    [COL.SENT, COL.RECEIVED, COL.REMINDERS, COL.LAST, COL.VIDEO, COL.EVENT_ID].forEach(h => { if (map[norm_(h)] !== undefined) sh.getRange(row, map[norm_(h)] + 1).clearContent(); });
    sh.getRange(row, 1, 1, width).clearNote();
    if (map[norm_(COL.TOKEN)] !== undefined) put(COL.TOKEN, newToken_({ e: norm_(email), n: norm_(name) }));
    SpreadsheetApp.flush();
    const styledTo = Number(PropertiesService.getScriptProperties().getProperty('STYLED_TO')) || 0;
    if (row > styledTo - 5) { styleSheet_(); SpreadsheetApp.flush(); }

    const note = 'Added ' + name + ' (row ' + row + '). Tick Send? when you\'re ready to invite them.';
    sh.setActiveRange(sh.getRange(row, map[norm_(COL.NAME)] + 1));
    toast_(note);
    return { ok: true, message: note };
  } finally {
    lock.releaseLock();
  }
}

function createInvite_(p) {
  const link = personalLink_(p);
  const cp = campaignFor_(p.campaign) || {};
  const ev = CalendarApp.getDefaultCalendar().createAllDayEvent('🎬 Record your video: ' + videoLabel_(cp, promptFor_(p, cp)), p.day, {
    description: inviteText_(p, link),
    location: link,
    guests: p.email,
    sendInvites: true,
  });
  return ev.getId();
}

// ------------------------------------------------------------
// Daily check: day-of email, reminders, escalation
// ------------------------------------------------------------
function dailyCheck() { stampHeartbeat_(); repairLinks_(); runCheck_(false); cleanupUploads_(); }
function runReminderCheckNow() {
  if (!checkSender_()) return;
  const report = runCheck_(true);
  const ui = SpreadsheetApp.getUi();
  const lines = [];
  lines.push(report.sent.length ? '📨 Sent just now:' : '📭 No emails were due right now.');
  report.sent.forEach(x => lines.push('   • ' + x));
  if (report.waiting.length) { lines.push('', '⏳ Not due yet:'); report.waiting.forEach(x => lines.push('   • ' + x)); }
  if (report.skipped.length) { lines.push('', '⏭️ Skipped:'); report.skipped.forEach(x => lines.push('   • ' + x)); }
  lines.push('', 'Rules: an email the morning of their Record By date, then a nudge every ' + CONFIG.REMINDER_EVERY_BUSINESS_DAYS +
    ' business days after it passes, up to ' + CONFIG.MAX_REMINDERS + ' nudges, then "Needs a human".');
  ui.alert('🎬 Reminder check', lines.join('\n'), ui.ButtonSet.OK);
}

/** Checks every row and sends whatever is due. Returns what it did (shown by the menu version). */
function runCheck_(manual) {
  const report = { sent: [], waiting: [], skipped: [] };
  const now = new Date();
  const dow = now.getDay();
  if (!manual && (dow === 0 || dow === 6)) return report; // no weekend nagging

  const sh = getSheet_();
  const escalated = [];

  rows_(sh).forEach(r => {
    const who = String(r.get(COL.NAME) || '').trim() || ('Row ' + r.row);
    try { checkRow_(r, who); } catch (err) { report.skipped.push(who + ': couldn\'t send (' + err.message + ')'); }
  });

  function checkRow_(r, who) {
    if (r.get(COL.RECEIVED)) return;
    if (!r.get(COL.SENT)) { if (r.get(COL.EMAIL)) report.skipped.push(who + ': not invited yet'); return; }
    if (!r.get(COL.EMAIL)) { report.skipped.push(who + ': no Email'); return; }
    const day = dayOf_(r);
    if (!day) { report.skipped.push(who + ': no Record By date'); return; }
    const status = String(r.get(COL.STATUS) || '');
    if (status === STATUS.NEEDS_HUMAN) { report.skipped.push(who + ': already flagged "Needs a human"'); return; }

    const p = personFromRow_(r);
    const count = Number(r.get(COL.REMINDERS)) || 0;
    const last = r.get(COL.LAST) instanceof Date ? r.get(COL.LAST) : null;
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);

    if (sameDay_(day, now) && !last) {
      sendEmail_(p, 'dayof', 0);
      r.set(COL.LAST, now);
      r.set(COL.STATUS, STATUS.DAY_OF);
      report.sent.push(who + ': morning-of email');
      return;
    }
    if (now < dayEnd) {
      report.waiting.push(who + (sameDay_(day, now)
        ? ': today is their date (morning email already sent). First nudge ' + fmt_(addBusinessDays_(day, CONFIG.REMINDER_EVERY_BUSINESS_DAYS))
        : ': record by ' + fmt_(day) + '. Morning-of email that day'));
      return;
    }
    const base = last && last > day ? last : day;
    if (businessDaysBetween_(base, now) < CONFIG.REMINDER_EVERY_BUSINESS_DAYS) {
      const nextDue = addBusinessDays_(base, CONFIG.REMINDER_EVERY_BUSINESS_DAYS);
      report.waiting.push(who + ': ' + (count >= CONFIG.MAX_REMINDERS ? 'flags "Needs a human" ' : 'nudge ' + (count + 1) + ' due ') + fmt_(nextDue));
      return;
    }
    if (count >= CONFIG.MAX_REMINDERS) {
      r.set(COL.STATUS, STATUS.NEEDS_HUMAN);
      escalated.push(p);
      report.sent.push(who + ': flagged "Needs a human" (you get an email)');
      return;
    }
    const n = count + 1;
    sendEmail_(p, 'reminder', n);
    r.set(COL.REMINDERS, n);
    r.set(COL.LAST, now);
    r.set(COL.STATUS, 'Reminder ' + n + ' sent');
    report.sent.push(who + ': nudge ' + n);
  }

  if (escalated.length) {
    MailApp.sendEmail({
      to: adminEmail_(),
      subject: '🎬 Video Portal: ' + escalated.length + ' person(s) need a personal ping',
      htmlBody: '<p>These people got every automated reminder and still haven\'t recorded:</p><ul>' +
        escalated.map(p => '<li>' + esc_(p.name) + ' (' + esc_(p.email) + ', ' + esc_(p.campaign) + ')</li>').join('') +
        '</ul><p>' + sheetLink_() + '</p>',
      name: CONFIG.SENDER_NAME,
    });
  }
  if (dow === 1 && !manual) sendWeeklySummary_(sh);
  return report;
}

function addBusinessDays_(d, n) {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  while (n > 0) { x.setDate(x.getDate() + 1); if (x.getDay() !== 0 && x.getDay() !== 6) n--; }
  return x;
}

/** For testing reminders: pretends the selected row's Record By date and last email were 5 days ago. */
function testMakeDue() {
  const past = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const rows = selectedRows_().filter(r => r.get(COL.SENT) && !r.get(COL.RECEIVED));
  if (!rows.length) { SpreadsheetApp.getUi().alert('Click an invited row (Invited filled in, not received yet) first.'); return; }
  rows.forEach(r => {
    const day = dayOf_(r);
    if (!day || day > past) r.set(COL.DATE, new Date(past.getFullYear(), past.getMonth(), past.getDate()));
    if (r.get(COL.LAST) instanceof Date) r.set(COL.LAST, past);
  });
  toast_(rows.length + ' row(s) moved back 5 days. Now click "Run reminder check now" to send the next step.');
}

function selectedRows_() {
  const sh = getSheet_();
  const sel = sh.getActiveRange();
  const first = sel.getRow(), count = sel.getNumRows();
  return rows_(sh).filter(r => r.row >= first && r.row < first + count);
}

function testDiagnostics() {
  const ui = SpreadsheetApp.getUi();
  const lines = [];
  const user = Session.getEffectiveUser().getEmail();
  lines.push('Script runs as (emails come from): ' + user);
  lines.push('Admin emails go to: ' + adminEmail_());
  lines.push('Recording page: ' + CONFIG.RECORDER_URL);
  lines.push('Time zone: ' + tz_());
  try { lines.push('Emails left today: ' + MailApp.getRemainingDailyQuota()); }
  catch (err) { lines.push('❌ Mail quota check failed: ' + err.message); }
  try { lines.push('Campaigns: ' + campaigns_().map(cp => cp.name + ' (' + cp.seconds + 's, ' + cp.orientation + ')').join(', ')); }
  catch (err) { lines.push('❌ Campaigns tab: ' + err.message); }
  try { lines.push('Calendar: ' + CalendarApp.getDefaultCalendar().getName()); }
  catch (err) { lines.push('❌ Calendar check failed: ' + err.message); }
  const second = ui.prompt('Optional: second address for a control test',
    'Type another email (e.g. a personal Gmail) to send the same test there too, or leave blank.', ui.ButtonSet.OK_CANCEL);
  const extra = second.getSelectedButton() === ui.Button.OK ? second.getResponseText().trim() : '';
  const stamp = Utilities.formatDate(new Date(), tz_(), 'h:mm:ss a');
  [adminEmail_(), extra].filter(Boolean).forEach(addr => {
    try {
      MailApp.sendEmail(addr, 'Video Portal diagnostic ' + stamp, 'If you can read this, the Video Portal can reach ' + addr + '.\nSent by ' + user + ' at ' + stamp + '.');
      lines.push('✅ Test email handed off → ' + addr);
    } catch (err) { lines.push('❌ Test email to ' + addr + ' failed: ' + err.message); }
  });
  ui.alert('🎬 Diagnostics', lines.join('\n'), ui.ButtonSet.OK);
}

function sendWeeklySummary_(sh) {
  const all = rows_(sh);
  if (!all.some(r => r.get(COL.SENT) && !r.get(COL.RECEIVED))) return; // nothing in flight: skip the email
  const count = s => all.filter(r => String(r.get(COL.STATUS) || '').indexOf(s) === 0).length;
  const received = all.filter(r => r.get(COL.RECEIVED)).length;
  const waiting = all.filter(r => r.get(COL.SENT) && !r.get(COL.RECEIVED));
  const html =
    '<p><b>' + received + ' of ' + all.length + '</b> videos received.</p>' +
    '<p>Invited, waiting: ' + waiting.length + ' · In reminders: ' + count('Reminder') +
    ' · Needs a human: ' + count(STATUS.NEEDS_HUMAN) + ' · Not invited yet: ' + all.filter(r => !r.get(COL.SENT)).length + '</p>' +
    (waiting.length ? '<p>Still waiting on:</p><ul>' + waiting.map(r =>
      '<li>' + esc_(r.get(COL.NAME)) + ', ' + esc_(r.get(COL.CAMPAIGN)) + ' (' + esc_(r.get(COL.STATUS)) + ')</li>').join('') + '</ul>' : '') +
    '<p>' + sheetLink_() + '</p>';
  MailApp.sendEmail({ to: adminEmail_(), subject: '🎬 Video Portal weekly: ' + received + '/' + all.length + ' received', htmlBody: html, name: CONFIG.SENDER_NAME });
}

function installDailyTrigger() {
  if (!checkSender_()) return;
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyCheck').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(CONFIG.DAILY_CHECK_HOUR).create();
  stampHeartbeat_();
  SpreadsheetApp.getUi().alert('Daily reminders are on',
    'Every weekday around ' + CONFIG.DAILY_CHECK_HOUR + ':00 ' + tz_() + ': morning-of emails, reminders, escalations.\n\nIt keeps running even when nobody has the sheet open.',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

function turnOffReminders() {
  if (!checkSender_()) return;
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyCheck').forEach(t => ScriptApp.deleteTrigger(t));
  stampHeartbeat_(true);
  toast_('Daily reminders are off. Nothing will send until you turn them back on.');
}

function markSelectedReceived() {
  const rows = selectedRows_();
  rows.forEach(r => { if (!r.get(COL.RECEIVED)) r.set(COL.RECEIVED, new Date()); r.set(COL.STATUS, STATUS.RECEIVED); });
  toast_(rows.length ? 'Marked ' + rows.length + ' as received.' : 'Click the row(s) first.');
}

// ------------------------------------------------------------
// Web app: the recording page talks to doPost (see RECORDER BACKEND below)
// ------------------------------------------------------------
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_('bad json'); }
  if (body && body.action) return recorderApi_(body); // token-checked
  return out_('forbidden');
}

function doGet() { return out_('Team Velocity Video Portal backend is live.'); }

// ------------------------------------------------------------
// Email copy
// ------------------------------------------------------------
function orientLine_(o) {
  o = norm_(o);
  if (o === 'vertical') return 'Record on your phone held upright (vertical). On a computer, stay inside the box on screen.';
  if (o === 'horizontal') return 'Use your laptop, or turn your phone sideways (horizontal).';
  return 'Use your laptop or your phone, whichever is easiest.';
}

function inviteText_(p, link) {
  const cp = campaignFor_(p.campaign) || {};
  const pr = promptFor_(p, cp);
  const qs = pr.questions || [];
  return [
    'Hi ' + p.first + '!',
    '',
    'We\'d love a short video from you for ' + videoLabel_(cp, pr) + '. Please record it by ' + dayPhrase_(p.day) +
      '. ' + effort_(qs) + ', and you can re-record as many times as you like.',
    '',
    '▶ RECORD HERE: ' + link,
    '',
    qs.length ? 'Your questions (one shows on screen at a time while you record):' : 'Your prompt:',
    qs.length ? null : pr.prompt,
  ].concat(qs.length ? qs.map((x, i) => (i + 1) + '. ' + x.q) : pr.points.map(x => '• ' + x)).concat([
    '',
    'Before you start:',
    '• ' + orientLine_(p.orient),
    '• Find a quiet spot with light in front of you, not behind you.',
    '• Keep it under ' + secondsLabel_(cp.seconds || 120) + '. Just talk naturally; we\'ll handle the editing.',
    '• Open the link in Chrome, Edge or Safari and allow your camera + microphone.',
    CONFIG.EXTRA_NOTE ? '• ' + CONFIG.EXTRA_NOTE : null,
    '',
    'Thank you!',
    CONFIG.SENDER_NAME,
  ]).filter(l => l !== null).join('\n');
}

/** "Employee Awards 2026: Junkyard Dog" when a preset is picked, else the campaign name. */
function videoLabel_(cp, pr) { return (cp.name || 'Team Velocity') + (pr && pr.title ? ': ' + pr.title : ''); }
function effort_(qs) { return qs && qs.length ? 'It\'s ' + qs.length + ' questions in one take, about 10 minutes' : 'It takes about 5 minutes'; }

function secondsLabel_(s) { s = Number(s) || 120; return s % 60 === 0 ? (s / 60) + ' minute' + (s === 60 ? '' : 's') : s + ' seconds'; }

function sendEmail_(p, kind, n) {
  const cp = campaignFor_(p.campaign) || { name: 'Team Velocity', prompt: '', points: [], seconds: 120 };
  const link = personalLink_(p);
  const btn = '<p><a href="' + link + '" style="background:#0090b2;color:#fff;padding:13px 24px;' +
    'border-radius:24px;text-decoration:none;font-weight:bold;display:inline-block;letter-spacing:.04em">▶ RECORD MY VIDEO</a></p>';
  const pr = promptFor_(p, cp);
  const qs = pr.questions || [];
  const label = videoLabel_(cp, pr);
  const prompt = qs.length ? '<div style="border-left:4px solid #0090b2;background:#f2f4f8;padding:12px 16px;margin:14px 0;color:#082642">' +
    '<div style="font-size:12px;font-weight:bold;letter-spacing:.08em;color:#156785">YOUR QUESTIONS</div>' +
    (pr.prompt ? '<div style="margin-top:4px">' + esc_(pr.prompt) + '</div>' : '') +
    '<ol style="margin:8px 0 0;padding-left:20px;font-family:Trebuchet MS,Arial,sans-serif;font-size:16px;font-weight:bold">' +
    qs.map(x => '<li style="margin:4px 0">' + esc_(x.q) + (x.hint ? '<div style="font-family:Arial,sans-serif;font-size:12px;font-weight:normal;color:#5b6b75">' + esc_(x.hint) + '</div>' : '') + '</li>').join('') +
    '</ol></div>'
    : pr.prompt ? '<div style="border-left:4px solid #0090b2;background:#f2f4f8;padding:12px 16px;margin:14px 0;color:#082642">' +
    '<div style="font-size:12px;font-weight:bold;letter-spacing:.08em;color:#156785">YOUR PROMPT</div>' +
    '<div style="font-family:Trebuchet MS,Arial,sans-serif;font-size:17px;font-weight:bold;margin-top:4px">' + esc_(pr.prompt) + '</div>' +
    (pr.points.length ? '<ul style="margin:8px 0 0;padding-left:18px">' + pr.points.map(x => '<li>' + esc_(x) + '</li>').join('') + '</ul>' : '') + '</div>' : '';
  const tips = '<p style="color:#555;font-size:13px">' + esc_(orientLine_(p.orient)) + ' · quiet spot, light in front of you · up to ' +
    esc_(secondsLabel_(cp.seconds)) + ' · re-record as much as you like' + (CONFIG.EXTRA_NOTE ? ' · ' + esc_(CONFIG.EXTRA_NOTE) : '') + '</p>';
  const hi = '<p>Hi ' + esc_(p.first) + ',</p>';

  let subject, body;
  if (kind === 'invite') {
    subject = '🎬 Your video for ' + label;
    body = hi + '<p>We\'d love a short video from you for <b>' + esc_(label) + '</b>. Please record it by <b>' + esc_(dayPhrase_(p.day)) +
      '</b>. ' + esc_(effort_(qs)) + ', and you can watch it back and re-record as many times as you like.</p>' + prompt;
  } else if (kind === 'dayof') {
    subject = '🎬 Today\'s the day: your ' + label + ' video';
    body = hi + '<p>Today\'s the day to record your video for <b>' + esc_(label) + '</b>. Grab ' + (qs.length ? '10' : '5') + ' minutes whenever works for you.</p>' + prompt;
  } else if (n === 1) {
    subject = '🎬 Quick nudge: your ' + label + ' video';
    body = hi + '<p>Looks like your date came and went. No worries! Your link still works. Grab ' + (qs.length ? '10' : '5') + ' minutes when you can:</p>' + prompt;
  } else if (n < CONFIG.MAX_REMINDERS) {
    subject = '🎬 Still hoping to get your video';
    body = hi + '<p>Just checking in: we still need your video for <b>' + esc_(label) + '</b>. ' + esc_(effort_(qs)) + '.</p>' + prompt;
  } else {
    subject = '🎬 Last call: your ' + label + ' video';
    body = hi + '<p>This is our last automated reminder. We\'d really love to include you, so please record this week if you can. ' +
      'If something\'s in the way, just reply and let us know.</p>' + prompt;
  }
  MailApp.sendEmail({ to: p.email, subject: subject, htmlBody: body + btn + tips, name: CONFIG.SENDER_NAME });
}

// ------------------------------------------------------------
// Links (private tokens) + cleanup
// ------------------------------------------------------------
function personalLink_(p) {
  return String(CONFIG.RECORDER_URL).replace(/[?#].*$/, '').replace(/\/?$/, '/') + '?t=' + encodeURIComponent(p.token || DEMO_TOKEN);
}

/**
 * Each token remembers who it was made for (OWNER_<token>). If a row is cleared and reused for a new
 * person (different name AND email), the leftover token is replaced, so they never inherit someone
 * else's link, video or new-take request. Fixing just a typo keeps the link.
 */
let ownerCache_ = null;
function tokenIsTheirs_(t, r) {
  const me = { e: norm_(r.get(COL.EMAIL)), n: norm_(r.get(COL.NAME)) };
  const props = PropertiesService.getScriptProperties();
  if (!ownerCache_) ownerCache_ = props.getProperties();
  let owner = null;
  try { owner = JSON.parse(ownerCache_['OWNER_' + t] || 'null'); } catch (e) {}
  if (owner) return !(owner.e !== me.e && owner.n !== me.n);
  if (me.e || me.n) { props.setProperty('OWNER_' + t, JSON.stringify(me)); ownerCache_['OWNER_' + t] = JSON.stringify(me); }
  return true;
}

function ensureToken_(r) {
  let t = String(r.get(COL.TOKEN) || '').trim();
  const me = { e: norm_(r.get(COL.EMAIL)), n: norm_(r.get(COL.NAME)) };
  if (t && !tokenIsTheirs_(t, r)) { try { CacheService.getScriptCache().remove('who_' + t); } catch (e) {} t = ''; }
  if (!t) {
    t = newToken_(me);
    try { r.set(COL.TOKEN, t); } catch (err) { /* column missing until setup runs */ }
  }
  return t;
}

function newToken_(me) {
  const t = Utilities.getUuid().replace(/-/g, '').slice(0, 22);
  PropertiesService.getScriptProperties().setProperty('OWNER_' + t, JSON.stringify(me));
  if (ownerCache_) ownerCache_['OWNER_' + t] = JSON.stringify(me);
  return t;
}

/**
 * Cleans up after rows that were cleared instead of deleted: leftover links and notes in empty rows,
 * a new person sitting on someone else's link, and new-take requests that don't belong to anyone.
 * Runs with the daily check, Set up / restyle, and before invites go out. Returns what it fixed.
 */
function repairLinks_() {
  const fixed = [];
  try {
    const sh = getSheet_();
    const map = headerMap_(sh);
    const HR = headerRow_(sh);
    const tCol = map[norm_(COL.TOKEN)], nCol = map[norm_(COL.NAME)], eCol = map[norm_(COL.EMAIL)], sCol = map[norm_(COL.STATUS)];
    if (tCol === undefined || nCol === undefined) return fixed;
    const last = sh.getLastRow();
    if (last <= HR) return fixed;
    const vals = sh.getRange(HR + 1, 1, last - HR, sh.getLastColumn()).getValues();
    const named = v => String(v[nCol] || '').trim() || (eCol !== undefined && String(v[eCol] || '').trim());
    const live = {};
    if (sCol !== undefined) {
      const notes = sh.getRange(HR + 1, sCol + 1, last - HR, 1).getNotes();
      vals.forEach((v, i) => { if (!named(v) && notes[i][0]) { sh.getRange(HR + 1 + i, sCol + 1).clearNote(); fixed.push('Cleared an old note in empty row ' + (HR + 1 + i)); } });
    }
    vals.forEach((v, i) => {
      const t = String(v[tCol] || '').trim();
      if (!t) return;
      if (!named(v)) {
        sh.getRange(HR + 1 + i, tCol + 1).clearContent();
        const ev = map[norm_(COL.EVENT_ID)];
        if (ev !== undefined) sh.getRange(HR + 1 + i, ev + 1).clearContent();
        fixed.push('Cleared a leftover link in empty row ' + (HR + 1 + i));
      } else live[t] = String(sCol === undefined ? '' : v[sCol] || '');
    });
    rows_(sh).forEach(r => {
      const t = String(r.get(COL.TOKEN) || '').trim();
      if (t && !tokenIsTheirs_(t, r)) {
        delete live[t]; const nt = ensureToken_(r); live[nt] = String(r.get(COL.STATUS) || '');
        if (sCol !== undefined) sh.getRange(r.row, sCol + 1).clearNote();
        fixed.push('Gave ' + r.get(COL.NAME) + ' a new link (row ' + r.row + ' had someone else\'s)');
      }
    });
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    Object.keys(all).forEach(k => {
      const m = k.match(/^REDO_(.+)$/);
      if (!m) return;
      const st = live[m[1]];
      if (st === undefined) { props.deleteProperty(k); fixed.push('Removed a new-take request for a deleted row'); return; }
      if (st.indexOf(STATUS.NEW_TAKE) !== 0 && (st === STATUS.NOT_INVITED || st === STATUS.INVITED || st === STATUS.DAY_OF || st === '' || st === STATUS.RECEIVED)) {
        props.deleteProperty(k);
        fixed.push('Removed a leftover new-take request from a row that never had one');
      }
    });
  } catch (err) { fixed.push('Link check skipped: ' + err.message); }
  return fixed;
}

function personFromRow_(r) {
  const name = String(r.get(COL.NAME) || '').trim();
  return {
    name: name,
    first: name.split(/\s+/)[0] || 'there',
    email: String(r.get(COL.EMAIL) || '').trim(),
    company: String(r.get(COL.COMPANY) || '').trim(),
    campaign: String(r.get(COL.CAMPAIGN) || '').trim(),
    orient: orientOf_(r),
    custom: String(r.get(COL.PROMPT) || '').trim(),
    day: dayOf_(r),
    token: ensureToken_(r),
  };
}

// ------------------------------------------------------------
// Campaigns tab
// ------------------------------------------------------------
function campaignFromRow_(v, map) {
  const get = (h, i) => map ? v[map[norm_(h)]] : v[i];
  const secs = Math.round(Number(get(CAMP.SECONDS, 3)) || 120);
  const o = norm_(get(CAMP.ORIENT, 4));
  const closes = get(CAMP.CLOSES, 5);
  return {
    name: String(get(CAMP.NAME, 0) || '').trim(),
    prompt: String(get(CAMP.PROMPT, 1) || '').trim(),
    points: String(get(CAMP.POINTS, 2) || '').split(/\r?\n/).map(x => x.replace(/^[-•*\s]+/, '').trim()).filter(Boolean),
    questions: parseQuestions_(get(CAMP.QUESTIONS, 6)),
    seconds: Math.max(15, Math.min(600, secs)),
    orientation: o === 'vertical' ? 'Vertical' : o === 'horizontal' ? 'Horizontal' : 'Either',
    closes: closes instanceof Date ? new Date(closes.getFullYear(), closes.getMonth(), closes.getDate()) : null,
  };
}

/** All campaigns on the Campaigns tab, in order. */
function campaigns_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const map = headerMapAt_(sh, 1);
  if (map[norm_(CAMP.NAME)] === undefined) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues()
    .map((v, i) => Object.assign(campaignFromRow_(v, map), { row: i + 2 }))
    .filter(cp => cp.name);
}

function campaignFor_(name) {
  const all = campaigns_();
  return all.find(cp => norm_(cp.name) === norm_(name)) || null;
}

/**
 * The prompt + talking points one person sees: a Prompt Library preset if their Custom Prompt names one,
 * else their own typed Custom Prompt (first line = prompt, extra lines = points), else the campaign's. {first}, {name} and {company} are filled in.
 */
function promptFor_(who, cp) {
  cp = cp || {};
  const clean = x => String(x || '').replace(/^[-•*\s]+/, '').trim();
  const custom = String(who.custom || '').trim();
  const preset = custom && custom.indexOf('\n') === -1 ? presets_().find(x => norm_(x.name) === norm_(custom)) : null;
  const own = preset ? [] : custom.split(/\r?\n/).map(clean).filter(Boolean);
  const prompt = preset ? preset.prompt : own.length ? own[0] : String(cp.prompt || '');
  const points = preset ? preset.points : own.length ? own.slice(1) : (cp.points || []);
  const questions = preset ? preset.questions : own.length ? [] : (cp.questions || []);
  const fill = s => String(s).replace(/\{\s*(first name|first|name|company|dealership)\s*\}/gi, (m, k) => {
    k = k.toLowerCase();
    const co = k === 'company' || k === 'dealership';
    if (who.demo) return co ? '[their company]' : k === 'name' ? '[their name]' : '[first name]';
    return co ? (who.company || 'your dealership') : k === 'name' ? (who.name || '') : (who.first || 'there');
  });
  return { prompt: fill(prompt), points: points.map(fill), title: preset ? preset.name : '',
           questions: questions.map(x => ({ q: fill(x.q), hint: fill(x.hint) })) };
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------
function dayPhrase_(day) {
  const pretty = Utilities.formatDate(day, tz_(), 'EEEE, MMMM d');
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()) - t) / 86400000);
  return diff === 0 ? 'today, ' + pretty : diff === 1 ? 'tomorrow, ' + pretty : pretty;
}

function businessDaysBetween_(a, b) {
  const d = new Date(a); d.setHours(0, 0, 0, 0);
  const end = new Date(b); end.setHours(0, 0, 0, 0);
  let n = 0;
  while (d < end) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

function sameDay_(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

function getSheet_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) throw new Error('No tab named "' + CONFIG.SHEET_NAME + '". Run ⚙️ Setup & troubleshooting → Set up / restyle sheet.');
  return sh;
}

function dayOf_(r) {
  const d = r.get(COL.DATE);
  if (!(d instanceof Date)) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function columnLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; }
function norm_(s) { return String(s || '').trim().toLowerCase(); }

/** The header row: 1 before the status banner exists, 2 after. */
function headerRow_(sh) {
  const top = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  return top.some(v => norm_(v) === norm_(COL.NAME)) ? 1 : 2;
}
function headerMap_(sh) { return headerMapAt_(sh, headerRow_(sh)); }
function headerMapAt_(sh, row) {
  const headers = sh.getRange(row, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  const map = {};
  headers.forEach((h, i) => { if (h !== '' && map[norm_(h)] === undefined) map[norm_(h)] = i; });
  return map;
}

/** Row wrappers for every row with a name: r.get(header), r.set(header, value). */
function rows_(sh) {
  const map = headerMap_(sh);
  const HR = headerRow_(sh);
  const lastRow = sh.getLastRow();
  if (lastRow <= HR) return [];
  const values = sh.getRange(HR + 1, 1, lastRow - HR, sh.getLastColumn()).getValues();
  const nameCol = map[norm_(COL.NAME)];
  if (nameCol === undefined) throw new Error('Missing "' + COL.NAME + '" header. Run Set up / restyle sheet.');
  return values.map((vals, i) => ({
    row: i + HR + 1,
    get: h => { const c = map[norm_(h)]; return c === undefined ? '' : vals[c]; },
    set: (h, v) => {
      const c = map[norm_(h)];
      if (c === undefined) throw new Error('Missing "' + h + '" column. Run Set up / restyle sheet.');
      vals[c] = v;
      sh.getRange(i + HR + 1, c + 1).setValue(v);
    },
  })).filter(r => String(r.get(COL.NAME)).trim() !== '');
}

/** Invites come from the account that first ran setup. Stops anyone else from sending as the wrong address. */
function checkSender_(silent) {
  const props = PropertiesService.getScriptProperties();
  const me = Session.getEffectiveUser().getEmail();
  const sender = props.getProperty('SENDER');
  if (!sender) { props.setProperty('SENDER', me); return true; }
  if (!me || norm_(me) === norm_(sender)) return true;
  const msg = 'You\'re signed in as ' + me + ', but Video Portal emails are sent from ' + sender + '.\n\n' +
    'Open this sheet in a window signed in as ' + sender + ', then try again.';
  if (silent) throw new Error(msg);
  SpreadsheetApp.getUi().alert('Wrong Google account', msg, SpreadsheetApp.getUi().ButtonSet.OK);
  return false;
}

function checkConfig_() {
  if (!/^https?:\/\//.test(CONFIG.RECORDER_URL) || /YOUR-GITHUB-ACCOUNT/.test(CONFIG.RECORDER_URL)) {
    throw new Error('Put the recording page address into CONFIG.RECORDER_URL (top of the script) first.');
  }
}

function adminEmail_() { return CONFIG.ADMIN_EMAIL || Session.getEffectiveUser().getEmail(); }
function tz_() { return Session.getScriptTimeZone(); }
function fmt_(d) { return Utilities.formatDate(d, tz_(), 'EEE M/d'); }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function sheetLink_() { return '<a href="' + SpreadsheetApp.getActive().getUrl() + '">Open the Video Portal tracker</a>'; }
function toast_(m) { SpreadsheetApp.getActive().toast(m, '🎬 Video Portal', 8); }
function out_(s) { return ContentService.createTextOutput(s); }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }


// ============================================================
// RECORDER BACKEND
// The recording page (GitHub Pages) talks to this web app. Every request carries the person's
// private token from their link; nothing is accepted without a valid one.
//   start  → who they are, their campaign + prompt, orientation, and any video already saved
//   direct → fast route: a one-time Drive upload address; the page sends the video straight to Drive
//   saved  → fast route: confirms that upload, replaces the older take, updates the tracker
//   chunk  → backup route: one 3 MB piece, streamed straight into the Drive file (nothing is stitched here)
//   finish → backup route: "did the last piece land?" (if its reply got lost)
//   clip   → a piece of their saved video, so they can watch it back
//   log    → upload problems, for the "Recorder Log" tab
// ============================================================
const DEMO_TOKEN = 'demo';
const PIECE_BYTES = 3 * 1024 * 1024; // must match the page; a multiple of 256 KB, as Drive requires
const MARK = 'tvp:';                  // file description that ties a video to its owner's link

function recorderApi_(body) {
  try {
    const who = whoIs_(String(body.t || ''), body, body.action === 'start');
    if (!who) return json_({ ok: false, error: 'This link isn\'t valid anymore. Use the newest link from your invite email.' });
    switch (body.action) {
      case 'start':  return json_(apiStart_(who));
      case 'direct': return json_(apiDirect_(who, body));
      case 'saved':  return json_(apiSaved_(who, body));
      case 'chunk':  return json_(apiChunk_(who, body));
      case 'finish': return json_(apiFinish_(who, body));
      case 'clip':   return json_(apiClip_(who, body));
      case 'log':    return json_(apiLog_(who, body));
      default:       return json_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/** Token → who they are. Cached for 10 minutes so uploads don't re-read the sheet. */
function whoIs_(token, body, fresh) {
  if (!token || token.length > 64) return null;
  if (token === DEMO_TOKEN) {
    const want = String(body && body.c || '').slice(0, 120); // 👀 Preview links name a campaign
    const first = (want && campaignFor_(want)) || campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
    const o = norm_(body && body.o);
    return { token: token, row: 0, name: 'Demo Person', first: 'there', company: '', campaign: first.name, demo: true,
             custom: String(body && body.p || '').slice(0, 120), // 👀 Prompt Library preview links name a preset
             orient: o === 'vertical' ? 'Vertical' : o === 'horizontal' ? 'Horizontal' : first.orientation };
  }
  const cache = CacheService.getScriptCache();
  const hit = fresh ? null : cache.get('who_' + token); // the page load always re-reads the sheet (orientation edits show up right away)
  if (hit) return JSON.parse(hit);
  let r = rows_(getSheet_()).find(x => String(x.get(COL.TOKEN) || '').trim() === token);
  let archived = false;
  if (!r) { r = archivedRowOf_(token); archived = !!r; } // archived people can still watch their video
  if (!r || !tokenIsTheirs_(token, r)) return null; // a leftover link from a cleared row opens nothing
  const name = String(r.get(COL.NAME) || '').trim();
  const who = { token: token, archived: archived, name: name, first: name.split(/\s+/)[0] || 'there', company: String(r.get(COL.COMPANY) || '').trim(),
                campaign: String(r.get(COL.CAMPAIGN) || '').trim(), orient: orientOf_(r),
                custom: String(r.get(COL.PROMPT) || '').trim(), demo: false };
  cache.put('who_' + token, JSON.stringify(who), 600);
  return who;
}

function rootFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DRIVE_ROOT_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) {} }
  const it = DriveApp.getRootFolder().getFoldersByName(CONFIG.DRIVE_FOLDER_NAME);
  const f = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(CONFIG.DRIVE_FOLDER_NAME);
  props.setProperty('DRIVE_ROOT_ID', f.getId());
  return f;
}

function childFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** "Team Velocity Videos/<Campaign>" (made under a lock, so two first uploads can't make two folders). */
function campaignFolder_(who) {
  const root = rootFolder_();
  if (who.demo) return childFolder_(root, '_Demo Recordings');
  const name = safeName_(who.campaign || 'Videos');
  const props = PropertiesService.getScriptProperties();
  const key = 'CFOLDER_' + norm_(name);
  const id = props.getProperty(key);
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) {} }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const f = childFolder_(root, name);
    props.setProperty(key, f.getId());
    try { linkCampaignFolder_(who.campaign, f); } catch (e) { /* cosmetic */ }
    return f;
  } finally { lock.releaseLock(); }
}

/** Puts a 📁 link to the campaign's folder on the Campaigns tab. */
function linkCampaignFolder_(name, folder) {
  const cp = campaignFor_(name);
  if (!cp) return;
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const c = headerMapAt_(sh, 1)[norm_(CAMP.FOLDER)];
  if (c === undefined) return;
  sh.getRange(cp.row, c + 1).setFormula('=HYPERLINK("' + folder.getUrl() + '","📁 Open")');
}

function safeName_(s) { return String(s || 'Unknown').replace(/[\\/:*?"<>|#%]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Unknown'; }

/** This person's saved videos in their campaign folder, newest first. */
function takesOf_(folder, who) {
  const out = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed() || f.getDescription() !== MARK + who.token) continue;
    out.push(f);
  }
  return out.sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime());
}

function apiStart_(who) {
  const cp = campaignFor_(who.campaign) || campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
  const folder = campaignFolder_(who);
  const take = who.demo ? null : takesOf_(folder, who)[0];
  if (who.archived && !take) return { ok: false, error: 'This video request has closed. Questions? Reply to your invite email.' };
  const lock = lockState_(who, true);
  const redo = redoOf_(who);
  const pr = promptFor_(who, cp);
  return { ok: true, name: who.name, first: who.first, demo: !!who.demo,
           campaign: { name: cp.name, prompt: pr.prompt, points: pr.points, questions: pr.questions, title: pr.title, seconds: cp.seconds },
           orientation: norm_(who.orient || cp.orientation || 'either'),
           take: take ? { size: take.getSize(), mime: take.getMimeType(), at: take.getDateCreated().getTime() } : null,
           received: lock.received, locked: lock.locked, closesLabel: lock.label, redo: redo, direct: true };
}

/** Saved videos stay re-recordable until the campaign's Closes date (unless you ask them for a new take). */
function lockState_(who, fresh) {
  if (who.demo) return { received: false, locked: false, label: '' };
  if (who.archived) return { received: true, locked: true, label: '' }; // archived = watch only
  const cache = CacheService.getScriptCache();
  const key = 'lock_' + who.token;
  if (!fresh) { const hit = cache.get(key); if (hit) return JSON.parse(hit); }
  const r = rowOf_(getSheet_(), who);
  const cp = campaignFor_(who.campaign);
  const received = !!(r && r.get(COL.RECEIVED));
  const end = cp && cp.closes ? new Date(cp.closes.getFullYear(), cp.closes.getMonth(), cp.closes.getDate() + 1) : null;
  const out = { received: received, locked: !!(received && end && new Date() >= end),
                label: end ? Utilities.formatDate(cp.closes, tz_(), 'MMMM d') : '' };
  cache.put(key, JSON.stringify(out), 300);
  return out;
}

function redoOf_(who) {
  if (who.demo || who.archived) return null;
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('REDO_' + who.token) || 'null'); } catch (e) { return null; }
}

function assertCanRecord_(who) {
  if (who.archived) throw new Error('This video request has closed. Questions? Reply to your invite email.');
  const lock = lockState_(who, false);
  if (!lock.locked || redoOf_(who)) return;
  throw new Error('This video is locked in now. Need a change? Reply to your invite email.');
}

/** File name + type for this person's take: "Pat Lee - Sunrise Toyota (vertical).mp4" */
function takeInfo_(who, b) {
  const ext = /^(mp4|webm|mov)$/.test(b.ext) ? b.ext : 'webm';
  const mime = /^video\/(mp4|webm|quicktime)/.test(b.mime || '') ? String(b.mime).split(';')[0] : 'video/' + ext;
  return { ext: ext, mime: mime };
}

/** Drive file name: "Junkyard Dog - Pat Lee.mp4" (preset first, so Drive groups them), "Pat Lee - Sunrise Toyota (vertical).mp4" */
function takeName_(who, b) {
  const v = takeInfo_(who, b);
  let title = '';
  try { title = promptFor_(who, campaignFor_(who.campaign) || {}).title; } catch (e) {}
  const base = safeName_((title ? title + ' - ' : '') + who.name + (who.company ? ' - ' + who.company : ''));
  return base + (b.shape === 'vertical' ? ' (vertical)' : '') + '.' + v.ext;
}

/** Opens a Drive resumable upload for this take. origin: the page's site (fast route) or none (backup route). */
function newUploadSession_(who, b, size, origin) {
  const v = takeInfo_(who, b);
  const folder = campaignFolder_(who);
  const headers = {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
    'X-Upload-Content-Type': v.mime,
    'X-Upload-Content-Length': String(size),
  };
  if (origin) headers.Origin = origin; // lets the recording page (and only that site) send the bytes
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size', {
    method: 'post', contentType: 'application/json; charset=UTF-8', headers: headers, muteHttpExceptions: true,
    payload: JSON.stringify({ name: takeName_(who, b), mimeType: v.mime, parents: [folder.getId()], description: MARK + who.token }),
  });
  const h = res.getAllHeaders();
  const url = h.Location || h.location;
  if (res.getResponseCode() !== 200 || !url) throw new Error('Drive upload unavailable (' + res.getResponseCode() + ')');
  return url;
}

function apiDirect_(who, b) {
  assertCanRecord_(who);
  const size = Number(b.size);
  if (!(size > 0) || size > 2 * 1024 * 1024 * 1024) throw new Error('Bad size');
  const origin = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(b.origin || '') ? b.origin
               : (String(CONFIG.RECORDER_URL).match(/^https?:\/\/[^/]+/) || [''])[0];
  return { ok: true, uploadUrl: newUploadSession_(who, b, size, origin) };
}

/** Run once from the editor after pasting: approves the Drive permission and checks uploads work. */
function checkFastUpload() {
  const url = newUploadSession_({ token: DEMO_TOKEN, demo: true, name: 'Upload Check', company: '' }, { ext: 'mp4', mime: 'video/mp4' }, 1000, '');
  Logger.log(url ? '✅ Uploads are ready.' : '❌ No upload address came back.');
}

function apiSaved_(who, b) {
  const fileId = String(b.fileId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!fileId) throw new Error('Bad file');
  return finishTake_(who, fileId, b.marks);
}

/** Backup route: one piece, streamed into the Drive upload for this take. */
function apiChunk_(who, b) {
  const uploadId = String(b.uploadId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  const index = Number(b.index), total = Number(b.total), size = Number(b.size);
  if (!uploadId || !(index >= 0) || !(total > 0) || index >= total || total > 800 || !(size > 0)) throw new Error('Bad piece');
  const data = String(b.data || '');
  if (!data || /[^A-Za-z0-9+/=]/.test(data.slice(0, 200))) throw new Error('Bad piece data');
  const bytes = Utilities.base64Decode(data);
  const start = index * PIECE_BYTES, end = start + bytes.length - 1;
  if (end > size - 1 || (index < total - 1 && bytes.length !== PIECE_BYTES)) throw new Error('Bad piece size');

  const cache = CacheService.getScriptCache();
  const key = 'up_' + who.token + '_' + uploadId;
  let url = cache.get(key);
  if (!url) {
    if (index !== 0) return { ok: false, missing: 0 }; // session expired: start this upload over
    assertCanRecord_(who);
    url = newUploadSession_(who, b, size, '');
    cache.put(key, url, 21600);
  } else {
    // A retry, or a piece after a lost reply: check where Drive is before sending
    const st = uploadStatus_(url, size);
    if (st.gone) { cache.remove(key); return { ok: false, missing: 0 }; }
    if (st.fileId) return finishTake_(who, st.fileId, b.marks);
    if (st.next > start) return { ok: true, index: index };
    if (st.next < start) return { ok: false, missing: Math.floor(st.next / PIECE_BYTES) };
  }
  const v = takeInfo_(who, b);
  const res = UrlFetchApp.fetch(url, { method: 'put', contentType: v.mime, payload: bytes, muteHttpExceptions: true,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size } });
  const code = res.getResponseCode();
  if (code === 200 || code === 201) return finishTake_(who, JSON.parse(res.getContentText()).id, b.marks);
  if (code === 308) return { ok: true, index: index };
  if (code === 404 || code === 410) { cache.remove(key); return { ok: false, missing: 0 }; }
  throw new Error('Drive responded ' + code);
}

/** Backup route: every piece was sent, but the last reply may have been lost. Where do things stand? */
function apiFinish_(who, b) {
  const uploadId = String(b.uploadId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  const size = Number(b.size);
  const url = CacheService.getScriptCache().get('up_' + who.token + '_' + uploadId);
  if (!url || !(size > 0)) return { ok: false, missing: 0 };
  const st = uploadStatus_(url, size);
  if (st.fileId) return finishTake_(who, st.fileId, b.marks);
  if (st.gone) return { ok: false, missing: 0 };
  return { ok: false, missing: Math.floor(st.next / PIECE_BYTES) };
}

/** Asks Drive how much of a resumable upload it has. → {next} | {fileId} | {gone} */
function uploadStatus_(url, size) {
  const res = UrlFetchApp.fetch(url, { method: 'put', payload: '', muteHttpExceptions: true, headers: { 'Content-Range': 'bytes */' + size } });
  const code = res.getResponseCode();
  if (code === 200 || code === 201) return { fileId: JSON.parse(res.getContentText()).id };
  if (code === 308) {
    const h = res.getAllHeaders();
    const m = String(h.Range || h.range || '').match(/bytes=0-(\d+)/);
    return { next: m ? Number(m[1]) + 1 : 0 };
  }
  return { gone: true };
}

/** A take finished uploading: check it's theirs, retire the older take, update the tracker. */
function finishTake_(who, fileId, marks) {
  const folder = campaignFolder_(who);
  const file = DriveApp.getFileById(fileId);
  let inFolder = false;
  const ps = file.getParents();
  while (ps.hasNext()) { if (ps.next().getId() === folder.getId()) inFolder = true; }
  if (!inFolder || file.getDescription() !== MARK + who.token) throw new Error('Upload not found');
  let replaced = 0;
  if (!who.demo) takesOf_(folder, who).forEach(f => { if (f.getId() !== fileId) { f.setTrashed(true); replaced++; } });
  afterTake_(who, file, replaced, cleanMarks_(marks));
  return { ok: true, done: true, fileId: fileId, bytes: file.getSize() };
}

/** First video → Received ✅. A new take later → note on the row + an email to you. */
function afterTake_(who, file, replaced, marks) {
  if (who.demo) return;
  const times = questionTimes_(who, marks || []);
  let wasReceived = false;
  withSheetLock_(sh => {
    const r = rowOf_(sh, who);
    if (!r) return;
    wasReceived = !!r.get(COL.RECEIVED);
    r.set(COL.VIDEO, '=HYPERLINK("' + file.getUrl() + '","▶ Watch")');
    if (!wasReceived) r.set(COL.RECEIVED, new Date());
    r.set(COL.STATUS, STATUS.RECEIVED);
    const tc = headerMap_(sh)[norm_(COL.TIMES)];
    if (tc !== undefined) sh.getRange(r.row, tc + 1).setValue(times.line).setNote(times.note);
    if (wasReceived || replaced) {
      const cell = sh.getRange(r.row, headerMap_(sh)[norm_(COL.STATUS)] + 1);
      const stamp = Utilities.formatDate(new Date(), tz_(), 'M/d h:mm a');
      cell.setNote(((cell.getNote() || '') + '\n' + stamp + ': recorded a new take').trim());
    }
  });
  PropertiesService.getScriptProperties().deleteProperty('REDO_' + who.token);
  CacheService.getScriptCache().remove('lock_' + who.token);
  if (wasReceived) {
    try {
      MailApp.sendEmail({ to: adminEmail_(), name: CONFIG.SENDER_NAME, subject: '🎬 ' + who.name + ' recorded a new take',
        htmlBody: '<p><b>' + esc_(who.name) + '</b> recorded a new take for <b>' + esc_(who.campaign) + '</b>.</p>' +
          '<p><a href="' + file.getUrl() + '">▶ Watch it in Drive</a>. If their video is already cut, swap it in (the old take is in Drive\'s trash for 30 days).</p>' +
          (times.note ? '<p><b>Question times</b><br>' + esc_(times.note).replace(/\n/g, '<br>') + '</p>' : '') + '<p>' + sheetLink_() + '</p>' });
    } catch (err) { /* the note on the row is enough */ }
  }
}

/** [{q, t}] from the page: question number + seconds into the video when it came up. */
function cleanMarks_(m) {
  if (!Array.isArray(m)) return [];
  return m.slice(0, 60).map(x => ({ q: Math.round(Number(x && x.q)), t: Number(x && x.t) }))
    .filter(x => x.q >= 1 && x.q <= 50 && x.t >= 0 && x.t < 7200).sort((a, b) => a.t - b.t);
}

/** "Q1 0:01 · Q2 1:24 · …" for the cell, plus a note with each question's text. */
function questionTimes_(who, marks) {
  if (!marks.length) return { line: '', note: '' };
  let qs = [];
  try { qs = promptFor_(who, campaignFor_(who.campaign) || {}).questions; } catch (e) {}
  const t = s => Math.floor(s / 60) + ':' + ('0' + Math.floor(s % 60)).slice(-2);
  return {
    line: marks.map(m => 'Q' + m.q + ' ' + t(m.t)).join('  ·  '),
    note: marks.map(m => t(m.t) + '  Q' + m.q + (qs[m.q - 1] ? '  ' + qs[m.q - 1].q : '')).join('\n'),
  };
}

/** Upload problems reported by the recording page → "Recorder Log" tab (newest at the bottom). */
function apiLog_(who, b) {
  try {
    const ss = SpreadsheetApp.getActive();
    let log = ss.getSheetByName('Recorder Log');
    if (!log) {
      log = ss.insertSheet('Recorder Log', ss.getNumSheets());
      log.appendRow(['When', 'Person', 'Campaign', 'Route', 'What happened', 'Device', 'Browser', 'Size (MB)', 'Attempt', 'Online', 'Screen off']);
      log.getRange(1, 1, 1, 11).setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold');
      log.setFrozenRows(1);
      log.setTabColor('#8A97A0');
      try { ss.setActiveSheet(getSheet_()); } catch (e) {}
    }
    const clean = v => String(v == null ? '' : v).slice(0, 300);
    log.appendRow([new Date(), who.name, clean(who.campaign), b.where === 'ok' ? 'Saved ✅ (' + clean(b.route) + ')' : b.where === 'direct' ? 'Fast (straight to Drive)' : b.where === 'pieces' ? 'Backup (pieces)' : clean(b.where), clean(b.msg),
      clean(b.device), clean(b.browser), b.size ? Math.round(Number(b.size) / 1048576 * 10) / 10 : '', Number(b.attempt) || '', b.online ? 'yes' : 'no', b.hidden ? 'yes' : 'no']);
  } catch (err) { /* logging must never break uploads */ }
  return { ok: true };
}

/** Watch-back: one piece (base64) of their saved video. */
function apiClip_(who, b) {
  const offset = Math.max(0, Math.floor(Number(b.offset) || 0));
  const take = takesOf_(campaignFolder_(who), who)[0];
  if (!take) throw new Error('Your video isn\'t saved yet.');
  const size = take.getSize();
  const end = Math.min(size, offset + CLIP_BYTES) - 1;
  let bytes;
  try {
    const res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + take.getId() + '?alt=media', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + offset + '-' + end }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 206 && res.getResponseCode() !== 200) throw new Error('range ' + res.getResponseCode());
    bytes = res.getContent();
    if (res.getResponseCode() === 200) bytes = bytes.slice(offset, end + 1);
  } catch (err) {
    bytes = take.getBlob().getBytes().slice(offset, end + 1);
  }
  return { ok: true, data: Utilities.base64Encode(bytes), offset: offset, size: size, mime: take.getMimeType(), done: end + 1 >= size };
}
const CLIP_BYTES = 8 * 1024 * 1024; // bigger pieces so 10-minute videos load quickly

/** Their row, found by link token (row numbers shift when rows above are deleted). */
function rowOf_(sh, who) {
  const t = String(who && who.token || '');
  if (!t) return null;
  return rows_(sh).find(x => String(x.get(COL.TOKEN) || '').trim() === t) || null;
}

function withSheetLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { fn(getSheet_()); } finally { lock.releaseLock(); }
}

/** Old uploads are handled by Drive (unfinished resumable uploads expire on their own). Kept for the daily check. */
function cleanupUploads_() {}

// ------------------------------------------------------------
// Ask for a new take (works even after their video locks)
// ------------------------------------------------------------
function showRequestRedo() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const rows = selectedRows_();
  if (rows.length !== 1) { ui.alert('Click one person\'s row first.'); return; }
  const r = rows[0];
  if (!r.get(COL.SENT)) { ui.alert(r.get(COL.NAME) + ' hasn\'t been invited yet, so there\'s nothing to redo.'); return; }
  const a = ui.prompt('🔁 Ask ' + r.get(COL.NAME) + ' for a new take',
    'They get an email with their link, and their page asks for one more take (even if their video is locked).\n\n' +
    'Optional note to them (e.g. "The audio cut out at the end. Could you record it once more?"):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const res = requestRedo(personFromRow_(r).token, a.getResponseText());
  if (!res.ok) ui.alert(res.message);
}

function requestRedo(token, note) {
  checkSender_(true);
  const sh = getSheet_();
  const r = rowOf_(sh, { token: token });
  if (!r) return { ok: false, message: 'Couldn\'t find that person anymore.' };
  const p = personFromRow_(r);
  const cp = campaignFor_(p.campaign) || { name: 'Team Velocity' };
  PropertiesService.getScriptProperties().setProperty('REDO_' + p.token, JSON.stringify({ note: String(note || '').trim().slice(0, 1000), at: Date.now() }));
  r.set(COL.STATUS, STATUS.NEW_TAKE);
  CacheService.getScriptCache().remove('lock_' + p.token);
  const link = personalLink_(p);
  MailApp.sendEmail({ to: p.email, name: CONFIG.SENDER_NAME, subject: '🎬 One more take? Your ' + cp.name + ' video',
    htmlBody: '<p>Hi ' + esc_(p.first) + ',</p><p>Thanks for your video! Could you record one more take? It only takes a few minutes.</p>' +
      (String(note || '').trim() ? '<p style="border-left:4px solid #0090b2;padding:8px 14px;background:#f2f4f8">' + esc_(String(note).trim()) + '</p>' : '') +
      '<p><a href="' + link + '" style="background:#0090b2;color:#fff;padding:13px 24px;border-radius:24px;text-decoration:none;font-weight:bold;display:inline-block">▶ RECORD A NEW TAKE</a></p>' });
  try { toast_('New-take request sent to ' + p.name + '.'); } catch (e) {}
  return { ok: true };
}

/** Menu: shows (and lets you copy) the selected row's personal recording link. */
function showSelectedLink() {
  const rows = selectedRows_();
  if (!rows.length) { SpreadsheetApp.getUi().alert('Click a person\'s row first.'); return; }
  const lines = rows.map(r => r.get(COL.NAME) + ' (' + orientOf_(r) + '):\n' + personalLink_(personFromRow_(r)));
  SpreadsheetApp.getUi().alert('Recording link', lines.join('\n\n') +
    '\n\nTry it yourself any time with the demo links (videos go to a _Demo Recordings folder):\n' +
    personalLink_({ token: DEMO_TOKEN }) + '\n' + personalLink_({ token: DEMO_TOKEN }) + '&o=vertical', SpreadsheetApp.getUi().ButtonSet.OK);
}


// ------------------------------------------------------------
// 🗄️ Archive: moves finished people to an "Archive" tab so People stays short.
// Archived rows keep everything (video link, dates, notes). Their link still opens so they can watch
// their video, but they can't record a new take and they get no more reminders. Restore brings them back.
// ------------------------------------------------------------
const ARCHIVE_SHEET = 'Archive';

function archiveSelected() {
  if (!checkSender_()) return;
  const sh = SpreadsheetApp.getActive().getActiveSheet();
  if (sh.getName() !== CONFIG.SHEET_NAME) { SpreadsheetApp.getUi().alert('Select the row(s) on the People tab first.'); return; }
  archiveRows_(selectedRows_(), 'the selected row(s)');
}

function archiveReceived() {
  if (!checkSender_()) return;
  archiveRows_(rows_(getSheet_()).filter(r => r.get(COL.RECEIVED)), 'everyone whose video is in');
}

function archiveCampaign() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const names = campaigns_().map(cp => cp.name);
  const a = ui.prompt('🗄️ Archive a whole campaign', 'Type the campaign name exactly as it is on the Campaigns tab:\n\n' +
    names.map(n => '• ' + n).join('\n') + '\n\nEveryone in it moves to the Archive tab, including anyone who never recorded (their link closes).', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const want = norm_(a.getResponseText());
  if (!want) return;
  archiveRows_(rows_(getSheet_()).filter(r => norm_(r.get(COL.CAMPAIGN)) === want), 'everyone in "' + a.getResponseText().trim() + '"');
}

function archiveRows_(rows, what) {
  const ui = SpreadsheetApp.getUi();
  if (!rows.length) { ui.alert('Nothing to archive', 'No rows matched ' + what + '.', ui.ButtonSet.OK); return; }
  const waiting = rows.filter(r => !r.get(COL.RECEIVED)).length;
  const list = rows.slice(0, 12).map(r => '• ' + r.get(COL.NAME) + (r.get(COL.RECEIVED) ? '' : '  (no video yet: their link will close)')).join('\n');
  const ok = ui.alert('Archive ' + rows.length + ' row(s)?', list + (rows.length > 12 ? '\n…and ' + (rows.length - 12) + ' more' : '') +
    '\n\nThey move to the Archive tab with everything intact. Videos stay in Drive. No more reminders.' +
    (waiting ? '' : ' Their links still open to watch their video.'), ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const n = moveRows_(getSheet_(), archiveSheet_(), rows);
    styleArchive_();
    clearWhoCache_(rows);
    toast_('Archived ' + n + ' row(s). Find them on the Archive tab.');
  } finally { lock.releaseLock(); }
}

function restoreSelected() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActive();
  const arc = ss.getSheetByName(ARCHIVE_SHEET);
  const sh = ss.getActiveSheet();
  if (!arc || sh.getName() !== ARCHIVE_SHEET) { ui.alert('Go to the Archive tab and select the row(s) to bring back first.'); return; }
  const sel = sh.getActiveRange();
  const rows = rows_(arc).filter(r => r.row >= sel.getRow() && r.row < sel.getRow() + sel.getNumRows());
  if (!rows.length) { ui.alert('Select the row(s) to bring back first.'); return; }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const people = getSheet_();
    const n = moveRows_(arc, people, rows);
    clearWhoCache_(rows);
    const styledTo = Number(PropertiesService.getScriptProperties().getProperty('STYLED_TO')) || 0;
    const last = rows_(people).slice(-1)[0];
    if (last && last.row > styledTo - 5) styleSheet_();
    ss.setActiveSheet(people);
    toast_('Restored ' + n + ' row(s) to the People tab.');
  } finally { lock.releaseLock(); }
}

/** The Archive tab (made the first time, with the same columns as People). */
function archiveSheet_() {
  const ss = SpreadsheetApp.getActive();
  let arc = ss.getSheetByName(ARCHIVE_SHEET);
  if (arc) return arc;
  arc = ss.insertSheet(ARCHIVE_SHEET, ss.getNumSheets());
  const headers = LAYOUT.map(c => c[0]).filter(h => h !== COL.SEND);
  arc.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleArchive_();
  try { ss.setActiveSheet(getSheet_()); } catch (e) {}
  return arc;
}

/**
 * Styles the Archive tab like the People tab (minus the Send? column, which archived people don't need).
 * Safe to re-run: Set up / restyle and every archive call it. Removes an old empty Send? column.
 */
function styleArchive_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ARCHIVE_SHEET);
  if (!sh) return;
  let map = headerMapAt_(sh, 1);
  if (map[norm_(COL.SEND)] !== undefined) { sh.deleteColumn(map[norm_(COL.SEND)] + 1); map = headerMapAt_(sh, 1); }
  const layout = LAYOUT.filter(([h]) => h !== COL.SEND);
  layout.forEach(([h]) => { if (map[norm_(h)] === undefined) { sh.getRange(1, sh.getLastColumn() + 1).setValue(h); map = headerMapAt_(sh, 1); } });
  layout.forEach(([h], i) => { const cur = headerMapAt_(sh, 1)[norm_(h)] + 1; if (cur !== i + 1) sh.moveColumns(sh.getRange(1, cur), i + 1); });
  map = headerMapAt_(sh, 1);
  const c = h => map[norm_(h)] + 1;
  const width = layout.length;
  const lastRow = Math.max(sh.getLastRow() + SPARE_ROWS, 50);
  if (sh.getMaxRows() < lastRow) sh.insertRowsAfter(sh.getMaxRows(), lastRow - sh.getMaxRows());
  const n = lastRow - 1;
  const body = sh.getRange(2, 1, n, width);

  sh.setHiddenGridlines(true);
  sh.setTabColor('#8A97A0');
  sh.getRange(1, 1, lastRow, width).setFontFamily(THEME.FONT).setVerticalAlignment('middle');
  body.setFontColor(THEME.NAVY).setFontSize(10).clearDataValidations()
      .setBorder(null, null, true, null, null, true, THEME.LINE, SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeights(2, n, 30);
  const groupColor = { people: [THEME.TEAL_DARK, '#FFFFFF'], schedule: [THEME.TEAL, '#FFFFFF'], track: [THEME.NAVY, '#FFFFFF'] };
  sh.setRowHeight(1, 42);
  layout.forEach(([h, group, w]) => {
    const [bg, fg] = groupColor[group];
    sh.getRange(1, c(h)).setBackground(bg).setFontColor(fg).setFontWeight('bold').setFontSize(10).setWrap(true).setHorizontalAlignment('left');
    sh.setColumnWidth(c(h), w);
  });
  sh.setFrozenRows(1);
  sh.setFrozenColumns(c(COL.NAME));
  sh.getBandings().forEach(b => b.remove());
  body.applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false).setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);
  const col = h => sh.getRange(2, c(h), n, 1);
  col(COL.NAME).setFontWeight('bold');
  col(COL.STATUS).setFontWeight('bold');
  col(COL.PROMPT).setWrap(false);
  col(COL.DATE).setNumberFormat('ddd m/d/yyyy').setHorizontalAlignment('center');
  [COL.SENT, COL.RECEIVED, COL.LAST].forEach(h => col(h).setNumberFormat('m/d/yyyy').setHorizontalAlignment('center'));
  [COL.REMINDERS, COL.ORIENT, COL.VIDEO].forEach(h => col(h).setHorizontalAlignment('center'));
  [COL.EVENT_ID, COL.TOKEN].forEach(h => sh.hideColumns(c(h)));
  const S = '$' + columnLetter_(c(COL.STATUS)) + '2';
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEFT(' + S + ',8)="Received"')
      .setBackground(THEME.RECEIVED[1]).setFontColor(THEME.RECEIVED[2]).setRanges([col(COL.STATUS)]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(' + S + '<>"",LEFT(' + S + ',8)<>"Received")')
      .setBackground('#ECEFF3').setFontColor('#5B6B75').setRanges([col(COL.STATUS)]).build(),
  ]);
  sh.getRange(1, c(COL.NAME)).setNote('🗄️ Archived people. Everything is kept: ▶ Watch links, dates, notes.\n' +
    'Their link still opens so they can watch their video, but no new takes and no reminders.\n\n' +
    'To bring someone back: select their row here, then 🎬 Video Portal → 🗄️ Archive → Restore selected row(s).');
}

/** Copies rows (values, ▶ Watch links, notes) to another tab by column name, then deletes them here. */
function moveRows_(from, to, rows) {
  const fromMap = headerMap_(from);
  const toHR = headerRow_(to);
  const toHeaders = to.getRange(toHR, 1, 1, to.getLastColumn()).getValues()[0];
  // Missing columns on the target (e.g. a column added later) get added at the end.
  Object.keys(fromMap).forEach(h => {
    if (h === norm_(COL.SEND) && to.getName() === ARCHIVE_SHEET) return; // archived people don't need Send?
    if (!toHeaders.some(x => norm_(x) === h)) { const name = from.getRange(headerRow_(from), fromMap[h] + 1).getValue(); to.getRange(toHR, toHeaders.length + 1).setValue(name); toHeaders.push(name); }
  });
  const width = from.getLastColumn();
  const statusCol = fromMap[norm_(COL.STATUS)];
  const existing = rows_(to);
  let next = (existing.length ? existing[existing.length - 1].row : toHR) + 1;
  const done = [];
  rows.forEach(r => {
    const vals = from.getRange(r.row, 1, 1, width).getValues()[0];
    const forms = from.getRange(r.row, 1, 1, width).getFormulas()[0];
    const note = statusCol === undefined ? '' : from.getRange(r.row, statusCol + 1).getNote();
    const out = toHeaders.map(h => {
      const c = fromMap[norm_(h)];
      if (c === undefined) return '';
      return forms[c] ? forms[c] : vals[c];
    });
    const sendAt = toHeaders.findIndex(h => norm_(h) === norm_(COL.SEND));
    if (sendAt >= 0) out[sendAt] = to.getName() === CONFIG.SHEET_NAME ? false : '';
    if (next > to.getMaxRows()) to.insertRowsAfter(to.getMaxRows(), SPARE_ROWS);
    to.getRange(next, 1, 1, out.length).setValues([out]);
    const toStatus = toHeaders.findIndex(h => norm_(h) === norm_(COL.STATUS));
    if (toStatus >= 0) to.getRange(next, toStatus + 1).setNote(note || '');
    next++;
    done.push(r.row);
  });
  done.sort((a, b) => b - a).forEach(row => from.deleteRow(row));
  return done.length;
}

/** An archived person's row, found by link token. */
function archivedRowOf_(token) {
  const arc = SpreadsheetApp.getActive().getSheetByName(ARCHIVE_SHEET);
  if (!arc || arc.getLastRow() < 2) return null;
  return rows_(arc).find(x => String(x.get(COL.TOKEN) || '').trim() === token) || null;
}

function clearWhoCache_(rows) {
  const c = CacheService.getScriptCache();
  rows.forEach(r => { const t = String(r.get(COL.TOKEN) || ''); if (t) { c.remove('who_' + t); c.remove('lock_' + t); } });
}
