// Prophets' stories reader: one narrated story, scene after scene, with no questions.
// The text follows the narration paragraph by paragraph; at the end it offers the next story.
const $ = (id) => document.getElementById(id);
const audio = $('narration');
const OLD_NAMES = new Map([['ismail', 'ibrahim-ismail'], ['yaqub', 'yusuf-2'], ['zakariya', 'zakariya-yahya'], ['isa', 'maryam-isa']]);
// ?story=<slug> on the Hub; #<slug> where a query string cannot be used (a private preview page).
const viaHash = !location.search && /^#[a-z0-9-]+$/.test(location.hash);
const requested = viaHash ? location.hash.slice(1) : new URLSearchParams(location.search).get('story') || '';
if (viaHash) window.addEventListener('hashchange', () => location.reload());
// Only published stories have a data folder; any other name (a removed or a coming story) goes back to the list.
const slug = OLD_NAMES.get(requested) || (/^[a-z0-9-]+$/.test(requested) ? requested : 'adam');
const dataDirectory = `data/${slug}/`;
const positionKey = `prophets-stories:position:${slug}`;
const doneKey = 'prophets-stories:done';
const arabicDigits = (n) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const state = { story: null, tracks: new Map(), index: 0, paragraph: 0, started: false, playing: false, wantsAudio: true, muted: false, completed: false, audioFailed: false, pendingSeek: null, version: 0, references: null, wakeLock: null, video: null };

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}
const storyURL = (target) => viaHash ? `#${target}` : `?story=${encodeURIComponent(target)}`;
const artURL = (name) => `assets/art/${name}.webp`;
const scene = () => state.story?.scenes[state.index];
const SILENT_NOTE = 'صوت هذه القصة لم يُسجَّل بعد. اقرأها، وانتقل بزرّ «التالي».';
const track = () => state.tracks.get(scene()?.id) || null;
function segmentStart(paragraph) {
  const found = track()?.segments?.find(item => item.paragraph === paragraph);
  return found ? found.start : 0;
}

// ---------- saved place (per device; never required) ----------
function readJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked */ } }
function forget(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } }
function savePosition() {
  if (!state.started || state.completed) return;
  if (state.index === 0 && state.paragraph === 0) { forget(positionKey); return; }
  writeJSON(positionKey, { scene: state.index, paragraph: state.paragraph, at: Date.now() });
}
function markDone() {
  const done = new Set(readJSON(doneKey, []));
  done.add(slug);
  writeJSON(doneKey, [...done]);
  forget(positionKey);
}

// ---------- cover ----------
function titleNodes(title) {
  const match = title.match(/(عليهما السلام|عليه السلام)/);
  if (!match) return [element('span', '', title)];
  const line = element('span', '', title.slice(0, match.index).trim());
  line.append(document.createTextNode(' '), element('small', '', match[0]));
  return [line];
}
function renderCover() {
  const story = state.story;
  document.title = `${story.title} · قصص الأنبياء`;
  document.body.dataset.story = slug;
  $('cover-eyebrow').textContent = [`القصة ${arabicDigits(story.number)} من ${arabicDigits(story.total)}`, story.partLabel].filter(Boolean).join(' · ');
  $('cover-title').replaceChildren(...titleNodes(story.title));
  $('cover-subtitle').textContent = story.subtitle;
  $('cover-hook').textContent = story.hook;
  $('story-wordmark').textContent = story.partLabel ? `${story.name} · ${story.partLabel.replace(/ من .*$/, '')}` : `قصة ${story.name}`;
  $('cover-art').src = artURL(story.cover);
  $('cover-art').alt = `رسم توضيحي لقصة ${story.title}`;
  $('cover-art').hidden = false;
  if (story.previous) {
    const link = $('previous-story');
    link.href = storyURL(story.previous.slug);
    link.replaceChildren(element('span', 'chip-label', 'قبلها'), element('span', '', `قصة ${story.previous.title}`));
    link.hidden = false;
  }
  const saved = readJSON(positionKey, null);
  if (saved && Number.isInteger(saved.scene) && saved.scene < story.scenes.length && (saved.scene > 0 || saved.paragraph > 0)) {
    $('resume').textContent = `أكمل من المشهد ${arabicDigits(saved.scene + 1)}`;
    $('resume').hidden = false;
    $('resume').onclick = () => begin(saved.scene, Math.min(saved.paragraph || 0, story.scenes[saved.scene].paragraphs.length - 1));
  }
}

