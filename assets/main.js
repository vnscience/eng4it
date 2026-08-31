/* =========================================================================
   IT English Trainer — application logic
   -------------------------------------------------------------------------
   Sections
     1  Data preparation
     2  State & storage
     3  Small helpers (escaping, toasts, theme)
     4  Navigation
     5  Dashboard
     6  Lesson view  (cards / cheat sheet / code)
     7  Detail modal
     8  Speech
     9  Flashcards
    10  Quiz
    11  Reference
    12  Command palette
    13  Keyboard shortcuts
    14  Boot
   ========================================================================= */

/* ------------------------- 1. Data preparation -------------------------- */

/** Fill in the optional fields so the rest of the app can rely on them. */
function normalizeItem(raw, lesson) {
    return {
        id: raw.id,
        symbol: raw.symbol,
        name: raw.name,
        alternatives: raw.alternatives || [],
        reading: raw.reading || raw.name,
        ipa: raw.ipa || '',
        category: raw.category,
        example: raw.example || '',
        exampleReading: raw.exampleReading || '',
        speechName: raw.speechName || raw.name,
        meaning: raw.meaning || '',
        vi: raw.vi || '',
        lessonId: lesson.id,
        lessonTitle: lesson.title
    };
}

const LESSONS_DATA = (window.LESSONS || []).map(lesson => ({
    ...lesson,
    items: lesson.items.map(raw => normalizeItem(raw, lesson)),
    codeExamples: lesson.codeExamples || []
}));

/** Every item of every lesson, flattened — used by search, quiz and practice. */
const ALL_ITEMS = LESSONS_DATA.flatMap(l => l.items);
const ITEM_BY_ID = new Map(ALL_ITEMS.map(i => [i.id, i]));
const LESSON_BY_ID = new Map(LESSONS_DATA.map(l => [l.id, l]));

/* --------------------------- 2. State & storage ------------------------- */

const STORAGE_KEY = 'itEnglishProgressV3';
const LEGACY_KEY = 'itEnglishProgressV2';

const defaultState = () => ({
    learned: [],
    starred: [],
    review: [],
    best: {},              // { lessonId | 'all' : percentage }
    bestOverall: 0,
    streak: { days: 0, last: null },
    lastLesson: 1,
    settings: { theme: 'light', rate: 0.9, showVi: false }
});

let state = defaultState();

function loadState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            state = { ...defaultState(), ...JSON.parse(saved) };
            state.settings = { ...defaultState().settings, ...(state.settings || {}) };
            state.streak = { ...defaultState().streak, ...(state.streak || {}) };
        } else {
            migrateLegacy();
        }
    } catch (err) {
        console.warn('Could not read saved progress, starting fresh.', err);
        state = defaultState();
    }
    ['learned', 'starred', 'review'].forEach(k => {
        if (!Array.isArray(state[k])) state[k] = [];
        state[k] = state[k].filter(id => ITEM_BY_ID.has(id));
    });
}

/** Carry over progress from the first version of the app. */
function migrateLegacy() {
    try {
        const old = localStorage.getItem(LEGACY_KEY);
        if (!old) return;
        const parsed = JSON.parse(old);
        state.learned = (parsed.learnedSymbols || []).filter(id => ITEM_BY_ID.has(id));
        state.bestOverall = parsed.bestQuizPercentage || 0;
        saveState();
    } catch (err) {
        console.warn('Legacy progress could not be migrated.', err);
    }
}

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
        console.warn('Progress could not be saved (storage may be full or blocked).', err);
    }
}

/** Update the daily streak once per calendar day. */
function touchStreak() {
    const today = new Date().toISOString().slice(0, 10);
    const last = state.streak.last;
    if (last === today) return;

    const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    state.streak.days = last === yesterday ? state.streak.days + 1 : 1;
    state.streak.last = today;
    saveState();
}

const isLearned = id => state.learned.includes(id);
const isStarred = id => state.starred.includes(id);

function setMembership(list, id, shouldBeIn) {
    const i = list.indexOf(id);
    if (shouldBeIn && i === -1) list.push(id);
    if (!shouldBeIn && i !== -1) list.splice(i, 1);
}

/* ---------------------------- 3. Small helpers -------------------------- */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

/** Escape text before putting it into innerHTML. */
function esc(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function toast(message, icon = 'fa-circle-check') {
    const host = $('#toast-host');
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.innerHTML = `<i class="fa-solid ${icon}"></i> ${esc(message)}`;
    host.appendChild(el);
    setTimeout(() => {
        el.style.transition = 'opacity .3s, transform .3s';
        el.style.opacity = '0';
        el.style.transform = 'translateY(8px)';
        setTimeout(() => el.remove(), 320);
    }, 2200);
}

/** Symbols longer than a few characters need a smaller type size. */
const longClass = symbol => (symbol.length > 6 ? ' is-long' : '');

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Pick the two lines under an item card's big symbol.
 *
 * For punctuation the symbol, the name and the reading are all different
 * ("&&" / "logical AND" / "and and"). For word-based lessons they are often
 * identical ("Scrum" / "Scrum" / "scrum"), so repeating them reads like a bug.
 * Show only what actually adds information.
 */
function cardLines(item) {
    const name = same(item.name, item.symbol) ? '' : item.name;

    let sub;
    if (state.settings.showVi && item.vi) sub = item.vi;
    else if (!same(item.reading, item.name) && !same(item.reading, item.symbol)) sub = item.reading;
    else sub = item.meaning;

    return { name, sub: sub === name ? '' : sub };
}

function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-bs-theme', theme);
    $('#theme-btn').innerHTML = theme === 'dark'
        ? '<i class="fa-solid fa-sun"></i>'
        : '<i class="fa-solid fa-moon"></i>';
    state.settings.theme = theme;
}

