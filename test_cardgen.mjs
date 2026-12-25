import { generateCard, validateCard, formatCardText } from './cardGenerator.js';

let bad = 0;
for (let i = 0; i < 20000; i++) {
    const err = validateCard(generateCard());
    if (err) { bad++; if (bad <= 3) console.log('ERROR:', err); }
}
console.log('Проверено 20000 карточек, ошибок:', bad);
console.log('--- Пример карточки ---');
console.log(formatCardText(generateCard()));
