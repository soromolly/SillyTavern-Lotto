import {
    saveSettingsDebounced,
    eventSource,
    event_types,
    setExtensionPrompt,
    extension_prompt_types
} from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { generateCard, renderCardHTML, COLUMN_RANGES } from './cardGenerator.js';

const EXTENSION_NAME = 'st-lotto';
const MAX_PLAYERS = 20;
const MAX_CARDS = 5;
const MAX_BARRELS = 10;

function defaultSettings() {
    return {
        players: [],        // [{ name: string, cards: [[3×9], ...] }]
        cardsPerPlayer: 1,  // 1..5
        barrelsPerDraw: 3,  // 1..10
        bag: [],            // оставшиеся бочонки 1..90
        drawn: [],          // все выпавшие бочонки по порядку
        lastDraw: [],       // бочонки, выпавшие в последний ход
        status: 'idle',     // 'idle' | 'playing'
        winners: [],        // сообщения о победах
    };
}

function getSettings() {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = defaultSettings();
    }
    return extension_settings[EXTENSION_NAME];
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

// Сколько бочонков реально можно вытянуть сейчас.
function drawableCount(s) {
    return Math.min(s.barrelsPerDraw, s.bag.length);
}

function drawBarrels(s) {
    if (s.status !== 'playing') return [];
    const n = drawableCount(s);
    const drawn = s.bag.slice(0, n);
    s.bag = s.bag.slice(n);
    s.drawn = s.drawn.concat(drawn);
    s.lastDraw = drawn;
    return drawn;
}

// ---- Определение закрытых чисел и победы ----

function drawnSet(s) {
    return new Set(s.drawn);
}

// По карточке и набору выпавших чисел: какие ряды закрыты и закрыта ли вся карточка.
function cardStatus(card, closed) {
    const rows = card.map(row => row.every(n => n === 0 || closed.has(n)));
    const full = card.every((row, r) => rows[r]);
    return { rows, full };
}

