import {
    saveSettingsDebounced,
    eventSource,
    event_types,
    setExtensionPrompt,
    extension_prompt_types
} from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { generateCard, renderCardHTML } from './cardGenerator.js';

const EXTENSION_NAME = 'st-lotto';
const MAX_PLAYERS = 20;
const MAX_CARDS = 5;
const MAX_BARRELS = 10;

const FAB_POS_KEY = 'lotto_fab_pos';
const FAB_MARGIN = 8;
const FAB_SIZE = 56;

// Условие победы: 'row' — первый ряд, 'twoRows' — два ряда, 'full' — квартира.
const WIN_CONDITIONS = {
    row: { ru: 'Первый ряд (короткая)', en: 'first to close one row on a card (5 numbers)' },
    twoRows: { ru: 'Два ряда (средняя)', en: 'first to close two rows on one card (10 numbers)' },
    full: { ru: 'Полная карточка (квартира)', en: 'first to fully close a card (all 15 numbers)' },
};

const WIN_KIND = {
    row: { ru: 'ряд', en: 'one row' },
    two_rows: { ru: 'два ряда', en: 'two rows' },
    full: { ru: 'квартира', en: 'full card' },
};

function winKindRu(kind) {
    return (WIN_KIND[kind] && WIN_KIND[kind].ru) || kind;
}

function placeLabelRu(place) {
    return place + '-е место';
}

function placeLabelEn(place) {
    if (place === 1) return '1st place';
    if (place === 2) return '2nd place';
    if (place === 3) return '3rd place';
    return place + 'th place';
}

function defaultSettings() {
    return {
        players: [],        // [{ name: string, cards: [[3×9], ...], isMe: bool }]
        cardsPerPlayer: 1,  // 1..5
        barrelsPerDraw: 3,  // 1..10
        winCondition: 'full', // 'row' | 'twoRows' | 'full'
        widgetEnabled: true,
        bag: [],            // оставшиеся бочонки 1..90
        drawn: [],          // все выпавшие бочонки по порядку
        lastDraw: [],       // бочонки, выпавшие в последний ход
        status: 'idle',     // 'idle' | 'playing'
        winners: [],        // сообщения о победах
        drawHistory: [],    // история ходов: массивы бочонков по ходам (для отката)
    };
}

function getSettings() {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = defaultSettings();
    }
    const s = extension_settings[EXTENSION_NAME];
    if (!s.winCondition) s.winCondition = 'full';
    // Бэкфилл: старые сохранения хранили победителей без номера места.
    if (s.winners && s.winners.length && s.winners.some(w => typeof w.place !== 'number')) {
        s.winners = recomputeWinners(s);
        save();
    }
    // Бэкфилл: история ходов для отката (старые сохранения знают только последний ход).
    if (!Array.isArray(s.drawHistory)) {
        s.drawHistory = [];
        if (Array.isArray(s.lastDraw) && s.lastDraw.length) s.drawHistory.push(s.lastDraw.slice());
        save();
    }
    return s;
}

function save() {
    saveSettingsDebounced();
}

// ---- Мешок и ход ----

function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}

function newBag() {
    const bag = [];
    for (let n = 1; n <= 90; n++) bag.push(n);
    return shuffle(bag);
}

function drawBarrels(s) {
    if (s.status !== 'playing') return [];
    const n = Math.min(s.barrelsPerDraw, s.bag.length);
    const drawn = s.bag.slice(0, n);
    s.bag = s.bag.slice(n);
    s.drawn = s.drawn.concat(drawn);
    s.lastDraw = drawn;
    if (!Array.isArray(s.drawHistory)) s.drawHistory = [];
    s.drawHistory.push(drawn.slice());
    return drawn;
}

// ---- Победа ----

function drawnSet(s) {
    return new Set(s.drawn);
}

function cardStatus(card, closed) {
    const rows = card.map(row => row.every(n => n === 0 || closed.has(n)));
    const full = card.every((row, r) => rows[r]);
    return { rows, full };
}

const KIND_BY_COND = { row: 'row', twoRows: 'two_rows', full: 'full' };

function cardSatisfies(card, closed, cond) {
    const st = cardStatus(card, closed);
    if (cond === 'full') return st.full;
    const n = st.rows.filter(Boolean).length;
    if (cond === 'twoRows') return n >= 2;
    if (cond === 'row') return n >= 1;
    return false;
}

