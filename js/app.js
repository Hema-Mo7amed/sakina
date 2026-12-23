/* سكينة — القرآن والبودكاست
   Offline-first PWA: Quran recitations + Arabic podcasts. */
(() => {
'use strict';

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const audio = $('#audio');
const NF = new Intl.NumberFormat('en-US');

const pad3 = n => String(n).padStart(3, '0');
const ayahWord = n => (n === 1 ? 'آية' : n === 2 ? 'آيتان' : n >= 3 && n <= 10 ? 'آيات' : 'آية');
const fmtSize = b => {
  if (!b) return '';
  const mb = b / 1048576;
  if (mb >= 1024) return (mb / 1024).toFixed(1).replace(/\.0$/, '') + ' ج.ب';
  if (mb >= 1) return mb.toFixed(mb < 10 ? 1 : 0).replace(/\.0$/, '') + ' م.ب';
  return Math.max(1, Math.round(b / 1024)) + ' ك.ب';
};
const fmtTime = s => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
           : `${m}:${String(sec).padStart(2, '0')}`;
};
const fmtDate = iso => {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return '';
  return d.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
};
const hash = str => {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
function toast(msg, bad) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; el.style.transition = '.3s'; }, 2600);
  setTimeout(() => el.remove(), 3000);
}
const svg = id => `<svg class="i"><use href="#${id}"/></svg>`;

/* ------------------------------------------------------------------ */
/* storage: IndexedDB for audio blobs + index, Cache API for podcasts   */
/* ------------------------------------------------------------------ */
const DB_NAME = 'sakina';
let _db = null;
function db() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
      if (!d.objectStoreNames.contains('index')) d.createObjectStore('index');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    req.onsuccess = () => { _db = req.result; res(_db); };
    req.onerror = () => rej(req.error);
  });
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
const idbGet  = (store, k)    => tx(store, 'readonly',  s => s.get(k));
const idbPut  = (store, k, v) => tx(store, 'readwrite', s => s.put(v, k));
const idbDel  = (store, k)    => tx(store, 'readwrite', s => s.delete(k));
const idbAll  = store         => tx(store, 'readonly',  s => s.getAll());
const idbKeys = store         => tx(store, 'readonly',  s => s.getAllKeys());

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */
const state = {
  reciters: [], quran: [], sizes: {}, shows: [],
  rid: null, filter: '', view: 'quran',
  index: {},                 // key -> {kind, rid, n, showId, epId, title, size, ts}
  dl: new Map(),             // key -> {status, p, total}
  queue: [],                 // track objects
  cur: null,
  curUrl: null,
  blobUrls: new Map(),
  repeat: false,
  speed: 1,
  showId: null,
  installPrompt: null,
  plan: null,
  azkarData: [], azkarCounts: {}, azkarSec: 'morning',
  prayer: { city: 'cairo', method: 'egypt', madhab: 'shafi' },
  prevView: 'quran'
};
const keyQ = (rid, n) => `q:${rid}:${n}`;
const keyP = url => `p:${hash(url)}`;

/* ------------------------------------------------------------------ */
/* init                                                                */
/* ------------------------------------------------------------------ */
async function init() {
  try {
    const [reciters, quran, sizes, shows] = await Promise.all([
      fetch('data/reciters.json').then(r => r.json()),
      fetch('data/quran.json').then(r => r.json()),
      fetch('data/sizes.json').then(r => r.json()).catch(() => ({})),
      fetch('data/podcasts.json').then(r => r.json()).catch(() => [])
    ]);
    state.reciters = reciters;
    state.quran = quran;
    state.sizes = sizes || {};
    state.shows = shows || [];
  } catch (e) {
    toast('تعذّر تحميل بيانات التطبيق', true);
    return;
  }

  state.index = (await idbAll('index').catch(() => []))
    .reduce((acc, rec) => { if (rec && rec.key) acc[rec.key] = rec; return acc; }, {});

  const prefs = (await idbGet('meta', 'prefs').catch(() => null)) || {};
  state.rid = prefs.rid || state.reciters[0].id;
  state.speed = prefs.speed || 1;
  state.prayer = prefs.prayer || state.prayer;
  audio.playbackRate = state.speed;

  state.plan = (await idbGet('meta', 'plan').catch(() => null)) || { lastDay: dayStr(), items: [] };
  const rolled = planRollover();
  await loadAzkar();

  renderReciters();
  renderSurahs();
  renderShows();
  renderDownloads();
  renderPlan();
  renderPrayer();
  renderAzkar();
  updateNetPill();
  bindUI();
  if (rolled) setTimeout(() => toast(`${rolled} بند مرحّل من الأيام اللي فاتت`), 700);
  registerSW();

  const v = new URLSearchParams(location.search).get('v');
  if (['podcasts', 'downloads', 'plan', 'prayer', 'azkar'].includes(v)) setView(v);

  const last = prefs.last;
  if (last) restore(last);
}

/* ------------------------------------------------------------------ */
/* reciters + surah list                                               */
/* ------------------------------------------------------------------ */
function reciter() { return state.reciters.find(r => r.id === state.rid) || state.reciters[0]; }