// ---------- reading ----------
function renderParagraph() {
  const current = scene();
  $('narrative').replaceChildren(element('p', 'paragraph', current.paragraphs[state.paragraph]));
  const card = $('verse-card');
  if (state.paragraph === current.paragraphs.length - 1 && current.verses?.length) {
    card.replaceChildren(...current.verses.flatMap(verse => [element('p', 'verse-text', `﴿${verse.text}﴾`), element('p', 'verse-label', verse.label)]));
    card.hidden = false;
  } else card.hidden = true;
  syncNavigation();
  savePosition();
  requestAnimationFrame(fitLayout);
}
function syncNavigation() {
  const current = scene();
  if (!current) return;
  const lastParagraph = state.paragraph === current.paragraphs.length - 1;
  const lastScene = state.index === state.story.scenes.length - 1;
  $('previous').disabled = !state.completed && state.index === 0 && state.paragraph === 0;
  $('previous').setAttribute('aria-label', state.paragraph > 0 ? 'الفقرة السابقة' : 'المشهد السابق');
  $('next').disabled = state.completed;
  $('next-label').textContent = lastScene && lastParagraph ? 'الختام' : 'التالي';
  $('next').setAttribute('aria-label', lastScene && lastParagraph ? 'ختام القصة' : lastParagraph ? 'المشهد التالي' : 'الفقرة التالية');
  $('reader').dataset.mode = state.completed ? 'closing' : 'reading';
}
function fitLayout() {
  if (!state.started) return;
  const reader = $('reader');
  if (window.matchMedia('(min-width: 900px) and (min-aspect-ratio: 5/4)').matches) { reader.style.removeProperty('--art-height'); return; }
  const viewport = window.innerHeight;
  const preferred = Math.min(460, viewport * (window.innerWidth >= 700 ? .48 : .42));
  const controls = $('story-controls').hidden ? 0 : $('story-controls').offsetHeight;
  const used = document.querySelector('.reader-header').offsetHeight + 3 + $('page-content').scrollHeight + controls;
  reader.style.setProperty('--art-height', `${Math.round(Math.min(preferred, Math.max(150, viewport - used)))}px`);
}
function seek(seconds) { state.pendingSeek = seconds; applySeek(); }
function applySeek() {
  if (state.pendingSeek === null || audio.readyState < 1) return;
  try { audio.currentTime = state.pendingSeek; state.pendingSeek = null; } catch { /* retry when metadata loads */ }
}
function setParagraph(index, { play = state.wantsAudio } = {}) {
  const current = scene();
  if (!current || index < 0 || index >= current.paragraphs.length) return;
  state.paragraph = index;
  state.completed = false;
  seek(segmentStart(index));
  renderParagraph();
  if (play && !state.audioFailed) playNarration();
}

function showArt(image, focus = {}) {
  const stage = $('scene-stage');
  const art = $('scene-art');
  stage.style.setProperty('--fx', focus.x || '50%');
  stage.style.setProperty('--fy', focus.y || '50%');
  stage.style.setProperty('--zoom', String(focus.zoom || 1));
  stage.dataset.image = image;
  art.src = artURL(image);
  $('art-backdrop').style.backgroundImage = `url("${artURL(image)}")`;
  art.style.animation = 'none';
  void art.offsetWidth;
  art.style.animation = '';
}
function renderScene(index, { play = state.wantsAudio, paragraph = 0 } = {}) {
  const story = state.story;
  if (!story || index < 0 || index >= story.scenes.length) return;
  ++state.version;
  state.index = index;
  state.paragraph = paragraph;
  state.completed = false;
  state.audioFailed = false;
  const current = scene();
  $('cover').hidden = true;
  $('reader').hidden = false;
  $('reading').hidden = false;
  $('closing').hidden = true;
  $('story-controls').hidden = false;
  $('audio-notice').hidden = true;
  $('art-error').hidden = true;
  $('scene-title').textContent = current.title;
  $('scene-number').textContent = arabicDigits(index + 1);
  $('scene-total').textContent = arabicDigits(story.scenes.length);
  showArt(current.image, current.focus);
  $('scene-art').alt = `رسم توضيحي: ${current.title}`;
  const progress = document.querySelector('.story-progress');
  progress.setAttribute('aria-valuemax', story.scenes.length);
  progress.setAttribute('aria-valuenow', index + 1);
  $('story-progress-fill').style.width = `${((index + 1) / story.scenes.length) * 100}%`;
  $('audio-progress-fill').style.width = '0%';
  audio.pause();
  if (state.silent) audio.removeAttribute('src');
  else { audio.src = current.audio; audio.load(); }
  state.pendingSeek = state.silent ? null : segmentStart(paragraph) || null;
  renderParagraph();
  updateMediaSession();
  if (state.silent) { notice(SILENT_NOTE); syncPlayUI(); }
  else if (play) playNarration(); else syncPlayUI();
  $('page-content').scrollTop = 0;
  const next = story.scenes[index + 1];
  if (next) { const image = new Image(); image.src = artURL(next.image); }
}