// Победа разыгрывается по порядку выпавших бочонков: кто закрылся первым — тот и выиграл.
// Закрывшиеся на одном и том же бочонке считаются одновременно (ничья) и получают одно место.
// Игра не останавливается на первом победителе: продолжение ходов определяет 2-е, 3-е и т.д. места.
function recomputeWinners(s) {
    const cond = s.winCondition || 'full';
    const kind = KIND_BY_COND[cond] || cond;
    const closed = new Set();
    const winners = [];
    const wonPlayers = new Set();
    for (const barrel of s.drawn) {
        closed.add(barrel);
        const newly = [];
        s.players.forEach((p, pi) => {
            if (wonPlayers.has(pi)) return;
            const ci = p.cards.findIndex(card => cardSatisfies(card, closed, cond));
            if (ci >= 0) {
                wonPlayers.add(pi);
                newly.push({ playerIndex: pi, player: p.name, kind, card: ci, barrel });
            }
        });
        if (newly.length) {
            // Все закрывшиеся на этом бочонке делят одно место (ничья).
            const place = winners.length + 1;
            newly.forEach(w => { w.place = place; });
            winners.push(...newly);
        }
    }
    return winners;
}

// Полный пересчёт всех мест (стабильно по порядку бочонков).
function checkWinners(s) {
    s.winners = recomputeWinners(s);
    return s.winners;
}

// ---- Промпт ----

function cardToPromptText(card, closed) {
    return card.map(row => row.map(n => {
        if (n === 0) return '·';
        return closed.has(n) ? '[' + n + ']' : String(n);
    }).join(' ')).join('\n');
}

function buildPrompt() {
    const s = getSettings();
    if (s.status !== 'playing' || s.players.length === 0) return '';

    const closed = drawnSet(s);
    const cond = WIN_CONDITIONS[s.winCondition] || WIN_CONDITIONS.full;
    const lines = [];
    lines.push('[TABLE GAME: RUSSIAN LOTTO]');
    lines.push('A game is in progress. Closed numbers are in [brackets]; empty cells are marked "·".');
    lines.push('Win condition: ' + cond.en + '.');

    if (s.lastDraw.length) {
        lines.push('Barrels drawn this turn: ' + s.lastDraw.join(', '));
    }
    if (s.drawn.length) {
        lines.push('Barrels drawn so far (' + s.drawn.length + ' of 90): ' + s.drawn.join(', '));
    }

    for (const p of s.players) {
        lines.push('');
        lines.push('Player: ' + p.name);
        p.cards.forEach((card, i) => {
            lines.push('  Card ' + (i + 1) + ':');
            cardToPromptText(card, closed).split('\n').forEach(row => lines.push('    ' + row));
        });
    }

    if (s.winners.length) {
        const desc = s.winners.map(w => placeLabelEn(w.place) + ': ' + w.player + ' — '
            + ((WIN_KIND[w.kind] && WIN_KIND[w.kind].en) || w.kind)
            + (w.barrel ? ' (on barrel ' + w.barrel + ')' : '')).join('; ');
        lines.push('');
        lines.push('[WINNERS] ' + desc + '.');
        const wonCount = new Set(s.winners.map(w => w.playerIndex)).size;
        if (wonCount < s.players.length && s.bag.length > 0) {
            lines.push('The game is not over yet — keep drawing barrels to determine the remaining places.');
        }
    }

    lines.push('');
    lines.push('Roleplay the characters reacting to the drawn barrels and to their cards filling up. '
        + 'The extension decides the numbers, cards and winners — do not invent barrels or outcomes.');

    return lines.join('\n');
}

function refreshPrompt() {
    const s = getSettings();
    if (s.status === 'playing') {
        setExtensionPrompt(EXTENSION_NAME, buildPrompt(), extension_prompt_types.IN_CHAT, 0);
    } else {
        setExtensionPrompt(EXTENSION_NAME, '', extension_prompt_types.IN_CHAT, 0);
    }
}

// ---- Действия ----