function renderReciters() {
  const box = $('#reciters');
  box.innerHTML = state.reciters.map(r => `
    <button class="chip${r.id === state.rid ? ' on' : ''}" data-rid="${r.id}" type="button" role="tab" aria-selected="${r.id === state.rid}">
      <span class="chip-text"><b>${r.short}</b><small>${r.surahs.length} سورة</small></span>
    </button>`).join('');
  $$('.chip', box).forEach(b => b.onclick = () => {
    if (state.rid === b.dataset.rid) return;
    state.rid = b.dataset.rid;
    savePrefs();
    renderReciters();
    renderSurahs();
    box.querySelector('.chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  });
}

function surahInfo(n) { return state.quran.find(s => s.n === n); }

function renderSurahs() {
  const r = reciter();
  const q = state.filter.trim();
  const list = r.surahs
    .map(surahInfo)
    .filter(s => s && (!q || s.name.includes(q) || String(s.n) === q || s.name.replace(/[أإآ]/g, 'ا').includes(q.replace(/[أإآ]/g, 'ا'))));

  $('#surahMeta').textContent = q
    ? `${list.length} من ${r.surahs.length}`
    : `${r.surahs.length} سورة · ${r.rewaya}`;

  $('#surahList').innerHTML = list.map(s => {
    const key = keyQ(r.id, s.n);
    const size = state.sizes[r.id]?.[s.n] || 0;
    const isCur = state.cur && state.cur.kind === 'quran' && state.cur.rid === r.id && state.cur.n === s.n;
    const dl = state.dl.get(key);
    const done = !!state.index[key];
    let st = 'idle', p = 0;
    if (dl) { st = dl.status; p = dl.p || 0; }
    else if (done) st = 'done';
    return `<li class="surah${isCur ? ' playing' : ''}" data-n="${s.n}">
      <div class="surah-num">${s.n}</div>
      <div class="surah-main">
        <div class="surah-name">${s.name}</div>
        <div class="surah-meta">${s.place}<span class="sep">·</span>${s.ayahs} ${ayahWord(s.ayahs)}${size ? `<span class="sep">·</span>${fmtSize(size)}` : ''}</div>
      </div>
      <div class="surah-actions">
        <button class="dl-btn" data-state="${st}" ${st === 'downloading' ? `style="--p:${p}"` : ''} data-dl="${s.n}" type="button" aria-label="تحميل ${s.name}">
          ${st === 'done' ? svg('i-check') : st === 'error' ? svg('i-refresh') : svg('i-download')}
        </button>
      </div>
    </li>`;
  }).join('');

  $('#surahEmpty').hidden = list.length > 0;

  $$('#surahList .surah').forEach(li => {
    const n = Number(li.dataset.n);
    li.addEventListener('click', ev => {
      if (ev.target.closest('.dl-btn')) return;
      playQuran(n);
    });
    const b = li.querySelector('.dl-btn');
    b.addEventListener('click', ev => {
      ev.stopPropagation();
      const key = keyQ(r.id, n);
      if (state.index[key]) { removeQuran(key); return; }
      if (state.dl.get(key)) { toast('السورة بتتحمّل دلوقتي'); return; }
      enqueueQuran([n], r.id);
    });
  });
}

function updateRow(n, rid) {
  rid = rid || state.rid;
  const li = (rid === state.rid) ? $(`#surahList .surah[data-n="${n}"]`) : null;
  if (!li) return;
  const key = keyQ(rid, n);
  const b = li.querySelector('.dl-btn');
  const dl = state.dl.get(key);
  if (dl) {
    b.dataset.state = dl.status;
    if (dl.status === 'downloading') b.style.setProperty('--p', dl.p || 0);
    b.innerHTML = dl.status === 'error' ? svg('i-refresh') : svg('i-download');
  } else if (state.index[key]) {
    b.dataset.state = 'done'; b.style.removeProperty('--p'); b.innerHTML = svg('i-check');
  } else {
    b.dataset.state = 'idle'; b.style.removeProperty('--p'); b.innerHTML = svg('i-download');
  }
}

/* ------------------------------------------------------------------ */
/* downloads — Quran (fetch to IndexedDB with progress)                 */
/* ------------------------------------------------------------------ */
let active = 0;
const queue = [];
const MAX_PARALLEL = 2;
const aborts = new Map();

function quranUrl(rid, n) {
  const r = state.reciters.find(x => x.id === rid);
  return r.server + pad3(n) + '.mp3';
}

function enqueueQuran(ns, rid) {
  rid = rid || state.rid;
  const r = state.reciters.find(x => x.id === rid);
  let added = 0;
  ns.forEach(n => {
    const key = keyQ(r.id, n);
    if (state.index[key] || state.dl.has(key)) return;
    state.dl.set(key, { status: 'queued', p: 0, total: state.sizes[r.id]?.[n] || 0 });
    queue.push({ rid: r.id, n });
    updateRow(n, rid);
    added++;
  });
  if (added) pump();
  return added;
}

function pump() {
  while (active < MAX_PARALLEL && queue.length) {
    const job = queue.shift();
    active++;
    runDownload(job).finally(() => { active--; pump(); });
  }
}

async function runDownload({ rid, n }) {
  const key = keyQ(rid, n);
  const st = state.dl.get(key);
  if (!st) return;
  st.status = 'downloading';
  updateRowIfCurrent(rid, n);
  const ctl = new AbortController();
  aborts.set(key, ctl);
  try {
    if (navigator.storage && navigator.storage.persist && !state.persistAsked) {
      state.persistAsked = true;
      navigator.storage.persist().catch(() => {});
    }
    const url = quranUrl(rid, n);
    const res = await fetch(url, { signal: ctl.signal, mode: 'cors' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || st.total || 0;
    st.total = total;
    let blob;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0, last = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        const p = total ? Math.min(100, Math.round(got / total * 100)) : 0;
        if (p !== last) { last = p; st.p = p; updateRowIfCurrent(rid, n); }
      }
      blob = new Blob(chunks, { type: 'audio/mpeg' });
    } else {
      blob = await res.blob();
    }
    if (!blob.size) throw new Error('empty');
    await idbPut('audio', key, blob);
    const rec = { key, kind: 'quran', rid, n, title: surahInfo(n)?.name || '', size: blob.size, ts: Date.now() };
    await idbPut('index', key, rec);
    state.index[key] = rec;
    state.dl.delete(key);
    updateRowIfCurrent(rid, n);
    refreshStorage();
  } catch (e) {
    if (e && e.name === 'AbortError') { state.dl.delete(key); updateRowIfCurrent(rid, n); return; }
    st.status = 'error'; st.p = 0;
    updateRowIfCurrent(rid, n);
    toast(`تعذّر تحميل ${surahInfo(n)?.name || 'السورة'} — اتأكد من النت وحاول تاني`, true);
    setTimeout(() => { if (state.dl.get(key)?.status === 'error') { state.dl.delete(key); updateRowIfCurrent(rid, n); } }, 6000);
  } finally {
    aborts.delete(key);
  }
}

function updateRowIfCurrent(rid, n) {
  if (state.view === 'quran' && rid === state.rid) updateRow(n, rid);
  if (state.view === 'downloads') renderDownloads();
}

async function removeQuran(key) {
  const rec = state.index[key];
  if (!rec) return;
  await idbDel('audio', key);
  await idbDel('index', key);
  delete state.index[key];
  if (state.blobUrls.has(key)) { URL.revokeObjectURL(state.blobUrls.get(key)); state.blobUrls.delete(key); }
  updateRowIfCurrent(rec.rid, rec.n);
  refreshStorage();
  toast(`تم حذف ${rec.title} من التحميلات`);
}

function cancelAll() {
  queue.length = 0;
  for (const [key, ctl] of aborts) ctl.abort();
  for (const [key, v] of state.dl) { if (v.status === 'queued') state.dl.delete(key); }
  renderSurahs();
  renderDownloads();
}

/* ------------------------------------------------------------------ */
/* downloads — podcasts (Cache API via service worker)                 */
/* ------------------------------------------------------------------ */
function sw() {
  return navigator.serviceWorker && navigator.serviceWorker.ready
    ? navigator.serviceWorker.ready.then(r => r.active).catch(() => null)
    : Promise.resolve(null);
}
function swMessage(msg, timeout = 600000) {
  return sw().then(worker => new Promise(res => {
    if (!worker) return res({ ok: false, error: 'no-sw' });
    const ch = new MessageChannel();
    let done = false;
    ch.port1.onmessage = e => { done = true; res(e.data || { ok: false }); };
    worker.postMessage(msg, [ch.port2]);
    setTimeout(() => { if (!done) res({ ok: false, error: 'timeout' }); }, timeout);
  }));
}

async function saveEpisode(show, ep) {
  const key = keyP(ep.u);
  if (state.index[key] || state.dl.get(key)) return;
  state.dl.set(key, { status: 'downloading', p: 0, total: ep.sz || 0 });
  renderShows(); if (state.showId) renderShowDetail();
  const r = await swMessage({ type: 'cache-audio', url: ep.u });
  if (r && r.ok) {
    const rec = { key, kind: 'podcast', showId: show.id, epId: ep.id, title: ep.t, size: ep.sz || 0, ts: Date.now(), url: ep.u };
    await idbPut('index', key, rec);
    state.index[key] = rec;
    state.dl.delete(key);
    toast('تم تحميل الحلقة، هتشتغل من غير نت');
  } else {
    state.dl.delete(key);
    toast('تعذّر تحميل الحلقة — جرّب تاني والنت شغال', true);
  }
  renderShows(); if (state.showId) renderShowDetail(); refreshStorage();
}

async function removeEpisode(key) {
  const rec = state.index[key];
  if (!rec) return;
  await swMessage({ type: 'delete-audio', url: rec.url || '' }, 15000);
  await idbDel('index', key);
  delete state.index[key];
  renderShows(); if (state.showId) renderShowDetail(); refreshStorage();
  toast('تم حذف الحلقة');
}

/* ------------------------------------------------------------------ */
/* player                                                              */
/* ------------------------------------------------------------------ */
async function srcFor(t) {
  if (t.kind === 'quran') {
    const key = keyQ(t.rid, t.n);
    if (state.index[key]) {
      if (state.blobUrls.has(key)) return state.blobUrls.get(key);
      const blob = await idbGet('audio', key);
      if (blob) {
        const u = URL.createObjectURL(blob);
        state.blobUrls.set(key, u);
        return u;
      }
    }
    if (navigator.onLine) return quranUrl(t.rid, t.n);
    return null;
  }
  // podcast: Cache API (service worker) serves it offline
  if (navigator.onLine) return t.url;
  return state.index[keyP(t.url)] ? t.url : null;
}

async function playQuran(n) {
  const r = reciter();
  state.queue = r.surahs.map(x => ({
    kind: 'quran', rid: r.id, n: x,
    title: surahInfo(x)?.name || `سورة ${x}`,
    sub: r.short
  }));
  const t = state.queue.find(x => x.n === n);
  if (t) await start(t);
}

async function playEpisode(show, ep) {
  state.queue = show.episodes.map(e => ({
    kind: 'podcast', showId: show.id, epId: e.id, url: e.u,
    title: e.t, sub: show.name, art: show.art
  }));
  const t = state.queue.find(x => x.epId === ep.id);
  if (t) await start(t);
}

async function start(t) {
  const url = await srcFor(t);
  if (!url) {
    toast(t.kind === 'quran'
      ? 'السورة مش محمّلة — حمّلها مرة واحدة والنت شغال'
      : 'الحلقة مش محمّلة — حمّلها مرة واحدة والنت شغال', true);
    return;
  }
  if (state.curUrl && state.curUrl !== url && state.curUrl.startsWith('blob:') === false) { /* keep */ }
  state.cur = t;
  state.curUrl = url;
  if (audio.src !== url) {
    audio.src = url;
    audio.playbackRate = state.speed;
    const saved = await idbGet('meta', 'pos:' + tkey(t)).catch(() => null);
    if (saved && saved.pos > 12) {
      audio.addEventListener('loadedmetadata', function once() {
        audio.removeEventListener('loadedmetadata', once);
        if (saved.pos < audio.duration - 10) audio.currentTime = saved.pos;
      });
    }
  }
  try { await audio.play(); } catch (e) { /* autoplay guard */ }
  paintPlayer();
  paintListState();
  setMediaSession();
  savePrefs();
}

function tkey(t) { return t.kind === 'quran' ? keyQ(t.rid, t.n) : 'p:' + hash(t.url || ''); }

function paintPlayer() {
  const t = state.cur;
  const p = $('#player');
  if (!t) { p.hidden = true; return; }
  p.hidden = false;
  $('#pTitle').textContent = t.title;
  $('#pSub').textContent = t.sub;
  const art = $('#pArt');
  art.innerHTML = t.art ? `<img src="${t.art}" alt="">` : svg('i-book');
  const sArt = $('#sheetArt');
  if (t.art) {
    sArt.innerHTML = `<img src="${t.art}" alt="">`;
  } else {
    const n = t.kind === 'quran' ? t.n : '';
    sArt.innerHTML = `<span class="art-name">${t.title}</span>${n ? `<span class="art-num">سورة ${n}</span>` : ''}`;
  }
  $('#sheetTitle').textContent = t.title;
  $('#sheetSub').textContent = t.sub;
  $('#sheetKicker').textContent = t.kind === 'quran' ? 'تلاوة' : 'بودكاست';
  $('#sRepeat').querySelector('span').textContent = t.kind === 'podcast' ? 'تكرار الحلقة' : 'تكرار السورة';
  const dlBtn = $('#sDownload');
  const done = t.kind === 'quran' ? !!state.index[keyQ(t.rid, t.n)] : !!state.index[keyP(t.url || '')];
  dlBtn.style.opacity = done ? '.35' : '1';
  dlBtn.dataset.done = done ? '1' : '';
  paintPlayIcons();
  const note = $('#sheetNote');
  if (t.kind === 'quran') {
    const size = state.sizes[t.rid]?.[t.n];
    note.textContent = done ? 'السورة محمّلة وتشتغل من غير نت' : (size ? `الحجم ${fmtSize(size)} — حمّلها لتشتغل من غير نت` : '');
  } else {
    note.textContent = done ? 'الحلقة محمّلة وتشتغل من غير نت' : 'حمّل الحلقة لتشتغل من غير نت';
  }
}

function paintPlayIcons() {
  const playing = !audio.paused;
  const icon = playing ? svg('i-pause') : svg('i-play');
  $('#pPlay').innerHTML = icon;
  $('#sPlay').innerHTML = icon;
  $('#pPlay').setAttribute('aria-label', playing ? 'إيقاف مؤقت' : 'تشغيل');
}

function paintListState() {
  $$('#surahList .surah').forEach(li => {
    const on = state.cur && state.cur.kind === 'quran' && state.cur.rid === state.rid && String(state.cur.n) === li.dataset.n;
    li.classList.toggle('playing', !!on);
  });
  $$('#showDetail .ep').forEach(el => {
    el.classList.toggle('playing', !!(state.cur && state.cur.kind === 'podcast' && state.cur.epId === el.dataset.ep));
  });
}

function setMediaSession() {
  if (!('mediaSession' in navigator) || !state.cur) return;
  const t = state.cur;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.sub,
      album: t.kind === 'quran' ? 'القرآن الكريم' : 'بودكاست',
      artwork: [{ src: t.art || 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
    navigator.mediaSession.setActionHandler('seekto', d => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
  } catch (e) {}
}

function step(dir) {
  if (!state.cur || !state.queue.length) return;
  const i = state.queue.findIndex(t => tkey(t) === tkey(state.cur));
  const j = i + dir;
  if (j < 0 || j >= state.queue.length) { toast('دي آخر حاجة في القائمة'); return; }
  start(state.queue[j]);
}

/* ------------------------------------------------------------------ */
/* podcasts view                                                       */
/* ------------------------------------------------------------------ */
function renderShows() {
  const box = $('#shows');
  const detail = $('#showDetail');
  if (state.showId) { box.hidden = true; detail.hidden = false; return; }
  box.hidden = false; detail.hidden = true;
  box.innerHTML = state.shows.map(s => {
    const saved = s.episodes.filter(e => state.index[keyP(e.u)]).length;
    return `<button class="show" data-show="${s.id}" type="button">
      <img class="show-art" src="${s.art}" alt="" loading="lazy">
      <div class="show-main">
        <div class="show-name">${s.name}</div>
        <div class="show-sub">${s.desc || s.author || ''}</div>
        <div class="show-count">${s.episodes.length} حلقة${s.episodes[0]?.d ? ` · آخر حلقة ${fmtDate(s.episodes[0].d)}` : ''}${saved ? ` · محمّل ${saved}` : ''}</div>
      </div>
      <span class="chev">${svg('i-chevron')}</span>
    </button>`;
  }).join('');
  $$('.show', box).forEach(b => b.onclick = () => { state.showId = b.dataset.show; renderShows(); renderShowDetail(); $('#main').scrollTop = 0; });
}

function renderShowDetail() {
  const show = state.shows.find(s => s.id === state.showId);
  if (!show) return;
  const d = $('#showDetail');
  d.innerHTML = `
    <button class="back-btn" id="backShows" type="button">${svg('i-chevron')}<span>كل البودكاست</span></button>
    <div class="detail-head">
      <img src="${show.art}" alt="">
      <div>
        <h3>${show.name}</h3>
        <p>${show.author || ''}${show.episodes[0]?.d ? ' · آخر حلقة ' + fmtDate(show.episodes[0].d) : ''}</p>
      </div>
    </div>
    ${show.episodes.map(e => {
      const key = keyP(e.u);
      const saved = !!state.index[key];
      const busy = state.dl.get(key);
      const playing = state.cur && state.cur.kind === 'podcast' && state.cur.epId === e.id;
      return `<div class="ep${playing ? ' playing' : ''}" data-ep="${e.id}">
        <div class="ep-main">
          <div class="ep-title">${e.t}</div>
          <div class="ep-meta">${e.d ? fmtDate(e.d) : ''}${e.sec ? `<span class="sep">·</span>${fmtTime(e.sec)}` : ''}${e.sz ? `<span class="sep">·</span>${fmtSize(e.sz)}` : ''}</div>
        </div>
        <button class="dl-btn" data-state="${saved ? 'done' : busy ? 'downloading' : 'idle'}" data-epdl="${e.id}" type="button" aria-label="تحميل الحلقة">
          ${saved ? svg('i-check') : busy ? svg('i-download') : svg('i-download')}
        </button>
      </div>`;
    }).join('')}`;
  $('#backShows').onclick = () => { state.showId = null; renderShows(); };
  $$('.ep', d).forEach(el => {
    const ep = show.episodes.find(e => e.id === el.dataset.ep);
    el.onclick = ev => { if (ev.target.closest('[data-epdl]')) return; playEpisode(show, ep); };
    el.querySelector('[data-epdl]').onclick = ev => {
      ev.stopPropagation();
      const key = keyP(ep.u);
      if (state.index[key]) removeEpisode(key);
      else if (state.dl.get(key)) toast('الحلقة بتتحمّل دلوقتي');
      else saveEpisode(show, ep);
    };
  });
  paintListState();
}

async function refreshFeeds() {
  const btn = $('#refreshFeeds');
  btn.disabled = true; btn.classList.add('spin');
  let updated = 0, tried = 0;
  for (const show of state.shows) {
    tried++;
    try {
      const res = await fetch(show.feed, { cache: 'no-store', mode: 'cors' });
      if (!res.ok) continue;
      const txt = await res.text();
      const eps = parseFeed(txt);
      if (eps.length) {
        const byUrl = new Map(show.episodes.map(e => [e.u, e]));
        eps.forEach(e => { const old = byUrl.get(e.u); if (old) { old.t = e.t; old.d = e.d; old.sec = e.sec || old.sec; } });
        const known = new Set(show.episodes.map(e => e.u));
        const fresh = eps.filter(e => !known.has(e.u));
        if (fresh.length) {
          const merged = [...show.episodes, ...fresh];
          merged.sort((a, b) => String(b.d || '').localeCompare(String(a.d || '')));
          show.episodes = merged.slice(0, 60);
          updated++;
        }
      }
    } catch (e) { /* feed unreachable — keep the bundled list */ }
  }
  btn.disabled = false; btn.classList.remove('spin');
  renderShows(); if (state.showId) renderShowDetail();
  toast(updated ? 'تم تحديث الحلقات' : 'مفيش حلقات جديدة دلوقتي');
}

function parseFeed(xmlText) {
  try {
    const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
    const items = Array.from(doc.querySelectorAll('item'));
    return items.map(it => {
      const enc = it.querySelector('enclosure');
      const url = enc?.getAttribute('url');
      const type = enc?.getAttribute('type') || '';
      if (!url || !type.startsWith('audio')) return null;
      const d = it.querySelector('pubDate')?.textContent || '';
      let iso = '';
      const dt = new Date(d);
      if (!isNaN(dt)) iso = dt.toISOString().slice(0, 10);
      const dur = it.getElementsByTagName('itunes:duration')[0]?.textContent || '';
      let sec = 0;
      if (dur) {
        if (/^\d+$/.test(dur.trim())) sec = Number(dur);
        else sec = dur.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
      }
      return { id: url, t: (it.querySelector('title')?.textContent || '').trim(), d: iso, sec, u: url, sz: 0 };
    }).filter(Boolean);
  } catch (e) { return []; }
}

/* ------------------------------------------------------------------ */
/* downloads view                                                      */
/* ------------------------------------------------------------------ */
function indexList() { return Object.values(state.index); }

function missingSize(g) {
  const r = state.reciters.find(x => x.id === g.id);
  if (!r) return 0;
  return r.surahs.filter(n => !state.index[keyQ(r.id, n)])
    .reduce((a, n) => a + (state.sizes[r.id]?.[n] || 0), 0);
}

function renderDownloads() {
  const body = $('#downloadsBody');
  const all = indexList();
  const totalSize = all.reduce((a, r) => a + (r.size || 0), 0);
  $('#storageUsed').textContent = totalSize ? fmtSize(totalSize) : '0 م.ب';

  const groups = [];
  state.reciters.forEach(r => {
    const items = all.filter(x => x.kind === 'quran' && x.rid === r.id);
    groups.push({ type: 'quran', id: r.id, name: r.short, total: r.surahs.length, items,
      size: items.reduce((a, b) => a + (b.size || 0), 0) });
  });
  state.shows.forEach(s => {
    const items = all.filter(x => x.kind === 'podcast' && x.showId === s.id);
    if (items.length) groups.push({ type: 'podcast', id: s.id, name: s.name, total: s.episodes.length, items,
      size: items.reduce((a, b) => a + (b.size || 0), 0) });
  });

  const any = all.length > 0;
  const intro = any ? '' : `<div class="empty-state" style="padding:6px 8px 16px"><b>لسه مفيش حاجة محمّلة</b>حمّل سورة من تحت أو من تاب القرآن، وهتلاقيها هنا وتشتغل من غير نت.</div>`;
  body.innerHTML = intro + groups.filter(g => g.items.length || g.type === 'quran').map(g => {
    const running = [...state.dl.entries()].some(([k, v]) => v.status !== 'error' && k.startsWith(`q:${g.id}:`));
    const remaining = g.total - g.items.length;
    return `<div class="dl-group">
      <div class="dl-group-head">
        <div style="flex:1">
          <div class="g-name">${g.name}</div>
          <div class="g-sub">${g.items.length} من ${g.total} ${g.type === 'quran' ? 'سورة' : 'حلقة'}${g.size ? ' · ' + fmtSize(g.size) : ''}</div>
        </div>
        ${g.type === 'quran' && remaining > 0 ? `<button class="mini-btn" data-all="${g.id}" type="button">${running ? 'إلغاء' : 'تحميل الكل' + (missingSize(g) ? ' · ' + fmtSize(missingSize(g)) : '')}</button>` : ''}
        ${g.items.length ? `<button class="mini-btn danger" data-clear="${g.type}:${g.id}" type="button">حذف</button>` : ''}
      </div>
      ${g.items.length ? `<div class="dl-items">${g.items.map(it => `
        <div class="dl-item">
          <span class="n">${it.kind === 'quran' ? (surahInfo(it.n)?.name || 'سورة ' + it.n) : it.title}</span>
          <span class="s">${fmtSize(it.size)}</span>
          <button data-del="${it.key}" type="button" aria-label="حذف">${svg('i-trash')}</button>
        </div>`).join('')}</div>` : ''}
    </div>`;
  }).join('');

  $$('[data-del]', body).forEach(b => b.onclick = () => {
    const rec = state.index[b.dataset.del];
    if (!rec) return;
    if (rec.kind === 'quran') removeQuran(rec.key); else removeEpisode(rec.key);
  });
  $$('[data-all]', body).forEach(b => b.onclick = () => {
    if ([...state.dl.values()].some(v => v.status !== 'error')) { cancelAll(); toast('تم إلغاء التحميل'); return; }
    const r = state.reciters.find(x => x.id === b.dataset.all);
    const missing = r.surahs.filter(n => !state.index[keyQ(r.id, n)]);
    const size = missing.reduce((a, n) => a + (state.sizes[r.id]?.[n] || 0), 0);
    const added = enqueueQuran(missing, r.id);
    if (added) toast(`بدأ تحميل ${added} سورة${size ? ' · ' + fmtSize(size) : ''}`);
  });
  $$('[data-clear]', body).forEach(b => b.onclick = () => {
    const [type, id] = b.dataset.clear.split(':');
    const items = indexList().filter(x => type === 'quran' ? (x.kind === 'quran' && x.rid === id) : (x.kind === 'podcast' && x.showId === id));
    items.forEach(x => type === 'quran' ? removeQuran(x.key) : removeEpisode(x.key));
  });

  refreshStorage();
}

async function refreshStorage() {
  try {
    const est = await navigator.storage.estimate();
    const used = est.usage || 0, quota = est.quota || 0;
    $('#storageOf').textContent = quota ? `من ${fmtSize(quota)} متاحة` : '';
    $('#storageBar').style.width = quota ? Math.min(100, (used / quota) * 100) + '%' : '0%';
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    $('#storageNote').textContent = persisted
      ? 'المساحة محمية — المتصفح مش هيمسح التحميلات من نفسه.'
      : 'المساحة بتتشارك مع باقي حاجات الموبايل. حمّل اللي تحتاجه بس.';
  } catch (e) {}
}

/* ------------------------------------------------------------------ */
/* UI wiring                                                           */
/* ------------------------------------------------------------------ */
function bindUI() {
  $$('.tab').forEach(t => t.onclick = () => setView(t.dataset.view));
  const q = $('#q');
  q.addEventListener('input', () => {
    state.filter = q.value;
    $('#qClear').hidden = !q.value;
    renderSurahs();
  });
  $('#qClear').onclick = () => { q.value = ''; state.filter = ''; $('#qClear').hidden = true; renderSurahs(); q.blur(); };
  $('#refreshFeeds').onclick = refreshFeeds;
  $('#openDownloads').onclick = () => setView('downloads');
  $('#backFromDownloads').onclick = () => setView(state.prevView || 'quran');
  bindPlan();
  bindPrayer();
  bindAzkar();

  $('#pPlay').onclick = () => toggle();
  $('#sPlay').onclick = () => toggle();
  $('#pNext').innerHTML = svg('i-prev');
  $('#sNext').innerHTML = svg('i-prev');
  $('#pPrev').innerHTML = svg('i-next');
  $('#sPrev').innerHTML = svg('i-next');
  $('#pNext').onclick = () => step(1);
  $('#sNext').onclick = () => step(1);
  $('#pPrev').onclick = () => step(-1);
  $('#sPrev').onclick = () => step(-1);
  $('#pOpen').onclick = openSheet;
  $('#sheetClose').onclick = closeSheet;
  $('#sheetBackdrop').onclick = closeSheet;
  $('#sRepeat').onclick = () => {
    state.repeat = !state.repeat;
    $('#sRepeat').classList.toggle('on', state.repeat);
    $('#sRepeat').querySelector('span').textContent = state.repeat ? 'التكرار شغال' : (state.cur?.kind === 'podcast' ? 'تكرار الحلقة' : 'تكرار السورة');
    toast(state.repeat ? 'تكرار السورة شغال' : 'التكرار اتقفل');
  };
  $('#sSpeed').onclick = () => {
    const opts = [1, 1.25, 1.5, 0.75];
    const i = (opts.indexOf(state.speed) + 1) % opts.length;
    state.speed = opts[i];
    audio.playbackRate = state.speed;
    $('#sSpeed').innerHTML = `سرعة <span dir="ltr" style="display:inline-block">${state.speed}×</span>`;
    savePrefs();
  };
  $('#sDownload').onclick = async () => {
    const t = state.cur;
    if (!t) return;
    if (t.kind === 'quran') {
      const key = keyQ(t.rid, t.n);
      if (state.index[key]) { toast('السورة محمّلة بالفعل'); return; }
      const r = state.reciters.find(x => x.id === t.rid);
      if (state.rid !== t.rid) { state.rid = t.rid; renderReciters(); renderSurahs(); }
      enqueueQuran([t.n], t.rid);
      toast('بدأ تحميل السورة');
    } else {
      const show = state.shows.find(s => s.id === t.showId);
      const ep = show?.episodes.find(e => e.id === t.epId);
      if (!ep) return;
      if (state.index[keyP(ep.u)]) { toast('الحلقة محمّلة بالفعل'); return; }
      saveEpisode(show, ep);
    }
  };

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    if (audio.duration) {
      audio.currentTime = (seek.value / 1000) * audio.duration;
      $('#tCur').textContent = fmtTime(audio.currentTime);
    }
  });

  audio.addEventListener('play', () => { paintPlayIcons(); });
  audio.addEventListener('pause', () => { paintPlayIcons(); });
  audio.addEventListener('timeupdate', onTime);
  audio.addEventListener('loadedmetadata', () => { $('#tDur').textContent = fmtTime(audio.duration); });
  audio.addEventListener('ended', () => {
    if (state.repeat) { audio.currentTime = 0; audio.play(); return; }
    if (state.cur && state.queue.length) {
      const i = state.queue.findIndex(t => tkey(t) === tkey(state.cur));
      if (i >= 0 && i < state.queue.length - 1) { start(state.queue[i + 1]); return; }
    }
    paintPlayIcons();
  });
  audio.addEventListener('error', () => {
    if (!audio.src) return;
    toast('مش قادر يشغّل الملف ده — جرّب تاني أو حمّله الأول', true);
  });

  window.addEventListener('online', updateNetPill);
  window.addEventListener('offline', updateNetPill);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installPrompt = e; });

  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!standalone) $('#installCard').hidden = false;
  $('#installBtn').onclick = async () => {
    if (state.installPrompt) {
      state.installPrompt.prompt();
      const r = await state.installPrompt.userChoice.catch(() => null);
      if (r && r.outcome === 'accepted') { toast('تم التثبيت'); $('#installCard').hidden = true; }
      state.installPrompt = null;
    } else {
      toast('من قائمة المتصفح (⋮) اختار «إضافة إلى الشاشة الرئيسية»');
    }
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
}

let lastSave = 0;
function onTime() {
  if (!state.cur || !audio.duration) return;
  const p = audio.currentTime / audio.duration;
  $('#pbFill').style.width = (p * 100) + '%';
  if (!$('#sheet').hidden) {
    $('#seek').value = Math.round(p * 1000);
    $('#tCur').textContent = fmtTime(audio.currentTime);
    $('#tDur').textContent = fmtTime(audio.duration);
  }
  const now = Date.now();
  if (now - lastSave > 5000) {
    lastSave = now;
    idbPut('meta', 'pos:' + tkey(state.cur), { pos: audio.currentTime, at: now }).catch(() => {});
  }
}

function toggle() {
  if (!state.cur) return;
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}

function setView(v) {
  if (v === 'downloads' && state.view !== 'downloads') state.prevView = state.view;
  state.view = v;
  const tabView = v === 'downloads' ? (state.prevView || 'quran') : v;
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === tabView));
  ['quran', 'podcasts', 'plan', 'prayer', 'azkar', 'downloads'].forEach(x => { const el = $('#view-' + x); if (el) el.hidden = x !== v; });
  if (v === 'downloads') renderDownloads();
  if (v === 'podcasts') { renderShows(); if (state.showId) renderShowDetail(); }
  if (v === 'quran') { renderSurahs(); paintListState(); }
  if (v === 'plan') renderPlan();
  if (v === 'prayer') renderPrayer();
  if (v === 'azkar') renderAzkar();
  $('#main').scrollTop = 0;
}

