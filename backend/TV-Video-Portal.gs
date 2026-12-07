/**
 * TEAM VELOCITY VIDEO PORTAL: tracker + recording backend
 * ------------------------------------------------------------
 * Paste this into the Google Sheet's Apps Script (signed in as jake@teamvelocitymarketing.com).
 * Save, reload the sheet, then 🎬 Video Portal → ⚙️ Setup & troubleshooting → Set up / restyle sheet.
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone) and put that URL into the
 * recording page's src/config.js. After later changes: Deploy → Manage deployments → ✏️ → New version.
 *
 * How the sheet is organized:
 *   • Campaigns: the control panel. One row per video project with its prompt, questions, format,
 *     time limit, orientation and closing date, plus links to its tab and Drive folder.
 *   • One tab per campaign (e.g. "Employee Awards 2026", "Dealer Testimonial"): the people recording
 *     for it. Each person gets a private recording link, a calendar invite, a morning-of email, nudges.
 *   • Prompt Library: reusable prompts / question sets (e.g. the three awards), picked per person.
 *   • Archive: people you've finished with. A whole campaign can be archived too (its tab is hidden).
 *
 * Formats:
 *   • One video: one take. If questions are listed, they show one at a time with a "Next question" button.
 *   • Question by question: one clip per question; people can redo any answer. Each person gets a folder.
 */

// ============ CONFIG: edit these ============
const CONFIG = {
  CAMPAIGN_SHEET: 'Campaigns',
  LIBRARY_SHEET: 'Prompt Library',
  ARCHIVE_SHEET: 'Archive',
  OLD_PEOPLE_SHEET: 'People', // the single people tab from the first version; Set up moves its rows into campaign tabs

  // The recording page on GitHub Pages.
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
  CAMPAIGN: 'Campaign', // only on the Archive tab (each campaign tab IS its campaign)
  ORIENT: 'Orientation',
  PROMPT: 'Prompt',     // a Prompt Library preset (e.g. an award) or a typed prompt. Can be renamed "Award".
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
// Other names a header may have; they mean the same column.
const COL_ALIASES = { 'award': 'prompt', 'custom prompt': 'prompt' };

const CAMP = {
  NAME: 'Campaign',
  PROMPT: 'Prompt',
  POINTS: 'Talking Points',
  QUESTIONS: 'Questions',
  FORMAT: 'Format',
  SECONDS: 'Time Limit (sec)',
  ORIENT: 'Default Orientation',
  CLOSES: 'Closes',
  TAB: 'Tab',
  FOLDER: 'Drive Folder',
  PROGRESS: 'Progress',
  PREVIEW: 'Preview',
  GID: 'Tab ID',
};

const ORIENTATIONS = ['Horizontal', 'Vertical', 'Either'];
const FORMATS = ['One video', 'Question by question'];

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
  GRAY: '#8A97A0',
  // [row tint, status-cell fill, status-cell text]
  RECEIVED: ['#E3F6EA', '#BFE8CF', '#1E6B3A'],
  WAITING:  ['#FFF6DD', '#FFE59A', '#7A5A00'],
  HUMAN:    ['#FDE7E6', '#F7BDB8', '#8A1C14'],
  INVITED:  [null,      '#D6EEF6', '#0B5F7A'],
  NOT_YET:  [null,      null,      '#8A97A0'],
};

// Campaign tab columns: display order + header group + width
const TAB_LAYOUT = [
  [COL.SEND,      'action', 64],
  [COL.NAME,      'people', 170],
  [COL.EMAIL,     'people', 250],
  [COL.COMPANY,   'people', 160],
  [COL.ORIENT,    'schedule', 115],
  [COL.PROMPT,    'schedule', 220],
  [COL.DATE,      'schedule', 140],
  [COL.STATUS,    'track', 170],
  [COL.SENT,      'track', 100],
  [COL.RECEIVED,  'track', 120],
  [COL.REMINDERS, 'track', 105],
  [COL.LAST,      'track', 115],
  [COL.VIDEO,     'track', 150],
  [COL.TIMES,     'track', 300],
  [COL.EVENT_ID,  'track', 100],
  [COL.TOKEN,     'track', 100],
];
// Archive tab columns: same, minus Send?, plus Campaign
const ARCHIVE_LAYOUT = [
  [COL.NAME, 'people', 170], [COL.EMAIL, 'people', 250], [COL.COMPANY, 'people', 160],
  [COL.CAMPAIGN, 'schedule', 200], [COL.ORIENT, 'schedule', 115], [COL.PROMPT, 'schedule', 220],
  [COL.DATE, 'schedule', 140], [COL.STATUS, 'track', 170], [COL.SENT, 'track', 100],
  [COL.RECEIVED, 'track', 120], [COL.REMINDERS, 'track', 105], [COL.LAST, 'track', 115],
  [COL.VIDEO, 'track', 150], [COL.TIMES, 'track', 300], [COL.EVENT_ID, 'track', 100], [COL.TOKEN, 'track', 100],
];

const CAMP_LAYOUT = [
  [CAMP.NAME, 220], [CAMP.PROMPT, 320], [CAMP.POINTS, 260], [CAMP.QUESTIONS, 340], [CAMP.FORMAT, 165],
  [CAMP.SECONDS, 115], [CAMP.ORIENT, 150], [CAMP.CLOSES, 120], [CAMP.TAB, 110], [CAMP.FOLDER, 110],
  [CAMP.PROGRESS, 150], [CAMP.PREVIEW, 110], [CAMP.GID, 90],
];

// The campaigns every sheet starts with. Set up / restyle adds any that are missing (by name) and never
// overwrites one you've edited. Name | Prompt | Talking Points | Time Limit | Default Orientation | Format | Prompt column label
const SEED_CAMPAIGNS = [
  ['Employee Awards 2026',
   'Thanks for helping us celebrate this year\'s award winners! Answer each question in your own words.',
   '', 600, 'Either', 'Question by question', 'Award'],
  ['Dealer Testimonial',
   'In your own words, what has working with Team Velocity meant for {company}?',
   'Your name, title and dealership\nWhat things looked like before Team Velocity\nA result or moment that stood out\nWhat you would tell another dealer thinking about us',
   120, 'Vertical', 'One video', 'Prompt'],
];
const SEED_CAMPAIGN = SEED_CAMPAIGNS[0];
// Default texts from earlier versions. A cell still holding one exactly (so never edited) gets today's default.
const OLD_DEFAULT_TEXT = [
  'Take your time and talk naturally. Tap Next question whenever you\'re ready to move on.',
  'Congratulations! In your own words, tell us what this award means to you and who helped you get here.',
  'Congratulations, {first}! In your own words, tell us what this award means to you and who helped you get here.',
  'Your name and your role at Team Velocity\nA moment from this year you are proud of\nWho you want to thank',
];
// Old campaign names that Set up / restyle renames automatically.
const LEGACY_CAMPAIGNS = { 'employee of the year 2026': 'Employee Awards 2026' };

