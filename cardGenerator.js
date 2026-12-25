// cardGenerator.js — генератор карточек русского лото.
// Карточка: 3 ряда × 9 колонок, 15 чисел (по 5 в ряду).
// Колонки по диапазонам: 1–9, 10–19, 20–29, 30–39, 40–49, 50–59, 60–69, 70–79, 80–90.
// Числа в ряду растут слева направо, в колонке — сверху вниз.

export const COLUMN_RANGES = [
    [1, 9], [10, 19], [20, 29], [30, 39], [40, 49],
    [50, 59], [60, 69], [70, 79], [80, 90]
];

export function randInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

export function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}

// Возвращает карточку 3×9; пустая клетка = 0.
export function generateCard() {
    const card = Array.from({ length: 3 }, () => Array(9).fill(0));
    const columns = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    // Какие ряды получают каждую колонку (0–3 ряда на колонку).
    const colRows = Array.from({ length: 9 }, () => []);
    for (let r = 0; r < 3; r++) {
        for (const c of shuffle(columns).slice(0, 5)) colRows[c].push(r);
    }
    for (let c = 0; c < 9; c++) {
        const rows = colRows[c].sort((a, b) => a - b);
        const [lo, hi] = COLUMN_RANGES[c];
        const pool = [];
        for (let n = lo; n <= hi; n++) pool.push(n);
        const picked = shuffle(pool).slice(0, rows.length).sort((a, b) => a - b);
        rows.forEach((r, i) => { card[r][c] = picked[i]; });
    }
    return card;
}

// Проверка корректности карточки; возвращает строку ошибки или null.
export function validateCard(card) {
    if (!Array.isArray(card) || card.length !== 3) return 'неверное число рядов';
    const all = [];
    for (let r = 0; r < 3; r++) {
        if (!Array.isArray(card[r]) || card[r].length !== 9) return 'ряд ' + (r + 1) + ' неверной ширины';
        const nums = card[r].filter(n => n !== 0);
        if (nums.length !== 5) return 'в ряду ' + (r + 1) + ' не 5 чисел';
        all.push(...nums);
    }
    if (new Set(all).size !== all.length) return 'повторяющиеся числа';
    for (let c = 0; c < 9; c++) {
        const nums = [];
        for (let r = 0; r < 3; r++) {
            if (card[r][c] !== 0) nums.push(card[r][c]);
        }
        const [lo, hi] = COLUMN_RANGES[c];
        for (let i = 0; i < nums.length; i++) {
            if (nums[i] < lo || nums[i] > hi) return 'колонка ' + (c + 1) + ': число вне диапазона';
            if (i > 0 && nums[i] <= nums[i - 1]) return 'колонка ' + (c + 1) + ': не по возрастанию';
        }
    }
    return null;
}

// Текстовый вид карточки (для промпта и отладки).
export function formatCardText(card) {
    return card.map(row => row.map(n => n === 0 ? ' ·' : String(n).padStart(2, ' ')).join(' ')).join('\n');
}

// HTML-вид карточки; closed — Set закрытых чисел.
export function renderCardHTML(card, closed) {
    const s = closed ? new Set(closed) : new Set();
    let html = '<table class="lotto-card"><tbody>';
    for (const row of card) {
        html += '<tr>';
        for (const n of row) {
            const cls = n === 0 ? 'lotto-empty' : (s.has(n) ? 'lotto-closed' : 'lotto-num');
            html += '<td class="' + cls + '">' + (n === 0 ? '' : n) + '</td>';
        }
        html += '</tr>';
    }
    return html + '</tbody></table>';
}