function openSheet() { if (!state.cur) return; $('#sheet').hidden = false; $('#sheet').setAttribute('aria-hidden', 'false'); paintPlayer(); onTime(); }
function closeSheet() { $('#sheet').hidden = true; $('#sheet').setAttribute('aria-hidden', 'true'); }

function updateNetPill() {
  const off = !navigator.onLine;
  $('#netPill').hidden = !off;
  document.body.classList.toggle('offline', off);
}

function savePrefs() {
  idbPut('meta', 'prefs', {
    rid: state.rid, speed: state.speed, prayer: state.prayer,
    last: state.cur ? { kind: state.cur.kind, rid: state.cur.rid, n: state.cur.n, showId: state.cur.showId, epId: state.cur.epId, url: state.cur.url } : null
  }).catch(() => {});
}

async function restore(last) {
  try {
    if (last.kind === 'quran' && last.rid) {
      const r = state.reciters.find(x => x.id === last.rid);
      if (!r || !r.surahs.includes(last.n)) return;
      state.queue = r.surahs.map(x => ({ kind: 'quran', rid: r.id, n: x, title: surahInfo(x)?.name || `سورة ${x}`, sub: r.short }));
      state.cur = state.queue.find(t => t.n === last.n) || null;
      state.curUrl = null;
      paintPlayer(); paintListState();
      const url = await srcFor(state.cur);
      if (url) { audio.src = url; state.curUrl = url; }
    } else if (last.kind === 'podcast' && last.showId) {
      const show = state.shows.find(s => s.id === last.showId);
      const ep = show?.episodes.find(e => e.id === last.epId);
      if (!show || !ep) return;
      state.queue = show.episodes.map(e => ({ kind: 'podcast', showId: show.id, epId: e.id, url: e.u, title: e.t, sub: show.name, art: show.art }));
      state.cur = state.queue.find(t => t.epId === ep.id) || null;
      state.curUrl = null;
      paintPlayer(); paintListState();
      const url = await srcFor(state.cur);
      if (url) { audio.src = url; state.curUrl = url; }
    }
  } catch (e) {}
}