function startGame() {
    const s = getSettings();
    s.players.forEach((p, i) => {
        const $name = $('#lotto-players-box .lotto-player-name[data-index="' + i + '"]');
        p.name = String($name.val() || '').trim() || ('Игрок ' + (i + 1));
    });
    const meIdx = parseInt($('#lotto-me-select').val(), 10);
    s.players.forEach((p, i) => { p.isMe = (i === meIdx); });
    s.cardsPerPlayer = Math.min(Math.max(parseInt($('#lotto-cards-per-player').val(), 10) || 1, 1), MAX_CARDS);
    s.barrelsPerDraw = Math.min(Math.max(parseInt($('#lotto-barrels-per-draw').val(), 10) || 1, 1), MAX_BARRELS);
    s.winCondition = $('#lotto-win-condition').val() || 'full';

    for (const p of s.players) {
        p.cards = [];
        for (let c = 0; c < s.cardsPerPlayer; c++) p.cards.push(generateCard());
    }
    s.bag = newBag();
    s.drawn = [];
    s.lastDraw = [];
    s.winners = [];
    s.drawHistory = [];
    s.status = 'playing';
    save();
    refreshPrompt();
    renderAll();
    toastr.info('Игра начата — карточки розданы', 'Лото');
}

function drawTurn() {
    const s = getSettings();
    if (s.status !== 'playing') return;
    if (s.bag.length > 0) drawBarrels(s);
    else s.lastDraw = [];
    checkWinners(s);
    save();
    refreshPrompt();
    renderAll();
}

function undoTurn() {
    const s = getSettings();
    if (s.status !== 'playing') return;
    if (!Array.isArray(s.drawHistory)) s.drawHistory = [];
    const last = s.drawHistory.pop();
    if (!last || last.length === 0) {
        toastr.info('Нечего откатывать — ходов ещё не было', 'Лото');
        return;
    }
    // Убираем бочонки этого хода из выпавших.
    s.drawn = s.drawn.slice(0, s.drawn.length - last.length);
    // Возвращаем их в мешок и перемешиваем, чтобы следующий ход был другим.
    s.bag = shuffle(last.concat(s.bag));
    s.lastDraw = s.drawHistory.length ? s.drawHistory[s.drawHistory.length - 1].slice() : [];
    checkWinners(s);
    save();
    refreshPrompt();
    renderAll();
    toastr.info('Ход откачен — бочонки возвращены в мешок', 'Лото');
}

function endGame() {
    const s = getSettings();
    s.status = 'idle';
    s.lastDraw = [];
    s.winners = [];
    s.drawHistory = [];
    save();
    refreshPrompt();
    renderAll();
}

function renderAll() {
    renderPreview();
    renderFab();
    if ($('#lotto_panel').hasClass('lotto-open')) {
        renderPanelBody();
    }
}

// ---- Панель настроек ----

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

function renderPlayersInputs() {
    const s = getSettings();
    const count = Math.min(Math.max(parseInt($('#lotto-players-count').val(), 10) || 1, 1), MAX_PLAYERS);
    const prev = {};
    s.players.forEach((p, i) => { prev[i] = p; });

    s.players = [];
    for (let i = 0; i < count; i++) {
        const old = prev[i];
        s.players.push({
            name: (old && old.name) || ('Игрок ' + (i + 1)),
            cards: (old && old.cards) || [],
            isMe: !!(old && old.isMe),
        });
    }
    if (s.players.length > 0 && !s.players.some(p => p.isMe)) {
        s.players[0].isMe = true;
    }
    save();

    const $box = $('#lotto-players-box').empty();
    s.players.forEach((p, i) => {
        const $row = $('<div class="lotto-player-row"></div>');
        $row.append('<span class="lotto-player-index">' + (i + 1) + '.</span>');
        $('<input type="text" class="text_pole lotto-player-name" '
            + 'data-index="' + i + '" placeholder="Имя игрока ' + (i + 1) + '" />')
            .val(p.name)
            .appendTo($row);
        $box.append($row);
    });

    const $me = $('#lotto-me-select').empty();
    s.players.forEach((p, i) => {
        $me.append('<option value="' + i + '"' + (p.isMe ? ' selected' : '') + '>'
            + escapeHtml(p.name || ('Игрок ' + (i + 1))) + '</option>');
    });
}