function finishStory() {
  pauseNarration();
  state.completed = true;
  markDone();
  const story = state.story;
  $('reading').hidden = true;
  $('closing').hidden = false;
  $('story-controls').hidden = true;
  $('closing-title').textContent = story.title;
  $('closing-summary').textContent = story.summary;
  const next = $('next-story');
  if (story.next) {
    next.href = storyURL(story.next.slug);
    next.replaceChildren(element('span', '', `القصة التالية: ${story.next.title}`), icon('i-left'));
    next.hidden = false;
  } else next.hidden = true;
  showArt(story.cover, {});
  $('scene-art').alt = `رسم توضيحي لقصة ${story.title}`;
  syncNavigation();
  requestAnimationFrame(fitLayout);
  (story.next ? next : $('restart')).focus({ preventScroll: true });
}

// ---------- audio ----------
function syncPlayUI() {
  document.body.dataset.playing = String(state.playing);
  $('play-icon').setAttribute('href', state.playing ? '#i-pause' : '#i-play');
  $('play-pause').setAttribute('aria-label', state.playing ? 'إيقاف مؤقت' : 'تشغيل');
}
function pauseNarration({ keepIntent = false } = {}) {
  if (!keepIntent) state.wantsAudio = false;
  state.playing = false;
  audio.pause();
  releaseWakeLock();
  syncPlayUI();
}
function notice(message) { $('audio-notice').hidden = false; $('audio-notice').textContent = message; requestAnimationFrame(fitLayout); }
function playNarration() {
  if (!state.started || state.completed) return;
  if (state.silent) { notice(SILENT_NOTE); return; }
  const version = state.version;
  state.wantsAudio = true;
  audio.muted = state.muted;
  state.playing = true;
  syncPlayUI();
  holdWakeLock();
  const result = audio.play();
  result?.catch?.(error => {
    if (version !== state.version || error.name === 'AbortError') return;
    state.playing = false;
    syncPlayUI();
    if (error.name === 'NotAllowedError') notice('اضغط زرّ التشغيل لتسمع القصة.');
    else audioFailed();
  });
}
function audioFailed() {
  state.audioFailed = true;
  state.playing = false;
  releaseWakeLock();
  notice('تعذّر تشغيل الصوت. يمكنك قراءة القصة والتنقّل بزرّ «التالي»، أو الضغط على «أعد الفقرة» للمحاولة من جديد.');
  syncPlayUI();
}
function onTime() {
  if (!state.started || state.completed || state.pendingSeek !== null) return;
  const duration = audio.duration;
  const time = audio.currentTime;
  $('audio-progress-fill').style.width = `${Number.isFinite(duration) && duration > 0 ? Math.min(100, time / duration * 100) : 0}%`;
  let paragraph = 0;
  for (const item of track()?.segments || []) if (time + .05 >= item.start) paragraph = item.paragraph;
  if (paragraph !== state.paragraph && paragraph < scene().paragraphs.length) {
    state.paragraph = paragraph;
    renderParagraph();
  }
}
audio.addEventListener('timeupdate', onTime);
audio.addEventListener('loadedmetadata', applySeek);
audio.addEventListener('seeked', onTime);
audio.addEventListener('play', () => { if (state.started && !state.completed) { state.playing = true; syncPlayUI(); } });
audio.addEventListener('pause', () => { if (!audio.ended) { state.playing = false; syncPlayUI(); } });
audio.addEventListener('error', () => { if (state.started && audio.getAttribute('src')) audioFailed(); });
audio.addEventListener('canplay', () => { if (state.audioFailed) { state.audioFailed = false; $('audio-notice').hidden = true; } });
audio.addEventListener('ended', () => {
  if (!state.started || state.completed) return;
  $('audio-progress-fill').style.width = '100%';
  if (state.index < state.story.scenes.length - 1) renderScene(state.index + 1, { play: true });
  else finishStory();
});