// Prompt Library: saved prompts / question sets, picked per person in a campaign tab's Prompt (or Award) column.
// Preset | For Campaign (which campaign's dropdown it shows in; blank = all) | Prompt | Talking Points | Questions | Format
const LIB = { NAME: 'Preset', FOR: 'For Campaign', PROMPT: 'Prompt', POINTS: 'Talking Points', QUESTIONS: 'Questions', FORMAT: 'Format', PREVIEW: 'Preview' };
const LIB_LAYOUT = [[LIB.NAME, 190], [LIB.FOR, 170], [LIB.PROMPT, 300], [LIB.POINTS, 220], [LIB.QUESTIONS, 400], [LIB.FORMAT, 165], [LIB.PREVIEW, 110]];
const CORE_VALUES_HINT = 'Teamwork · Empower · Accountability · Mutual Respect · Serve';
const awardQuestions_ = why => [
  'What makes this person a great team member?',
  why,
  'What do you admire most about this person?',
  'What is your fondest memory of this person?',
  'Which of our core values does this person display? | ' + CORE_VALUES_HINT,
  'What song, motto or character best describes this person?',
].join('\n');
const AWARD_INTRO = 'Answer each question in your own words. You\'ll record them one at a time, and you can redo any answer.';
const SEED_PRESETS = [
  ['Employee of the Year', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person be Employee of the Year?'), 'Question by question'],
  ['Junkyard Dog', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person receive the Junkyard Dog Award?'), 'Question by question'],
  ['Unsung Hero', 'Employee Awards 2026', AWARD_INTRO, '',
   awardQuestions_('Why should this person be the Unsung Hero?'), 'Question by question'],
  ['Dealer: before and after', 'Dealer Testimonial',
   'What changed at {company} after you started working with Team Velocity?',
   'Your name, title and dealership\nWhat was hard before\nWhat is different now\nOne result you are proud of', '', ''],
];

const QUESTIONS_NOTE = 'Optional. One question per line. Add " | hint" after a question for a small hint under it, e.g.\n' +
  'Which of our core values does this person display? | Teamwork · Empower · Accountability · Mutual Respect · Serve\n\n' +
  'How they\'re recorded depends on Format:\n' +
  '• Question by question: one clip per question, and they can redo any answer\n' +
  '• One video: one take, one question on screen at a time with a "Next question" button; the Question Times column shows when each answer starts';
const FORMAT_NOTE = 'Only matters when there are Questions.\n\n' +
  'Question by question = one clip per question (like the Fishbowl). They record, review and save each answer, ' +
  'and can redo any one. Their answers go into a folder with their name. Time Limit is per answer.\n\n' +
  'One video = one continuous take with a "Next question" button. Time Limit is for the whole video.\n\n' +
  'Blank = One video.';

const START_ROWS = 200; // a campaign tab is always ready for at least this many people
const SPARE_ROWS = 25;  // ...and always keeps this many styled rows free below the last person

// ------------------------------------------------------------
// Menu
// ------------------------------------------------------------
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('🎬 Video Portal')
    .addItem('➕ Add a person…', 'showAddPerson')
    .addItem('📨 Send invites to ticked rows', 'sendInvites')
    .addSeparator()
    .addItem('Show recording link for selected row', 'showSelectedLink')
    .addItem('Mark selected row(s) as received', 'markSelectedReceived')
    .addItem('🔁 Ask selected person for a new take…', 'showRequestRedo')
    .addItem('🗑️ Delete selected row(s)…', 'deleteSelected')
    .addSeparator()
    .addItem('🆕 New campaign…', 'newCampaign')
    .addSubMenu(ui.createMenu('🗄️ Archive')
      .addItem('Archive selected row(s)', 'archiveSelected')
      .addItem('Archive everyone on this tab whose video is in', 'archiveReceived')
      .addItem('Archive this whole campaign (hides its tab)', 'archiveCampaign')
      .addSeparator()
      .addItem('Restore selected row(s) from the Archive tab', 'restoreSelected')
      .addItem('Restore an archived campaign…', 'restoreCampaign'))
    .addSeparator()
    .addItem('Turn on daily reminders', 'installDailyTrigger')
    .addItem('Turn off daily reminders', 'turnOffReminders')
    .addItem('Run reminder check now', 'runReminderCheckNow')
    .addSeparator()
    .addSubMenu(ui.createMenu('⚙️ Setup & troubleshooting')
      .addItem('Set up / restyle sheet', 'setupColumns')
      .addItem('Send test invite + emails to me', 'sendTestToMe')
      .addItem('Run diagnostics (email + calendar check)', 'testDiagnostics')
      .addSeparator()
      .addItem('Test: make selected row due for its next reminder', 'testMakeDue'))
    .addToUi();
}

/** Simple trigger: keeps tab names and dropdowns in step with the Campaigns tab and Prompt Library. */
function onEdit(e) {
  try {
    const sh = e && e.range && e.range.getSheet();
    if (!sh) return;
    const name = sh.getName();
    if (name === CONFIG.CAMPAIGN_SHEET && e.range.getRow() >= 2) {
      const map = headerMapAt_(sh, 1);
      const nc = map[norm_(CAMP.NAME)];
      if (nc !== undefined && e.range.getColumn() <= nc + 1 && e.range.getLastColumn() >= nc + 1) renameTabsToMatch_();
    }
    if (name === CONFIG.LIBRARY_SHEET || name === CONFIG.CAMPAIGN_SHEET) refreshDropdowns_();
  } catch (err) { /* never get in the way of typing */ }
}

// ------------------------------------------------------------
// 1. Setup + styling (safe to re-run any time)
// ------------------------------------------------------------
function setupColumns() {
  if (!checkSender_()) return;
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(tz_());
  ss.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.HOUR); // keeps the banners fresh
  ensureControlPanel_();
  const done = seedCampaigns_().concat(seedLibrary_());
  done.push.apply(done, ensureCampaignTabs_());
  done.push.apply(done, migrateOldPeople_());
  styleCampaigns_();
  styleLibrary_();
  campaignTabs_().forEach(t => styleTab_(t.sh, t.cp));
  styleArchive_();
  refreshDropdowns_();
  orderTabs_();
  done.push.apply(done, repairLinks_());
  if (done.length) SpreadsheetApp.getUi().alert('🎬 Sheet updated', done.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
  ss.setActiveSheet(ss.getSheetByName(CONFIG.CAMPAIGN_SHEET));
  toast_('All set. Each campaign has its own tab; settings live on Campaigns. Add people on a campaign\'s tab, tick Send?, then 🎬 Video Portal → Send invites.');
}

/** The Campaigns control panel (a brand-new sheet's empty "Sheet1" becomes it). */
function ensureControlPanel_() {
  const ss = SpreadsheetApp.getActive();
  let camp = ss.getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (camp) return camp;
  const first = ss.getSheets()[0];
  if (first && first.getLastRow() === 0 && ss.getSheets().length === 1) { first.setName(CONFIG.CAMPAIGN_SHEET); camp = first; }
  else camp = ss.insertSheet(CONFIG.CAMPAIGN_SHEET, 0);
  camp.getRange(1, 1, 1, CAMP_LAYOUT.length).setValues([CAMP_LAYOUT.map(c => c[0])]);
  return camp;
}

/**
 * Makes sure the standard campaigns exist (Employee Awards 2026, Dealer Testimonial), adding any that are
 * missing at the bottom. Never overwrites a campaign's settings. Fills in Format for the starter campaigns
 * the first time that column appears. Renames old campaign names (see LEGACY_CAMPAIGNS). Returns what it did.
 */
function seedCampaigns_() {
  const done = [];
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const hadFormat = headerMapAt_(sh, 1)[norm_(CAMP.FORMAT)] !== undefined;
  orderColumns_(sh, CAMP_LAYOUT);
  const map = headerMapAt_(sh, 1);
  const c = h => map[norm_(h)] + 1;
  const last = sh.getLastRow();
  const names = last >= 2 ? sh.getRange(2, c(CAMP.NAME), last - 1, 1).getValues().map(r => String(r[0] || '').trim()) : [];
  const has = n => names.some(x => norm_(x) === norm_(n));
  names.forEach((n, i) => {
    const to = LEGACY_CAMPAIGNS[norm_(n)];
    if (!to || has(to)) return;
    sh.getRange(i + 2, c(CAMP.NAME)).setValue(to);
    names[i] = to;
    renameCampaignFolder_(n, to);
    done.push('Renamed campaign "' + n + '" → "' + to + '"');
  });
  if (!hadFormat) {
    names.forEach((n, i) => {
      const seed = SEED_CAMPAIGNS.find(s => norm_(s[0]) === norm_(n));
      if (seed && !sh.getRange(i + 2, c(CAMP.FORMAT)).getValue()) sh.getRange(i + 2, c(CAMP.FORMAT)).setValue(seed[5]);
    });
  }
  // Starter campaigns still holding an older default prompt / talking points (never edited) get the current ones
  names.forEach((n, i) => {
    const seed = SEED_CAMPAIGNS.find(s => norm_(s[0]) === norm_(n));
    if (!seed) return;
    [[CAMP.PROMPT, seed[1]], [CAMP.POINTS, seed[2]]].forEach(([h, now]) => {
      const cell = sh.getRange(i + 2, c(h));
      const v = String(cell.getValue()).trim();
      if (v && v !== now && OLD_DEFAULT_TEXT.indexOf(v) !== -1) { cell.setValue(now); done.push('Updated the "' + n + '" ' + h + ' (it still had an older default)'); }
    });
  });
  SEED_CAMPAIGNS.forEach(seed => {
    if (has(seed[0])) return;
    let lastUsed = -1;
    names.forEach((n, i) => { if (n) lastUsed = i; });
    const row = lastUsed + 3;
    [CAMP.NAME, CAMP.PROMPT, CAMP.POINTS, CAMP.SECONDS, CAMP.ORIENT, CAMP.FORMAT].forEach((h, i) => sh.getRange(row, c(h)).setValue(seed[i]));
    while (names.length < row - 1) names.push('');
    names[row - 2] = seed[0];
    if (last >= 2) done.push('Added the "' + seed[0] + '" campaign');
  });
  return done;
}

/** Moves a campaign's Drive folder to its new name (old-style folder keys only). */
function renameCampaignFolder_(from, to) {
  const props = PropertiesService.getScriptProperties();
  const oldKey = 'CFOLDER_' + norm_(safeName_(from));
  const id = props.getProperty(oldKey);
  if (!id) return;
  try { DriveApp.getFolderById(id).setName(safeName_(to)); props.setProperty('CFOLDER_' + norm_(safeName_(to)), id); props.deleteProperty(oldKey); } catch (err) {}
}

/** Adds any missing headers (row 1) and puts columns in the layout's order. Safe on tabs without merges. */
function orderColumns_(sh, layout, row) {
  row = row || 1;
  let map = headerMapAt_(sh, row);
  layout.forEach(([h]) => { if (map[canon_(h)] === undefined) { sh.getRange(row, Math.max(sh.getLastColumn(), 0) + 1).setValue(h); map = headerMapAt_(sh, row); } });
  layout.forEach(([h], i) => { const cur = headerMapAt_(sh, row)[canon_(h)] + 1; if (cur !== i + 1) sh.moveColumns(sh.getRange(row, cur), i + 1); });
}

/** "Question? | hint" lines → [{q, hint}] */
function parseQuestions_(text) {
  return String(text || '').split(/\r?\n/).map(line => {
    const parts = line.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').split(' | ');
    return { q: parts[0].trim(), hint: parts.slice(1).join(' | ').trim() };
  }).filter(x => x.q).slice(0, 20);
}

function formatOf_(v) { return /question/i.test(String(v || '')) ? 'steps' : /one/i.test(String(v || '')) ? 'one' : ''; }

/** Makes the Prompt Library tab and adds any starter presets that are missing. Returns what it did. */
function seedLibrary_() {
  const done = [];
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(CONFIG.LIBRARY_SHEET);
  const isNew = !sh;
  if (!sh) {
    sh = ss.insertSheet(CONFIG.LIBRARY_SHEET, ss.getNumSheets());
    sh.getRange(1, 1, 1, LIB_LAYOUT.length).setValues([LIB_LAYOUT.map(c => c[0])]);
  }
  const hadFormat = headerMapAt_(sh, 1)[norm_(LIB.FORMAT)] !== undefined;
  orderColumns_(sh, LIB_LAYOUT);
  const map = headerMapAt_(sh, 1);
  const c = h => map[norm_(h)] + 1;
  const last = sh.getLastRow();
  const names = last >= 2 ? sh.getRange(2, c(LIB.NAME), last - 1, 1).getValues().map(r => String(r[0] || '').trim()) : [];
  if (!hadFormat) { // first time the Format column appears: set it for the starter presets already there
    names.forEach((n, i) => {
      const seed = SEED_PRESETS.find(s => norm_(s[0]) === norm_(n));
      if (seed && seed[5] && !sh.getRange(i + 2, c(LIB.FORMAT)).getValue()) sh.getRange(i + 2, c(LIB.FORMAT)).setValue(seed[5]);
    });
  }
  // Starter presets still holding an older default intro (never edited) get the current one
  names.forEach((n, i) => {
    const seed = SEED_PRESETS.find(s => norm_(s[0]) === norm_(n));
    if (!seed) return;
    const cell = sh.getRange(i + 2, c(LIB.PROMPT));
    if (OLD_DEFAULT_TEXT.indexOf(String(cell.getValue()).trim()) !== -1 && String(cell.getValue()).trim() !== seed[2]) {
      cell.setValue(seed[2]);
      done.push('Updated the "' + seed[0] + '" intro (it still had an older default)');
    }
  });
  SEED_PRESETS.forEach(seed => {
    if (names.some(n => norm_(n) === norm_(seed[0]))) return;
    let lastUsed = -1;
    names.forEach((n, i) => { if (n) lastUsed = i; });
    const row = lastUsed + 3;
    [LIB.NAME, LIB.FOR, LIB.PROMPT, LIB.POINTS, LIB.QUESTIONS, LIB.FORMAT].forEach((h, i) => sh.getRange(row, c(h)).setValue(seed[i]));
    while (names.length < row - 1) names.push('');
    names[row - 2] = seed[0];
    if (!isNew) done.push('Added the "' + seed[0] + '" preset to the Prompt Library');
  });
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
  [LIB.PROMPT, LIB.POINTS, LIB.QUESTIONS].forEach(h => col(h).setWrap(true));
  col(LIB.FORMAT).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(FORMATS, true).setAllowInvalid(false).build());
  const camp = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  if (camp) col(LIB.FOR).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(camp.getRange('A2:A'), true).setAllowInvalid(true).build());
  sh.getBandings().forEach(b => b.remove());
  sh.getRange(2, 1, rows - 1, LIB_LAYOUT.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false)
    .setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);
  const note = (h, t) => sh.getRange(1, map[norm_(h)] + 1).setNote(t);
  note(LIB.NAME, 'Saved prompts / question sets you can reuse. Add a row to make a new preset.\n\nTo use one: on a campaign\'s tab, pick it in that person\'s Prompt (or Award) dropdown.\n\nRenaming a preset? Re-pick it for anyone already using it.');
  note(LIB.FOR, 'Which campaign\'s dropdown this preset shows up in. Blank = every campaign.');
  note(LIB.PROMPT, 'The intro or question shown on the recording page and in emails. {first} and {company} work here.\n\nLive: edits show up the next time anyone using this preset opens their link.');
  note(LIB.POINTS, 'Optional. One per line, shown as bullet points.');
  note(LIB.QUESTIONS, QUESTIONS_NOTE);
  note(LIB.FORMAT, FORMAT_NOTE + '\n\nBlank here = use the campaign\'s Format.');
  note(LIB.PREVIEW, 'Opens the recording page with this preset (demo mode: nothing is tracked).');
  const base = demoBase_();
  const A = columnLetter_(map[norm_(LIB.NAME)] + 1), B = columnLetter_(map[norm_(LIB.FOR)] + 1);
  const formulas = [];
  for (let r = 2; r <= rows; r++) {
    formulas.push(['=IF($' + A + r + '="","",HYPERLINK("' + base + '&p="&ENCODEURL($' + A + r + ')&IF($' + B + r + '="","","&c="&ENCODEURL($' + B + r + ')),"👀 Preview"))']);
  }
  col(LIB.PREVIEW).setFormulas(formulas).setHorizontalAlignment('center').setFontWeight('bold');
}

function demoBase_() { return String(CONFIG.RECORDER_URL).replace(/[?#].*$/, '').replace(/\/?$/, '/') + '?t=' + DEMO_TOKEN; }

/** All presets on the Prompt Library tab. */
function presets_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.LIBRARY_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const map = headerMapAt_(sh, 1);
  if (map[norm_(LIB.NAME)] === undefined) return [];
  const get = (v, h) => map[norm_(h)] === undefined ? '' : v[map[norm_(h)]];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().map(v => ({
    name: String(get(v, LIB.NAME) || '').trim(),
    for: String(get(v, LIB.FOR) || '').trim(),
    prompt: String(get(v, LIB.PROMPT) || '').trim(),
    points: String(get(v, LIB.POINTS) || '').split(/\r?\n/).map(x => x.replace(/^[-•*\s]+/, '').trim()).filter(Boolean),
    questions: parseQuestions_(get(v, LIB.QUESTIONS)),
    format: formatOf_(get(v, LIB.FORMAT)),
  })).filter(x => x.name && (x.prompt || x.questions.length));
}

/** The presets that belong in a campaign's dropdown ("For Campaign" = it, or blank). */
function presetsFor_(cp) {
  const all = presets_();
  const mine = all.filter(x => !x.for || norm_(x.for) === norm_(cp && cp.name));
  return mine.length ? mine : all;
}

function styleCampaigns_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  orderColumns_(sh, CAMP_LAYOUT);
  const map = headerMapAt_(sh, 1);
  const rows = Math.max(sh.getMaxRows(), 30);
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  sh.setHiddenGridlines(true);
  sh.setTabColor(THEME.TEAL_DARK);
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  sh.getRange(1, 1, rows, CAMP_LAYOUT.length).setFontFamily(THEME.FONT).setFontSize(10).setVerticalAlignment('top').setFontColor(THEME.NAVY);
  sh.getRange(1, 1, 1, CAMP_LAYOUT.length).setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setVerticalAlignment('middle');
  sh.setRowHeight(1, 38);
  CAMP_LAYOUT.forEach(([h, w]) => sh.setColumnWidth(map[norm_(h)] + 1, w));
  const col = h => sh.getRange(2, map[norm_(h)] + 1, rows - 1, 1);
  col(CAMP.NAME).setFontWeight('bold');
  [CAMP.PROMPT, CAMP.POINTS, CAMP.QUESTIONS].forEach(h => col(h).setWrap(true));
  col(CAMP.FORMAT).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(FORMATS, true).setAllowInvalid(false).build());
  col(CAMP.SECONDS).setNumberFormat('0').setHorizontalAlignment('center');
  col(CAMP.ORIENT).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ORIENTATIONS, true).setAllowInvalid(false).build());
  col(CAMP.CLOSES).setNumberFormat('ddd m/d/yyyy').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true).build());
  [CAMP.TAB, CAMP.FOLDER, CAMP.PREVIEW].forEach(h => col(h).setHorizontalAlignment('center').setFontWeight('bold'));
  col(CAMP.PROGRESS).setHorizontalAlignment('center');
  sh.hideColumns(map[norm_(CAMP.GID)] + 1);
  sh.getBandings().forEach(b => b.remove());
  sh.getRange(2, 1, rows - 1, CAMP_LAYOUT.length).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, false, false)
    .setFirstRowColor('#FFFFFF').setSecondRowColor(THEME.BAND);
  const note = (h, t) => sh.getRange(1, map[norm_(h)] + 1).setNote(t);
  note(CAMP.NAME, 'One row per video project, each with its own tab of people (→ Open tab).\n\nNew one: 🎬 Video Portal → 🆕 New campaign…\nRenaming one here renames its tab too.');
  note(CAMP.PROMPT, 'What you want them to talk about (or an intro, when there are Questions). Shown on the recording page and in every email.\n\n✏️ Edits are LIVE: the page shows the new text the next time anyone opens their link. No redeploy needed. Click 👀 Preview to check it.\n\nPersonalize with {first} (their first name) and {company} (their Company column).\n\nA person\'s Prompt / Award on the campaign tab (a Prompt Library preset) replaces this.');
  note(CAMP.POINTS, 'Optional. One per line. Shown as bullet points under the prompt. {first} and {company} work here too.');
  note(CAMP.QUESTIONS, QUESTIONS_NOTE);
  note(CAMP.FORMAT, FORMAT_NOTE + '\n\nA Prompt Library preset with its own Format overrides this.');
  note(CAMP.SECONDS, 'Recording cap in seconds (600 = 10 minutes, the most). They can stop earlier.\nQuestion by question: per answer. One video: for the whole video.');
  note(CAMP.ORIENT, 'Used when a person\'s own Orientation is blank.\nHorizontal = landscape (laptop or phone sideways)\nVertical = portrait (phone upright)\nEither = whatever they have');
  note(CAMP.CLOSES, 'Optional. After this day, people who already sent their video can watch it but not record a new take (unless you ask them for one).');
  note(CAMP.TAB, 'Jumps to this campaign\'s people.');
  note(CAMP.FOLDER, 'Filled in automatically when the first video arrives.');
  note(CAMP.PROGRESS, 'Videos received out of people on the tab.');
  note(CAMP.PREVIEW, 'Opens the recording page as people will see this campaign (demo mode: nothing is tracked, test videos go to _Demo Recordings).');
  const base = demoBase_();
  const A = columnLetter_(map[norm_(CAMP.NAME)] + 1), E = columnLetter_(map[norm_(CAMP.ORIENT)] + 1);
  const formulas = [];
  for (let r = 2; r <= rows; r++) {
    formulas.push(['=IF($' + A + r + '="","",HYPERLINK("' + base + '&c="&ENCODEURL($' + A + r + ')&IF($' + E + r + '="","","&o="&LOWER($' + E + r + ')),"👀 Preview"))']);
  }
  col(CAMP.PREVIEW).setFormulas(formulas);
  campaigns_().forEach(linkCampaignRow_);
}