function renderPreview() {
    const s = getSettings();
    const closed = drawnSet(s);
    const $prev = $('#lotto-preview').empty();

    if (s.status !== 'playing') {
        $prev.append('<div class="lotto-hint">Нажмите «Новая игра», чтобы раздать карточки и начать.</div>');
        return;
    }

    const $status = $('<div class="lotto-status"></div>');
    $status.append('Выпало бочонков: ' + s.drawn.length + ' из 90. ');
    $status.append('В мешке осталось: ' + s.bag.length + '.');
    if (s.lastDraw.length) {
        $status.append('<div class="lotto-lastdraw">Последний ход: ' + s.lastDraw.join(', ') + '</div>');
    }
    if (s.winners.length) {
        $status.append('<div class="lotto-win">Места: '
            + s.winners.map(w => placeLabelRu(w.place) + ': ' + escapeHtml(w.player) + ' — ' + winKindRu(w.kind)
                + (w.barrel ? ' (бочонок ' + w.barrel + ')' : '')).join('; ') + '</div>');
    }
    $prev.append($status);

    for (const p of s.players) {
        const $name = $('<div class="lotto-player"></div>').text(p.name + (p.isMe ? ' (вы)' : ''));
        $prev.append($name);
        p.cards.forEach(card => $prev.append($(renderCardHTML(card, closed))));
    }
}

function renderUI() {
    const s = getSettings();

    let html = '';
    html += '<div class="inline-drawer">';
    html += '  <div class="inline-drawer-toggle inline-drawer-header">'
        + '<span>🎲 Лото</span>'
        + '<i class="inline-drawer-icon fa-solid fa-circle-chevron-up up"></i></div>';
    html += '  <div class="inline-drawer-content" style="display:block;">';

    html += '<div class="lotto-field"><label>Игроков (1–' + MAX_PLAYERS + ')</label>'
        + '<input id="lotto-players-count" type="number" min="1" max="' + MAX_PLAYERS + '" '
        + 'value="' + Math.max(s.players.length, 1) + '" class="text_pole" /></div>';

    html += '<div class="lotto-field"><label>Вы играете за</label>'
        + '<select id="lotto-me-select" class="text_pole"></select></div>';

    html += '<div id="lotto-players-box"></div>';

    html += '<div class="lotto-field"><label>Карточек на игрока (1–' + MAX_CARDS + ')</label>'
        + '<select id="lotto-cards-per-player" class="text_pole">';
    for (let i = 1; i <= MAX_CARDS; i++) {
        html += '<option value="' + i + '"' + (s.cardsPerPlayer === i ? ' selected' : '') + '>' + i + '</option>';
    }
    html += '</select></div>';

    html += '<div class="lotto-field"><label>Бочонков за ход (1–' + MAX_BARRELS + ')</label>'
        + '<select id="lotto-barrels-per-draw" class="text_pole">';
    for (let i = 1; i <= MAX_BARRELS; i++) {
        html += '<option value="' + i + '"' + (s.barrelsPerDraw === i ? ' selected' : '') + '>' + i + '</option>';
    }
    html += '</select></div>';

    html += '<div class="lotto-field"><label>Игра до</label>'
        + '<select id="lotto-win-condition" class="text_pole">';
    for (const key of Object.keys(WIN_CONDITIONS)) {
        html += '<option value="' + key + '"' + (s.winCondition === key ? ' selected' : '') + '>'
            + WIN_CONDITIONS[key].ru + '</option>';
    }
    html += '</select></div>';

    html += '<div class="lotto-field"><label>Показывать виджет в чате</label>'
        + '<input id="lotto-widget-enabled" type="checkbox" ' + (s.widgetEnabled ? 'checked' : '') + ' /></div>';

    html += '<div class="lotto-buttons">'
        + '<button id="lotto-btn-new" class="menu_button type_primary">Новая игра</button>'
        + '<button id="lotto-btn-draw" class="menu_button">Потянуть бочонки</button>'
        + '<button id="lotto-btn-undo" class="menu_button">Откатить ход</button>'
        + '<button id="lotto-btn-end" class="menu_button">Завершить игру</button>'
        + '</div>';

    html += '<div id="lotto-preview" class="lotto-preview"></div>';

    html += '  </div>';
    html += '</div>';

    let container = $('#lotto-extension-container');
    if (container.length === 0) {
        container = $('<div id="lotto-extension-container"></div>');
        $('#extensions_settings').append(container);
    }
    container.html(html);

    renderPlayersInputs();
    renderPreview();

    $('#lotto-players-count').on('change', renderPlayersInputs);

    $('#lotto-players-box').on('change', '.lotto-player-name', function () {
        const i = parseInt($(this).data('index'), 10);
        const s = getSettings();
        if (s.players[i]) { s.players[i].name = String($(this).val() || '').trim(); }
        const $opt = $('#lotto-me-select option[value="' + i + '"]');
        if ($opt.length) $opt.text(s.players[i].name || ('Игрок ' + (i + 1)));
        save();
        refreshPrompt();
        renderPreview();
        renderFab();
    });

    $('#lotto-me-select').on('change', function () {
        const s = getSettings();
        const idx = parseInt($(this).val(), 10);
        s.players.forEach((p, i) => { p.isMe = (i === idx); });
        save();
        refreshPrompt();
        renderPreview();
        renderFab();
    });

    $('#lotto-cards-per-player').on('change', function () {
        const s = getSettings();
        s.cardsPerPlayer = Math.min(Math.max(parseInt($(this).val(), 10) || 1, 1), MAX_CARDS);
        save();
    });

    $('#lotto-barrels-per-draw').on('change', function () {
        const s = getSettings();
        s.barrelsPerDraw = Math.min(Math.max(parseInt($(this).val(), 10) || 1, 1), MAX_BARRELS);
        save();
    });

    $('#lotto-win-condition').on('change', function () {
        const s = getSettings();
        s.winCondition = $(this).val() || 'full';
        save();
        if (s.status === 'playing') { checkWinners(s); }
        refreshPrompt();
        renderPreview();
        renderFab();
    });

    $('#lotto-widget-enabled').on('change', function () {
        const s = getSettings();
        s.widgetEnabled = !!$(this).prop('checked');
        save();
        renderFab();
    });

    $('#lotto-btn-new').on('click', startGame);
    $('#lotto-btn-draw').on('click', drawTurn);
    $('#lotto-btn-undo').on('click', undoTurn);
    $('#lotto-btn-end').on('click', endGame);
}