/* ------------------------------------------------------------------ */
/* service worker                                                      */
/* ------------------------------------------------------------------ */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* ================= سكينة — الخطة اليومية / الصلاة / الأذكار ================= */

/* ---------- helpers ---------- */
const pad2 = n => String(n).padStart(2, '0');
const dayStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dayStr(d); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ================= 1) الخطة اليومية ================= */
function planSave() { idbPut('meta', 'plan', state.plan).catch(() => {}); }

function planRollover() {
  const today = dayStr();
  if (!state.plan || !Array.isArray(state.plan.items)) state.plan = { lastDay: today, items: [] };
  let moved = 0;
  state.plan.items.forEach(it => {
    if (!it.done && it.day < today) { it.day = today; it.carried = true; moved++; }
  });
  const cutoff = addDays(today, -7);
  state.plan.items = state.plan.items.filter(it => !it.done || it.day >= cutoff);
  state.plan.lastDay = today;
  if (moved) planSave();
  return moved;
}

function renderPlan() {
  const today = dayStr();
  const items = state.plan.items.filter(it => it.day === today);
  const done = items.filter(i => i.done).length;
  const carried = items.filter(i => i.carried && !i.done).length;

  $('#planDate').textContent = new Date().toLocaleDateString('ar-EG-u-nu-latn', {
    weekday: 'long', day: 'numeric', month: 'long'
  });
  $('#planScore').textContent = items.length ? `${done} من ${items.length}` : '';
  $('#planBar').style.width = items.length ? (done / items.length * 100) + '%' : '0%';

  const cn = $('#planCarry');
  cn.hidden = !carried;
  if (carried) cn.innerHTML = `${svg('i-repeat')}<span>${carried === 1 ? 'بند واحد مرحّل' : carried + ' بنود مرحّلة'} من الأيام اللي فاتت</span>`;

  const list = $('#planList');
  list.innerHTML = items.map(it => `
    <li class="plan-item${it.done ? ' done' : ''}" data-id="${it.id}">
      <button class="pi-check" type="button" data-act="toggle" aria-label="تم">${svg('i-check')}</button>
      <div class="pi-main">
        <div class="pi-text" data-act="edit">${escapeHtml(it.text)}</div>
        ${it.carried ? '<span class="pi-tag">مرحّل</span>' : ''}
      </div>
      <div class="pi-actions">
        <button type="button" data-act="editbtn" aria-label="تعديل">${svg('i-pencil')}</button>
        <button type="button" class="del" data-act="del" aria-label="حذف">${svg('i-trash')}</button>
      </div>
    </li>`).join('');
  $('#planEmpty').hidden = items.length > 0;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function planFind(id) { return state.plan.items.find(i => i.id === id); }

function startEdit(li) {
  const it = planFind(li.dataset.id);
  if (!it) return;
  const main = li.querySelector('.pi-main');
  const old = main.innerHTML;
  main.innerHTML = `<input class="pi-edit" type="text" maxlength="160" value="${escapeHtml(it.text)}">`;
  const input = main.querySelector('input');
  input.focus(); input.select();
  const commit = () => {
    const v = input.value.trim();
    if (v) { it.text = v; planSave(); }
    renderPlan();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    if (e.key === 'Escape') { main.innerHTML = old; }
  });
  input.addEventListener('blur', commit);
}