/** A campaign row's → Open tab link and Progress count. */
function linkCampaignRow_(cp) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const map = headerMapAt_(sh, 1);
  const tab = sheetOf_(cp);
  const cell = h => sh.getRange(cp.row, map[norm_(h)] + 1);
  if (!tab) { cell(CAMP.TAB).setValue('(no tab)'); cell(CAMP.PROGRESS).setValue(''); return; }
  const hidden = tab.isSheetHidden();
  cell(CAMP.TAB).setFormula('=HYPERLINK("#gid=' + tab.getSheetId() + '","' + (hidden ? '🗄️ Archived' : '→ Open tab') + '")');
  const tm = headerMap_(tab);
  if (tm[norm_(COL.STATUS)] === undefined || tm[norm_(COL.NAME)] === undefined) return;
  const q = "'" + tab.getName().replace(/'/g, "''") + "'!";
  const S = columnLetter_(tm[norm_(COL.STATUS)] + 1), N = columnLetter_(tm[norm_(COL.NAME)] + 1);
  const HR = headerRow_(tab) + 1;
  cell(CAMP.PROGRESS).setFormula('=COUNTIF(' + q + S + HR + ':' + S + ',"Received*")&" of "&COUNTA(' + q + N + HR + ':' + N + ')&" received"');
}

/** One tab per campaign: makes any that are missing and records their Tab ID on the Campaigns tab. */
function ensureCampaignTabs_() {
  const done = [];
  const panel = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const map = headerMapAt_(panel, 1);
  campaigns_().forEach(cp => {
    if (sheetOf_(cp)) return;
    const seed = SEED_CAMPAIGNS.find(s => norm_(s[0]) === norm_(cp.name));
    const sh = createCampaignTab_(cp.name, seed ? seed[6] : 'Prompt');
    panel.getRange(cp.row, map[norm_(CAMP.GID)] + 1).setValue(sh.getSheetId());
    cp.gid = sh.getSheetId();
    done.push('Made a tab for "' + cp.name + '"');
  });
  return done;
}

function createCampaignTab_(name, promptLabel) {
  const ss = SpreadsheetApp.getActive();
  let tabName = safeTabName_(name);
  for (let i = 2; ss.getSheetByName(tabName); i++) tabName = safeTabName_(name) + ' (' + i + ')';
  const sh = ss.insertSheet(tabName, ss.getNumSheets());
  sh.getRange(2, 1, 1, TAB_LAYOUT.length).setValues([TAB_LAYOUT.map(([h]) => h === COL.PROMPT ? (promptLabel || 'Prompt') : h)]);
  return sh;
}

function safeTabName_(s) { return String(s || 'Campaign').replace(/[\[\]*?:\/\\]/g, '').trim().slice(0, 90) || 'Campaign'; }

/** Keeps tab names matching the Campaigns tab (after a rename there). */
function renameTabsToMatch_() {
  const ss = SpreadsheetApp.getActive();
  campaigns_().forEach(cp => {
    const sh = sheetOf_(cp);
    if (!sh || sh.getName() === safeTabName_(cp.name)) return;
    if (ss.getSheetByName(safeTabName_(cp.name))) return;
    sh.setName(safeTabName_(cp.name));
    try { styleBannerTitle_(sh, cp); } catch (e) {}
  });
}

/** Campaigns tab first, then each campaign's tab in the same order, then Prompt Library, Archive, logs. */
function orderTabs_() {
  const ss = SpreadsheetApp.getActive();
  const want = [ss.getSheetByName(CONFIG.CAMPAIGN_SHEET)]
    .concat(campaigns_().map(sheetOf_))
    .concat([ss.getSheetByName(CONFIG.LIBRARY_SHEET), ss.getSheetByName(CONFIG.ARCHIVE_SHEET), ss.getSheetByName('Recorder Log')])
    .filter(Boolean);
  const active = ss.getActiveSheet();
  want.forEach((sh, i) => {
    if (sh.getIndex() === i + 1) return;
    const hidden = sh.isSheetHidden();
    if (hidden) sh.showSheet();
    ss.setActiveSheet(sh);
    ss.moveActiveSheet(i + 1);
    if (hidden) sh.hideSheet();
  });
  try { if (active && !active.isSheetHidden()) ss.setActiveSheet(active); } catch (e) {}
}

/**
 * One-time move from the first version's single "People" tab: each row goes to its campaign's tab
 * (links, videos, statuses and notes come along). The empty People tab is removed afterwards.
 */
function migrateOldPeople_() {
  const done = [];
  const ss = SpreadsheetApp.getActive();
  const people = ss.getSheetByName(CONFIG.OLD_PEOPLE_SHEET);
  if (!people || people.getLastRow() === 0) { if (people && ss.getSheets().length > 1) ss.deleteSheet(people); return done; }
  let rows = [];
  try { rows = rows_(people); } catch (e) { return done; }
  const groups = {};
  rows.forEach(r => {
    let name = String(r.get(COL.CAMPAIGN) || '').trim();
    name = LEGACY_CAMPAIGNS[norm_(name)] || name || 'Unsorted';
    (groups[name] = groups[name] || []).push(r);
  });
  Object.keys(groups).forEach(name => {
    let cp = campaignFor_(name);
    if (!cp) { addCampaignRow_(name); done.push('Made a "' + name + '" campaign for rows that named it'); }
    if (!cp || !sheetOf_(cp)) { ensureCampaignTabs_(); cp = campaignFor_(name); }
    const sh = sheetOf_(cp);
    styleTab_(sh, cp);
    // re-read: rows moved for an earlier campaign shifted the row numbers on People
    const fresh = rows_(people).filter(r => { const n = String(r.get(COL.CAMPAIGN) || '').trim(); return (LEGACY_CAMPAIGNS[norm_(n)] || n || 'Unsorted') === name; });
    const n = moveRows_(people, sh, fresh);
    done.push('Moved ' + n + ' row(s) from People to the "' + sh.getName() + '" tab');
  });
  if (!rows_(people).length) { ss.deleteSheet(people); done.push('Removed the old People tab (everyone is on their campaign\'s tab now)'); }
  return done;
}

/** Adds a campaign row to the Campaigns tab (One video, 2 minutes, Either). Returns it. */
function addCampaignRow_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const map = headerMapAt_(sh, 1);
  const all = campaigns_();
  const row = Math.max(all.length ? all[all.length - 1].row : 1, 1) + 1;
  const put = (h, v) => sh.getRange(row, map[norm_(h)] + 1).setValue(v);
  put(CAMP.NAME, name);
  put(CAMP.FORMAT, 'One video');
  put(CAMP.SECONDS, 120);
  put(CAMP.ORIENT, 'Either');
  return campaignFor_(name);
}