// ---- Плавающий виджет: FAB + панель ----

function vpW() { return window.visualViewport?.width || window.innerWidth; }
function vpH() { return window.visualViewport?.height || window.innerHeight; }

function clamp(v, mn, mx) { return Math.max(mn, Math.min(mx, v)); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

let lastFabDragTs = 0;

function clampFabPos(left, top) {
    return {
        left: clamp(left, FAB_MARGIN, Math.max(FAB_MARGIN, vpW() - FAB_SIZE - FAB_MARGIN)),
        top: clamp(top, FAB_MARGIN, Math.max(FAB_MARGIN, vpH() - FAB_SIZE - FAB_MARGIN)),
    };
}

function applyFabPosition() {
    const el = document.getElementById('lotto_fab');
    if (!el) return;
    el.style.right = el.style.bottom = 'auto';
    try {
        const raw = localStorage.getItem(FAB_POS_KEY);
        if (!raw) { setFabDefault(); return; }
        const pos = JSON.parse(raw);
        let left, top;
        if (typeof pos.x === 'number') {
            left = Math.round(pos.x * (vpW() - FAB_SIZE - FAB_MARGIN * 2)) + FAB_MARGIN;
            top = Math.round(pos.y * (vpH() - FAB_SIZE - FAB_MARGIN * 2)) + FAB_MARGIN;
        } else if (typeof pos.left === 'number') {
            left = pos.left; top = pos.top;
        } else { setFabDefault(); return; }
        const c = clampFabPos(left, top);
        el.style.left = c.left + 'px';
        el.style.top = c.top + 'px';
    } catch { setFabDefault(); }
}

function saveFabPosPx(left, top) {
    const c = clampFabPos(left, top);
    const rx = Math.max(1, vpW() - FAB_SIZE - FAB_MARGIN * 2);
    const ry = Math.max(1, vpH() - FAB_SIZE - FAB_MARGIN * 2);
    try {
        localStorage.setItem(FAB_POS_KEY, JSON.stringify({
            x: clamp01((c.left - FAB_MARGIN) / rx), y: clamp01((c.top - FAB_MARGIN) / ry),
            left: c.left, top: c.top,
        }));
    } catch {}
}

function setFabDefault() {
    const el = document.getElementById('lotto_fab');
    if (!el) return;
    const left = clamp(vpW() - FAB_SIZE - FAB_MARGIN - 20, FAB_MARGIN, vpW() - FAB_SIZE - FAB_MARGIN);
    const top = clamp(Math.round((vpH() - FAB_SIZE) / 2), FAB_MARGIN, vpH() - FAB_SIZE - FAB_MARGIN);
    el.style.left = left + 'px'; el.style.top = top + 'px';
    saveFabPosPx(left, top);
}

function setFabActive(on) {
    const fab = document.getElementById('lotto_fab');
    if (fab) fab.classList.toggle('lotto-active', on);
}

function myPlayer(s) {
    return s.players.find(p => p.isMe) || s.players[0] || null;
}

function ensureFab() {
    if ($('#lotto_fab').length) return;
    $('body').append(
        '<div id="lotto_fab">' +
        '  <button type="button" id="lotto_fab_btn" title="Лото">🎲</button>' +
        '  <span id="lotto_fab_count">0</span>' +
        '</div>'
    );

    $('#lotto_fab_btn').on('click', ev => {
        if (Date.now() - lastFabDragTs < 350) { ev.preventDefault(); return; }
        openPanel(!$('#lotto_panel').hasClass('lotto-open'));
    });

    initFabDrag();
    applyFabPosition();
}

function initFabDrag() {
    const fab = document.getElementById('lotto_fab');
    const handle = document.getElementById('lotto_fab_btn');
    if (!fab || !handle || fab.dataset.dragInit === '1') return;
    fab.dataset.dragInit = '1';

    let sx, sy, sl, st, moved = false;
    const THRESH = 6;

    const onMove = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.abs(dx) + Math.abs(dy) > THRESH) { moved = true; fab.classList.add('lotto-dragging'); }
        if (!moved) return;
        const p = clampFabPos(sl + dx, st + dy);
        fab.style.left = p.left + 'px'; fab.style.top = p.top + 'px';
        fab.style.right = fab.style.bottom = 'auto';
        ev.preventDefault(); ev.stopPropagation();
    };

    const onEnd = (ev) => {
        try { handle.releasePointerCapture(ev.pointerId); } catch {}
        document.removeEventListener('pointermove', onMove, { passive: false });
        document.removeEventListener('pointerup', onEnd);
        document.removeEventListener('pointercancel', onEnd);
        if (moved) {
            saveFabPosPx(parseInt(fab.style.left) || 0, parseInt(fab.style.top) || 0);
            lastFabDragTs = Date.now();
            setFabActive(false);
        }
        moved = false; fab.classList.remove('lotto-dragging');
    };

    handle.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        const curL = parseInt(fab.style.left) || (vpW() - FAB_SIZE - FAB_MARGIN - 20);
        const curT = parseInt(fab.style.top) || Math.round((vpH() - FAB_SIZE) / 2);
        const p = clampFabPos(curL, curT);
        fab.style.left = p.left + 'px'; fab.style.top = p.top + 'px';
        fab.style.right = fab.style.bottom = 'auto';
        sx = ev.clientX; sy = ev.clientY; sl = p.left; st = p.top; moved = false;
        setFabActive(true);
        try { handle.setPointerCapture(ev.pointerId); } catch {}
        document.addEventListener('pointermove', onMove, { passive: false });
        document.addEventListener('pointerup', onEnd, { passive: true });
        document.addEventListener('pointercancel', onEnd, { passive: true });
        ev.preventDefault();
    }, { passive: false });

    let resizeTimer = null;
    const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(applyFabPosition, 200); };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(applyFabPosition, 350); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
}