function bindPlan() {
  $('#planForm').addEventListener('submit', e => {
    e.preventDefault();
    const inp = $('#planInput');
    const text = inp.value.trim();
    if (!text) return;
    state.plan.items.push({ id: uid(), text, done: false, day: dayStr(), carried: false, ts: Date.now() });
    inp.value = '';
    planSave(); renderPlan();
    $('#main').scrollTop = $('#main').scrollHeight;
  });

  $('#planList').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    const li = e.target.closest('.plan-item');
    if (!li) return;
    const it = planFind(li.dataset.id);
    if (!it) return;
    const act = btn ? btn.dataset.act : (e.target.closest('.pi-text') ? 'edit' : null);
    if (act === 'toggle') { it.done = !it.done; planSave(); renderPlan(); }
    else if (act === 'del') { state.plan.items = state.plan.items.filter(x => x.id !== it.id); planSave(); renderPlan(); toast('اتشال من الخطة'); }
    else if (act === 'edit' || act === 'editbtn') { startEdit(li); }
  });
}

/* ================= 2) مواعيد الصلاة ================= */
const TZ_FMT = {};
function fmtClock(d, tz) {
  if (!d) return '—';
  const r = new Date(Math.round(d.getTime() / 60000) * 60000);
  if (!TZ_FMT[tz]) TZ_FMT[tz] = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
  return TZ_FMT[tz].format(r);
}
function fmtClock24(d, tz) {
  if (!d) return '';
  const r = new Date(Math.round(d.getTime() / 60000) * 60000);
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(r);
}