async function holdWakeLock() {
  try {
    if ('wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
    }
  } catch { /* optional */ }
}
function releaseWakeLock() { try { state.wakeLock?.release(); } catch { /* optional */ } state.wakeLock = null; }
function updateMediaSession() {
  if (!('mediaSession' in navigator) || !state.story) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `${state.story.title}: ${scene().title}`, artist: 'قصص الأنبياء', artwork: [{ src: new URL(artURL(scene().image), location.href).href, sizes: '1536x1024', type: 'image/webp' }] });
    navigator.mediaSession.setActionHandler('play', playNarration);
    navigator.mediaSession.setActionHandler('pause', () => pauseNarration());
    navigator.mediaSession.setActionHandler('nexttrack', goNext);
    navigator.mediaSession.setActionHandler('previoustrack', goPrevious);
  } catch { /* optional */ }
}

// ---------- controls ----------
function begin(index = 0, paragraph = 0) {
  state.started = true;
  state.wantsAudio = true;
  renderScene(index, { paragraph, play: true });
  $('scene-title').focus({ preventScroll: true });
}
function goNext() {
  if (state.completed) return;
  if (state.paragraph < scene().paragraphs.length - 1) setParagraph(state.paragraph + 1);
  else if (state.index < state.story.scenes.length - 1) renderScene(state.index + 1);
  else finishStory();
}
function goPrevious() {
  if (state.completed) { renderScene(state.story.scenes.length - 1, { paragraph: state.story.scenes.at(-1).paragraphs.length - 1 }); return; }
  if (state.paragraph > 0) setParagraph(state.paragraph - 1);
  else if (state.index > 0) renderScene(state.index - 1, { paragraph: state.story.scenes[state.index - 1].paragraphs.length - 1 });
}
$('start').addEventListener('click', () => { forget(positionKey); begin(0, 0); });
$('next').addEventListener('click', goNext);
$('previous').addEventListener('click', goPrevious);
$('play-pause').addEventListener('click', () => {
  if (state.playing) pauseNarration();
  else if (audio.ended) setParagraph(state.paragraph, { play: true });
  else playNarration();
});
$('replay').addEventListener('click', () => {
  if (state.audioFailed) renderScene(state.index, { paragraph: state.paragraph, play: true });
  else setParagraph(state.paragraph, { play: true });
});
$('mute').addEventListener('click', () => {
  state.muted = !state.muted;
  audio.muted = state.muted;
  $('mute').setAttribute('aria-pressed', String(state.muted));
  $('mute').setAttribute('aria-label', state.muted ? 'إلغاء كتم الصوت' : 'كتم الصوت');
  $('mute-icon').setAttribute('href', state.muted ? '#i-muted' : '#i-volume');
});
$('restart').addEventListener('click', () => begin(0, 0));
$('scene-art').addEventListener('error', () => { $('art-error').hidden = false; });
new ResizeObserver(() => requestAnimationFrame(fitLayout)).observe($('page-content'));
window.addEventListener('resize', fitLayout);
document.addEventListener('visibilitychange', () => { if (document.hidden && state.playing) pauseNarration({ keepIntent: true }); });
window.addEventListener('pagehide', () => pauseNarration());