function checkWinners(s) {
    const closed = drawnSet(s);
    const wins = [];
    for (const p of s.players) {
        for (let ci = 0; ci < p.cards.length; ci++) {
            const st = cardStatus(p.cards[ci], closed);
            if (st.full) {
                wins.push({ player: p.name, kind: 'квартира', card: ci });
            } else {
                st.rows.forEach((closedRow, ri) => {
                    if (closedRow) {
                        wins.push({ player: p.name, kind: 'ряд', card: ci, row: ri });
                    }
                });
            }
        }
    }
    s.winners = wins;
    return wins;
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
    let lines = [];
    lines.push('[НАСТОЛЬНАЯ ИГРА: РУССКОЕ ЛОТО]');
    lines.push('Идёт игра. В [скобках] — закрытые числа, «·» — пустая клетка.');

    if (s.lastDraw.length) {
        lines.push('Выпавшие бочонки за этот ход: ' + s.lastDraw.join(', '));
    }
    if (s.drawn.length) {
        lines.push('Все выпавшие бочонки: ' + s.drawn.join(', ') + ' (' + s.drawn.length + ' из 90)');
    }

    for (const p of s.players) {
        lines.push('');
        lines.push('Игрок: ' + p.name);
        p.cards.forEach((card, i) => {
            lines.push('  Карточка ' + (i + 1) + ':');
            cardToPromptText(card, closed).split('\n').forEach(row => lines.push('    ' + row));
        });
    }

    if (s.winners.length) {
        const desc = s.winners.map(w => w.player + ' закрыл(а) ' + w.kind).join('; ');
        lines.push('');
        lines.push('[ПОБЕДА] ' + desc + '.');
    }

    lines.push('');
    lines.push('Отыгрывай реакцию персонажей на выпавшие бочонки и на закрытие чисел. '
        + 'Числа, карточки и победителей определяет расширение — не выдумывай свои бочонки.');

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

// ---- UI ----

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

function renderPlayersInputs() {
    const s = getSettings();
    const count = Math.min(Math.max(parseInt($('#lotto-players-count').val(), 10) || 1, 1), MAX_PLAYERS);
    const prev = {};
    s.players.forEach((p, i) => { prev[i] = p.name; });

    s.players = [];
    for (let i = 0; i < count; i++) {
        s.players.push({ name: prev[i] || ('Игрок ' + (i + 1)), cards: [] });
    }
    save();

    const $box = $('#lotto-players-box').empty();
    s.players.forEach((p, i) => {
        const $row = $('<div class="lotto-player-row"></div>');
        $('<input type="text" class="text_pole lotto-player-name" '
            + 'data-index="' + i + '" placeholder="Имя игрока ' + (i + 1) + '" />')
            .val(p.name)
            .appendTo($row);
        $box.append($row);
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
        $status.append('<div class="lotto-win">Победа: '
            + s.winners.map(w => escapeHtml(w.player) + ' — ' + w.kind).join('; ') + '</div>');
    }
    $prev.append($status);

    for (const p of s.players) {
        const $name = $('<div class="lotto-player"></div>').text(p.name);
        $prev.append($name);
        p.cards.forEach((card, i) => {
            const $card = $(renderCardHTML(card, closed));
            $prev.append($card);
        });
    }
}

function renderUI() {
    const s = getSettings();

    let html = '<div id="lotto-extension-container">';
    html += '<div class="lotto-title">Русское лото</div>';

    html += '<div class="lotto-field"><label>Игроков (1–' + MAX_PLAYERS + ')</label>'
        + '<input id="lotto-players-count" type="number" min="1" max="' + MAX_PLAYERS + '" '
        + 'value="' + Math.max(s.players.length, 1) + '" class="text_pole" /></div>';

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

    html += '<div class="lotto-buttons">'
        + '<button id="lotto-btn-new" class="menu_button type_primary">Новая игра</button>'
        + '<button id="lotto-btn-draw" class="menu_button">Потянуть бочонки</button>'
        + '<button id="lotto-btn-end" class="menu_button">Завершить игру</button>'
        + '</div>';

    html += '<div id="lotto-preview" class="lotto-preview"></div>';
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
        save();
        refreshPrompt();
        renderPreview();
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

    $('#lotto-btn-new').on('click', function () {
        const s = getSettings();
        s.players.forEach((p, i) => {
            const $name = $('#lotto-players-box .lotto-player-name[data-index="' + i + '"]');
            p.name = String($name.val() || '').trim() || ('Игрок ' + (i + 1));
        });
        s.cardsPerPlayer = Math.min(Math.max(parseInt($('#lotto-cards-per-player').val(), 10) || 1, 1), MAX_CARDS);
        s.barrelsPerDraw = Math.min(Math.max(parseInt($('#lotto-barrels-per-draw').val(), 10) || 1, 1), MAX_BARRELS);

        for (const p of s.players) {
            p.cards = [];
            for (let c = 0; c < s.cardsPerPlayer; c++) p.cards.push(generateCard());
        }
        s.bag = newBag();
        s.drawn = [];
        s.lastDraw = [];
        s.winners = [];
        s.status = 'playing';
        save();
        refreshPrompt();
        renderPreview();
    });

    $('#lotto-btn-draw').on('click', function () {
        const s = getSettings();
        if (s.status !== 'playing') return;
        if (s.bag.length === 0) {
            s.lastDraw = [];
        } else {
            drawBarrels(s);
        }
        checkWinners(s);
        save();
        refreshPrompt();
        renderPreview();
    });

    $('#lotto-btn-end').on('click', function () {
        const s = getSettings();
        s.status = 'idle';
        s.lastDraw = [];
        s.winners = [];
        save();
        refreshPrompt();
        renderPreview();
    });
}

// ---- Инициализация ----

jQuery(async () => {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = defaultSettings();
    }

    if (typeof eventSource?.on === 'function') {
        eventSource.on(event_types.APP_READY, () => {
            // Панель настроек рисуется в #extensions_settings, который к моменту APP_READY уже есть.
            renderUI();
        });
        eventSource.on(event_types.CHAT_CHANGED, () => {
            // Состояние игры хранится глобально, не привязано к чату.
        });
    }

    // Если #extensions_settings уже есть (повторная загрузка), рисуем сразу.
    if ($('#extensions_settings').length) {
        renderUI();
    }
});