function toggleTheme() {
    setTheme(state.settings.theme === 'dark' ? 'light' : 'dark');
    saveState();
}

/**
 * Very light syntax colouring for the code-reading cards.
 *
 * Everything is matched in a SINGLE pass. Running one regex after another
 * would let a later pattern match inside the markup an earlier one produced
 * (the keyword `class` inside `<span class="tok-str">`, for example).
 */
function highlightCode(code) {
    const TOKEN = new RegExp([
        '(&quot;.*?&quot;|&#39;.*?&#39;|`[^`]*`)',                       // 1: strings
        '(\\/\\/[^\\n]*|#[^\\n]*)',                                     // 2: comments
        '\\b(\\d+(?:\\.\\d+)?)\\b',                                       // 3: numbers
        '\\b(const|let|var|function|return|if|else|for|while|try|catch|' +
        'throw|new|await|async|class|import|export|SELECT|FROM|WHERE|' +
        'INSERT|INTO|VALUES|UPDATE|SET|DELETE|ORDER|GROUP|BY|JOIN|LEFT|' +
        'INNER|ON|LIMIT|AS|COUNT|git|docker|npm|cd|curl|test|expect)\\b'    // 4: keywords
    ].join('|'), 'g');

    return esc(code).replace(TOKEN, (match, str, comment, num, keyword) => {
        if (str) return `<span class="tok-str">${str}</span>`;
        if (comment) return `<span class="tok-com">${comment}</span>`;
        if (num) return `<span class="tok-num">${num}</span>`;
        return `<span class="tok-key">${keyword}</span>`;
    });
}

/* ------------------------------ 4. Navigation --------------------------- */

let currentView = 'dashboard';

function navTo(view) {
    window.speechSynthesis.cancel();
    currentView = view;

    $$('.app-view').forEach(el => el.classList.toggle('active', el.id === view + '-view'));
    $$('[data-nav]').forEach(el => el.classList.toggle('active', el.dataset.nav === view));
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (view === 'practice') buildDeck();
    if (view === 'quiz') resetQuizIntro();
    if (view === 'reference') renderReference();
    if (view === 'dashboard') renderDashboard();
}

/* ------------------------------ 5. Dashboard ---------------------------- */

let levelFilter = 'all';

function setLevelFilter(level, btn) {
    levelFilter = level;
    $$('#level-filter button').forEach(b => b.classList.toggle('active', b === btn));
    renderLessonGrid();
}

function lessonProgress(lesson) {
    const done = lesson.items.filter(i => isLearned(i.id)).length;
    return { done, total: lesson.items.length, percent: Math.round((done / lesson.items.length) * 100) };
}

function renderDashboard() {
    const total = ALL_ITEMS.length;
    const learned = state.learned.length;

    $('#stat-lessons').textContent = LESSONS_DATA.length;
    $('#stat-learned').textContent = learned;
    $('#stat-total').textContent = total;
    $('#stat-progress').textContent = Math.round((learned / total) * 100);
    $('#stat-quiz').textContent = state.bestOverall ? state.bestOverall + '%' : '—';
    $('#streak-days').textContent = state.streak.days;
    $('#lesson-count').textContent = `${LESSONS_DATA.length} lessons · ${total} terms`;

    const lesson = LESSON_BY_ID.get(state.lastLesson) || LESSONS_DATA[0];
    const p = lessonProgress(lesson);
    $('#continue-label').textContent = p.done > 0 ? `Continue: ${lesson.title}` : 'Start learning';

    const reviewBanner = $('#review-banner');
    reviewBanner.classList.toggle('d-none', state.review.length === 0);
    $('#review-count').textContent = state.review.length;

    $('#last-visit').textContent = state.streak.last ? `Last studied ${state.streak.last}.` : '';

    renderLessonGrid();
}

function renderLessonGrid() {
    const grid = $('#lessons-grid');
    const list = LESSONS_DATA.filter(l => levelFilter === 'all' || l.level === levelFilter);

    if (!list.length) {
        grid.innerHTML = `<div class="col-12"><div class="empty"><i class="fa-solid fa-inbox"></i>No lessons at this level.</div></div>`;
        return;
    }

    grid.innerHTML = list.map(lesson => {
        const p = lessonProgress(lesson);
        const categories = [...new Set(lesson.items.map(i => i.category))];
        return `
        <div class="col-md-6 col-xl-4">
            <div class="lesson-card" style="--accent: var(--a-${lesson.accent})" tabindex="0"
                 data-open-lesson="${lesson.id}" role="button">
                <div class="d-flex align-items-start gap-3 mb-3">
                    <div class="lesson-icon"><i class="${esc(lesson.icon)}"></i></div>
                    <div class="flex-grow-1">
                        <div class="d-flex gap-2 mb-1 flex-wrap">
                            <span class="chip chip-accent">${esc(lesson.level)}</span>
                            ${p.percent === 100 ? '<span class="chip chip-ok"><i class="fa-solid fa-check"></i> Done</span>' : ''}
                        </div>
                        <h6 class="fw-bold mb-0">${esc(lesson.title)}</h6>
                        <div class="small text-dim">${esc(lesson.subtitle)}</div>
                    </div>
                </div>
                <p class="small text-body-2 mb-3" style="min-height:40px">${esc(lesson.description)}</p>
                <div class="d-flex flex-wrap gap-1 mb-3">
                    ${categories.slice(0, 3).map(c => `<span class="chip">${esc(c)}</span>`).join('')}
                    ${categories.length > 3 ? `<span class="chip">+${categories.length - 3}</span>` : ''}
                </div>
                <div class="d-flex justify-content-between small mb-1">
                    <span class="text-dim">${lesson.items.length} terms</span>
                    <span class="fw-bold">${p.done} / ${p.total}</span>
                </div>
                <div class="bar"><span style="width:${p.percent}%"></span></div>
            </div>
        </div>`;
    }).join('');
}