// ---------- the story film (only stories listed in data/videos.json; the cards stay as they are) ----------
const film = $('story-video');
let shownChapter = -1;
function filmChapter(time) {
  let index = 0;
  state.video.chapters.forEach((chapter, i) => { if (time + .05 >= chapter.start) index = i; });
  return index;
}
function filmParagraph(index, time) {
  let paragraph = 0;
  (state.video.chapters[index].paragraphs || []).forEach((start, i) => { if (time + .05 >= start) paragraph = i; });
  return Math.min(paragraph, state.story.scenes[index].paragraphs.length - 1);
}
function seekFilm(seconds) {
  const go = () => { try { film.currentTime = seconds; } catch { /* waits for metadata */ } };
  if (film.readyState >= 1) go(); else film.addEventListener('loadedmetadata', go, { once: true });
}
function syncFilm() {
  if (!state.video) return;
  const current = filmChapter(film.currentTime || 0);
  if (current === shownChapter) return;
  shownChapter = current;
  $('video-chapters').querySelectorAll('.chapter').forEach((button, i) => button.setAttribute('aria-current', String(i === current)));
  $('video-chapters').children[current]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  $('video-to-cards-label').textContent = `أكمل بالكروت من المشهد ${arabicDigits(current + 1)}`;
}
function setupFilm() {
  const story = state.story;
  $('video-title').textContent = story.title;
  $('video-chapters').replaceChildren(...state.video.chapters.map((chapter, i) => {
    const button = element('button', 'chapter');
    button.type = 'button';
    button.append(element('b', '', arabicDigits(i + 1)), element('span', '', story.scenes[i].title));
    button.addEventListener('click', () => { seekFilm(chapter.start); film.play()?.catch?.(() => {}); });
    return button;
  }));
  if (story.next) {
    $('video-next').href = storyURL(story.next.slug);
    $('video-next').replaceChildren(element('span', '', `القصة التالية: ${story.next.title}`), icon('i-left'));
  }
  for (const id of ['watch-video', 'header-video', 'closing-video']) $(id).hidden = false;
}
function filmMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `${state.story.title}: فيلم القصة`, artist: 'قصص الأنبياء', artwork: [{ src: new URL(state.video.poster, location.href).href, sizes: '1280x720', type: 'image/jpeg' }] });
    navigator.mediaSession.setActionHandler('play', () => film.play()?.catch?.(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => film.pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => { const i = filmChapter(film.currentTime); if (i < state.video.chapters.length - 1) seekFilm(state.video.chapters[i + 1].start); });
    navigator.mediaSession.setActionHandler('previoustrack', () => { const i = filmChapter(film.currentTime); seekFilm(state.video.chapters[film.currentTime - state.video.chapters[i].start < 3 ? Math.max(0, i - 1) : i].start); });
  } catch { /* optional */ }
}
// from: 'cover' continues where the film was left, 'reader' starts at the card's scene, 'closing' starts from the beginning.
function openFilm(from) {
  if (!state.video) return;
  if (state.playing) pauseNarration();
  if (!film.getAttribute('src')) { film.poster = state.video.poster; film.src = state.video.src; }
  $('video-note').hidden = true;
  $('video-next').hidden = !(film.ended && state.story.next);
  $('video-dialog').showModal();
  document.body.classList.add('modal-open');
  shownChapter = -1;
  const scene = Math.min(state.index, state.video.chapters.length - 1);
  seekFilm(from === 'reader' ? state.video.chapters[scene].start : from === 'closing' || film.ended ? 0 : film.currentTime || 0);
  syncFilm();
  filmMediaSession();
  film.play()?.catch?.(() => { /* the viewer presses play */ });
}
$('watch-video').addEventListener('click', () => openFilm('cover'));
$('header-video').addEventListener('click', () => openFilm('reader'));
$('closing-video').addEventListener('click', () => openFilm('closing'));
$('close-video').addEventListener('click', () => $('video-dialog').close());
$('video-dialog').addEventListener('close', () => {
  film.pause();
  document.body.classList.remove('modal-open');
  updateMediaSession();
});
$('video-to-cards').addEventListener('click', () => {
  const time = film.currentTime || 0, index = filmChapter(time), paragraph = filmParagraph(index, time);
  $('video-dialog').close();
  begin(index, paragraph);
});
film.addEventListener('timeupdate', syncFilm);
film.addEventListener('seeked', syncFilm);
film.addEventListener('play', () => { holdWakeLock(); $('video-next').hidden = true; });
film.addEventListener('pause', () => { if (!state.playing) releaseWakeLock(); });
film.addEventListener('ended', () => { markDone(); releaseWakeLock(); if (state.story.next) $('video-next').hidden = false; });
film.addEventListener('error', () => {
  if (!film.getAttribute('src')) return;
  $('video-note').textContent = 'تعذّر تشغيل الفيديو. تحقّق من الاتصال، أو تابع القصة بالكروت.';
  $('video-note').hidden = false;
});
document.addEventListener('visibilitychange', () => { if (document.hidden && !film.paused) film.pause(); });
window.addEventListener('pagehide', () => film.pause());