function prayerOpts() {
  const c = Prayer.CITIES.find(x => x.id === state.prayer.city) || Prayer.CITIES[0];
  return { city: c, method: state.prayer.method, madhab: state.prayer.madhab };
}

function prayerData(now = new Date()) {
  const o = prayerOpts();
  const today = Prayer.timesFor(now, o);
  const tmr = Prayer.timesFor(new Date(now.getTime() + 86400000), o);
  const seq = [];
  ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].forEach(k => {
    const lbl = Prayer.ORDER.find(x => x.key === k).label;
    if (today[k]) seq.push({ key: k, label: lbl, at: today[k] });
  });
  if (tmr.fajr) seq.push({ key: 'fajr', label: 'الفجر', at: tmr.fajr, tomorrow: true });
  const next = seq.find(x => x.at > now) || null;
  return { today, tmr, next };
}

function renderPrayer() {
  const { today, next } = prayerData();
  const o = prayerOpts();
  const tz = o.city.tz;

  $('#prayerList').innerHTML = Prayer.ORDER.map(r => {
    const at = today[r.key];
    const isNext = next && !next.tomorrow && next.key === r.key;
    return `<li class="prayer-row${isNext ? ' next' : ''}${r.key === 'sunrise' ? ' sun' : ''}">
      <span class="pr-dot"></span>
      <span class="pr-name">${r.label}</span>
      <span class="pr-time">${fmtClock(at, tz)}</span>
    </li>`;
  }).join('');

  if (next) {
    $('#npName').textContent = next.tomorrow ? 'الفجر (بكرة)' : next.label;
    $('#npTime').textContent = fmtClock(next.at, tz);
    tickPrayer();
  } else {
    $('#npName').textContent = '—';
    $('#npTime').textContent = '';
    $('#npCount').textContent = '';
  }
}

