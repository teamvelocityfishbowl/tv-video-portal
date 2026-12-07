/* Team Velocity Video Portal
 * One prompt, one video: camera check → read the prompt → 3-2-1 → record (stops itself at the time
 * limit) → watch it back → use it or re-record. The video uploads in the background and lands in the
 * campaign's Drive folder. Built on the Fishbowl Recorder's engine (pre/post-roll, phone safety net,
 * two upload routes), with orientation rules set per person in the tracker sheet.
 * No build step and no libraries: plain browser JavaScript.
 */
(() => {
  'use strict';

  const CFG = Object.assign({ backendUrl: '', videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 }, window.TVP_CONFIG || {});
  const params = new URLSearchParams(location.search);
  const TOKEN = (params.get('t') || '').trim();
  const PREVIEW = !CFG.backendUrl; // no backend configured → local preview, nothing uploads
  const CHUNK_BYTES = 3 * 1024 * 1024; // backup route piece size: a multiple of 256 KB, as Drive requires
  const STEP = { id: 'V' };            // one video per person

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');
  const S = {
    who: null, campaign: null, orient: 'either',
    stream: null, mime: '', ext: 'webm',
    rec: null, parts: [], blob: null, blobUrl: '', timers: [], shape: '',
    queue: [], uploading: false, uploadErr: '', savedCount: 0, waiters: [], pct: -1, fails: 0,
    hasTake: false, localUrl: '', screen: 'loading', audioCtx: null, meterRaf: 0,
    marks: [], recAt: 0, // one video with questions: [{q, t}] = question number + seconds into the video when it came up
    answers: [], step: 0, locals: {}, // question by question: what's saved per answer, the current question, local copies
  };
  const questions = () => (S.campaign && S.campaign.questions) || [];
  /** Question by question: one clip per question (vs one video, maybe with a Next question button). */
  const stepMode = () => !!(S.campaign && S.campaign.format === 'steps' && questions().length);
  const queuedFor = (n) => S.queue.find((q) => q.step === n);
  /** 'saved' | 'saving' | '' for answer n (1-based). */
  const answerState = (n) => queuedFor(n) ? 'saving' : (S.answers[n - 1] ? 'saved' : '');
  /** The next question (0-based) without an answer, starting at `from` and wrapping around; -1 when all are done. */
  function nextOpen(from) {
    const n = questions().length;
    for (let k = 0; k < n; k++) { const i = (from + k) % n; if (!answerState(i + 1)) return i; }
    return -1;
  }

  const ARROW = '<svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M12 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="#fff"/></svg>';

  // Official logo if it's been added to assets/, otherwise the wordmark
  (() => {
    const img = $('#brandLogo');
    const useLogo = () => { img.hidden = false; $('#brandWord').hidden = true; };
    if (img.complete && img.naturalWidth) useLogo(); // already loaded before this script ran
    else {
      img.addEventListener('load', useLogo);
      img.addEventListener('error', () => img.remove());
    }
  })();

  if (PREVIEW) {
    const bar = document.createElement('div');
    bar.className = 'preview-bar';
    bar.innerHTML = '⚠️ <b>PREVIEW MODE</b>: nothing you record is saved. The backend URL is missing from src/config.js.';
    document.body.prepend(bar);
  }

  // ---------------------------------------------------------------- utils
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clearTimers = () => { S.timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); S.timers = []; };
  const mmss = (sec) => { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
  const limitLabel = (sec) => sec % 60 === 0 ? `${sec / 60} minute${sec === 60 ? '' : 's'}` : sec >= 60 ? mmss(sec) : `${sec} seconds`;

  function show(name, html) {
    clearTimers();
    // Leaving the record screen mid-recording (or mid-countdown): drop that take
    if (S.rec && S.rec.state !== 'inactive' && name !== 'record') { S.rec.onstop = null; try { S.rec.stop(); } catch (e) {} keepAwake(false); }
    S.screen = name;
    app.innerHTML = `<section class="screen screen-${name}" data-screen="${name}">${html}</section>`;
    window.scrollTo(0, 0);
    updateRotate();
    return app.firstElementChild;
  }

  let toastTimer = null;
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4500);
  }

  // ---------------------------------------------------------------- backend
  async function api(action, data = {}) {
    if (PREVIEW) return previewApi(action, data);
    const res = await fetch(CFG.backendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // simple request: no CORS preflight
      body: JSON.stringify(Object.assign({ action, t: TOKEN }, TOKEN === 'demo' ? { c: params.get('c') || '', p: params.get('p') || '', o: params.get('o') || '' } : {}, data)),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error('Server responded ' + res.status);
    const json = await res.json();
    if (!json.ok && json.missing === undefined) throw new Error(json.error || 'Something went wrong');
    return json;
  }

  async function previewApi(action) {
    await sleep(action === 'chunk' ? 200 : 300);
    if (action === 'start') {
      const o = (params.get('o') || 'either').toLowerCase();
      return { ok: true, name: 'Preview Person', first: 'there', demo: true, received: false, locked: false, take: null, redo: null,
        orientation: ['horizontal', 'vertical', 'either'].indexOf(o) >= 0 ? o : 'either',
        answers: [],
        campaign: params.get('q') ? { name: 'Employee Awards 2026', title: 'Employee of the Year', seconds: 600, prompt: 'Take your time and talk naturally.', points: [],
          format: params.get('q') === 'steps' ? 'steps' : 'one',
          questions: [{ q: 'What makes this person a great team member?' }, { q: 'Why should this person be Employee of the Year?' },
            { q: 'Which of our core values does this person display?', hint: 'Teamwork · Empower · Accountability · Mutual Respect · Serve' }] }
        : { name: 'Employee Awards 2026', seconds: 120,
          prompt: 'Congratulations! In your own words, tell us what this award means to you and who helped you get here.',
          points: ['Your name and your role at Team Velocity', 'A moment from this year you are proud of', 'Who you want to thank'] } };
    }
    if (action === 'chunk') return { ok: true };
    if (action === 'finish') return { ok: true, done: true };
    if (action === 'direct') return { ok: false, error: 'Preview mode' };
    return { ok: true };
  }

  async function withRetry(fn, tries = 5) {
    let last;
    for (let i = 0; i < tries; i++) {
      try { return await fn(); } catch (err) { last = err; await sleep(1500 * Math.pow(2, i)); }
    }
    throw last;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  /** Tells the video team what went wrong (shows up in the tracker's "Recorder Log" tab). */
  let logged = 0;
  function report(where, err, extra) {
    if (PREVIEW || logged++ > 25) return;
    const ua = navigator.userAgent;
    const device = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Other';
    const browser = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : 'Other';
    api('log', Object.assign({ where, msg: String((err && err.message) || err).slice(0, 300), device, browser,
      online: navigator.onLine, hidden: document.hidden }, extra || {})).catch(() => {});
  }

  // ---------------------------------------------------------------- upload safety net
  // The video is kept on the device (IndexedDB) until Drive confirms it, so a closed tab, a phone that
  // went to sleep, or a crash never loses it: it finishes on the next visit.
  const STORE = 'tvp-pending';
  function db() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(STORE, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('takes', { keyPath: 'key' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  async function dbDo(mode, fn) {
    const d = await db();
    if (!d) return null;
    return new Promise((resolve) => {
      try {
        const tx = d.transaction('takes', mode);
        const r = fn(tx.objectStore('takes'));
        tx.oncomplete = () => resolve(r && r.result !== undefined ? r.result : true);
        tx.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  const savePending = (item) => {
    item.key = TOKEN + ':' + (item.step || 0) + ':' + Date.now();
    return dbDo('readwrite', (st) => st.put({ key: item.key, token: TOKEN, blob: item.blob, mime: item.mime, ext: item.ext, shape: item.shape, marks: item.marks || [], step: item.step || 0, at: Date.now() }));
  };
  const dropPending = (key) => (key ? dbDo('readwrite', (st) => st.delete(key)) : null);
  const listPending = () => dbDo('readonly', (st) => st.getAll());

  /** Re-queues takes from an earlier visit that never finished uploading (newest per answer, only if nothing newer is saved). */
  async function resumePending() {
    const all = ((await listPending()) || []).filter((p) => p.token === TOKEN && p.blob).sort((a, b) => b.at - a.at);
    const seen = {};
    all.forEach((p) => {
      const step = stepMode() ? (p.step || 0) : 0;
      const saved = step ? S.answers[step - 1] : (S.who && S.who.take);
      if ((stepMode() && !step) || seen[step] || (saved && saved.at && saved.at > p.at)) { dropPending(p.key); return; }
      seen[step] = true;
      S.queue.push({ blob: p.blob, mime: p.mime, ext: p.ext, shape: p.shape, marks: p.marks || [], step: step || undefined, key: p.key, resumed: true });
      S.hasTake = true;
      if (step) S.locals[step] = S.locals[step] || URL.createObjectURL(p.blob);
      else if (!S.localUrl) S.localUrl = URL.createObjectURL(p.blob);
    });
    if (S.queue.length) { updatePill(); pump(); }
  }

  // ---------------------------------------------------------------- upload queue
  function enqueue(item) {
    if (!item.blob || item.blob.size < 1000) { report('record', 'Empty recording skipped', { size: item.blob ? item.blob.size : 0 }); return false; }
    // A newer take replaces one of the same thing that's still waiting (the one uploading right now finishes first)
    S.queue = S.queue.filter((q, i) => { if (i === 0 && S.uploading) return true; if ((q.step || 0) !== (item.step || 0)) return true; dropPending(q.key); return false; });
    S.queue.push(item);
    savePending(item);
    updatePill();
    keepAwake(true);
    pump();
    return true;
  }

  async function pump() {
    if (S.uploading) return;
    S.uploading = true;
    while (S.queue.length) {
      const item = S.queue[0];
      try {
        const res = await uploadTake(item);
        S.queue.shift();
        dropPending(item.key);
        S.savedCount++;
        if (item.step) S.answers[item.step - 1] = { size: item.blob.size, at: Date.now(), fileId: res && res.fileId };
        if (S.screen === 'overview') refreshOverview();
        S.pct = -1; S.uploadErr = ''; S.fails = 0;
      } catch (err) {
        S.uploadErr = err.message || String(err);
        S.fails++;
        updatePill();
        // keep trying (never drop the video), backing off a little; jump in early if the network returns
        await new Promise((r) => { const t = setTimeout(r, Math.min(30000, 3000 * S.fails)); S.wake = () => { clearTimeout(t); r(); }; });
        S.wake = null;
      }
      updatePill();
    }
    S.uploading = false;
    updatePill();
    keepAwake(false);
    S.waiters.splice(0).forEach((w) => w());
  }
  window.addEventListener('online', () => S.wake && S.wake());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.wake) S.wake(); });
  const idle = () => (S.queue.length || S.uploading ? new Promise((r) => S.waiters.push(r)) : Promise.resolve());

  /** Fast route (straight to Drive) twice, then the backup route twice, alternating until one works. */
  async function uploadTake(item) {
    item.tries = (item.tries || 0) + 1;
    const useDirect = S.who && S.who.direct && Math.ceil(item.tries / 2) % 2 === 1;
    try {
      const r = useDirect ? await uploadDirect(item) : await uploadChunked(item);
      if (item.tries > 1 || item.resumed) report('ok', 'Saved after ' + item.tries + ' tries' + (item.resumed ? ' (finished on a later visit)' : ''), { size: item.blob.size, attempt: item.tries, route: useDirect ? 'fast' : 'backup', step: item.step });
      return r;
    } catch (err) {
      report(useDirect ? 'direct' : 'pieces', err, { size: item.blob.size, attempt: item.tries, step: item.step });
      throw err;
    }
  }

  async function uploadDirect({ blob, mime, ext, shape, marks, step }) {
    const s = await withRetry(() => api('direct', { size: blob.size, mime, ext, shape, step, origin: location.origin }), 2);
    const file = await putToDrive(s.uploadUrl, blob, mime);
    return withRetry(() => api('saved', { fileId: file.id, marks: marks || [], step }));
  }

  /** PUTs the video to Drive. Gives up (so the other route can try) if there's no progress for 45 s. */
  function putToDrive(url, blob, mime) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let last = Date.now();
      const watch = setInterval(() => { if (Date.now() - last > 45000) { clearInterval(watch); xhr.abort(); reject(new Error('Upload stalled')); } }, 5000);
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', (mime || 'video/webm').split(';')[0]);
      xhr.upload.onprogress = (e) => { last = Date.now(); if (e.lengthComputable) { S.pct = Math.round((e.loaded / e.total) * 100); updatePill(); } };
      xhr.onload = () => {
        clearInterval(watch);
        let json = null;
        try { json = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && json && json.id) resolve(json);
        else reject(new Error('Drive responded ' + xhr.status + ' ' + String(xhr.responseText || '').slice(0, 120)));
      };
      xhr.onerror = () => { clearInterval(watch); reject(new Error('Upload blocked or offline')); };
      xhr.onabort = () => clearInterval(watch);
      xhr.send(blob);
    });
  }

  /**
   * Backup route: 3 MB pieces through the tracker script, which streams each one straight into the
   * Drive file (nothing is stitched together in the script, so long videos are fine). Pieces go in
   * order; if the server says it's missing one, we resume from there.
   */
  async function uploadChunked({ blob, mime, ext, shape, marks, step }) {
    marks = marks || [];
    const total = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
    const uploadId = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const piece = (i) => blobToBase64(blob.slice(i * CHUNK_BYTES, Math.min(blob.size, (i + 1) * CHUNK_BYTES)));
    let i = 0;
    for (let round = 0; round < 8; round++) {
      while (i < total) {
        const data = await piece(i);
        const r = await withRetry(() => api('chunk', { uploadId, index: i, total, size: blob.size, mime, ext, shape, marks, step, data }), 4);
        if (r.missing !== undefined) { i = r.missing; continue; }
        if (r.done) return r;
        i++;
        S.pct = Math.round((i / total) * 100); updatePill();
      }
      // Every piece sent but the last reply got lost: ask where things stand
      const f = await withRetry(() => api('finish', { uploadId, total, size: blob.size, marks, step }), 4);
      if (f.done) return f;
      if (f.missing !== undefined) { i = f.missing; continue; }
      throw new Error(f.error || 'Could not save');
    }
    throw new Error('Could not save after several tries');
  }

  function updatePill() {
    const pill = $('#uploadPill');
    pill.classList.remove('ok', 'err');
    const n = S.queue.length;
    const pct = S.pct > 0 && S.pct < 100 ? ` ${S.pct}%` : '';
    if (n) {
      pill.hidden = S.screen === 'saving';
      if (S.uploadErr) { pill.classList.add('err'); $('#uploadText').textContent = 'Connection hiccup, retrying…'; }
      else $('#uploadText').textContent = (S.queue[0].step ? `Saving answer ${S.queue[0].step}…` : 'Saving your video…') + pct + (n > 1 ? ` (+${n - 1} waiting)` : '');
    } else if (S.savedCount) {
      pill.hidden = S.screen === 'saving' || S.screen === 'done';
      pill.classList.add('ok');
      $('#uploadText').textContent = stepMode() ? 'Answer saved' : 'Video saved';
      clearTimeout(updatePill.t);
      updatePill.t = setTimeout(() => { if (!S.queue.length) pill.hidden = true; }, 3500);
    } else pill.hidden = true;
    // The big progress bar on the saving screen
    const bar = $('#saveBar'), txt = $('#savePct');
    let all = S.pct > 0 ? S.pct : 0;
    if (n && S.batchBytes) {
      const left = S.queue.reduce((t, q) => t + (q.blob ? q.blob.size : 0), 0) - (S.pct > 0 ? (S.pct / 100) * (S.queue[0].blob ? S.queue[0].blob.size : 0) : 0);
      all = Math.round(Math.max(0, Math.min(100, (1 - left / S.batchBytes) * 100)));
    }
    if (bar) bar.style.width = (n ? Math.max(4, all) : 100) + '%';
    const what = n > 1 ? ` · ${n} ${stepMode() ? 'answers' : 'videos'} to go` : '';
    if (txt) txt.textContent = n ? (S.uploadErr ? 'Connection hiccup, retrying… (your recordings are safe on this device)' : `Uploading… ${all}%${what}`) : 'Done! Everything is saved.';
  }

  window.addEventListener('beforeunload', (e) => {
    if (S.queue.length || S.uploading) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------------------------------------------------------------- camera
  function pickMime() {
    const list = [
      ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'mp4'],
      ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'mp4'],
      ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
      ['video/mp4;codecs=avc1', 'mp4'],
      ['video/mp4', 'mp4'],
      ['video/webm;codecs=vp9,opus', 'webm'],
      ['video/webm;codecs=vp8,opus', 'webm'],
      ['video/webm', 'webm'],
    ];
    if (!window.MediaRecorder) return null;
    for (const [m, ext] of list) { try { if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext }; } catch (e) {} }
    return { mime: '', ext: 'webm' };
  }

  async function startCamera() {
    if (cameraLive()) return S.stream;
    if (S.stream) stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('unsupported'), { name: 'Unsupported' });
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    // Phones turn the camera image with the phone, so ask for "1080p" and let how it's held decide the shape
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' }, audio });
    } catch (err) {
      if (err && err.name === 'OverconstrainedError') S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio });
      else throw err;
    }
    return S.stream;
  }

  /** true while the camera is actually delivering video (phones stop it when the screen locks). */
  function cameraLive() {
    if (!S.stream || !S.stream.active) return false;
    const v = S.stream.getVideoTracks()[0];
    return !!v && v.readyState === 'live';
  }

  function stopCamera() {
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null;
    if (S.audioCtx) { try { S.audioCtx.close(); } catch (e) {} S.audioCtx = null; }
  }

  function attachLive(video) {
    video.srcObject = S.stream;
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.classList.add('mirror');
    video.play().catch(() => {});
  }

  // ---------------------------------------------------------------- orientation
  const isPhone = () => (navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches) && Math.min(screen.width, screen.height, window.innerWidth, window.innerHeight) < 600;
  const isPortrait = () => window.innerHeight > window.innerWidth;
  /** What the camera box should look like: 'tall' (9:16), 'wide' (16:9), or a guide on a wide camera. */
  function layout() {
    if (isPhone()) {
      if (S.orient === 'vertical') return 'tall';
      if (S.orient === 'horizontal') return 'wide';
      return isPortrait() ? 'tall' : 'wide';
    }
    return S.orient === 'vertical' ? 'guide' : 'wide'; // computers: webcams are landscape; show a 9:16 guide to crop to
  }
  function wrongWay() {
    if (!isPhone()) return false;
    return (S.orient === 'vertical' && !isPortrait()) || (S.orient === 'horizontal' && isPortrait());
  }
  function updateRotate() {
    const recording = S.rec && S.rec.state === 'recording';
    const gate = ['check', 'record'].includes(S.screen) && wrongWay() && !recording;
    const box = $('#rotate');
    box.hidden = !gate;
    if (gate) {
      const upright = S.orient === 'vertical';
      $('#rotateTitle').textContent = upright ? 'Hold your phone upright' : 'Turn your phone sideways';
      $('#rotateBody').textContent = upright
        ? 'This video is filmed vertically (portrait). Turn your phone upright to keep going.'
        : 'This video is filmed horizontally (landscape). Rotate your phone to keep going.';
      $('#rotatePhone').classList.toggle('to-upright', upright);
    }
    // Turned the wrong way mid-recording: a loud warning, but the take keeps going
    const warn = $('#turnWarn');
    if (warn) warn.hidden = !(recording && wrongWay());
    if (['check', 'record'].includes(S.screen)) applyLayout();
  }
  window.addEventListener('resize', updateRotate);
  window.addEventListener('orientationchange', () => setTimeout(updateRotate, 300));

  function applyLayout() {
    const cam = $('.camera'); if (!cam) return;
    const l = layout();
    cam.classList.toggle('tall', l === 'tall');
    const wrap = cam.closest('.stage, .check');
    if (wrap) wrap.classList.toggle('tall', l === 'tall');
    const g = $('#guide', cam);
    if (g) g.hidden = l !== 'guide';
  }

  const orientWords = () => {
    if (S.orient === 'vertical') return isPhone()
      ? { chip: '📱 Vertical video', tip: ['📱', 'Phone held upright', 'This one is filmed vertically (portrait).'] }
      : { chip: '📱 Vertical video', tip: ['📱', 'Vertical video', 'On a phone, hold it upright. On a computer, stay inside the box on screen.'] };
    if (S.orient === 'horizontal') return { chip: '💻 Horizontal video', tip: ['💻', 'Laptop or phone sideways', 'This one is filmed horizontally (landscape).'] };
    return { chip: '🎥 Laptop or phone', tip: ['🎥', 'Laptop or phone', 'Whatever is easiest. Prop it up at eye level.'] };
  };

  // ---------------------------------------------------------------- screens
  function errorScreen(title, body) {
    show('error', `<div class="center stagger" style="gap:18px">
      <div class="hero-mark" style="background:var(--rec)"><span style="font:800 44px var(--font-head)">!</span></div>
      <h2>${esc(title)}</h2><p class="lede">${body}</p></div>`);
  }

  function promptBlock(cls) {
    const c = S.campaign;
    const pts = (c.points || []).filter(Boolean);
    const qs = questions();
    if (qs.length) {
      return `<div class="${cls}">
        <span class="eyebrow">Your ${qs.length} questions${stepMode() ? ' · you\'ll answer them one at a time' : ''}</span>
        ${c.prompt ? `<p class="q-intro">${esc(c.prompt)}</p>` : ''}
        <ol class="q-list">${qs.map((x) => `<li>${esc(x.q)}${x.hint ? `<small>${esc(x.hint)}</small>` : ''}</li>`).join('')}</ol>
      </div>`;
    }
    return `<div class="${cls}">
      <span class="eyebrow">Your prompt</span>
      <div class="p-text">${esc(c.prompt)}</div>
      ${pts.length ? `<ul class="points">${pts.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    </div>`;
  }

  function welcome() {
    const c = S.campaign;
    const o = orientWords();
    const tip = o.tip;
    const el = show('welcome', `<div class="center welcome stagger">
      <div class="hero-mark">${PLAY}</div>
      <p class="eyebrow">${esc(c.name)}${c.title ? ` · ${esc(c.title)}` : ''}</p>
      <h1>Hi ${esc(S.who.first || 'there')}! Ready to record?</h1>
      ${promptBlock('prompt-preview')}
      <div class="facts">
        ${stepMode() ? `<span class="chip strong">🎬 ${questions().length} questions · one at a time</span>`
          : questions().length ? `<span class="chip strong">🎬 One take · tap Next question as you go</span>` : ''}
        <span class="chip">⏱ Up to ${esc(limitLabel(c.seconds))}${stepMode() ? ' per answer' : ''}</span>
        <span class="chip ${S.orient !== 'either' ? 'strong' : ''}">${esc(o.chip)}</span>
        <span class="chip">🔁 ${stepMode() ? 'Redo any answer' : 'Re-record as much as you like'}</span>
      </div>
      <div class="tips">
        <div class="tip"><span class="ico">${tip[0]}</span><strong>${esc(tip[1])}</strong>${esc(tip[2])}</div>
        <div class="tip"><span class="ico">💡</span><strong>Light in front of you</strong>Face a window or lamp, not behind you.</div>
        <div class="tip"><span class="ico">🤫</span><strong>Somewhere quiet</strong>So the mic picks up just you.</div>
      </div>
      <div class="row" style="margin-top:6px"><button class="btn btn-primary" id="go">Let's go ${ARROW}</button></div>
      ${PREVIEW ? '<p class="small">Preview mode: nothing is uploaded. Add the backend URL in src/config.js to go live.</p>'
        : (S.who.demo ? '<p class="small">Demo link: videos go to a test folder, not the tracker.</p>' : '')}
    </div>`);
    $('#go', el).addEventListener('click', () => { if (stepMode()) S.step = Math.max(0, nextOpen(0)); cameraCheck(() => recordScreen('ready')); });
  }

  /** Runs fn once the camera is on (shows the camera check first if it isn't). */
  function withCamera(fn) { if (cameraLive()) return fn(); cameraCheck(fn); }

  const guideHtml = '<div class="frame-guide" id="guide" hidden><i></i><b></b><i></i><span class="frame-label">Vertical video: stay inside the box</span></div>';

  async function cameraCheck(after) {
    const el = show('check', `<div class="check">
      <div class="camera"><video id="live" autoplay muted playsinline></video>${guideHtml}
        <div class="cam-note" id="camNote">Asking for your camera and microphone…</div></div>
      <div class="panel stagger">
        <p class="eyebrow">Quick check</p>
        <h2>How do you look?</h2>
        <ul class="checklist"><li>Camera at eye level, face centered</li><li>Light on your face</li><li>Say something: the bar should move</li></ul>
        <div><p class="small" style="margin-bottom:6px">Microphone</p><div class="meter"><i id="meter"></i></div></div>
        <button class="btn btn-primary" id="ready" disabled>Looks good ${ARROW}</button>
      </div></div>`);
    applyLayout();
    try { await startCamera(); } catch (err) { return cameraError(err); }
    const rec = pickMime();
    if (!rec) return errorScreen("This browser can't record video", 'Please open your link in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b> (on a computer or phone) and try again.');
    S.mime = rec.mime; S.ext = rec.ext;
    if (S.screen !== 'check') return;
    attachLive($('#live', el));
    $('#camNote', el).textContent = 'This is just a preview. Nothing records until you press Record.';
    startMeter($('#meter', el));
    const btn = $('#ready', el);
    btn.disabled = false;
    btn.addEventListener('click', () => { stopMeter(); after(); });
  }

  function cameraError(err) {
    const name = err && err.name;
    let body;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      body = 'Your browser blocked the camera. Click the <b>camera icon</b> in the address bar (or <b>Safari → Settings for This Website</b>), choose <b>Allow</b> for camera and microphone, then reload this page.';
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      body = "We couldn't find a camera. Plug in or turn on your webcam, then reload this page.";
    } else if (name === 'NotReadableError' || name === 'AbortError') {
      body = 'Another app is using your camera (Zoom, Teams, FaceTime…). Close it, then reload this page.';
    } else {
      // Usually an app's built-in browser (Outlook, Slack, Gmail…), which can't use the camera
      body = "This browser can't use the camera here. Please open your link in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b>." +
        '<br><br>On a phone: tap <b>Copy my link</b>, open Safari or Chrome, and paste it into the address bar.' +
        '<br><br><button class="btn btn-primary" id="copyLink">Copy my link</button>';
    }
    const el = errorScreen('We need your camera', body + '<br><br><button class="btn btn-ghost" onclick="location.reload()">Try again</button>');
    const copy = document.getElementById('copyLink');
    if (copy) copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Copied ✓'; }
      catch (e) { window.prompt('Copy this link:', location.href); }
    });
    return el;
  }

  function startMeter(bar) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      S.audioCtx = new Ctx();
      const src = S.audioCtx.createMediaStreamSource(S.stream);
      const an = S.audioCtx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const data = new Uint8Array(an.fftSize);
      const loop = () => {
        an.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128));
        bar.style.width = Math.min(100, (peak / 64) * 100) + '%';
        S.meterRaf = requestAnimationFrame(loop);
      };
      loop();
    } catch (e) { /* meter is a nice-to-have */ }
  }
  function stopMeter() { cancelAnimationFrame(S.meterRaf); }

  /** Question mode card: the current question big, a progress row, and (in review) jump-to buttons. */
  function questionCard(review) {
    const qs = questions();
    if (review) {
      const seen = S.marks.length ? S.marks : [{ q: 1, t: 0 }];
      return `<div class="q-meta">${esc(S.campaign.title || S.campaign.name)} · Your answers</div>
        <div class="jumps">${seen.map((m) => `<button class="jump" data-jump="${Math.max(0, m.t - 0.5)}"><b>${mmss(m.t)}</b> Q${m.q}. ${esc((qs[m.q - 1] || {}).q || '')}</button>`).join('')}</div>`;
    }
    return `<div class="q-meta"><span id="qNum">Question 1 of ${qs.length}</span>${S.campaign.title ? ` · ${esc(S.campaign.title)}` : ''}</div>
      <div class="q-dots" aria-hidden="true">${qs.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>
      <div class="q-text" id="qText">${esc(qs[0].q)}</div>
      <p class="q-sub" id="qSub" ${qs[0].hint ? '' : 'hidden'}>${esc(qs[0].hint)}</p>`;
  }

  /** Question by question card: which question, progress dots (✓ = saved), the question itself. */
  function stepCard(review) {
    const qs = questions(), i = S.step, x = qs[i];
    const dots = qs.map((_, j) => `<i class="${j === i ? 'on' : answerState(j + 1) ? 'got' : ''}"></i>`).join('');
    return `<div class="q-meta"><span id="qNum">Question ${i + 1} of ${qs.length}</span>${S.campaign.title ? ` · ${esc(S.campaign.title)}` : ''}${review ? ' · Your answer' : ''}</div>
      <div class="q-dots" aria-hidden="true">${dots}</div>
      <div class="q-text" id="qText">${esc(x.q)}</div>
      <p class="q-sub" id="qSub" ${x.hint ? '' : 'hidden'}>${esc(x.hint || '')}</p>`;
  }

  function showQuestion(el, i) {
    const qs = questions();
    const x = qs[i];
    $('#qNum', el).textContent = `Question ${i + 1} of ${qs.length}`;
    const t = $('#qText', el);
    t.classList.remove('swap'); void t.offsetWidth; t.classList.add('swap');
    t.textContent = x.q;
    const sub = $('#qSub', el); sub.textContent = x.hint || ''; sub.hidden = !x.hint;
    el.querySelectorAll('.q-dots i').forEach((d, j) => { d.classList.toggle('on', j <= i); });
  }

  function recordScreen(state) {
    const c = S.campaign;
    const limit = c.seconds;
    const review = state === 'review';
    const steps = stepMode();
    const qmode = questions().length > 0;
    const left = steps ? questions().map((_, j) => j).filter((j) => j !== S.step && !answerState(j + 1)).length : 0;
    const hint = steps ? (review ? 'Happy with this answer? Save it' + (left ? ' and go to the next question' : '') + ', or record it again.'
        : `Up to ${limitLabel(limit)} for this answer, after a 3-2-1 countdown. Talk as long as you like; we'll trim it.`)
      : review ? (qmode ? 'Tap a question to jump to that answer. Happy with it? Use this video, or record it again.' : 'Happy with it? Use this video, or record it again.')
      : qmode ? `One take, up to ${limitLabel(limit)}. Answer each question, then tap Next question. Pause for a breath between answers; we'll cut there.`
      : `Up to ${limitLabel(limit)}, after a 3-2-1 countdown. Talk as long as you like within that; we'll trim it.`;
    const el = show('record', `<div class="stage${qmode ? ' qmode' : ''}">
      <div class="camera" id="cam">
        <video id="live" autoplay muted playsinline></video>${review ? '' : guideHtml}
        <div class="timer" id="timer" hidden>
          <svg viewBox="0 0 84 84"><circle class="track" cx="42" cy="42" r="37" fill="none" stroke-width="7"/>
          <circle class="bar" id="ring" cx="42" cy="42" r="37" fill="none" stroke-width="7" stroke-linecap="round" stroke-dasharray="232.5" stroke-dashoffset="0"/></svg>
          <span id="secs">${mmss(limit)}</span></div>
        <div class="cam-badge" id="badge" hidden><span class="live"></span>REC</div>
        <div class="turn-warn" id="turnWarn" hidden>${S.orient === 'vertical' ? 'Turn your phone back upright' : 'Turn your phone back sideways'}</div>
        ${state === 'ready' ? '<div class="cam-note">Tip: look at the camera lens, not the screen</div>' : ''}
      </div>
      <div class="card${qmode ? ' qcard' : ''}">
        ${steps ? stepCard(review) : qmode ? questionCard(review) : `<div class="q-meta">${esc(c.name)}</div>
        <div class="q-text">${esc(c.prompt)}</div>
        ${(c.points || []).filter(Boolean).length ? `<ul class="points">${c.points.filter(Boolean).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}`}
        <p class="q-hint" id="qHint">${esc(hint)}</p>
        <div class="controls" id="controls"></div>
      </div></div>`);
    applyLayout();
    const video = $('#live', el);
    const controls = $('#controls', el);

    if (review) {
      video.srcObject = null;
      video.classList.remove('mirror');
      video.classList.add('fit');
      video.muted = false;
      video.controls = true;
      video.src = S.blobUrl;
      video.addEventListener('loadedmetadata', () => {
        // Show the take in its real shape
        const tall = video.videoHeight > video.videoWidth;
        $('#cam', el).classList.toggle('tall', tall);
        el.querySelector('.stage').classList.toggle('tall', tall);
      }, { once: true });
      video.play().catch(() => {});
      el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
        video.currentTime = Number(b.dataset.jump) || 0; video.play().catch(() => {});
      }));
      controls.innerHTML = steps
        ? `<button class="btn btn-primary" id="use">${left ? 'Save & next question' : 'Save answer'} ${ARROW}</button>
          <button class="btn btn-ghost" id="redo">Record it again</button>`
        : `<button class="btn btn-primary" id="use">Use this video ${ARROW}</button>
        <button class="btn btn-ghost" id="redo">Re-record</button>`;
      $('#use', el).addEventListener('click', useTake);
      $('#redo', el).addEventListener('click', () => withCamera(() => recordScreen('ready')));
      $('#use', el).focus({ preventScroll: true });
      return;
    }

    if (!cameraLive()) return cameraCheck(() => recordScreen('ready'));
    attachLive(video);
    controls.innerHTML = `<button class="btn btn-rec" id="rec"><span class="rec-dot"></span>${steps && answerState(S.step + 1) ? 'Record a new answer' : 'Record'}</button>` +
      (steps ? `<div class="links">${questions().length > 1 ? '<button class="link-btn" id="skip">Skip for now</button>' : ''}<button class="link-btn" id="all">All questions</button></div>` : '');
    $('#rec', el).addEventListener('click', () => {
      if (wrongWay()) return updateRotate();
      return cameraLive() ? countIn(el) : cameraCheck(() => recordScreen('ready'));
    });
    const skip = $('#skip', el);
    if (skip) skip.addEventListener('click', () => { const n = nextOpen(S.step + 1); S.step = n >= 0 && n !== S.step ? n : (S.step + 1) % questions().length; recordScreen('ready'); });
    const all = $('#all', el);
    if (all) all.addEventListener('click', () => { stopCamera(); overviewScreen(); });
  }

  // Recording buffers: start a moment before "go" and keep rolling a moment after Stop / time's up,
  // so first and last words are never clipped. Dead air is trimmed in the edit.
  const PRE_ROLL_MS = 800;
  const POST_ROLL_MS = 1200;

  function countIn(el) {
    keepAwake(true);
    const cam = $('#cam', el);
    $('#controls', el).innerHTML = '<button class="btn btn-ghost" disabled>Get ready…</button>';
    const box = document.createElement('div');
    box.className = 'countin';
    cam.appendChild(box);
    let n = 3, rec = null;
    const tick = () => {
      if (S.screen !== 'record') { if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); } return; }
      if (n === 0) { box.remove(); return record(el, rec); }
      box.innerHTML = `<span>${n}</span>`;
      if (n === 1) {
        // Pre-roll: quietly start recording during the last second of the countdown
        S.timers.push(setTimeout(() => { if (S.screen === 'record') { rec = startRecorder(); S.rec = rec; } }, Math.max(0, 1000 - PRE_ROLL_MS)));
      }
      n--;
      S.timers.push(setTimeout(tick, 1000));
    };
    tick();
  }

  /** Creates and starts a MediaRecorder (no time slices: Safari drops the last slice when they're used). */
  function startRecorder() {
    S.parts = [];
    let rec;
    try {
      const opts = { videoBitsPerSecond: CFG.videoBitsPerSecond, audioBitsPerSecond: CFG.audioBitsPerSecond };
      if (S.mime) opts.mimeType = S.mime;
      rec = new MediaRecorder(S.stream, opts);
    } catch (err) {
      try { rec = new MediaRecorder(S.stream); S.mime = rec.mimeType || ''; } catch (e) { return null; }
    }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) S.parts.push(e.data); };
    try { rec.start(); } catch (e) { return null; }
    S.recAt = performance.now();
    S.marks = [];
    const s = S.stream.getVideoTracks()[0].getSettings ? S.stream.getVideoTracks()[0].getSettings() : {};
    S.shape = s.width && s.height ? (s.height > s.width ? 'vertical' : 'horizontal') : (isPhone() && isPortrait() ? 'vertical' : 'horizontal');
    return rec;
  }

  function record(el, rec) {
    rec = rec || startRecorder();
    if (!rec) return errorScreen("Recording isn't working in this browser", 'Please open your link in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b> and try again.');
    S.rec = rec;
    rec.onstop = () => {
      const type = (rec.mimeType || S.mime || 'video/webm').split(';')[0];
      S.ext = /mp4/.test(type) ? 'mp4' : 'webm';
      S.mime = rec.mimeType || type;
      S.blob = new Blob(S.parts, { type });
      if (S.blobUrl) URL.revokeObjectURL(S.blobUrl);
      S.blobUrl = URL.createObjectURL(S.blob);
      if (S.screen !== 'record') return;
      if (S.blob.size < 1000) { // the camera stopped (screen locked, app switched): nothing was captured
        report('record', 'Recording came out empty', { size: S.blob.size });
        stopCamera();
        toast("That one didn't record (the camera paused). Let's try again.");
        return withCamera(() => recordScreen('ready'));
      }
      recordScreen('review');
    };

    const limit = S.campaign.seconds * 1000;
    const started = performance.now();
    $('#badge', el).hidden = false;
    $('#timer', el).hidden = false;
    const ring = $('#ring', el);
    const secs = $('#secs', el);
    const timer = $('#timer', el);
    const controls = $('#controls', el);
    const qs = stepMode() ? [] : questions();
    let qi = 0;
    const mark = (q) => S.marks.push({ q, t: Math.max(0, Math.round((performance.now() - S.recAt) / 100) / 10) });
    if (qs.length) {
      mark(1);
      controls.innerHTML = `<button class="btn btn-primary" id="next" disabled>${qs.length > 1 ? 'Next question' : 'Finish'} ${ARROW}</button>
        <button class="btn btn-rec btn-stop" id="stop" disabled><span class="rec-dot"></span>Stop</button>`;
      $('#qHint', el).textContent = 'Answer in your own words. Pause for a breath before tapping Next question.';
    } else {
      controls.innerHTML = '<button class="btn btn-rec btn-stop" id="stop" disabled><span class="rec-dot"></span>Stop</button>';
    }
    const stopBtn = $('#stop', el);
    const nextBtn = $('#next', el);
    S.timers.push(setTimeout(() => { stopBtn.disabled = false; if (nextBtn) nextBtn.disabled = false; }, 2000));
    stopBtn.addEventListener('click', stop);
    if (nextBtn) nextBtn.addEventListener('click', () => {
      if (nextBtn.disabled || stopping) return;
      if (qi >= qs.length - 1) return stop();
      qi++;
      mark(qi + 1);
      showQuestion(el, qi);
      if (qi === qs.length - 1) nextBtn.innerHTML = `Finish ${ARROW}`;
      nextBtn.disabled = true; // no double taps
      S.timers.push(setTimeout(() => { if (!stopping) nextBtn.disabled = false; }, 1500));
    });
    updateRotate();

    // A plain interval (not animation frames, which phones pause when the screen dims)
    let stopping = false;
    const tickTimer = () => {
      const t = performance.now() - started;
      const left = Math.max(0, limit - t);
      ring.setAttribute('stroke-dashoffset', String(232.5 * Math.min(1, t / limit)));
      secs.textContent = mmss(left / 1000);
      timer.classList.toggle('low', left < Math.min(15000, limit * 0.25));
      if (left <= 0) stop();
    };
    const iv = setInterval(tickTimer, 200);
    S.timers.push(iv);
    tickTimer();

    function stop() {
      if (stopping) return;
      stopping = true;
      clearInterval(iv);
      // Post-roll: keep recording a beat so the last word isn't clipped
      stopBtn.disabled = true;
      stopBtn.innerHTML = '<span class="rec-dot"></span>Saving the ending…';
      if (nextBtn) nextBtn.disabled = true;
      setTimeout(() => {
        if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
        keepAwake(false);
        updateRotate();
      }, POST_ROLL_MS);
    }
  }

  // Keep the phone screen on while recording or uploading (where supported)
  let wakeLock = null, wakeWanted = false;
  async function keepAwake(on) {
    wakeWanted = on || S.queue.length > 0 || S.uploading;
    try {
      if (wakeWanted && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!wakeWanted && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && wakeWanted) keepAwake(true); });

  async function useTake() {
    if (stepMode()) return useAnswer();
    const item = { blob: S.blob, mime: S.mime, ext: S.ext, shape: S.shape, marks: questions().length ? S.marks.slice() : [] };
    if (!enqueue(item)) return withCamera(() => recordScreen('ready'));
    if (S.localUrl) URL.revokeObjectURL(S.localUrl);
    S.localUrl = URL.createObjectURL(S.blob);
    S.hasTake = true;
    S.redoAsk = null;
    S.blob = null;
    stopCamera();
    savingScreen();
  }

  /** Question by question: save this answer (uploads in the background) and go to the next open question. */
  function useAnswer() {
    const n = S.step + 1;
    const item = { blob: S.blob, mime: S.mime, ext: S.ext, shape: S.shape, step: n };
    if (!enqueue(item)) return withCamera(() => recordScreen('ready'));
    if (S.locals[n]) URL.revokeObjectURL(S.locals[n]);
    S.locals[n] = URL.createObjectURL(S.blob);
    S.hasTake = true;
    S.redoAsk = null;
    S.blob = null;
    const next = nextOpen(S.step + 1);
    if (next >= 0) {
      toast(`Answer ${n} saved. On to question ${next + 1}!`);
      S.step = next;
      return withCamera(() => recordScreen('ready'));
    }
    stopCamera();
    if (S.queue.length) return savingScreen();
    overviewScreen(true);
  }

  /** Question by question: every question with its status; watch, redo or answer any of them. */
  function overviewScreen(justFinished) {
    const qs = questions();
    const locked = S.who.locked && !S.redoAsk;
    const done = qs.filter((_, i) => answerState(i + 1)).length;
    const open = qs.length - done;
    const first = esc(S.who.first || 'there');
    let title, lede;
    if (S.redoAsk) { title = `Hi ${first}! Could you redo an answer?`; lede = 'The video team asked for another take. Tap Redo on the answer you want to record again.'; }
    else if (!open) {
      title = justFinished ? `Thank you, ${first}!` : `Welcome back, ${first}!`;
      lede = PREVIEW ? '⚠️ Preview mode: nothing was saved. Connect the backend in src/config.js to save recordings.'
        : locked ? 'All your answers are saved and locked in. Need a change? Reply to your invite email.'
        : 'All your answers are in' + (S.queue.length ? ' and uploading now.' : ' and saved.') + ' Want to change one? Tap Redo.';
    } else {
      title = done ? `Welcome back, ${first}!` : `Hi ${first}!`;
      lede = `${done} of ${qs.length} answered. Pick up where you left off: ${open} question${open === 1 ? '' : 's'} to go.`;
    }
    const row = (x, i) => {
      const st = answerState(i + 1);
      const chip = st === 'saved' ? '<span class="a-chip ok">✓ Saved</span>' : st === 'saving' ? '<span class="a-chip up">⬆ Saving…</span>' : '<span class="a-chip">Not answered</span>';
      const canWatch = st && (S.locals[i + 1] || S.answers[i]);
      return `<li class="a-row${st ? ' has' : ''}" data-i="${i}">
        <span class="a-num">${st ? '✓' : i + 1}</span>
        <div class="a-q"><b>${esc(x.q)}</b>${chip}</div>
        <div class="a-btns">
          ${canWatch ? `<button class="btn btn-ghost btn-sm" data-watch="${i + 1}">▶ Watch</button>` : ''}
          ${!locked ? `<button class="btn ${st ? 'btn-ghost' : 'btn-primary'} btn-sm" data-rec="${i}">${st ? 'Redo' : 'Answer'}</button>` : ''}
        </div></li>`;
    };
    const el = show('overview', `<div class="overview stagger">
      <div class="center" style="gap:12px">
        <div class="burst"><div class="tick">${S.redoAsk ? '🔁' : open ? done : '✓'}</div></div>
        <p class="eyebrow">${esc(S.campaign.name)}${S.campaign.title ? ` · ${esc(S.campaign.title)}` : ''}</p>
        <h1>${title}</h1>
        <p class="lede">${lede}</p>
        ${S.redoAsk && S.redoAsk.note ? `<div class="notice ask">“${esc(S.redoAsk.note)}”</div>` : ''}
      </div>
      <ol class="answers">${qs.map(row).join('')}</ol>
      ${open && !locked ? `<div class="row" style="justify-content:center"><button class="btn btn-primary" id="continue">${done ? 'Answer the next question' : 'Start with question 1'} ${ARROW}</button></div>` : ''}
      <p class="small center-text" id="footNote">${S.queue.length ? 'Saving… keep this tab open until every answer shows ✓ Saved.' : (open ? 'You can stop any time; your link picks up where you left off.' : 'You can close this tab.')}</p>
    </div>`);
    el.querySelectorAll('[data-watch]').forEach((b) => b.addEventListener('click', () => watch(Number(b.dataset.watch))));
    el.querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', () => { S.step = Number(b.dataset.rec); withCamera(() => recordScreen('ready')); }));
    const go = $('#continue', el);
    if (go) go.addEventListener('click', () => { S.step = Math.max(0, nextOpen(0)); withCamera(() => recordScreen('ready')); });
  }
  function refreshOverview() { if (S.screen === 'overview') overviewScreen(!questions().some((_, i) => !answerState(i + 1))); }

  /** "Uploading your videos…": shown after the last recording until everything has reached Drive. */
  function savingScreen() {
    const many = stepMode();
    S.batchBytes = S.queue.reduce((t, q) => t + (q.blob ? q.blob.size : 0), 0) || 1;
    show('saving', `<div class="center saving stagger">
      <div class="spinner"></div>
      <h2>Uploading your ${many ? 'answers' : 'video'}…</h2>
      <div class="bar-wrap"><i id="saveBar"></i></div>
      <p class="small" id="savePct">Uploading…</p>
      <div class="keep-open">
        <b>Please keep this tab open${isPhone() ? ' and your phone unlocked' : ''} until this says Done.</b>
        ${isPhone() ? '<span>Locking your phone or switching apps pauses the upload.</span>' : '<span>Closing the tab or putting your computer to sleep pauses the upload.</span>'}
      </div>
      <p class="small">If it does get interrupted, nothing is lost: your ${many ? 'answers are' : 'video is'} kept on this device and finish uploading the next time you open your link here.</p>
    </div>`);
    updatePill();
    idle().then(() => {
      if (S.screen !== 'saving') return;
      const txt = $('#savePct'); if (txt) txt.textContent = 'Done! Everything is saved.';
      setTimeout(() => { if (S.screen === 'saving') doneScreen(false); }, 900);
    });
  }

  // Coming back after locking the phone / switching apps: say so, and retry right away
  let wasHidden = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (S.queue.length) wasHidden = true; return; }
    if (wasHidden && S.queue.length) toast('Welcome back! Picking the upload back up…');
    wasHidden = false;
  });

  // ---------------------------------------------------------------- done / welcome back
  function doneScreen(returning) {
    if (stepMode()) return overviewScreen(!returning);
    const c = S.campaign;
    const locked = S.who.locked && !S.redoAsk;
    const until = S.who.closesLabel ? ` until ${esc(S.who.closesLabel)}` : '';
    let title, lede;
    if (S.redoAsk) {
      title = `Hi ${esc(S.who.first || 'there')}! Could you record a new take?`;
      lede = 'The video team asked for one more take. Everything else stays the same.';
    } else if (returning) {
      title = `Welcome back, ${esc(S.who.first || 'there')}!`;
      lede = locked ? `Your video is saved and locked in. Need a change? Reply to your invite email.`
        : `Your video is saved. You can watch it or record a new take${until}.`;
    } else {
      title = `Thank you, ${esc(S.who.first || 'there')}!`;
      lede = PREVIEW ? '⚠️ Preview mode: this video was NOT saved anywhere. Connect the backend in src/config.js to save recordings.'
        : `Your video is saved and on its way to the Team Velocity video team. Want to change it? You can record a new take${until}.`;
    }
    const el = show('done', `<div class="center done stagger">
      <div class="burst"><div class="tick">${S.redoAsk ? '🔁' : '✓'}</div></div>
      <p class="eyebrow">${esc(c.name)}${c.title ? ` · ${esc(c.title)}` : ''}</p>
      <h1>${title}</h1>
      <p class="lede">${lede}</p>
      ${S.redoAsk && S.redoAsk.note ? `<div class="notice ask">“${esc(S.redoAsk.note)}”</div>` : ''}
      <div class="row">
        ${S.hasTake ? `<button class="btn ${S.redoAsk ? 'btn-ghost' : 'btn-primary'}" id="watch">▶ Watch my video</button>` : ''}
        ${!locked ? `<button class="btn ${S.redoAsk ? 'btn-primary' : 'btn-ghost'}" id="again">${S.redoAsk ? 'Record a new take' : 'Record a new take'}</button>` : ''}
      </div>
      <p class="small" id="footNote">${S.queue.length ? 'Still uploading… keep this tab open.' : 'You can close this tab.'}</p>
    </div>`);
    const w = $('#watch', el); if (w) w.addEventListener('click', watch);
    const a = $('#again', el); if (a) a.addEventListener('click', () => cameraCheck(() => recordScreen('ready')));
    if (S.queue.length) idle().then(() => { const f = $('#footNote'); if (f) f.textContent = 'Saved. You can close this tab.'; });
  }

  // ---------------------------------------------------------------- watch back
  async function watch(step) {
    step = typeof step === 'number' ? step : 0;
    const box = document.createElement('div');
    box.className = 'player';
    box.innerHTML = `<div class="player-card"><div class="player-head"><span>${step ? `Your answer to question ${step}` : 'Your video'}</span>
      <button class="link-btn" id="closePlayer">Close</button></div>
      <div class="player-body"><div class="spinner"></div><p class="small" id="loadPct">Loading your video…</p></div></div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector('#closePlayer').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    try {
      const onPct = (pct) => { const t = box.querySelector('#loadPct'); if (t) t.textContent = `Loading your video… ${pct}%`; };
      const url = step ? (S.locals[step] || (S.locals[step] = await fetchClip(onPct, step)))
        : (S.localUrl || (S.localUrl = await fetchClip(onPct)));
      if (!box.isConnected) return;
      const body = box.querySelector('.player-body');
      body.innerHTML = '<video controls playsinline autoplay></video>';
      const v = body.querySelector('video');
      v.addEventListener('loadedmetadata', () => { if (v.videoHeight > v.videoWidth) body.style.aspectRatio = '9 / 16'; }, { once: true });
      v.src = url;
    } catch (err) {
      const t = box.querySelector('#loadPct');
      if (t) t.textContent = "Couldn't load your video. Check your connection and try again.";
    }
  }

  async function fetchClip(onPct, step) {
    const parts = [];
    let offset = 0, size = 1, mime = 'video/mp4';
    for (;;) {
      const r = await withRetry(() => api('clip', { offset, step }), 3);
      const bin = atob(r.data || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      parts.push(bytes);
      size = r.size || 1; mime = r.mime || mime;
      offset += bytes.length;
      onPct(Math.min(100, Math.round((offset / size) * 100)));
      if (r.done || !bytes.length) break;
    }
    return URL.createObjectURL(new Blob(parts, { type: mime }));
  }

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', (e) => {
    if (S.screen !== 'record' || e.target.closest('input, textarea')) return;
    if (e.code === 'Space') {
      const b = $('#rec') || $('#next:not([disabled])') || $('#stop:not([disabled])');
      if (b) { e.preventDefault(); b.click(); }
    }
  });

  // ---------------------------------------------------------------- boot
  async function boot() {
    if (!TOKEN && !PREVIEW) {
      return errorScreen('Use your personal link', "Open the <b>Record</b> link from your email or calendar invite. It's unique to you.");
    }
    try {
      S.who = await withRetry(() => api('start', { o: params.get('o') || '', c: params.get('c') || '', p: params.get('p') || '' }), 3);
    } catch (err) {
      return errorScreen("We couldn't open your video page", esc(err.message || 'Check your connection and reload the page.'));
    }
    S.campaign = S.who.campaign;
    S.orient = S.who.orientation || 'either';
    S.answers = S.who.answers || [];
    S.hasTake = !!S.who.take || S.answers.some(Boolean);
    S.redoAsk = S.who.redo || null;
    $('#brandTag').textContent = S.campaign.title || S.campaign.name;
    document.title = 'Record Your Video · ' + S.campaign.name;
    await resumePending();
    if (S.hasTake || S.queue.length || S.who.received) return doneScreen(true);
    welcome();
  }

  // exposed for automated tests only
  window.__tvp = { S, api, CHUNK_BYTES };
  boot();
})();