function continueLearning() {
    openLesson(state.lastLesson || 1);
}

function exportProgress() {
    const rows = ['id,name,lesson,learned,starred,needs_review'];
    ALL_ITEMS.forEach(i => {
        rows.push([i.id, `"${i.name.replace(/"/g, '""')}"`, i.lessonId,
            isLearned(i.id) ? 1 : 0, isStarred(i.id) ? 1 : 0, state.review.includes(i.id) ? 1 : 0].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'it-english-progress.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast('Progress exported as CSV', 'fa-file-csv');
}

function resetProgress() {
    if (!confirm('Reset all learning progress? This cannot be undone.')) return;
    const theme = state.settings.theme;
    state = defaultState();
    state.settings.theme = theme;
    saveState();
    renderDashboard();
    openLesson(1, true);
    navTo('dashboard');
    toast('Progress reset', 'fa-trash-can');
}

/* ------------------------------ 6. Lesson view -------------------------- */

let currentLesson = null;
let categoryFilter = 'all';
let learnedFilter = 'all';
let lessonTab = 'cards';

function openLesson(id, quiet = false) {
    currentLesson = LESSON_BY_ID.get(id) || LESSONS_DATA[0];
    state.lastLesson = currentLesson.id;
    saveState();

    categoryFilter = 'all';
    learnedFilter = 'all';
    const search = $('#lesson-search');
    if (search) search.value = '';
    $$('#learned-filter button').forEach((b, i) => b.classList.toggle('active', i === 0));

    renderLessonHeader();
    renderCategoryFilters();
    renderItems();
    renderSheet();
    renderCodeExamples();

    if (!quiet) navTo('lesson');
}

function renderLessonHeader() {
    const l = currentLesson;
    const p = lessonProgress(l);
    const categories = [...new Set(l.items.map(i => i.category))].length;

    $('#lesson-view').style.setProperty('--accent', `var(--a-${l.accent})`);
    $('#lesson-icon').innerHTML = `<i class="${esc(l.icon)}"></i>`;
    $('#lesson-icon').style.setProperty('--accent', `var(--a-${l.accent})`);
    $('#lesson-level').textContent = l.level;
    $('#lesson-level').style.setProperty('--accent', `var(--a-${l.accent})`);
    $('#lesson-meta').textContent = `Lesson ${LESSONS_DATA.indexOf(l) + 1} of ${LESSONS_DATA.length} · ${l.items.length} terms · ${categories} groups`;
    $('#lesson-title').textContent = l.title;
    $('#lesson-desc').textContent = l.description;
    $('#lesson-progress-text').textContent = `${p.done} / ${p.total}`;
    $('#lesson-progress-bar').style.width = p.percent + '%';
}

function prevLesson() {
    const i = LESSONS_DATA.indexOf(currentLesson);
    openLesson(LESSONS_DATA[(i - 1 + LESSONS_DATA.length) % LESSONS_DATA.length].id);
}

function nextLesson() {
    const i = LESSONS_DATA.indexOf(currentLesson);
    openLesson(LESSONS_DATA[(i + 1) % LESSONS_DATA.length].id);
}

function setLessonTab(tab, btn) {
    lessonTab = tab;
    $$('#lesson-tabs button').forEach(b => b.classList.toggle('active', b === btn));
    $('#tab-cards').classList.toggle('d-none', tab !== 'cards');
    $('#tab-sheet').classList.toggle('d-none', tab !== 'sheet');
    $('#tab-code').classList.toggle('d-none', tab !== 'code');
}

/** Sync the UI to state.settings.showVi. Safe to call before a lesson is open. */
function applyVietnameseSetting() {
    $('#vi-label').textContent = 'Tiếng Việt: ' + (state.settings.showVi ? 'on' : 'off');
    $('#btn-vi').classList.toggle('btn-brand', state.settings.showVi);
    $('#btn-vi').classList.toggle('btn-ghost', !state.settings.showVi);
    if (!currentLesson) return;
    renderItems();
    renderSheet();
    if (detailItem) renderDetail(detailItem);
}

function toggleVietnamese() {
    state.settings.showVi = !state.settings.showVi;
    saveState();
    applyVietnameseSetting();
}

function renderCategoryFilters() {
    const categories = [...new Set(currentLesson.items.map(i => i.category))];
    $('#category-filters').innerHTML =
        `<button class="filter ${categoryFilter === 'all' ? 'active' : ''}" data-category="all">All groups</button>` +
        categories.map(c => {
            const n = currentLesson.items.filter(i => i.category === c).length;
            return `<button class="filter ${categoryFilter === c ? 'active' : ''}" data-category="${esc(c)}">${esc(c)} <span class="text-dim">${n}</span></button>`;
        }).join('');
}

function setCategoryFilter(category) {
    categoryFilter = category;
    renderCategoryFilters();
    renderItems();
}

function setLearnedFilter(mode, btn) {
    learnedFilter = mode;
    $$('#learned-filter button').forEach(b => b.classList.toggle('active', b === btn));
    renderItems();
}

function visibleItems() {
    const term = ($('#lesson-search')?.value || '').trim().toLowerCase();
    return currentLesson.items.filter(item => {
        if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
        if (learnedFilter === 'learned' && !isLearned(item.id)) return false;
        if (learnedFilter === 'new' && isLearned(item.id)) return false;
        if (learnedFilter === 'starred' && !isStarred(item.id)) return false;
        if (!term) return true;
        return [item.symbol, item.name, item.reading, item.meaning, item.vi, ...item.alternatives]
            .join(' ').toLowerCase().includes(term);
    });
}

function renderItems() {
    if (!currentLesson) return;
    const container = $('#items-container');
    const items = visibleItems();

    if (!items.length) {
        container.innerHTML = `<div class="empty"><i class="fa-solid fa-magnifying-glass"></i>Nothing matches those filters.</div>`;
        renderLessonHeader();
        return;
    }

    const groups = {};
    items.forEach(i => (groups[i.category] ||= []).push(i));

    container.innerHTML = Object.entries(groups).map(([category, list]) => `
        <div class="section-head">
            <h5>${esc(category)}</h5>
            <span class="count">${list.length} ${list.length === 1 ? 'term' : 'terms'}</span>
        </div>
        <div class="row row-cols-2 row-cols-md-3 row-cols-lg-4 row-cols-xl-5 g-2">
            ${list.map(item => { const line = cardLines(item); return `
            <div class="col">
                <div class="item-card ${isLearned(item.id) ? 'learned' : ''}" tabindex="0" role="button" data-open-item="${esc(item.id)}">
                    <i class="fa-solid fa-circle-check item-flag"></i>
                    ${isStarred(item.id) ? '<i class="fa-solid fa-star item-star"></i>' : ''}
                    <div class="item-symbol${longClass(item.symbol)}">${esc(item.symbol)}</div>
                    ${line.name ? `<div class="item-name">${esc(line.name)}</div>` : ''}
                    ${line.sub ? `<div class="item-reading">${esc(line.sub)}</div>` : ''}
                </div>
            </div>`; }).join('')}
        </div>`).join('');

    renderLessonHeader();
}

function renderSheet() {
    if (!currentLesson) return;
    $('#sheet-body').innerHTML = currentLesson.items.map(item => `
        <tr>
            <td class="c-symbol">${esc(item.symbol)}</td>
            <td>
                <div class="fw-semibold">${esc(item.name)}</div>
                ${state.settings.showVi && item.vi ? `<div class="small text-brand">${esc(item.vi)}</div>` : ''}
            </td>
            <td class="text-dim">“${esc(item.reading)}”</td>
            <td class="c-example d-none d-md-table-cell">${esc(item.example)}</td>
            <td class="text-end"><button class="icon-btn no-print" data-speak="${esc(item.id)}" aria-label="Listen"><i class="fa-solid fa-volume-low"></i></button></td>
        </tr>`).join('');
}

function renderCodeExamples() {
    const container = $('#code-container');
    const examples = currentLesson.codeExamples;

    if (!examples.length) {
        container.innerHTML = `<div class="col-12"><div class="empty"><i class="fa-solid fa-code"></i>No code examples in this lesson yet.</div></div>`;
        return;
    }

    container.innerHTML = examples.map((ex, i) => `
        <div class="col-12">
            <div class="card-surface p-3 p-md-4">
                <div class="d-flex justify-content-between align-items-center mb-3">
                    <span class="eyebrow">${esc(ex.title || 'Example ' + (i + 1))}</span>
                    <button class="btn btn-brand btn-sm" data-speak-text="${esc(ex.reading)}">
                        <i class="fa-solid fa-volume-high me-2"></i>Listen
                    </button>
                </div>
                <pre class="code-box mb-3"><code>${highlightCode(ex.code)}</code></pre>
                <div class="reading-note">${esc(ex.reading)}</div>
            </div>
        </div>`).join('');
}

/* ----------------------------- 7. Detail modal -------------------------- */

let detailItem = null;
let detailScope = [];
let itemModal = null;

function openItem(id, scope) {
    const item = ITEM_BY_ID.get(id);
    if (!item) return;
    detailScope = scope && scope.length ? scope : (currentLesson ? currentLesson.items : ALL_ITEMS);
    renderDetail(item);
    itemModal.show();
}

function renderDetail(item) {
    detailItem = item;

    const symbolEl = $('#detail-symbol');
    symbolEl.textContent = item.symbol;
    symbolEl.className = 'detail-symbol' + longClass(item.symbol);

    $('#detail-name').textContent = item.name;
    $('#detail-ipa').textContent = item.ipa || '';
    $('#detail-alt').textContent = item.alternatives.length ? 'Also called: ' + item.alternatives.join(', ') : '';
    $('#detail-reading').textContent = '“' + item.reading + '”';
    $('#detail-meaning').textContent = item.meaning || '—';
    $('#detail-meaning-box').classList.toggle('d-none', !item.meaning);

    const viEl = $('#detail-vi');
    viEl.textContent = item.vi ? 'VN: ' + item.vi : '';
    viEl.classList.toggle('d-none', !item.vi);

    $('#detail-example').textContent = item.example || '—';
    $('#detail-example-reading').textContent = item.exampleReading || item.reading;

    const learnedBtn = $('#btn-learned');
    const done = isLearned(item.id);
    learnedBtn.className = 'btn w-100 ' + (done ? 'btn-brand' : 'btn-ghost');
    learnedBtn.innerHTML = done
        ? '<i class="fa-solid fa-check-double me-2"></i> Learned — tap to undo'
        : '<i class="fa-solid fa-check me-2"></i> Mark as learned';

    const starBtn = $('#btn-star');
    starBtn.classList.toggle('is-on', isStarred(item.id));
    starBtn.innerHTML = isStarred(item.id) ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
}

function stepDetail(delta) {
    if (!detailItem) return;
    const i = detailScope.findIndex(x => x.id === detailItem.id);
    const next = detailScope[(i + delta + detailScope.length) % detailScope.length];
    renderDetail(next);
}

function toggleLearned() {
    if (!detailItem) return;
    const nowLearned = !isLearned(detailItem.id);
    setMembership(state.learned, detailItem.id, nowLearned);
    if (nowLearned) setMembership(state.review, detailItem.id, false);
    saveState();
    renderDetail(detailItem);
    renderItems();
    renderDashboard();
    toast(nowLearned ? `“${detailItem.name}” marked as learned` : `“${detailItem.name}” moved back to new`,
        nowLearned ? 'fa-circle-check' : 'fa-rotate-left');
}

function toggleStar() {
    if (!detailItem) return;
    setMembership(state.starred, detailItem.id, !isStarred(detailItem.id));
    saveState();
    renderDetail(detailItem);
    renderItems();
}

/* -------------------------------- 8. Speech ----------------------------- */

let preferredVoice = null;

function setupVoices() {
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return;
    preferredVoice =
        voices.find(v => v.name.includes('Natural') && v.lang.startsWith('en')) ||
        voices.find(v => v.name.includes('Google US English')) ||
        voices.find(v => v.name.includes('Google UK English')) ||
        voices.find(v => v.name.includes('Samantha')) ||
        voices.find(v => v.name.includes('Aria') && v.lang.startsWith('en')) ||
        voices.find(v => v.name.includes('Zira')) ||
        voices.find(v => v.lang.startsWith('en-US')) ||
        voices.find(v => v.lang.startsWith('en')) ||
        voices[0];
}

function speak(text) {
    if (!('speechSynthesis' in window)) {
        toast('This browser has no text-to-speech', 'fa-volume-xmark');
        return;
    }
    window.speechSynthesis.cancel();
    if (!preferredVoice) setupVoices();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = state.settings.rate;
    if (preferredVoice) utterance.voice = preferredVoice;
    window.speechSynthesis.speak(utterance);
}

function speakItem(id) {
    const item = ITEM_BY_ID.get(id);
    if (item) speak(item.speechName);
}

function speakDetail(what) {
    if (!detailItem) return;
    speak(what === 'example' ? (detailItem.exampleReading || detailItem.example) : detailItem.speechName);
}

/* ------------------------------ 9. Flashcards --------------------------- */

let deck = [];
let deckIndex = 0;
let deckFlipped = false;
let practiceScope = 'lesson';
let practiceMode = 'normal';
let sessionKnown = 0;
let sessionAgain = 0;

function setPracticeScope(scope, btn) {
    practiceScope = scope;
    $$('#practice-scope button').forEach(b => b.classList.toggle('active', b === btn));
    buildDeck();
}

function setPracticeMode(mode, btn) {
    practiceMode = mode;
    $$('#practice-mode button').forEach(b => b.classList.toggle('active', b === btn));
    showCard();
}

function scopeItems(scope) {
    if (scope === 'all') return ALL_ITEMS;
    if (scope === 'review') return state.review.map(id => ITEM_BY_ID.get(id)).filter(Boolean);
    return currentLesson ? currentLesson.items : ALL_ITEMS;
}

function buildDeck() {
    deck = shuffle(scopeItems(practiceScope));
    deckIndex = 0;
    sessionKnown = 0;
    sessionAgain = 0;

    const labels = { lesson: `Deck: ${currentLesson ? currentLesson.title : ''}`, all: 'Deck: every lesson', review: 'Deck: terms you missed' };
    $('#practice-scope-label').textContent = labels[practiceScope];
    $('#practice-total').textContent = deck.length;
    showCard();
}

function showCard() {
    deckFlipped = false;
    $('#flash').classList.remove('flipped');

    if (!deck.length) {
        $('#practice-prompt').textContent = 'Nothing to practise';
        $('#practice-front').textContent = '🎉';
        $('#practice-front').className = 'flash-symbol';
        $('#practice-index').textContent = '0';
        return;
    }

    const item = deck[deckIndex];
    const front = $('#practice-front');

    if (practiceMode === 'normal') {
        $('#practice-prompt').textContent = 'What is this called?';
        front.textContent = item.symbol;
        front.className = 'flash-symbol' + longClass(item.symbol);
    } else if (practiceMode === 'reverse') {
        $('#practice-prompt').textContent = 'Write the symbol or term for';
        front.textContent = item.name;
        front.className = 'flash-symbol is-long';
    } else {
        $('#practice-prompt').textContent = 'Listen — what did you hear?';
        front.textContent = '🔊';
        front.className = 'flash-symbol';
        speak(item.speechName);
    }

    $('#practice-back-eyebrow').textContent = practiceMode === 'reverse' ? 'The symbol' : 'The answer';
    const back = $('#practice-back');
    back.textContent = practiceMode === 'reverse' ? item.symbol : item.name;
    back.className = 'flash-symbol' + (practiceMode === 'reverse' ? longClass(item.symbol) : ' is-long');

    $('#practice-back-reading').textContent = '“' + item.reading + '”';
    $('#practice-back-meaning').textContent = item.meaning;
    $('#practice-back-vi').textContent = item.vi ? 'VN: ' + item.vi : '';
    $('#practice-back-example').textContent = item.example;
    $('#practice-back-example-reading').textContent = item.exampleReading;
    $('#practice-index').textContent = deckIndex + 1;
    $('#practice-known').textContent = sessionKnown;
    $('#practice-again').textContent = sessionAgain;
}

function flipCard() {
    if (!deck.length) return;
    deckFlipped = !deckFlipped;
    $('#flash').classList.toggle('flipped', deckFlipped);
    if (deckFlipped && practiceMode !== 'listen') speakPractice();
}

function speakPractice() {
    if (deck.length) speak(deck[deckIndex].speechName);
}

/** Self-grading: "Got it" counts as learned, "Again" queues the card for review. */
function gradeCard(known) {
    if (!deck.length) return;
    const item = deck[deckIndex];

    if (known) {
        sessionKnown++;
        setMembership(state.learned, item.id, true);
        setMembership(state.review, item.id, false);
    } else {
        sessionAgain++;
        setMembership(state.review, item.id, true);
        deck.push(item);                 // see it again before the session ends
        $('#practice-total').textContent = deck.length;
    }
    saveState();

    deckIndex++;
    if (deckIndex >= deck.length) {
        toast(`Deck finished — ${sessionKnown} known, ${sessionAgain} to review`, 'fa-flag-checkered');
        buildDeck();
        return;
    }
    showCard();
}

function startReviewSession() {
    if (!state.review.length) {
        toast('Nothing to review yet', 'fa-circle-info');
        return;
    }
    practiceScope = 'review';
    $$('#practice-scope button').forEach((b, i) => b.classList.toggle('active', i === 2));
    navTo('practice');
}

/* -------------------------------- 10. Quiz ------------------------------ */

let quizScope = 'lesson';
let quizLength = 10;
let questions = [];
let qIndex = 0;
let qScore = 0;
let qStreak = 0;
let qMissed = [];
let awaitingNext = false;

function setQuizScope(scope, btn) {
    quizScope = scope;
    $$('#quiz-scope button').forEach(b => b.classList.toggle('active', b === btn));
    updateQuizPoolInfo();
}

function setQuizLength(n, btn) {
    quizLength = n;
    $$('#quiz-length button').forEach(b => b.classList.toggle('active', b === btn));
    updateQuizPoolInfo();
}

function updateQuizPoolInfo() {
    const pool = scopeItems(quizScope);
    const best = state.best[quizScope === 'lesson' ? currentLesson.id : quizScope];
    const bestText = best ? ` · your best here is ${best}%` : '';
    $('#quiz-pool-info').innerHTML = pool.length < 4
        ? `<i class="fa-solid fa-triangle-exclamation me-1" style="color:var(--warn)"></i> This pool has only ${pool.length} terms — pick a wider pool.`
        : `<i class="fa-solid fa-circle-info me-1"></i> ${Math.min(quizLength, pool.length)} questions drawn from ${pool.length} terms${bestText}.`;
}

function resetQuizIntro() {
    $('#quiz-intro').classList.remove('d-none');
    $('#quiz-active').classList.add('d-none');
    $('#quiz-result').classList.add('d-none');
    updateQuizPoolInfo();
}

function startQuizFor(scope) {
    quizScope = scope;
    $$('#quiz-scope button').forEach((b, i) => b.classList.toggle('active', i === 0));
    navTo('quiz');
}

function buildQuestions() {
    const pool = scopeItems(quizScope);
    if (pool.length < 4) return [];

    const picked = shuffle(pool).slice(0, Math.min(quizLength, pool.length));

    return picked.map(item => {
        const distractors = shuffle(pool.filter(x => x.id !== item.id)).slice(0, 3);

        // Four question shapes; the meaning-based one needs a meaning to exist.
        const shapes = ['symbol2name', 'name2symbol', 'symbol2reading'];
        if (item.meaning && distractors.every(d => d.meaning)) shapes.push('meaning2name');
        const type = shapes[Math.floor(Math.random() * shapes.length)];

        const q = { item, type, display: item.symbol, mono: true, hint: '' };

        if (type === 'symbol2name') {
            q.prompt = 'What is this called in English?';
            q.correct = item.name;
            q.options = [item.name, ...distractors.map(d => d.name)];
        } else if (type === 'name2symbol') {
            q.prompt = 'Which item is this?';
            q.display = item.name;
            q.mono = false;
            q.correct = item.symbol;
            q.options = [item.symbol, ...distractors.map(d => d.symbol)];
        } else if (type === 'symbol2reading') {
            q.prompt = 'How would you read this aloud?';
            q.correct = item.reading;
            q.options = [item.reading, ...distractors.map(d => d.reading)];
            q.hint = item.example ? `As in: ${item.example}` : '';
        } else {
            q.prompt = 'Which term matches this description?';
            q.display = item.meaning;
            q.mono = false;
            q.correct = item.name;
            q.options = [item.name, ...distractors.map(d => d.name)];
        }

        q.options = shuffle([...new Set(q.options)]);
        return q;
    });
}

function startQuiz() {
    questions = buildQuestions();
    if (!questions.length) {
        toast('Not enough terms in that pool', 'fa-triangle-exclamation');
        resetQuizIntro();
        return;
    }
    qIndex = 0;
    qScore = 0;
    qStreak = 0;
    qMissed = [];

    $('#quiz-intro').classList.add('d-none');
    $('#quiz-result').classList.add('d-none');
    $('#quiz-active').classList.remove('d-none');
    $('#quiz-q-total').textContent = questions.length;
    renderQuestion();
}

function renderQuestion() {
    awaitingNext = false;
    const q = questions[qIndex];

    $('#quiz-q-num').textContent = qIndex + 1;
    $('#quiz-score').textContent = qScore;
    $('#quiz-streak').textContent = qStreak;
    $('#quiz-streak-chip').classList.toggle('d-none', qStreak < 2);
    $('#quiz-bar').style.width = (qIndex / questions.length * 100) + '%';
    $('#quiz-prompt').textContent = q.prompt;
    $('#quiz-hint').textContent = q.hint;

    const display = $('#quiz-display');
    display.textContent = q.display;
    display.className = 'flash-symbol mt-3' + (q.mono ? longClass(q.display) : ' is-long');
    if (!q.mono) display.style.fontFamily = 'inherit'; else display.style.fontFamily = '';

    $('#quiz-options').innerHTML = q.options.map((opt, i) => `
        <div class="col-12 col-md-6">
            <button class="opt" data-answer="${esc(opt)}">
                <span class="opt-key">${String.fromCharCode(65 + i)}</span>
                <span class="${q.type === 'name2symbol' ? 'font-monospace fw-bold' : ''}">${esc(opt)}</span>
            </button>
        </div>`).join('');

    $('#quiz-feedback').classList.add('d-none');
}

function answerQuestion(button, answer) {
    if (awaitingNext) return;
    awaitingNext = true;

    const q = questions[qIndex];
    const correct = answer === q.correct;

    $$('#quiz-options .opt').forEach(b => {
        b.disabled = true;
        if (b.dataset.answer === q.correct) b.classList.add('correct');
    });
    if (!correct) button.classList.add('wrong');

    if (correct) {
        qScore++;
        qStreak++;
        setMembership(state.review, q.item.id, false);
    } else {
        qStreak = 0;
        qMissed.push(q.item);
        setMembership(state.review, q.item.id, true);
    }
    saveState();

    $('#quiz-score').textContent = qScore;
    $('#quiz-feedback-title').innerHTML = correct
        ? '<span style="color:var(--ok)"><i class="fa-solid fa-circle-check me-2"></i>Correct</span>'
        : '<span style="color:var(--bad)"><i class="fa-solid fa-circle-xmark me-2"></i>Not quite</span>';
    $('#quiz-feedback-body').innerHTML =
        `<b>${esc(q.item.symbol)}</b> — ${esc(q.item.name)}, read as “${esc(q.item.reading)}”.` +
        (q.item.meaning ? `<br>${esc(q.item.meaning)}` : '');
    $('#quiz-feedback').classList.remove('d-none');

    speak(q.item.speechName);
    $('#btn-next-q').focus();
}

function nextQuestion() {
    qIndex++;
    if (qIndex < questions.length) renderQuestion();
    else finishQuiz();
}

function finishQuiz() {
    const percent = Math.round((qScore / questions.length) * 100);
    const key = quizScope === 'lesson' ? currentLesson.id : quizScope;

    if (!state.best[key] || percent > state.best[key]) state.best[key] = percent;
    if (percent > state.bestOverall) state.bestOverall = percent;
    saveState();

    $('#quiz-active').classList.add('d-none');
    $('#quiz-result').classList.remove('d-none');
    $('#score-ring').style.setProperty('--p', percent);
    $('#result-percent').textContent = percent + '%';
    $('#result-fraction').textContent = `${qScore} / ${questions.length}`;

    const titles = [
        [100, 'Flawless.', 'Every single one. You could teach this lesson.'],
        [80, 'Strong work.', 'You know this material — try the next lesson or widen the pool to all lessons.'],
        [50, 'Getting there.', 'Solid base. Run the misses through flashcards and come back.'],
        [0, 'Keep going.', 'This is exactly how it starts. Review the list below, then try again.']
    ];
    const [, title, message] = titles.find(t => percent >= t[0]);
    $('#result-title').textContent = title;
    $('#result-message').textContent = message;

    const missedWrap = $('#result-missed');
    missedWrap.classList.toggle('d-none', qMissed.length === 0);
    $('#btn-review-missed').classList.toggle('d-none', state.review.length === 0);
    $('#result-missed-body').innerHTML = qMissed.map(item => `
        <tr>
            <td class="c-symbol">${esc(item.symbol)}</td>
            <td>
                <div class="fw-semibold">${esc(item.name)}</div>
                <div class="small text-dim">“${esc(item.reading)}”</div>
            </td>
            <td class="text-end"><button class="icon-btn" data-speak="${esc(item.id)}" aria-label="Listen"><i class="fa-solid fa-volume-low"></i></button></td>
        </tr>`).join('');

    renderDashboard();
    if (percent === 100) toast('Perfect score!', 'fa-trophy');
}

/* ------------------------------ 11. Reference --------------------------- */

function renderReference() {
    const select = $('#reference-lesson');
    if (!select.options.length) {
        select.innerHTML = '<option value="all">All lessons</option>' +
            LESSONS_DATA.map(l => `<option value="${l.id}">${esc(l.title)}</option>`).join('');
    }

    const term = ($('#reference-search').value || '').trim().toLowerCase();
    const lessonId = select.value;

    const rows = ALL_ITEMS.filter(item => {
        if (lessonId !== 'all' && String(item.lessonId) !== lessonId) return false;
        if (!term) return true;
        return [item.symbol, item.name, item.reading, item.meaning, item.vi, item.category, ...item.alternatives]
            .join(' ').toLowerCase().includes(term);
    });

    $('#reference-count').textContent = `${rows.length} of ${ALL_ITEMS.length} terms`;
    $('#reference-body').innerHTML = rows.length ? rows.map(item => `
        <tr data-open-item="${esc(item.id)}" style="cursor:pointer">
            <td class="c-symbol">${esc(item.symbol)}</td>
            <td>
                <div class="fw-semibold">${esc(item.name)}</div>
                <div class="small text-dim">${esc(item.meaning || item.category)}</div>
            </td>
            <td class="text-dim d-none d-md-table-cell">“${esc(item.reading)}”</td>
            <td class="d-none d-lg-table-cell"><span class="chip">${esc(item.lessonTitle)}</span></td>
            <td class="text-end"><button class="icon-btn no-print" data-speak="${esc(item.id)}" aria-label="Listen"><i class="fa-solid fa-volume-low"></i></button></td>
        </tr>`).join('')
        : `<tr><td colspan="5"><div class="empty"><i class="fa-solid fa-magnifying-glass"></i>No term matches “${esc(term)}”.</div></td></tr>`;
}

/* --------------------------- 12. Command palette ------------------------ */

let paletteModal = null;
let paletteResults = [];
let paletteCursor = 0;

function openPalette() {
    paletteModal.show();
    setTimeout(() => {
        $('#palette-input').value = '';
        $('#palette-input').focus();
        renderPalette();
    }, 150);
}

function renderPalette() {
    const term = $('#palette-input').value.trim().toLowerCase();

    paletteResults = (term
        ? ALL_ITEMS.filter(i => [i.symbol, i.name, i.reading, i.meaning, i.vi, ...i.alternatives].join(' ').toLowerCase().includes(term))
        : ALL_ITEMS.filter(i => state.review.includes(i.id) || isStarred(i.id))
    ).slice(0, 40);

    paletteCursor = 0;

    if (!paletteResults.length) {
        $('#palette-results').innerHTML = `<div class="empty py-4"><i class="fa-solid fa-magnifying-glass"></i>${term ? 'No match.' : 'Start typing to search all ' + ALL_ITEMS.length + ' terms.'}</div>`;
        return;
    }

    $('#palette-results').innerHTML = paletteResults.map((item, i) => `
        <button class="palette-item ${i === 0 ? 'active' : ''}" data-open-item="${esc(item.id)}" data-palette-index="${i}">
            <span class="palette-symbol">${esc(item.symbol)}</span>
            <span class="flex-grow-1">
                <span class="fw-semibold d-block">${esc(item.name)}</span>
                <span class="small text-dim">${esc(item.lessonTitle)} · ${esc(item.category)}</span>
            </span>
            ${isLearned(item.id) ? '<i class="fa-solid fa-circle-check" style="color:var(--ok)"></i>' : ''}
        </button>`).join('');
}

function movePaletteCursor(delta) {
    if (!paletteResults.length) return;
    paletteCursor = (paletteCursor + delta + paletteResults.length) % paletteResults.length;
    const buttons = $$('#palette-results .palette-item');
    buttons.forEach((b, i) => b.classList.toggle('active', i === paletteCursor));
    buttons[paletteCursor].scrollIntoView({ block: 'nearest' });
}

/* -------------------------- 13. Keyboard shortcuts ---------------------- */

function isTyping(target) {
    return target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

document.addEventListener('keydown', e => {
    // Palette is global.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
        return;
    }

    if ($('#paletteModal').classList.contains('show')) {
        if (e.key === 'ArrowDown') { e.preventDefault(); movePaletteCursor(1); }
        if (e.key === 'ArrowUp') { e.preventDefault(); movePaletteCursor(-1); }
        if (e.key === 'Enter' && paletteResults[paletteCursor]) {
            e.preventDefault();
            const item = paletteResults[paletteCursor];
            paletteModal.hide();
            setTimeout(() => openItem(item.id, ALL_ITEMS), 200);
        }
        return;
    }

    if (isTyping(e.target)) return;

    if (currentView === 'practice') {
        if (e.code === 'Space') { e.preventDefault(); flipCard(); }
        if (e.key === '1') gradeCard(false);
        if (e.key === '2') gradeCard(true);
        if (e.key.toLowerCase() === 'l') speakPractice();
        if (e.key === 'ArrowRight') gradeCard(true);
    }

    if (currentView === 'quiz' && awaitingNext && e.key === 'Enter') {
        e.preventDefault();
        nextQuestion();
    }

    if (currentView === 'quiz' && !awaitingNext && /^[1-4a-dA-D]$/.test(e.key)) {
        const index = /[1-4]/.test(e.key) ? Number(e.key) - 1 : e.key.toLowerCase().charCodeAt(0) - 97;
        const button = $$('#quiz-options .opt')[index];
        if (button) button.click();
    }

    if ($('#itemModal').classList.contains('show')) {
        if (e.key === 'ArrowLeft') stepDetail(-1);
        if (e.key === 'ArrowRight') stepDetail(1);
    }
});

/* --------------------------------- 14. Boot ----------------------------- */

/* One delegated click handler for everything rendered dynamically. */
document.addEventListener('click', e => {
    const speakBtn = e.target.closest('[data-speak]');
    if (speakBtn) { e.stopPropagation(); speakItem(speakBtn.dataset.speak); return; }

    const speakText = e.target.closest('[data-speak-text]');
    if (speakText) { speak(speakText.dataset.speakText); return; }

    const lessonCard = e.target.closest('[data-open-lesson]');
    if (lessonCard) { openLesson(Number(lessonCard.dataset.openLesson)); return; }

    const paletteItem = e.target.closest('#palette-results [data-open-item]');
    if (paletteItem) {
        paletteModal.hide();
        setTimeout(() => openItem(paletteItem.dataset.openItem, ALL_ITEMS), 200);
        return;
    }

    const itemCard = e.target.closest('[data-open-item]');
    if (itemCard) {
        const scope = itemCard.closest('#reference-body') ? ALL_ITEMS : visibleItems();
        openItem(itemCard.dataset.openItem, scope);
        return;
    }

    const filter = e.target.closest('[data-category]');
    if (filter) { setCategoryFilter(filter.dataset.category); return; }

    const option = e.target.closest('.opt[data-answer]');
    if (option && !option.disabled) { answerQuestion(option, option.dataset.answer); return; }
});

document.addEventListener('DOMContentLoaded', () => {
    loadState();
    setTheme(state.settings.theme);
    touchStreak();

    itemModal = new bootstrap.Modal($('#itemModal'));
    paletteModal = new bootstrap.Modal($('#paletteModal'));
    $('#palette-input').addEventListener('input', renderPalette);

    if (speechSynthesis.onvoiceschanged !== undefined) speechSynthesis.onvoiceschanged = setupVoices;
    setupVoices();

    // Show the right modifier key in the search hint.
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('#kbd-hint').textContent = 'Ctrl K';

    // Term counts are data-driven, not hard-coded in the markup.
    const searchLabel = document.querySelector('.search-trigger span');
    if (searchLabel) searchLabel.textContent = `Search ${ALL_ITEMS.length} terms…`;
    const refSearch = $('#reference-search');
    if (refSearch) refSearch.placeholder = `Search all ${ALL_ITEMS.length} terms…`;

    openLesson(state.lastLesson || 1, true);
    applyVietnameseSetting();
    renderDashboard();
    navTo('dashboard');
});