function tickPrayer() {
  if (state.view !== 'prayer') return;
  const { next } = prayerData();
  if (!next) return;
  const diff = Math.max(0, next.at - new Date());
  const h = Math.floor(diff / 3600000), m = Math.floor(diff % 3600000 / 60000), s = Math.floor(diff % 60000 / 1000);
  $('#npCount').textContent = 'باقي ' + (h ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`);
}

function bindPrayer() {
  const cs = $('#citySel');
  cs.innerHTML = Prayer.CITIES.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  cs.value = state.prayer.city;
  const ms = $('#methodSel');
  ms.innerHTML = Object.entries(Prayer.METHODS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  ms.value = state.prayer.method;
  $('#madhabSel').value = state.prayer.madhab;

  const on = (el, key) => el.addEventListener('change', () => {
    state.prayer[key] = el.value;
    savePrefs();
    renderPrayer();
  });
  on(cs, 'city'); on(ms, 'method'); on($('#madhabSel'), 'madhab');
  setInterval(tickPrayer, 1000);
}

/* ================= 3) الأذكار ================= */
function azkarSec() { return state.azkarData.find(s => s.id === state.azkarSec) || state.azkarData[0]; }
function azkarCount(id) { return state.azkarCounts[id] || 0; }
function azkarSave() { idbPut('meta', 'azkar', { day: dayStr(), counts: state.azkarCounts }).catch(() => {}); }

function renderAzkar() {
  const sec = azkarSec();
  if (!sec) return;
  $$('#azkarSeg button').forEach(b => b.classList.toggle('on', b.dataset.sec === state.azkarSec));
  $('#azkarNote').textContent = sec.note || '';

  const key = id => state.azkarSec + ':' + id;
  const doneCount = sec.items.filter(it => azkarCount(key(it.id)) >= it.n).length;
  $('#azkarProgress').textContent = `${doneCount} من ${sec.items.length} خلصوا`;

  $('#azkarList').innerHTML = sec.items.map(it => {
    const c = azkarCount(key(it.id));
    const done = c >= it.n;
    return `<article class="azkar-card${done ? ' done' : ''}" data-id="${it.id}">
      <p class="azkar-text">${escapeHtml(it.t)}</p>
      <div class="azkar-foot">
        <span class="azkar-count">${c} / ${it.n}</span>
        <button class="tap-btn" type="button" data-tap="${it.id}">
          ${done ? svg('i-check') : svg('i-beads')}<span>${done ? 'تم' : 'اضغط'}</span>
        </button>
      </div>
    </article>`;
  }).join('');
}

function bindAzkar() {
  $('#azkarSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-sec]');
    if (!b) return;
    state.azkarSec = b.dataset.sec;
    renderAzkar();
    $('#main').scrollTop = 0;
  });
  $('#azkarList').addEventListener('click', e => {
    const b = e.target.closest('[data-tap]');
    if (!b) return;
    const sec = azkarSec();
    const it = sec.items.find(x => String(x.id) === b.dataset.tap);
    if (!it) return;
    const k = state.azkarSec + ':' + it.id;
    const c = azkarCount(k);
    if (c >= it.n) return;
    const nx = c + 1;
    state.azkarCounts[k] = nx;
    azkarSave();
    const card = b.closest('.azkar-card');
    if (card) {
      const cnt = card.querySelector('.azkar-count');
      if (cnt) cnt.textContent = `${nx} / ${it.n}`;
      if (nx >= it.n) {
        card.classList.add('done');
        b.innerHTML = svg('i-check') + '<span>تم</span>';
      }
    }
    const sec2 = azkarSec();
    const doneN = sec2.items.filter(x => azkarCount(state.azkarSec + ':' + x.id) >= x.n).length;
    $('#azkarProgress').textContent = `${doneN} من ${sec2.items.length} خلصوا`;
    if (navigator.vibrate) navigator.vibrate(8);
  });
  $('#azkarReset').addEventListener('click', () => {
    const sec = azkarSec();
    sec.items.forEach(it => { delete state.azkarCounts[state.azkarSec + ':' + it.id]; });
    azkarSave(); renderAzkar();
    toast('اتصفّر ' + sec.name);
  });
}

async function loadAzkar() {
  try {
    state.azkarData = await fetch('data/azkar.json').then(r => r.json());
  } catch (e) { state.azkarData = []; }
  const saved = await idbGet('meta', 'azkar').catch(() => null);
  if (saved && saved.day === dayStr() && saved.counts) state.azkarCounts = saved.counts;
  else state.azkarCounts = {};
}

document.addEventListener('DOMContentLoaded', init);
})();