// ---------- sources ----------
function safeURL(value) { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; } }
function externalLink(text, href) { const a = element('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
async function showReferences() {
  if (state.playing) pauseNarration({ keepIntent: true });
  $('references-dialog').showModal();
  document.body.classList.add('modal-open');
  if (state.references) return;
  const body = $('references-body');
  try {
    const response = await fetch(`${dataDirectory}references.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error('unavailable');
    const refs = state.references = await response.json();
    body.replaceChildren(element('p', 'reference-title', refs.title), element('p', 'reference-note', refs.note));
    for (const source of refs.sources || []) {
      const block = element('div', 'reference-source');
      const url = safeURL(source.url);
      block.append(url ? externalLink(source.title, url) : element('p', '', source.title));
      const tafsir = safeURL(source.tafsir);
      if (tafsir) block.append(externalLink('تفسير السعدي', tafsir));
      body.append(block);
    }
    if (refs.verses?.length) body.append(element('h3', '', 'الآيات المعروضة في القصة'));
    for (const verse of refs.verses || []) {
      const block = element('section', 'reference-verse');
      block.append(element('p', 'verse-text', `﴿${verse.text}﴾`), element('p', 'verse-label', verse.label));
      body.append(block);
    }
  } catch {
    state.references = null;
    body.replaceChildren(element('p', '', 'تعذّر تحميل المصادر. تحقّق من الاتصال ثم أعد فتح هذه النافذة.'));
  }
}
document.querySelectorAll('[data-open-references]').forEach(button => button.addEventListener('click', showReferences));
$('close-references').addEventListener('click', () => $('references-dialog').close());
$('references-dialog').addEventListener('close', () => {
  document.body.classList.remove('modal-open');
  if (state.started && state.wantsAudio && !state.completed && !state.playing) playNarration();
});
$('references-dialog').addEventListener('click', event => {
  if (event.target !== $('references-dialog')) return;
  const rect = $('references-dialog').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('references-dialog').close();
});

// ---------- start ----------
async function initialize() {
  try {
    const [storyResponse, manifestResponse, videosResponse] = await Promise.all([
      fetch(`${dataDirectory}story.json`, { cache: 'no-cache' }),
      fetch(`${dataDirectory}audio-manifest.json`, { cache: 'no-cache' }).catch(() => null),
      fetch('data/videos.json', { cache: 'no-cache' }).catch(() => null),
    ]);
    if (storyResponse.status === 404) { location.replace(document.querySelector('[data-hub-link]').href); return; }
    if (!storyResponse.ok) throw new Error('story unavailable');
    state.story = await storyResponse.json();
    if (!state.story.scenes?.length) throw new Error('story empty');
    if (manifestResponse?.ok) {
      try { for (const item of (await manifestResponse.json()).scenes || []) state.tracks.set(item.id, item); } catch { /* the text still works */ }
    }
    if (videosResponse?.ok) {
      try {
        const info = (await videosResponse.json())[slug];
        if (info?.src && info.chapters?.length === state.story.scenes.length) state.video = info;
      } catch { /* the cards still work without the film */ }
    }
    state.silent = state.tracks.size === 0;
    document.body.dataset.silent = String(state.silent);
    if (requested !== slug) history.replaceState(null, '', storyURL(slug));
    renderCover();
    if (state.video) setupFilm();
    $('start-label').textContent = state.silent ? 'اقرأ القصة' : 'ابدأ القصة';
    $('start').disabled = false;
    if (!state.silent) { audio.src = state.story.scenes[0].audio; audio.load(); }
  } catch {
    $('start-label').textContent = 'أعد تحميل القصة';
    $('load-message').textContent = 'تعذّر تحميل القصة. تحقّق من الاتصال ثم أعد تحميل الصفحة.';
    $('start').disabled = false;
    $('start').replaceWith($('start').cloneNode(true));
    $('start').addEventListener('click', () => location.reload());
  }
}
initialize();