function ensurePanel() {
    if ($('#lotto_panel').length) return;
    $('body').append(
        '<div id="lotto_overlay" style="display:none"></div>' +
        '<aside id="lotto_panel">' +
        '  <header>' +
        '    <div class="lotto-panel-top">' +
        '      <div class="lotto-panel-title">🎲 Лото</div>' +
        '      <button type="button" id="lotto_panel_close">✕</button>' +
        '    </div>' +
        '  </header>' +
        '  <div class="lotto-panel-body" id="lotto_panel_body"></div>' +
        '</aside>'
    );

    $('#lotto_overlay').on('pointerdown click', () => openPanel(false));
    $('#lotto_panel_close').on('click', () => openPanel(false));
    $(document).on('keydown', (e) => {
        if (e.key === 'Escape' && $('#lotto_panel').hasClass('lotto-open')) openPanel(false);
    });

    $(document)
        .off('click.lotto_panel')
        .on('click.lotto_panel', '#lotto_panel_btn_new', startGame)
        .on('click.lotto_panel', '#lotto_panel_btn_draw', drawTurn)
        .on('click.lotto_panel', '#lotto_panel_btn_undo', undoTurn)
        .on('click.lotto_panel', '#lotto_panel_btn_end', endGame);
}

function openPanel(open) {
    ensurePanel();
    const panel = document.getElementById('lotto_panel');
    if (open) {
        renderPanelBody();
        document.getElementById('lotto_overlay').style.display = 'block';
        panel.classList.add('lotto-open');
        panel.setAttribute('aria-hidden', 'false');
        setFabActive(true);
    } else {
        panel.classList.remove('lotto-open');
        panel.setAttribute('aria-hidden', 'true');
        document.getElementById('lotto_overlay').style.display = 'none';
        setFabActive(false);
    }
}