/** Columns, colors, checkboxes and the banner on one campaign's tab (200 rows, or everyone + 25 spare). Safe to re-run. */
function styleTab_(sh, cp) {
  if (headerRow_(sh) === 1) { sh.insertRowBefore(1); } // make room for the banner
  const HR = headerRow_(sh);
  // Unmerge the banner first: Sheets won't move a column (e.g. a newly added one) across merged cells.
  sh.getRange(1, 1, 1, Math.max(sh.getMaxColumns(), 1)).breakApart();
  orderColumns_(sh, TAB_LAYOUT, HR);
  const map = headerMap_(sh);
  const c = h => map[canon_(h)] + 1;
  const letter = h => columnLetter_(c(h));

  const named = rows_(sh, cp);
  const lastRow = Math.max(HR + START_ROWS, (named.length ? named[named.length - 1].row : HR) + SPARE_ROWS);
  if (sh.getMaxRows() < lastRow) sh.insertRowsAfter(sh.getMaxRows(), lastRow - sh.getMaxRows());
  PropertiesService.getScriptProperties().setProperty('STYLED_TO_' + sh.getSheetId(), String(lastRow));
  const first = HR + 1;
  const n = lastRow - HR;
  const width = TAB_LAYOUT.length;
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
  TAB_LAYOUT.forEach(([h, group, w]) => {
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
  col(COL.ORIENT).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(ORIENTATIONS, true).setAllowInvalid(false).build()).setHorizontalAlignment('center');
  col(COL.PROMPT).setWrap(false);
  sh.hideColumns(c(COL.EVENT_ID));
  sh.hideColumns(c(COL.TOKEN));
  col(COL.VIDEO).setHorizontalAlignment('center');

  sh.getRange(HR, c(COL.SEND)).setNote('Tick the people to invite, then 🎬 Video Portal → 📨 Send invites to ticked rows. Nothing sends until then. Boxes clear once sent.');
  sh.getRange(HR, c(COL.STATUS)).setNote('Updated automatically.\n\n🟢 Green row = video received\n🔵 Blue = invited, waiting (or "Answered 3 of 6": partway through)\n🟡 Yellow row = reminders going out, or a new take requested\n🔴 Red row = got every reminder, needs a personal ping');
  sh.getRange(HR, c(COL.DATE)).setNote('The day you need their video by. They get an all-day calendar event + a morning email that day, and can record anytime before. Leave it blank and Send will ask for one date for everyone ticked.');
  sh.getRange(HR, c(COL.ORIENT)).setNote('How they should hold the camera.\nHorizontal = landscape (laptop, or phone sideways)\nVertical = portrait (phone upright; on a computer they get a 9:16 box to stay inside)\nEither = whatever they have\nBlank = the campaign\'s Default Orientation.\n\nOn phones, the recording page won\'t start until the phone is held the right way.');
  sh.getRange(HR, c(COL.PROMPT)).setNote('▾ Pick a preset from the Prompt Library (e.g. an award), type your own prompt, or leave blank for the campaign\'s prompt.\nTyped: first line = the prompt; extra lines (Ctrl/⌘+Enter) = bullet points. {first} and {company} work too.\n\nYou can rename this column to Award or Prompt.\nLive: shows the next time they open their link.');
  sh.getRange(HR, c(COL.COMPANY)).setNote('Optional. Added to their file name (e.g. "Pat Lee - Sunrise Toyota.mp4"). Handy for dealer testimonials.');
  sh.getRange(HR, c(COL.VIDEO)).setNote('▶ Watch = their video. Question by question: 📁 opens their folder with one file per answer.');
  sh.getRange(HR, c(COL.TIMES)).setNote('One video with questions: when each answer starts (hover for the questions). For cutting to each lower third.');
  setPromptDropdown_(sh, cp, first, n);

  const S = letter(COL.STATUS);
  const statusCell = col(COL.STATUS);
  const f = formula => '=' + formula.replace(/@/g, '$' + S + first);
  const groups = [
    [THEME.RECEIVED, 'LEFT(@,8)="Received"'],
    [THEME.HUMAN,    'OR(@="' + STATUS.NEEDS_HUMAN + '",LEFT(@,13)="Invite failed")'],
    [THEME.WAITING,  'OR(LEFT(@,8)="Reminder",LEFT(@,8)="New take")'],
    [THEME.INVITED,  'OR(@="' + STATUS.INVITED + '",@="' + STATUS.DAY_OF + '",LEFT(@,8)="Answered")'],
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
  const bannerRules = buildBanner_(sh, cp, c, letter, first);
  sh.setConditionalFormatRules(bannerRules.concat(rules));

  rows_(sh, cp).forEach(r => { if (!r.get(COL.STATUS)) r.set(COL.STATUS, STATUS.NOT_INVITED); });
}

/** The Prompt / Award dropdown: this campaign's presets (typing your own still works). */
function setPromptDropdown_(sh, cp, first, n) {
  const map = headerMap_(sh);
  const pc = map[norm_(COL.PROMPT)];
  if (pc === undefined) return;
  if (!first) { first = headerRow_(sh) + 1; n = Math.max(sh.getMaxRows() - first + 1, 1); }
  const names = presetsFor_(cp).map(x => x.name);
  const range = sh.getRange(first, pc + 1, n, 1);
  if (!names.length) { range.clearDataValidations(); return; }
  range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(names, true).setAllowInvalid(true)
    .setHelpText('Pick a preset, type your own prompt, or leave blank for the campaign\'s prompt.').build());
}

/** Re-reads the Prompt Library into every campaign tab's dropdown. */
function refreshDropdowns_() {
  campaignTabs_(true).forEach(t => { try { setPromptDropdown_(t.sh, t.cp); } catch (e) {} });
}

/** Row 1 banner: campaign name + live status (reminders on/off, videos received). */
function buildBanner_(sh, cp, c, letter, first) {
  const lastVisible = c(COL.TIMES);
  const stampCol = c(COL.EVENT_ID);
  const stamp = '$' + letter(COL.EVENT_ID) + '$1';
  sh.getRange(1, 1, 1, lastVisible).breakApart();
  sh.setRowHeight(1, 38);
  sh.getRange(1, 1, 1, 2).merge();
  styleBannerTitle_(sh, cp);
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

function styleBannerTitle_(sh, cp) {
  sh.getRange(1, 1).setValue('🎬  ' + String(cp && cp.name || sh.getName()).toUpperCase())
    .setBackground(THEME.NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(12)
    .setHorizontalAlignment('left').setVerticalAlignment('middle');
}

/** Daily check heartbeat on every campaign tab's banner (blank = reminders off). */
function stampHeartbeat_(clear) {
  campaignTabs_(true).forEach(t => {
    try {
      if (headerRow_(t.sh) !== 2) return;
      const col = headerMap_(t.sh)[norm_(COL.EVENT_ID)];
      if (col !== undefined) t.sh.getRange(1, col + 1).setValue(clear ? '' : new Date());
    } catch (err) { /* never block the reminders */ }
  });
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
  const tab = activeTab_(true);
  const camp = (tab && tab.cp) || campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
  const person = { name: 'Test Person', first: 'Test', email: me, company: '', campaign: camp.name, gid: camp.gid, orient: '', day: start, token: DEMO_TOKEN };
  const results = [];
  if (CONFIG.SEND_CALENDAR_INVITE) {
    try { createInvite_(person); results.push('✅ All-day calendar event created for ' + fmt_(start)); }
    catch (err) { results.push('❌ Calendar invite failed: ' + err.message); }
  }
  try {
    sendEmail_(person, 'dayof', 0);
    for (let n = 1; n <= CONFIG.MAX_REMINDERS; n++) sendEmail_(person, 'reminder', n);
    results.push('✅ ' + (CONFIG.MAX_REMINDERS + 1) + ' sample emails sent (' + camp.name + ')');
  } catch (err) { results.push('❌ Emails failed: ' + err.message); }
  ui.alert('Test sent to ' + me, results.join('\n') + '\n\nThe links in them open the demo page (videos go to a _Demo Recordings folder).\nEmails you send yourself land in Gmail\'s Sent folder, not the inbox.', ui.ButtonSet.OK);
}

// ------------------------------------------------------------
// 3. Send invites to ticked rows (on the campaign tab you're looking at)
// ------------------------------------------------------------
function sendInvites() {
  checkConfig_();
  if (!checkSender_()) return;
  const tab = activeTab_();
  if (!tab) return;
  repairLinks_();
  const ui = SpreadsheetApp.getUi();
  const picked = rows_(tab.sh, tab.cp).filter(r => r.get(COL.SEND) === true);
  if (!picked.length) {
    ui.alert('No rows ticked', 'Tick the "Send?" box on the people you want to invite (on this tab), then try again.', ui.ButtonSet.OK);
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

  const whyNot = r => !r.get(COL.EMAIL) ? 'no email' : !dayOf_(r) ? 'no Record By date' :
    r.get(COL.RECEIVED) ? 'already received' : r.get(COL.SENT) ? 'already invited' : '';
  const ready = picked.filter(r => !whyNot(r));
  const skipped = picked.filter(r => whyNot(r));
  const skipText = skipped.length ? '\n\nSkipping ' + skipped.length + ':\n' +
    skipped.slice(0, 10).map(r => '• ' + r.get(COL.NAME) + ' (' + whyNot(r) + ')').join('\n') : '';

  if (!ready.length) { ui.alert('Nothing to send', 'None of those rows are ready.' + skipText, ui.ButtonSet.OK); return; }

  const label = r => { const v = String(r.get(COL.PROMPT) || ''); return v && v.indexOf('\n') === -1 && v.length < 60 ? ' (' + v + ')' : ''; };
  const list = ready.slice(0, 15).map(r => '• ' + r.get(COL.NAME) + label(r) +
    ', by ' + fmt_(dayOf_(r)) + ', ' + orientOf_(r)).join('\n');
  const ok = ui.alert('Send ' + ready.length + ' invite(s) for ' + tab.cp.name + '?',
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
  return r.cp && r.cp.orientation ? r.cp.orientation : 'Either';
}

// ------------------------------------------------------------
// ➕ Add a person (form dialog)
// ------------------------------------------------------------
function showAddPerson() {
  const tabs = campaignTabs_(false);
  if (!tabs.length) { SpreadsheetApp.getUi().alert('Run ⚙️ Setup & troubleshooting → Set up / restyle sheet first.'); return; }
  const here = activeTab_(true);
  const presets = presets_().map(x => ({ name: x.name, for: norm_(x.for) }));
  const camps = tabs.map(t => ({ name: t.cp.name, label: String(t.sh.getRange(headerRow_(t.sh), headerMap_(t.sh)[norm_(COL.PROMPT)] + 1).getValue() || 'Prompt') }));
  const pick = here ? here.cp.name : camps[0].name;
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
    <p class="sub">Adds them to the bottom of the campaign's tab. Tick their Send? box when you're ready to invite them.</p>
    <label>Campaign</label><select id="campaign" onchange="fillPresets()">${camps.map(cp => `<option${cp.name === pick ? ' selected' : ''}>${esc_(cp.name)}</option>`).join('')}</select>
    <label>Name</label><input id="name" placeholder="First Last" autofocus>
    <label>Email</label><input id="email" type="email" placeholder="name@company.com">
    <label>Company <span>(optional, added to the file name)</span></label><input id="company">
    <div class="row">
      <div><label>Orientation</label><select id="orient"><option value="">Campaign default</option>${ORIENTATIONS.map(o => `<option>${o}</option>`).join('')}</select></div>
      <div><label>Record by</label><input id="date" type="date"></div>
    </div>
    <label id="presetLabel">Prompt</label>
    <select id="preset" onchange="document.getElementById('own').style.display=this.value==='__own'?'block':'none'"></select>
    <textarea id="own" rows="2" style="display:none;margin-top:6px" placeholder="Type their prompt (extra lines become bullet points)"></textarea>
    <div id="msg"></div>
    <div class="btns"><button class="cancel" onclick="google.script.host.close()">Cancel</button>
      <button class="go" id="go" onclick="submitForm()">Add person</button></div>
  <script>
    var PRESETS=${JSON.stringify(presets)}, CAMPS=${JSON.stringify(camps)};
    function v(id){return document.getElementById(id).value.trim()}
    function fillPresets(){
      var c=v('campaign'), cl=c.toLowerCase(), camp=CAMPS.filter(function(x){return x.name===c})[0]||{label:'Prompt'};
      var mine=PRESETS.filter(function(p){return !p.for||p.for===cl}); if(!mine.length) mine=PRESETS;
      document.getElementById('presetLabel').textContent=camp.label;
      var s=document.getElementById('preset');
      s.innerHTML='<option value="">The campaign\\'s prompt</option>'+mine.map(function(p){var o=document.createElement('option');o.textContent=p.name;return o.outerHTML}).join('')+'<option value="__own">✏️ Write my own…</option>';
      if(mine.length&&mine.every(function(p){return p.for===cl})) s.selectedIndex=1;
      document.getElementById('own').style.display='none';
    }
    fillPresets();
    function submitForm(){
      var msg=document.getElementById('msg'), go=document.getElementById('go');
      var data={name:v('name'),email:v('email'),company:v('company'),campaign:v('campaign'),orient:v('orient'),date:v('date'),custom:(v('preset')==='__own'?v('own'):v('preset'))};
      var missing=[['name','Name'],['email','Email'],['campaign','Campaign'],['date','Record by']].filter(function(f){return !data[f[0]]}).map(function(f){return f[1]});
      if(missing.length){msg.className='err';msg.textContent='Please fill in: '+missing.join(', ')+'.';return}
      go.disabled=true;msg.className='';msg.textContent='Adding…';
      google.script.run
        .withSuccessHandler(function(res){if(res.ok){google.script.host.close()}else{go.disabled=false;msg.className='err';msg.textContent=res.message}})
        .withFailureHandler(function(e){go.disabled=false;msg.className='err';msg.textContent=/authoriz/i.test(e.message)?'Google ran this as a different signed-in account. Try again from an Incognito window signed in only as the sheet owner, or type the row straight into the sheet.':e.message})
        .addPerson(data);
    }
    document.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.tagName!=='TEXTAREA')submitForm()});
  </script></body></html>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(460).setHeight(640), '🎬 Add a person');
}

/** Called from the dialog. Returns {ok, message}. */
function addPerson(data) {
  const name = String(data.name || '').trim();
  const email = String(data.email || '').trim();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, message: 'Please enter a name and a valid email.' };
  if (!data.campaign || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))) return { ok: false, message: 'Please pick a Campaign and a Record by date.' };
  if (data.orient && ORIENTATIONS.indexOf(data.orient) === -1) return { ok: false, message: 'Pick an orientation from the list.' };
  const cp = campaignFor_(data.campaign);
  const sh = cp && sheetOf_(cp);
  if (!sh) return { ok: false, message: 'Couldn\'t find the "' + data.campaign + '" tab. Run ⚙️ Setup & troubleshooting → Set up / restyle sheet.' };
  const custom = String(data.custom || '').trim().slice(0, 2000);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const existing = rows_(sh, cp);
    const dupe = existing.find(r => norm_(r.get(COL.EMAIL)) === norm_(email) && norm_(r.get(COL.PROMPT)) === norm_(custom));
    if (dupe) return { ok: false, message: email + ' is already on the ' + cp.name + ' tab' + (custom ? ' for ' + custom : '') + ' (row ' + dupe.row + ').' };

    const map = headerMap_(sh);
    if (map[norm_(COL.SEND)] === undefined) return { ok: false, message: 'Run ⚙️ Setup & troubleshooting → Set up / restyle sheet first.' };
    const HR = headerRow_(sh);
    const row = (existing.length ? existing[existing.length - 1].row : HR) + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), SPARE_ROWS);
    const width = sh.getLastColumn();
    if (row > HR + 1) sh.getRange(row - 1, 1, 1, width).copyTo(sh.getRange(row, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    const sendCell = sh.getRange(row, map[norm_(COL.SEND)] + 1);
    if (!sendCell.getDataValidation()) sendCell.insertCheckboxes();

    const put = (h, v) => sh.getRange(row, map[canon_(h)] + 1).setValue(v);
    put(COL.SEND, false);
    put(COL.NAME, name);
    put(COL.EMAIL, email);
    put(COL.COMPANY, String(data.company || '').trim());
    put(COL.ORIENT, data.orient || '');
    put(COL.PROMPT, custom);
    const [y, m, d] = String(data.date).split('-').map(Number);
    put(COL.DATE, new Date(y, m - 1, d));
    put(COL.STATUS, STATUS.NOT_INVITED);
    [COL.SENT, COL.RECEIVED, COL.REMINDERS, COL.LAST, COL.VIDEO, COL.TIMES, COL.EVENT_ID].forEach(h => { if (map[canon_(h)] !== undefined) sh.getRange(row, map[canon_(h)] + 1).clearContent(); });
    sh.getRange(row, 1, 1, width).clearNote();
    put(COL.TOKEN, newToken_({ e: norm_(email), n: norm_(name) }));
    SpreadsheetApp.flush();
    const styledTo = Number(PropertiesService.getScriptProperties().getProperty('STYLED_TO_' + sh.getSheetId())) || 0;
    if (row > styledTo - 5) { styleTab_(sh, cp); SpreadsheetApp.flush(); }

    const note = 'Added ' + name + ' to ' + cp.name + ' (row ' + row + '). Tick Send? when you\'re ready to invite them.';
    sh.activate();
    sh.setActiveRange(sh.getRange(row, map[norm_(COL.NAME)] + 1));
    toast_(note);
    return { ok: true, message: note };
  } finally {
    lock.releaseLock();
  }
}

function createInvite_(p) {
  const link = personalLink_(p);
  const cp = campaignOf_(p) || {};
  const ev = CalendarApp.getDefaultCalendar().createAllDayEvent('🎬 Record your video: ' + videoLabel_(cp, promptFor_(p, cp)), p.day, {
    description: inviteText_(p, link),
    location: link,
    guests: p.email,
    sendInvites: true,
  });
  return ev.getId();
}

// ------------------------------------------------------------
// Daily check: day-of email, reminders, escalation (every campaign tab that isn't archived)
// ------------------------------------------------------------
function dailyCheck() { stampHeartbeat_(); repairLinks_(); runCheck_(false); }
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
  ui.alert('🎬 Reminder check (all campaigns)', lines.join('\n'), ui.ButtonSet.OK);
}