function renderPanelBody() {
    const s = getSettings();
    const $body = $('#lotto_panel_body').empty();
    const closed = drawnSet(s);
    const me = myPlayer(s);

    if (s.status !== 'playing') {
        $body.append('<div class="lotto-panel-hint">Игра не начата.</div>');
        $('<button class="menu_button" id="lotto_panel_btn_new" style="width:100%;justify-content:center;">Новая игра</button>')
            .appendTo($body);
        return;
    }

    const $status = $('<div class="lotto-panel-status"></div>');
    $status.append('Выпало: ' + s.drawn.length + ' / 90 · в мешке: ' + s.bag.length);
    if (s.lastDraw.length) {
        $status.append('<div class="lotto-panel-lastdraw">Бочонки этого хода: ' + s.lastDraw.join(', ') + '</div>');
    }
    if (s.winners.length) {
        $status.append('<div class="lotto-panel-win">'
            + s.winners.map(w => '🏆 ' + placeLabelRu(w.place) + ': ' + escapeHtml(w.player) + ' — ' + winKindRu(w.kind)
                + (w.barrel ? ' (бочонок ' + w.barrel + ')' : '')).join('; ') + '</div>');
    }
    $body.append($status);

    if (me) {
        $body.append('<div class="lotto-panel-label">Ваши карточки (' + escapeHtml(me.name) + ')</div>');
        me.cards.forEach(card => $body.append($(renderCardHTML(card, closed))));
    }

    const $btns = $('<div class="lotto-panel-buttons"></div>');
    $('<button class="menu_button" id="lotto_panel_btn_draw">Вытянуть бочонки</button>').appendTo($btns);
    const $undo = $('<button class="menu_button" id="lotto_panel_btn_undo">Откатить ход</button>');
    if (!Array.isArray(s.drawHistory) || s.drawHistory.length === 0) $undo.prop('disabled', true);
    $undo.appendTo($btns);
    $('<button class="menu_button" id="lotto_panel_btn_end">Завершить</button>').appendTo($btns);
    $body.append($btns);
}

function renderFab() {
    const s = getSettings();
    ensureFab();
    applyFabPosition();
    if (!s.widgetEnabled) { $('#lotto_fab').hide(); return; }
    $('#lotto_fab').show();
    const badge = s.status === 'playing' ? s.drawn.length : '';
    $('#lotto_fab_count').text(badge);
    $('#lotto_fab_count').css('display', badge === '' ? 'none' : 'flex');
}

// ---- Инициализация ----

jQuery(async () => {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = defaultSettings();
    }

    if (typeof eventSource?.on === 'function') {
        eventSource.on(event_types.APP_READY, () => {
            renderUI();
            renderFab();
        });
        eventSource.on(event_types.CHAT_CHANGED, () => {
            // Состояние игры глобально, не привязано к чату.
        });
    }

    if ($('#extensions_settings').length) {
        renderUI();
        renderFab();
    }
});