/** Checks every row on every active campaign tab and sends whatever is due. Returns what it did. */
function runCheck_(manual) {
  const report = { sent: [], waiting: [], skipped: [] };
  const now = new Date();
  const dow = now.getDay();
  if (!manual && (dow === 0 || dow === 6)) return report; // no weekend nagging
  const escalated = [];

  campaignTabs_(false).forEach(t => {
    rows_(t.sh, t.cp).forEach(r => {
      const who = (String(r.get(COL.NAME) || '').trim() || ('Row ' + r.row)) + ' (' + t.cp.name + ')';
      try { checkRow_(r, who); } catch (err) { report.skipped.push(who + ': couldn\'t send (' + err.message + ')'); }
    });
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
      if (status.indexOf('Answered') !== 0) r.set(COL.STATUS, STATUS.DAY_OF);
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
    if (status.indexOf('Answered') !== 0) r.set(COL.STATUS, 'Reminder ' + n + ' sent');
    report.sent.push(who + ': nudge ' + n);
  }

  if (escalated.length) {
    MailApp.sendEmail({
      to: adminEmail_(),
      subject: '🎬 Video Portal: ' + escalated.length + ' person(s) need a personal ping',
      htmlBody: '<p>These people got every automated reminder and still haven\'t finished recording:</p><ul>' +
        escalated.map(p => '<li>' + esc_(p.name) + ' (' + esc_(p.email) + ', ' + esc_(p.campaign) + ')</li>').join('') +
        '</ul><p>' + sheetLink_() + '</p>',
      name: CONFIG.SENDER_NAME,
    });
  }
  if (dow === 1 && !manual) sendWeeklySummary_();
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
  if (!rows.length) { SpreadsheetApp.getUi().alert('On a campaign tab, click an invited row (Invited filled in, not received yet) first.'); return; }
  rows.forEach(r => {
    const day = dayOf_(r);
    if (!day || day > past) r.set(COL.DATE, new Date(past.getFullYear(), past.getMonth(), past.getDate()));
    if (r.get(COL.LAST) instanceof Date) r.set(COL.LAST, past);
  });
  toast_(rows.length + ' row(s) moved back 5 days. Now click "Run reminder check now" to send the next step.');
}

/** The rows selected on the campaign tab you're looking at ([] if you're on another tab). */
function selectedRows_() {
  const tab = activeTab_();
  if (!tab) return [];
  const sel = tab.sh.getActiveRange();
  const first = sel.getRow(), count = sel.getNumRows();
  return rows_(tab.sh, tab.cp).filter(r => r.row >= first && r.row < first + count);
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
  try { lines.push('Campaigns: ' + campaigns_().map(cp => cp.name + ' (' + (cp.format === 'steps' ? 'question by question' : 'one video') + ', ' + cp.seconds + 's, ' + cp.orientation + (sheetOf_(cp) ? '' : ', NO TAB') + ')').join(', ')); }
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

function sendWeeklySummary_() {
  const all = [];
  campaignTabs_(false).forEach(t => rows_(t.sh, t.cp).forEach(r => all.push(r)));
  if (!all.some(r => r.get(COL.SENT) && !r.get(COL.RECEIVED))) return; // nothing in flight: skip the email
  const count = s => all.filter(r => String(r.get(COL.STATUS) || '').indexOf(s) === 0).length;
  const received = all.filter(r => r.get(COL.RECEIVED)).length;
  const waiting = all.filter(r => r.get(COL.SENT) && !r.get(COL.RECEIVED));
  const html =
    '<p><b>' + received + ' of ' + all.length + '</b> videos received.</p>' +
    '<p>Invited, waiting: ' + waiting.length + ' · In reminders: ' + count('Reminder') +
    ' · Needs a human: ' + count(STATUS.NEEDS_HUMAN) + ' · Not invited yet: ' + all.filter(r => !r.get(COL.SENT)).length + '</p>' +
    (waiting.length ? '<p>Still waiting on:</p><ul>' + waiting.map(r =>
      '<li>' + esc_(r.get(COL.NAME)) + ', ' + esc_(r.cp.name) + ' (' + esc_(r.get(COL.STATUS)) + ')</li>').join('') + '</ul>' : '') +
    '<p>' + sheetLink_() + '</p>';
  MailApp.sendEmail({ to: adminEmail_(), subject: '🎬 Video Portal weekly: ' + received + '/' + all.length + ' received', htmlBody: html, name: CONFIG.SENDER_NAME });
}

function installDailyTrigger() {
  if (!checkSender_()) return;
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyCheck').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(CONFIG.DAILY_CHECK_HOUR).create();
  stampHeartbeat_();
  SpreadsheetApp.getUi().alert('Daily reminders are on',
    'Every weekday around ' + CONFIG.DAILY_CHECK_HOUR + ':00 ' + tz_() + ', for every campaign: morning-of emails, reminders, escalations.\n\nIt keeps running even when nobody has the sheet open.',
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
  if (rows.length) toast_('Marked ' + rows.length + ' as received.');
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
  const cp = campaignOf_(p) || {};
  const pr = promptFor_(p, cp);
  const qs = pr.questions || [];
  return [
    'Hi ' + p.first + '!',
    '',
    'We\'d love a short video from you for ' + videoLabel_(cp, pr) + '. Please record it by ' + dayPhrase_(p.day) +
      '. ' + effort_(pr) + ', and you can re-record as many times as you like.',
    '',
    '▶ RECORD HERE: ' + link,
    '',
    qs.length ? (pr.format === 'steps' ? 'Your questions (you\'ll record them one at a time):' : 'Your questions (one shows on screen at a time while you record):') : 'Your prompt:',
    qs.length ? null : pr.prompt,
  ].concat(qs.length ? qs.map((x, i) => (i + 1) + '. ' + x.q) : pr.points.map(x => '• ' + x)).concat([
    '',
    'Before you start:',
    '• ' + orientLine_(p.orient),
    '• Find a quiet spot with light in front of you, not behind you.',
    '• ' + limitLine_(cp, pr) + ' Just talk naturally; we\'ll handle the editing.',
    '• Open the link in Chrome, Edge or Safari and allow your camera + microphone.',
    CONFIG.EXTRA_NOTE ? '• ' + CONFIG.EXTRA_NOTE : null,
    '',
    'Thank you!',
    CONFIG.SENDER_NAME,
  ]).filter(l => l !== null).join('\n');
}

/** "Employee Awards 2026: Junkyard Dog" when a preset is picked, else the campaign name. */
function videoLabel_(cp, pr) { return (cp.name || 'Team Velocity') + (pr && pr.title ? ': ' + pr.title : ''); }
function effort_(pr) {
  const n = (pr.questions || []).length;
  if (!n) return 'It takes about 5 minutes';
  return pr.format === 'steps' ? 'It\'s ' + n + ' short questions, answered one at a time' : 'It\'s ' + n + ' questions in one take, about 10 minutes';
}
function limitLine_(cp, pr) {
  const lim = secondsLabel_(cp.seconds || 120);
  return pr.format === 'steps' && (pr.questions || []).length ? 'Each answer can be up to ' + lim + '.' : 'Keep it under ' + lim + '.';
}

function secondsLabel_(s) { s = Number(s) || 120; return s % 60 === 0 ? (s / 60) + ' minute' + (s === 60 ? '' : 's') : s + ' seconds'; }

function sendEmail_(p, kind, n) {
  const cp = campaignOf_(p) || { name: 'Team Velocity', prompt: '', points: [], seconds: 120 };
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
  const tips = '<p style="color:#555;font-size:13px">' + esc_(orientLine_(p.orient)) + ' · quiet spot, light in front of you · ' +
    esc_(limitLine_(cp, pr).replace(/\.$/, '').toLowerCase()) + ' · re-record as much as you like' + (CONFIG.EXTRA_NOTE ? ' · ' + esc_(CONFIG.EXTRA_NOTE) : '') + '</p>';
  const hi = '<p>Hi ' + esc_(p.first) + ',</p>';
  const partway = /^Answered/.test(String(p.status || '')) ? '<p><b>You\'re partway there (' + esc_(p.status.toLowerCase()) + ').</b> Your link picks up right where you left off.</p>' : '';
  const grab = qs.length ? '10' : '5';

  let subject, body;
  if (kind === 'invite') {
    subject = '🎬 Your video for ' + label;
    body = hi + '<p>We\'d love a short video from you for <b>' + esc_(label) + '</b>. Please record it by <b>' + esc_(dayPhrase_(p.day)) +
      '</b>. ' + esc_(effort_(pr)) + ', and you can watch it back and re-record as many times as you like.</p>' + prompt;
  } else if (kind === 'dayof') {
    subject = '🎬 Today\'s the day: your ' + label + ' video';
    body = hi + '<p>Today\'s the day to record your video for <b>' + esc_(label) + '</b>. Grab ' + grab + ' minutes whenever works for you.</p>' + partway + prompt;
  } else if (n === 1) {
    subject = '🎬 Quick nudge: your ' + label + ' video';
    body = hi + '<p>Looks like your date came and went. No worries! Your link still works. Grab ' + grab + ' minutes when you can:</p>' + partway + prompt;
  } else if (n < CONFIG.MAX_REMINDERS) {
    subject = '🎬 Still hoping to get your video';
    body = hi + '<p>Just checking in: we still need your video for <b>' + esc_(label) + '</b>. ' + esc_(effort_(pr)) + '.</p>' + partway + prompt;
  } else {
    subject = '🎬 Last call: your ' + label + ' video';
    body = hi + '<p>This is our last automated reminder. We\'d really love to include you, so please record this week if you can. ' +
      'If something\'s in the way, just reply and let us know.</p>' + partway + prompt;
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
 * Cleans up after rows that were cleared instead of deleted (on every campaign tab): leftover links and
 * notes in empty rows, a new person sitting on someone else's link, and new-take requests nobody owns.
 * Runs with the daily check, Set up / restyle, and before invites go out. Returns what it fixed.
 */
function repairLinks_() {
  const fixed = [];
  const live = {};
  try {
    campaignTabs_(true).forEach(t => {
      const sh = t.sh;
      const map = headerMap_(sh);
      const HR = headerRow_(sh);
      const tCol = map[norm_(COL.TOKEN)], nCol = map[norm_(COL.NAME)], eCol = map[norm_(COL.EMAIL)], sCol = map[norm_(COL.STATUS)];
      if (tCol === undefined || nCol === undefined) return;
      const last = sh.getLastRow();
      if (last <= HR) return;
      const where = ' (' + sh.getName() + ' row ';
      const vals = sh.getRange(HR + 1, 1, last - HR, sh.getLastColumn()).getValues();
      const named = v => String(v[nCol] || '').trim() || (eCol !== undefined && String(v[eCol] || '').trim());
      if (sCol !== undefined) {
        const notes = sh.getRange(HR + 1, sCol + 1, last - HR, 1).getNotes();
        vals.forEach((v, i) => { if (!named(v) && notes[i][0]) { sh.getRange(HR + 1 + i, sCol + 1).clearNote(); fixed.push('Cleared an old note in an empty row' + where + (HR + 1 + i) + ')'); } });
      }
      vals.forEach((v, i) => {
        const tok = String(v[tCol] || '').trim();
        if (!tok) return;
        if (!named(v)) {
          sh.getRange(HR + 1 + i, tCol + 1).clearContent();
          const ev = map[norm_(COL.EVENT_ID)];
          if (ev !== undefined) sh.getRange(HR + 1 + i, ev + 1).clearContent();
          fixed.push('Cleared a leftover link in an empty row' + where + (HR + 1 + i) + ')');
        } else live[tok] = String(sCol === undefined ? '' : v[sCol] || '');
      });
      rows_(sh, t.cp).forEach(r => {
        const tok = String(r.get(COL.TOKEN) || '').trim();
        if (tok && !tokenIsTheirs_(tok, r)) {
          delete live[tok]; const nt = ensureToken_(r); live[nt] = String(r.get(COL.STATUS) || '');
          if (sCol !== undefined) sh.getRange(r.row, sCol + 1).clearNote();
          fixed.push('Gave ' + r.get(COL.NAME) + ' a new link' + where + r.row + ' had someone else\'s)');
        }
      });
    });
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    Object.keys(all).forEach(k => {
      const m = k.match(/^REDO_(.+)$/);
      if (!m) return;
      const st = live[m[1]];
      if (st === undefined) { props.deleteProperty(k); fixed.push('Removed a new-take request for a deleted or archived row'); return; }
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
    campaign: r.cp ? r.cp.name : '',
    gid: r.cp ? r.cp.gid : null,
    orient: orientOf_(r),
    custom: String(r.get(COL.PROMPT) || '').trim(),
    status: String(r.get(COL.STATUS) || ''),
    day: dayOf_(r),
    token: ensureToken_(r),
  };
}

// ------------------------------------------------------------
// Campaigns (the control panel) and their tabs
// ------------------------------------------------------------
function campaignFromRow_(v, map) {
  const get = (h, i) => map ? (map[norm_(h)] === undefined ? '' : v[map[norm_(h)]]) : v[i];
  const secs = Math.round(Number(get(CAMP.SECONDS, 3)) || 120);
  const o = norm_(get(CAMP.ORIENT, 4));
  const closes = map ? get(CAMP.CLOSES) : null;
  return {
    name: String(get(CAMP.NAME, 0) || '').trim(),
    prompt: String(get(CAMP.PROMPT, 1) || '').trim(),
    points: String(get(CAMP.POINTS, 2) || '').split(/\r?\n/).map(x => x.replace(/^[-•*\s]+/, '').trim()).filter(Boolean),
    questions: map ? parseQuestions_(get(CAMP.QUESTIONS)) : [],
    format: formatOf_(get(CAMP.FORMAT, 5)) || 'one',
    seconds: Math.max(15, Math.min(600, secs)),
    orientation: o === 'vertical' ? 'Vertical' : o === 'horizontal' ? 'Horizontal' : 'Either',
    closes: closes instanceof Date ? new Date(closes.getFullYear(), closes.getMonth(), closes.getDate()) : null,
    gid: map && get(CAMP.GID) !== '' && get(CAMP.GID) != null ? Number(get(CAMP.GID)) : null,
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
  return campaigns_().find(cp => norm_(cp.name) === norm_(name)) || null;
}

/** A person's campaign: by its tab (rename-proof), else by name. */
function campaignOf_(p) {
  const all = campaigns_();
  return (p && p.gid != null && all.find(cp => cp.gid === Number(p.gid))) || all.find(cp => norm_(cp.name) === norm_(p && p.campaign)) || null;
}

/** The tab for a campaign (by its Tab ID). */
function sheetOf_(cp) {
  if (!cp || cp.gid == null || cp.gid === '') return null;
  const ss = SpreadsheetApp.getActive();
  if (ss.getSheetById) { try { const s = ss.getSheetById(Number(cp.gid)); if (s) return s; } catch (e) {} }
  return ss.getSheets().find(s => s.getSheetId() === Number(cp.gid)) || null;
}

/** [{sh, cp}] for every campaign that has a tab. Archived (hidden) tabs only when includeArchived. */
function campaignTabs_(includeArchived) {
  return campaigns_().map(cp => ({ cp: cp, sh: sheetOf_(cp) }))
    .filter(t => t.sh && (includeArchived || !t.sh.isSheetHidden()));
}

/** The campaign tab you're looking at, or null (with a pointer, unless quiet). */
function activeTab_(quiet) {
  const sh = SpreadsheetApp.getActive().getActiveSheet();
  const t = sh && campaignTabs_(true).find(x => x.sh.getSheetId() === sh.getSheetId());
  if (t) return t;
  if (!quiet) SpreadsheetApp.getUi().alert('Open a campaign\'s tab first',
    'This works on the campaign tab you\'re looking at (e.g. ' + (campaigns_()[0] || { name: 'Employee Awards 2026' }).name + '). Click its tab at the bottom, select the row(s), then try again.',
    SpreadsheetApp.getUi().ButtonSet.OK);
  return null;
}

/**
 * What one person sees: a Prompt Library preset if their Prompt/Award cell names one, else their own typed
 * prompt (first line = prompt, extra lines = points), else the campaign's. {first}, {name}, {company} filled in.
 * format: 'steps' (question by question) or 'one' (one video).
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
  const format = (preset && preset.format) || cp.format || 'one';
  const fill = s => String(s).replace(/\{\s*(first name|first|name|company|dealership)\s*\}/gi, (m, k) => {
    k = k.toLowerCase();
    const co = k === 'company' || k === 'dealership';
    if (who.demo) return co ? '[their company]' : k === 'name' ? '[their name]' : '[first name]';
    return co ? (who.company || 'your dealership') : k === 'name' ? (who.name || '') : (who.first || 'there');
  });
  return { prompt: fill(prompt), points: points.map(fill), title: preset ? preset.name : '',
           format: questions.length && format === 'steps' ? 'steps' : 'one',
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

function dayOf_(r) {
  const d = r.get(COL.DATE);
  if (!(d instanceof Date)) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function columnLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; }
function norm_(s) { return String(s || '').trim().toLowerCase(); }
/** A header's standard name ("Award" and "Custom Prompt" both mean the Prompt column). */
function canon_(h) { const n = norm_(h); return COL_ALIASES[n] || n; }

/** The header row: 1 when there's no banner, 2 on campaign tabs. */
function headerRow_(sh) {
  const top = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  return top.some(v => norm_(v) === norm_(COL.NAME)) ? 1 : 2;
}
function headerMap_(sh) { return headerMapAt_(sh, headerRow_(sh)); }
function headerMapAt_(sh, row) {
  const headers = sh.getRange(row, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  const map = {};
  headers.forEach((h, i) => { if (h !== '' && map[canon_(h)] === undefined) map[canon_(h)] = i; });
  return map;
}

/** Row wrappers for every row with a name: r.get(header), r.set(header, value), r.cp (its campaign). */
function rows_(sh, cp) {
  const map = headerMap_(sh);
  const HR = headerRow_(sh);
  const lastRow = sh.getLastRow();
  if (lastRow <= HR) return [];
  const values = sh.getRange(HR + 1, 1, lastRow - HR, sh.getLastColumn()).getValues();
  const nameCol = map[norm_(COL.NAME)];
  if (nameCol === undefined) throw new Error('Missing "' + COL.NAME + '" header on ' + sh.getName() + '. Run Set up / restyle sheet.');
  return values.map((vals, i) => ({
    row: i + HR + 1,
    sh: sh,
    cp: cp || null,
    get: h => { const c = map[canon_(h)]; return c === undefined ? '' : vals[c]; },
    set: (h, v) => {
      const c = map[canon_(h)];
      if (c === undefined) throw new Error('Missing "' + h + '" column on ' + sh.getName() + '. Run Set up / restyle sheet.');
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
//   start  → who they are, their campaign + prompt/questions, format, orientation, what's already saved
//   direct → fast route: a one-time Drive upload address; the page sends the video straight to Drive
//   saved  → fast route: confirms that upload, replaces the older take, updates the tracker
//   chunk  → backup route: one 3 MB piece, streamed straight into the Drive file (nothing is stitched here)
//   finish → backup route: "did the last piece land?" (if its reply got lost)
//   clip   → a piece of a saved video, so they can watch it back
//   log    → upload problems, for the "Recorder Log" tab
// Question by question: uploads carry `step` (the question number); each answer is its own file in the
// person's folder, and a new take of an answer replaces only that answer.
// ============================================================
const DEMO_TOKEN = 'demo';
const PIECE_BYTES = 3 * 1024 * 1024; // must match the page; a multiple of 256 KB, as Drive requires
const MARK = 'tvp:';                  // file description that ties a video to its owner's link (+ ":q3" for answer 3)
const CLIP_BYTES = 8 * 1024 * 1024;   // watch-back piece size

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

/** Token → who they are (searches every campaign tab, then the Archive). Cached 10 minutes for uploads. */
function whoIs_(token, body, fresh) {
  if (!token || token.length > 64) return null;
  if (token === DEMO_TOKEN) {
    const want = String(body && body.c || '').slice(0, 120); // 👀 Preview links name a campaign
    const cp = (want && campaignFor_(want)) || campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
    const o = norm_(body && body.o);
    return { token: token, name: 'Demo Person', first: 'there', company: '', campaign: cp.name, gid: cp.gid, demo: true,
             custom: String(body && body.p || '').slice(0, 120), // 👀 Prompt Library preview links name a preset
             orient: o === 'vertical' ? 'Vertical' : o === 'horizontal' ? 'Horizontal' : cp.orientation };
  }
  const cache = CacheService.getScriptCache();
  const hit = fresh ? null : cache.get('who_' + token); // the page load always re-reads the sheet (edits show up right away)
  if (hit) return JSON.parse(hit);
  let r = null, archived = false;
  for (const t of campaignTabs_(true)) {
    r = rows_(t.sh, t.cp).find(x => String(x.get(COL.TOKEN) || '').trim() === token) || null;
    if (r) { archived = t.sh.isSheetHidden(); break; } // a whole archived campaign = watch only
  }
  if (!r) { r = archivedRowOf_(token); archived = !!r; } // archived people can still watch their video
  if (!r || !tokenIsTheirs_(token, r)) return null;      // a leftover link from a cleared row opens nothing
  const name = String(r.get(COL.NAME) || '').trim();
  const cp = r.cp || campaignFor_(r.get(COL.CAMPAIGN)) || {};
  const who = { token: token, archived: archived, name: name, first: name.split(/\s+/)[0] || 'there',
                company: String(r.get(COL.COMPANY) || '').trim(), campaign: cp.name || String(r.get(COL.CAMPAIGN) || ''),
                gid: cp.gid != null ? cp.gid : null, orient: String(r.get(COL.ORIENT) || '').trim() || cp.orientation || 'Either',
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
  const key = who.gid != null ? 'CFOLDER_G' + who.gid : 'CFOLDER_' + norm_(name);
  const ids = [props.getProperty(key), props.getProperty('CFOLDER_' + norm_(name))];
  for (const id of ids) {
    if (!id) continue;
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) { if (!props.getProperty(key)) props.setProperty(key, id); return f; } } catch (err) {}
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const f = childFolder_(root, name);
    props.setProperty(key, f.getId());
    try { linkCampaignFolder_(who, f); } catch (e) { /* cosmetic */ }
    return f;
  } finally { lock.releaseLock(); }
}

/** Question by question: "<Campaign folder>/<Award - Name>" holds one file per answer. */
function personFolder_(who) {
  const props = PropertiesService.getScriptProperties();
  const key = 'PFOLDER_' + who.token;
  const id = props.getProperty(key);
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) {} }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const again = props.getProperty(key);
    if (again) { try { const f = DriveApp.getFolderById(again); if (!f.isTrashed()) return f; } catch (err) {} }
    const f = campaignFolder_(who).createFolder(baseName_(who));
    props.setProperty(key, f.getId());
    return f;
  } finally { lock.releaseLock(); }
}

/** Puts a 📁 link to the campaign's folder on the Campaigns tab. */
function linkCampaignFolder_(who, folder) {
  const cp = campaignOf_(who);
  if (!cp) return;
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  const c = headerMapAt_(sh, 1)[norm_(CAMP.FOLDER)];
  if (c === undefined) return;
  sh.getRange(cp.row, c + 1).setFormula('=HYPERLINK("' + folder.getUrl() + '","📁 Open")');
}

function safeName_(s) { return String(s || 'Unknown').replace(/[\\/:*?"<>|#%]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Unknown'; }

/** "Junkyard Dog - Pat Lee" / "Pat Lee - Sunrise Toyota" (preset first, so Drive groups them). */
function baseName_(who) {
  let title = '';
  try { title = promptFor_(who, campaignOf_(who) || {}).title; } catch (e) {}
  return safeName_((title ? title + ' - ' : '') + who.name + (who.company ? ' - ' + who.company : ''));
}

function stepOf_(b) { const n = Math.round(Number(b && b.step) || 0); return n >= 1 && n <= 50 ? n : 0; }
function markOf_(who, step) { return MARK + who.token + (step ? ':q' + step : ''); }

/** Saved files with this description in a folder, newest first. */
function filesMarked_(folder, mark) {
  const out = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed() || f.getDescription() !== mark) continue;
    out.push(f);
  }
  return out.sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime());
}

/** Where a take lives: the person's folder for answers (question by question), else the campaign folder. */
function folderFor_(who, step) { return step && !who.demo ? personFolder_(who) : campaignFolder_(who); }
function takesOf_(who, step) { return filesMarked_(folderFor_(who, step), markOf_(who, step)); }

/** Question by question: the newest saved file for each answer (null where there isn't one). */
function answersOf_(who, n) {
  if (who.demo) return new Array(n).fill(null);
  const id = PropertiesService.getScriptProperties().getProperty('PFOLDER_' + who.token);
  if (!id) return new Array(n).fill(null);
  let folder;
  try { folder = DriveApp.getFolderById(id); if (folder.isTrashed()) return new Array(n).fill(null); } catch (e) { return new Array(n).fill(null); }
  const newest = {};
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    const m = String(f.getDescription() || '').match(/^tvp:([A-Za-z0-9]+):q(\d+)$/);
    if (!m || m[1] !== who.token) continue;
    const q = Number(m[2]);
    if (!newest[q] || f.getDateCreated() > newest[q].getDateCreated()) newest[q] = f;
  }
  const out = [];
  for (let i = 1; i <= n; i++) out.push(newest[i] || null);
  return out;
}

function apiStart_(who) {
  const cp = campaignOf_(who) || campaigns_()[0] || campaignFromRow_(SEED_CAMPAIGN);
  const pr = promptFor_(who, cp);
  const steps = pr.format === 'steps';
  const info = f => f ? { size: f.getSize(), mime: f.getMimeType(), at: f.getDateCreated().getTime() } : null;
  let take = null, answers = null;
  if (steps) answers = answersOf_(who, pr.questions.length).map(info);
  else { campaignFolder_(who); take = who.demo ? null : info(takesOf_(who, 0)[0]); }
  const any = steps ? answers.some(Boolean) : !!take;
  if (who.archived && !any) return { ok: false, error: 'This video request has closed. Questions? Reply to your invite email.' };
  const lock = lockState_(who, true);
  return { ok: true, name: who.name, first: who.first, demo: !!who.demo,
           campaign: { name: cp.name, prompt: pr.prompt, points: pr.points, questions: pr.questions, title: pr.title, format: pr.format, seconds: cp.seconds },
           orientation: norm_(who.orient || cp.orientation || 'either'),
           take: take, answers: answers,
           received: lock.received, locked: lock.locked, closesLabel: lock.label, redo: redoOf_(who), direct: true };
}

/** Saved videos stay re-recordable until the campaign's Closes date (unless you ask them for a new take). */
function lockState_(who, fresh) {
  if (who.demo) return { received: false, locked: false, label: '' };
  if (who.archived) return { received: true, locked: true, label: '' }; // archived = watch only
  const cache = CacheService.getScriptCache();
  const key = 'lock_' + who.token;
  if (!fresh) { const hit = cache.get(key); if (hit) return JSON.parse(hit); }
  const r = rowOf_(who);
  const cp = campaignOf_(who);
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

/** File type for this take. */
function takeInfo_(who, b) {
  const ext = /^(mp4|webm|mov)$/.test(b.ext) ? b.ext : 'webm';
  const mime = /^video\/(mp4|webm|quicktime)/.test(b.mime || '') ? String(b.mime).split(';')[0] : 'video/' + ext;
  return { ext: ext, mime: mime };
}

/** Drive file name: "Junkyard Dog - Pat Lee - Q2.mp4", "Pat Lee - Sunrise Toyota (vertical).mp4" */
function takeName_(who, b) {
  const step = stepOf_(b);
  return baseName_(who) + (step ? ' - Q' + step : '') + (b.shape === 'vertical' ? ' (vertical)' : '') + '.' + takeInfo_(who, b).ext;
}

/** Opens a Drive resumable upload for this take. origin: the page's site (fast route) or none (backup route). */
function newUploadSession_(who, b, size, origin) {
  const v = takeInfo_(who, b);
  const step = stepOf_(b);
  const folder = folderFor_(who, step);
  const headers = {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
    'X-Upload-Content-Type': v.mime,
    'X-Upload-Content-Length': String(size),
  };
  if (origin) headers.Origin = origin; // lets the recording page (and only that site) send the bytes
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size', {
    method: 'post', contentType: 'application/json; charset=UTF-8', headers: headers, muteHttpExceptions: true,
    payload: JSON.stringify({ name: takeName_(who, b), mimeType: v.mime, parents: [folder.getId()], description: markOf_(who, step) }),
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
  return finishTake_(who, fileId, b);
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
    if (st.fileId) return finishTake_(who, st.fileId, b);
    if (st.next > start) return { ok: true, index: index };
    if (st.next < start) return { ok: false, missing: Math.floor(st.next / PIECE_BYTES) };
  }
  const v = takeInfo_(who, b);
  const res = UrlFetchApp.fetch(url, { method: 'put', contentType: v.mime, payload: bytes, muteHttpExceptions: true,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size } });
  const code = res.getResponseCode();
  if (code === 200 || code === 201) return finishTake_(who, JSON.parse(res.getContentText()).id, b);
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
  if (st.fileId) return finishTake_(who, st.fileId, b);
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

/** A take finished uploading: check it's theirs, retire the older take of the same thing, update the tracker. */
function finishTake_(who, fileId, b) {
  const step = stepOf_(b);
  const folder = folderFor_(who, step);
  const file = DriveApp.getFileById(fileId);
  let inFolder = false;
  const ps = file.getParents();
  while (ps.hasNext()) { if (ps.next().getId() === folder.getId()) inFolder = true; }
  if (!inFolder || file.getDescription() !== markOf_(who, step)) throw new Error('Upload not found');
  let replaced = 0;
  if (!who.demo) filesMarked_(folder, markOf_(who, step)).forEach(f => { if (f.getId() !== fileId) { f.setTrashed(true); replaced++; } });
  afterTake_(who, file, replaced, cleanMarks_(b && b.marks), step);
  return { ok: true, done: true, fileId: fileId, bytes: file.getSize(), step: step };
}

/**
 * One video: first video → Received ✅; a new take later → note on the row + an email to you.
 * Question by question: "Answered 3 of 6" until every answer is in, then Received ✅ (a redo after that → note + email).
 */
function afterTake_(who, file, replaced, marks, step) {
  if (who.demo) return;
  const times = step ? { line: '', note: '' } : questionTimes_(who, marks || []);
  let total = 0, answered = 0;
  if (step) {
    total = promptFor_(who, campaignOf_(who) || {}).questions.length;
    answered = answersOf_(who, Math.max(total, step)).filter(Boolean).length;
  }
  let wasReceived = false, nowReceived = false;
  withRowLock_(who, (r, sh) => {
    wasReceived = !!r.get(COL.RECEIVED);
    const map = headerMap_(sh);
    if (step) {
      const folder = personFolder_(who);
      const done = answered >= total;
      r.set(COL.VIDEO, '=HYPERLINK("' + folder.getUrl() + '","📁 ' + (done ? 'All ' + total + ' answers' : answered + ' of ' + total + ' answers') + '")');
      if (done) { if (!wasReceived) r.set(COL.RECEIVED, new Date()); r.set(COL.STATUS, STATUS.RECEIVED); nowReceived = true; }
      else if (!wasReceived) r.set(COL.STATUS, 'Answered ' + answered + ' of ' + total);
    } else {
      r.set(COL.VIDEO, '=HYPERLINK("' + file.getUrl() + '","▶ Watch")');
      if (!wasReceived) r.set(COL.RECEIVED, new Date());
      r.set(COL.STATUS, STATUS.RECEIVED);
      nowReceived = true;
      const tc = map[norm_(COL.TIMES)];
      if (tc !== undefined) sh.getRange(r.row, tc + 1).setValue(times.line).setNote(times.note);
    }
    if (wasReceived) {
      const cell = sh.getRange(r.row, map[norm_(COL.STATUS)] + 1);
      const stamp = Utilities.formatDate(new Date(), tz_(), 'M/d h:mm a');
      cell.setNote(((cell.getNote() || '') + '\n' + stamp + ': ' + (step ? 're-recorded Q' + step : 'recorded a new take')).trim());
    }
  });
  PropertiesService.getScriptProperties().deleteProperty('REDO_' + who.token); // any new take answers a new-take request
  CacheService.getScriptCache().remove('lock_' + who.token);
  if (wasReceived) {
    try {
      const what = step ? 're-recorded Q' + step : 'recorded a new take';
      MailApp.sendEmail({ to: adminEmail_(), name: CONFIG.SENDER_NAME, subject: '🎬 ' + who.name + ' ' + what,
        htmlBody: '<p><b>' + esc_(who.name) + '</b> ' + what + ' for <b>' + esc_(who.campaign) + '</b>.</p>' +
          '<p><a href="' + file.getUrl() + '">▶ Watch it in Drive</a>. If it\'s already in your cut, swap it in (the old take is in Drive\'s trash for 30 days).</p>' +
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
  try { qs = promptFor_(who, campaignOf_(who) || {}).questions; } catch (e) {}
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
      log.setTabColor(THEME.GRAY);
    }
    const clean = v => String(v == null ? '' : v).slice(0, 300);
    log.appendRow([new Date(), who.name, clean(who.campaign) + (b.step ? ' (Q' + stepOf_(b) + ')' : ''),
      b.where === 'ok' ? 'Saved ✅ (' + clean(b.route) + ')' : b.where === 'direct' ? 'Fast (straight to Drive)' : b.where === 'pieces' ? 'Backup (pieces)' : clean(b.where), clean(b.msg),
      clean(b.device), clean(b.browser), b.size ? Math.round(Number(b.size) / 1048576 * 10) / 10 : '', Number(b.attempt) || '', b.online ? 'yes' : 'no', b.hidden ? 'yes' : 'no']);
  } catch (err) { /* logging must never break uploads */ }
  return { ok: true };
}

/** Watch-back: one piece (base64) of a saved video (step = which answer, question by question). */
function apiClip_(who, b) {
  const offset = Math.max(0, Math.floor(Number(b.offset) || 0));
  const step = stepOf_(b);
  const take = step ? answersOf_(who, step)[step - 1] : takesOf_(who, 0)[0];
  if (!take) throw new Error('That video isn\'t saved yet.');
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

/** Their row, found by link token on their campaign's tab (row numbers shift when rows are deleted). */
function rowOf_(who) {
  const t = String(who && who.token || '');
  if (!t) return null;
  const cp = campaignOf_(who);
  const sh = sheetOf_(cp);
  if (sh) { const r = rows_(sh, cp).find(x => String(x.get(COL.TOKEN) || '').trim() === t); if (r) return r; }
  for (const tab of campaignTabs_(true)) {
    const r = rows_(tab.sh, tab.cp).find(x => String(x.get(COL.TOKEN) || '').trim() === t);
    if (r) return r;
  }
  return null;
}

function withRowLock_(who, fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { const r = rowOf_(who); if (r) fn(r, r.sh); } finally { lock.releaseLock(); }
}

// ------------------------------------------------------------
// Ask for a new take (works even after their video locks)
// ------------------------------------------------------------
function showRequestRedo() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const tab = activeTab_();
  if (!tab) return;
  const rows = selectedRows_();
  if (rows.length !== 1) { ui.alert('Click one person\'s row first.'); return; }
  const r = rows[0];
  if (!r.get(COL.SENT)) { ui.alert(r.get(COL.NAME) + ' hasn\'t been invited yet, so there\'s nothing to redo.'); return; }
  const a = ui.prompt('🔁 Ask ' + r.get(COL.NAME) + ' for a new take',
    'They get an email with their link, and their page asks for one more take (even if their video is locked).\n\n' +
    'Optional note to them (e.g. "The audio cut out on question 3. Could you record that one again?"):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const res = requestRedo(personFromRow_(r).token, a.getResponseText());
  if (!res.ok) ui.alert(res.message);
}

function requestRedo(token, note) {
  checkSender_(true);
  const r = rowOf_({ token: token });
  if (!r) return { ok: false, message: 'Couldn\'t find that person anymore.' };
  const p = personFromRow_(r);
  const cp = r.cp || { name: 'Team Velocity' };
  PropertiesService.getScriptProperties().setProperty('REDO_' + p.token, JSON.stringify({ note: String(note || '').trim().slice(0, 1000), at: Date.now() }));
  r.set(COL.STATUS, STATUS.NEW_TAKE);
  CacheService.getScriptCache().remove('lock_' + p.token);
  const link = personalLink_(p);
  MailApp.sendEmail({ to: p.email, name: CONFIG.SENDER_NAME, subject: '🎬 One more take? Your ' + videoLabel_(cp, promptFor_(p, cp)) + ' video',
    htmlBody: '<p>Hi ' + esc_(p.first) + ',</p><p>Thanks for your video! Could you record one more take? It only takes a few minutes.</p>' +
      (String(note || '').trim() ? '<p style="border-left:4px solid #0090b2;padding:8px 14px;background:#f2f4f8">' + esc_(String(note).trim()) + '</p>' : '') +
      '<p><a href="' + link + '" style="background:#0090b2;color:#fff;padding:13px 24px;border-radius:24px;text-decoration:none;font-weight:bold;display:inline-block">▶ RECORD A NEW TAKE</a></p>' });
  try { toast_('New-take request sent to ' + p.name + '.'); } catch (e) {}
  return { ok: true };
}

/** Menu: shows (and lets you copy) the selected row's personal recording link. */
function showSelectedLink() {
  const tab = activeTab_();
  if (!tab) return;
  const rows = selectedRows_();
  if (!rows.length) { SpreadsheetApp.getUi().alert('Click a person\'s row first.'); return; }
  const lines = rows.map(r => r.get(COL.NAME) + ' (' + orientOf_(r) + '):\n' + personalLink_(personFromRow_(r)));
  SpreadsheetApp.getUi().alert('Recording link', lines.join('\n\n') +
    '\n\nTry this campaign yourself any time (videos go to a _Demo Recordings folder):\n' +
    demoBase_() + '&c=' + encodeURIComponent(tab.cp.name), SpreadsheetApp.getUi().ButtonSet.OK);
}

// ------------------------------------------------------------
// 🗑️ Delete rows (campaign tab or Archive). Their videos stay in Drive; their link stops working.
// ------------------------------------------------------------
function deleteSelected() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActive();
  const active = ss.getActiveSheet();
  let sh, rows;
  if (active.getName() === CONFIG.ARCHIVE_SHEET) {
    sh = active;
    const sel = sh.getActiveRange();
    rows = rows_(sh).filter(r => r.row >= sel.getRow() && r.row < sel.getRow() + sel.getNumRows());
  } else {
    const tab = activeTab_(true);
    if (!tab) { ui.alert('Open a campaign\'s tab (or the Archive tab) first', 'Click the row(s) you want to delete, then try again.', ui.ButtonSet.OK); return; }
    sh = tab.sh;
    rows = selectedRows_();
  }
  if (!rows.length) { ui.alert('Click the row(s) you want to delete first.'); return; }
  const list = rows.slice(0, 12).map(r => '• ' + r.get(COL.NAME) + (r.get(COL.RECEIVED) ? ' (video received)' : r.get(COL.SENT) ? ' (invited)' : '')).join('\n');
  const ok = ui.alert('Delete ' + rows.length + ' row(s)?', list + (rows.length > 12 ? '\n…and ' + (rows.length - 12) + ' more' : '') +
    '\n\nTheir recording link stops working and reminders stop. Any videos they already sent stay in Drive.\n' +
    'Just finished with someone? 🗄️ Archive keeps them on file instead.', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const invited = rows.filter(r => String(r.get(COL.EVENT_ID) || '').trim() && !r.get(COL.RECEIVED));
  let cancel = false;
  if (CONFIG.SEND_CALENDAR_INVITE && invited.length) {
    cancel = ui.alert('Cancel their calendar invites too?', invited.length + ' of them still have a "Record your video" event on their calendar.\n\n' +
      'Yes = remove that event (Google normally sends them a cancellation).\nNo = leave it.', ui.ButtonSet.YES_NO) === ui.Button.YES;
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let cancelled = 0;
  const failed = [];
  try {
    if (cancel) invited.forEach(r => {
      try { const ev = CalendarApp.getDefaultCalendar().getEventById(String(r.get(COL.EVENT_ID)).trim()); if (ev) { ev.deleteEvent(); cancelled++; } }
      catch (err) { failed.push(r.get(COL.NAME)); }
    });
    const props = PropertiesService.getScriptProperties();
    clearWhoCache_(rows);
    rows.forEach(r => { const t = String(r.get(COL.TOKEN) || '').trim(); if (t) props.deleteProperty('REDO_' + t); });
    rows.map(r => r.row).sort((a, b) => b - a).forEach(row => sh.deleteRow(row));
  } finally { lock.releaseLock(); }
  toast_('Deleted ' + rows.length + ' row(s)' + (cancel ? ', cancelled ' + cancelled + ' calendar invite(s)' : '') + '.');
  if (failed.length) ui.alert('Couldn\'t cancel some calendar invites', failed.join('\n') + '\n\nRemove those events from your calendar by hand.', ui.ButtonSet.OK);
}

// ------------------------------------------------------------
// 🆕 New campaign
// ------------------------------------------------------------
function newCampaign() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('🆕 New campaign', 'Name it (e.g. "Dealer Testimonials Q1 2027"). It gets its own tab for people, ' +
    'and a row on the Campaigns tab for its prompt, questions and settings.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const name = a.getResponseText().replace(/\s+/g, ' ').trim().slice(0, 90);
  if (!name) return;
  if (campaignFor_(name)) { ui.alert('There\'s already a campaign called "' + name + '".'); return; }
  if ([CONFIG.CAMPAIGN_SHEET, CONFIG.LIBRARY_SHEET, CONFIG.ARCHIVE_SHEET, 'Recorder Log'].some(n => norm_(n) === norm_(name))) { ui.alert('Pick a different name (that one\'s taken by a built-in tab).'); return; }
  addCampaignRow_(name);
  ensureCampaignTabs_();
  const cp = campaignFor_(name);
  const sh = sheetOf_(cp);
  styleTab_(sh, cp);
  linkCampaignRow_(cp);
  orderTabs_();
  const panel = SpreadsheetApp.getActive().getSheetByName(CONFIG.CAMPAIGN_SHEET);
  panel.activate();
  panel.setActiveRange(panel.getRange(cp.row, headerMapAt_(panel, 1)[norm_(CAMP.PROMPT)] + 1));
  toast_('Made "' + name + '". Fill in its Prompt (and Questions/Format if it has them) here, then add people on its tab.');
}

// ------------------------------------------------------------
// 🗄️ Archive: finished people move to an "Archive" tab, or a whole campaign's tab is hidden.
// Archived people keep everything (video links, dates, notes). Their link still opens so they can watch
// their video, but they can't record a new take and they get no more reminders. Restore brings them back.
// Nothing is ever archived automatically.
// ------------------------------------------------------------
function archiveSelected() {
  if (!checkSender_()) return;
  const tab = activeTab_();
  if (!tab) return;
  archiveRows_(tab, selectedRows_(), 'the selected row(s)');
}

function archiveReceived() {
  if (!checkSender_()) return;
  const tab = activeTab_();
  if (!tab) return;
  archiveRows_(tab, rows_(tab.sh, tab.cp).filter(r => r.get(COL.RECEIVED)), 'everyone on ' + tab.cp.name + ' whose video is in');
}

function archiveRows_(tab, rows, what) {
  const ui = SpreadsheetApp.getUi();
  if (!rows.length) { ui.alert('Nothing to archive', 'No rows matched ' + what + '.', ui.ButtonSet.OK); return; }
  const waiting = rows.filter(r => !r.get(COL.RECEIVED)).length;
  const list = rows.slice(0, 12).map(r => '• ' + r.get(COL.NAME) + (r.get(COL.RECEIVED) ? '' : '  (not finished: their link will close)')).join('\n');
  const ok = ui.alert('Archive ' + rows.length + ' row(s)?', list + (rows.length > 12 ? '\n…and ' + (rows.length - 12) + ' more' : '') +
    '\n\nThey move to the Archive tab with everything intact. Videos stay in Drive. No more reminders.' +
    (waiting ? '' : ' Their links still open to watch their video.'), ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const arc = archiveSheet_();
    const n = moveRows_(tab.sh, arc, rows, { campaign: tab.cp.name });
    styleArchive_();
    clearWhoCache_(rows);
    toast_('Archived ' + n + ' row(s). Find them on the Archive tab.');
  } finally { lock.releaseLock(); }
}

/** Hides the campaign tab you're on. Its people keep watch-only links; no more reminders. */
function archiveCampaign() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const tab = activeTab_();
  if (!tab) return;
  const people = rows_(tab.sh, tab.cp);
  const open = people.filter(r => !r.get(COL.RECEIVED)).length;
  const ok = ui.alert('Archive the whole "' + tab.cp.name + '" campaign?',
    people.length + ' people. Its tab gets hidden, reminders stop, and everyone\'s link becomes watch-only' +
    (open ? ' (' + open + ' haven\'t finished: their links will close)' : '') + '.\n\n' +
    'Nothing is deleted. Bring it back any time: 🗄️ Archive → Restore an archived campaign.', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const ss = SpreadsheetApp.getActive();
  ss.setActiveSheet(ss.getSheetByName(CONFIG.CAMPAIGN_SHEET));
  tab.sh.hideSheet();
  clearWhoCache_(people);
  linkCampaignRow_(tab.cp);
  toast_('"' + tab.cp.name + '" is archived (its tab is hidden).');
}

function restoreCampaign() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const hidden = campaignTabs_(true).filter(t => t.sh.isSheetHidden());
  if (!hidden.length) { ui.alert('No archived campaigns.'); return; }
  const a = ui.prompt('Restore an archived campaign', 'Type its name:\n\n' + hidden.map(t => '• ' + t.cp.name).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const t = hidden.find(x => norm_(x.cp.name) === norm_(a.getResponseText()));
  if (!t) { ui.alert('Couldn\'t find an archived campaign called "' + a.getResponseText().trim() + '".'); return; }
  t.sh.showSheet();
  clearWhoCache_(rows_(t.sh, t.cp));
  linkCampaignRow_(t.cp);
  t.sh.activate();
  toast_('"' + t.cp.name + '" is back.');
}

function restoreSelected() {
  if (!checkSender_()) return;
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActive();
  const arc = ss.getSheetByName(CONFIG.ARCHIVE_SHEET);
  const sh = ss.getActiveSheet();
  if (!arc || sh.getName() !== CONFIG.ARCHIVE_SHEET) { ui.alert('Go to the Archive tab and select the row(s) to bring back first.'); return; }
  const sel = sh.getActiveRange();
  const rows = rows_(arc).filter(r => r.row >= sel.getRow() && r.row < sel.getRow() + sel.getNumRows());
  if (!rows.length) { ui.alert('Select the row(s) to bring back first.'); return; }
  const groups = {};
  const missing = [];
  rows.forEach(r => {
    const cp = campaignFor_(r.get(COL.CAMPAIGN));
    if (!cp || !sheetOf_(cp)) { missing.push(r.get(COL.NAME) + ' (' + (r.get(COL.CAMPAIGN) || 'no campaign') + ')'); return; }
    (groups[cp.name] = groups[cp.name] || { cp: cp, rows: [] }).rows.push(r);
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let n = 0, last = null;
  try {
    // bottom-up across groups so row numbers on the Archive tab stay valid while moving
    Object.keys(groups).forEach(k => {
      const g = groups[k];
      const tab = sheetOf_(g.cp);
      const fresh = rows_(arc).filter(r => g.rows.some(x => x.get(COL.TOKEN) === r.get(COL.TOKEN) && x.get(COL.NAME) === r.get(COL.NAME)));
      n += moveRows_(arc, tab, fresh);
      clearWhoCache_(fresh);
      const styledTo = Number(PropertiesService.getScriptProperties().getProperty('STYLED_TO_' + tab.getSheetId())) || 0;
      const end = rows_(tab, g.cp).slice(-1)[0];
      if (end && end.row > styledTo - 5) styleTab_(tab, g.cp);
      last = tab;
    });
  } finally { lock.releaseLock(); }
  if (last) last.activate();
  toast_('Restored ' + n + ' row(s).');
  if (missing.length) ui.alert('Some rows stayed in the Archive', 'Their campaign has no tab anymore:\n' + missing.join('\n'), ui.ButtonSet.OK);
}

/** The Archive tab (made the first time). */
function archiveSheet_() {
  const ss = SpreadsheetApp.getActive();
  let arc = ss.getSheetByName(CONFIG.ARCHIVE_SHEET);
  if (arc) return arc;
  arc = ss.insertSheet(CONFIG.ARCHIVE_SHEET, ss.getNumSheets());
  arc.getRange(1, 1, 1, ARCHIVE_LAYOUT.length).setValues([ARCHIVE_LAYOUT.map(c => c[0])]);
  styleArchive_();
  return arc;
}

/** Styles the Archive tab like a campaign tab (plus a Campaign column, minus Send?). Safe to re-run. */
function styleArchive_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.ARCHIVE_SHEET);
  if (!sh) return;
  let map = headerMapAt_(sh, 1);
  if (map[norm_(COL.SEND)] !== undefined) { sh.deleteColumn(map[norm_(COL.SEND)] + 1); }
  orderColumns_(sh, ARCHIVE_LAYOUT);
  map = headerMapAt_(sh, 1);
  const c = h => map[canon_(h)] + 1;
  sh.getRange(1, c(COL.PROMPT)).setValue(COL.PROMPT);
  const width = ARCHIVE_LAYOUT.length;
  const lastRow = Math.max(sh.getLastRow() + SPARE_ROWS, 50);
  if (sh.getMaxRows() < lastRow) sh.insertRowsAfter(sh.getMaxRows(), lastRow - sh.getMaxRows());
  const n = lastRow - 1;
  const body = sh.getRange(2, 1, n, width);
  sh.setHiddenGridlines(true);
  sh.setTabColor(THEME.GRAY);
  sh.getRange(1, 1, lastRow, width).setFontFamily(THEME.FONT).setVerticalAlignment('middle');
  body.setFontColor(THEME.NAVY).setFontSize(10).clearDataValidations()
      .setBorder(null, null, true, null, null, true, THEME.LINE, SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeights(2, n, 30);
  const groupColor = { people: [THEME.TEAL_DARK, '#FFFFFF'], schedule: [THEME.TEAL, '#FFFFFF'], track: [THEME.NAVY, '#FFFFFF'] };
  sh.setRowHeight(1, 42);
  ARCHIVE_LAYOUT.forEach(([h, group, w]) => {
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

/**
 * Copies rows (values, ▶ Watch links, notes) to another tab by column name, then deletes them here.
 * extra: values for columns the source doesn't have (e.g. {campaign} when archiving).
 */
function moveRows_(from, to, rows, extra) {
  const fromMap = headerMap_(from);
  const toHR = headerRow_(to);
  const toHeaders = to.getRange(toHR, 1, 1, to.getLastColumn()).getValues()[0];
  const toIsTab = to.getName() !== CONFIG.ARCHIVE_SHEET;
  // Columns the target is missing get added at the end (never Send? on the Archive, never Campaign on a campaign tab)
  Object.keys(fromMap).forEach(h => {
    if (h === norm_(COL.SEND) && !toIsTab) return;
    if (h === norm_(COL.CAMPAIGN) && toIsTab) return;
    if (!toHeaders.some(x => canon_(x) === h)) { const name = from.getRange(headerRow_(from), fromMap[h] + 1).getValue(); to.getRange(toHR, toHeaders.length + 1).setValue(name); toHeaders.push(name); }
  });
  const width = from.getLastColumn();
  const existing = rows_(to);
  let next = (existing.length ? existing[existing.length - 1].row : toHR) + 1;
  const done = [];
  rows.forEach(r => {
    const vals = from.getRange(r.row, 1, 1, width).getValues()[0];
    const forms = from.getRange(r.row, 1, 1, width).getFormulas()[0];
    const notes = from.getRange(r.row, 1, 1, width).getNotes()[0];
    const pick = (arr, h) => { const c = fromMap[canon_(h)]; return c === undefined ? '' : arr[c]; };
    const out = toHeaders.map(h => {
      const k = canon_(h);
      if (k === norm_(COL.SEND)) return toIsTab ? false : '';
      if (fromMap[k] === undefined) return extra && k === norm_(COL.CAMPAIGN) ? extra.campaign || '' : '';
      return pick(forms, h) || pick(vals, h);
    });
    if (next > to.getMaxRows()) to.insertRowsAfter(to.getMaxRows(), SPARE_ROWS);
    to.getRange(next, 1, 1, out.length).setValues([out]);
    to.getRange(next, 1, 1, out.length).setNotes([toHeaders.map(h => pick(notes, h) || '')]);
    next++;
    done.push(r.row);
  });
  done.sort((a, b) => b - a).forEach(row => from.deleteRow(row));
  return done.length;
}

/** An archived person's row (Archive tab), found by link token. */
function archivedRowOf_(token) {
  const arc = SpreadsheetApp.getActive().getSheetByName(CONFIG.ARCHIVE_SHEET);
  if (!arc || arc.getLastRow() < 2) return null;
  const r = rows_(arc).find(x => String(x.get(COL.TOKEN) || '').trim() === token) || null;
  if (r) r.cp = campaignFor_(r.get(COL.CAMPAIGN));
  return r;
}

function clearWhoCache_(rows) {
  const c = CacheService.getScriptCache();
  rows.forEach(r => { const t = String(r.get(COL.TOKEN) || ''); if (t) { c.remove('who_' + t); c.remove('lock_' + t); } });
}
