const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/ledger');

const accounts = new Map(['101', '401', '411', '521', '571', '601', '706', '4452', '471'].map((n) => [n, { number: n, label: `Compte ${n}`, active: true }]));
const journals = new Map([['AC', { code: 'AC', active: true }], ['BQ', { code: 'BQ', active: true }], ['OD', { code: 'OD', active: true }]]);
const exercises = [
  { id: 'x1', label: '2026', start: '2026-01-01', end: '2026-12-31', status: 'ouvert' },
  { id: 'x0', label: '2025', start: '2025-01-01', end: '2025-12-31', status: 'cloture' },
];
const ctx = { accounts, journals, exercises, decimals: 0 };
const input = (over = {}) => ({ journal: 'AC', date: '2026-03-10', label: 'Achat fournitures', pieceRef: 'F-1', lines: [{ account: '605', debit: '10000' }, { account: '401', credit: '10000' }], ...over });
const ok = (lines, over) => L.validateEntryInput(input({ lines, ...over }), ctx);

test('montants : entiers, espaces tolérés, virgule refusée pour XOF', () => {
  assert.equal(L.parseAmount('1 250 000', 0), 1250000);
  assert.equal(L.parseAmount('12,5', 0), NaN);
  assert.equal(L.parseAmount('12,5', 2), 1250);
  assert.equal(L.parseAmount('-5', 0), NaN);
  assert.equal(L.parseAmount('abc', 0), NaN);
  assert.equal(L.parseAmount('', 0), 0);
  assert.equal(L.formatAmount(1250, 2), '12.50');
  assert.equal(L.formatAmount(7, 2), '0.07');
  assert.equal(L.formatAmount(-500, 0), '-500');
});

test('écriture valide et équilibrée', () => {
  const r = ok([{ account: '401', debit: '10000' }, { account: '521', credit: '10000' }]);
  assert.deepEqual(r.errors, []);
  assert.equal(r.entry.exerciseId, 'x1');
  assert.deepEqual(r.entry.lines[0], { account: '401', debit: 10000, credit: 0 });
});

test('écriture déséquilibrée refusée', () => {
  const r = ok([{ account: '401', debit: '10000' }, { account: '521', credit: '9999' }]);
  assert.match(r.errors.join(' '), /déséquilibrée/);
});

test('compte inconnu, ligne avec débit ET crédit, ligne sans montant', () => {
  assert.match(ok([{ account: '999', debit: '5' }, { account: '401', credit: '5' }]).errors.join(' '), /999 n’existe pas/);
  assert.match(ok([{ account: '401', debit: '5', credit: '5' }, { account: '521', credit: '5' }]).errors.join(' '), /débit OU au crédit/);
  assert.match(ok([{ account: '401' }, { account: '521', credit: '5' }]).errors.join(' '), /débit OU au crédit/);
});

test('moins de deux lignes, libellé vide, journal inconnu', () => {
  assert.match(ok([{ account: '401', debit: '5' }]).errors.join(' '), /au moins deux lignes/);
  assert.match(ok([{ account: '401', debit: '5' }, { account: '521', credit: '5' }], { label: ' ' }).errors.join(' '), /libellé/);
  assert.match(ok([{ account: '401', debit: '5' }, { account: '521', credit: '5' }], { journal: 'ZZ' }).errors.join(' '), /Journal inconnu/);
});

test('exercice clôturé ou inexistant : saisie refusée', () => {
  const lines = [{ account: '401', debit: '5' }, { account: '521', credit: '5' }];
  assert.match(ok(lines, { date: '2025-06-01' }).errors.join(' '), /clôturé/);
  assert.match(ok(lines, { date: '2030-01-01' }).errors.join(' '), /Aucun exercice/);
  assert.match(ok(lines, { date: '2026-02-30' }).errors.join(' '), /Date invalide/);
});

test('exercices : chevauchement et durée', () => {
  assert.deepEqual(L.validateExercise({ start: '2027-01-01', end: '2027-12-31' }, exercises), []);
  assert.match(L.validateExercise({ start: '2026-06-01', end: '2027-05-31' }, exercises).join(' '), /chevauche/);
  assert.match(L.validateExercise({ start: '2028-01-01', end: '2027-01-01' }, exercises).join(' '), /précède/);
  assert.match(L.validateExercise({ start: '2028-01-01', end: '2031-01-01' }, exercises).join(' '), /24 mois/);
});

const E = (id, date, number, lines, extra = {}) => ({ id, date, number, journal: 'OD', label: `E${id}`, pieceRef: `P${id}`, status: 'valide', createdAt: date, lines, ...extra });
const D = (account, debit) => ({ account, debit, credit: 0 });
const C = (account, credit) => ({ account, debit: 0, credit });
const entries = [
  E('1', '2026-01-05', 'AN-1', [D('521', 500000), C('101', 500000)]),
  E('2', '2026-02-10', 'AC-1', [D('601', 100000), D('4452', 18000), C('401', 118000)]),
  E('3', '2026-02-20', 'BQ-1', [D('401', 118000), C('521', 118000)]),
  E('4', '2026-03-01', 'OD-1', [D('411', 300000), C('706', 300000)]),
];

test('balance : totaux égaux, soldes par compte', () => {
  const b = L.trialBalance(entries, accounts);
  assert.equal(b.balanced, true);
  assert.equal(b.totals.debit, b.totals.credit);
  assert.equal(b.totals.debit, 500000 + 118000 + 118000 + 300000);
  const row = (n) => b.rows.find((r) => r.number === n);
  assert.equal(row('401').balanceDebit + row('401').balanceCredit, 0); // fournisseur soldé
  assert.equal(row('521').balanceDebit, 382000);
  assert.equal(row('706').balanceCredit, 300000);
  assert.deepEqual(b.rows.map((r) => r.number), [...b.rows.map((r) => r.number)].sort());
});

test('grand livre : solde progressif, report et filtre par préfixe', () => {
  const g = L.generalLedger(entries, accounts, { prefix: '521' });
  assert.equal(g.accounts.length, 1);
  assert.deepEqual(g.accounts[0].lines.map((l) => l.balance), [500000, 382000]);
  const g2 = L.generalLedger(entries, accounts, { prefix: '521', from: '2026-02-01' });
  assert.equal(g2.accounts[0].opening, 500000);
  assert.deepEqual(g2.accounts[0].lines.map((l) => l.balance), [382000]);
  const g3 = L.generalLedger(entries, accounts, { prefix: '4', to: '2026-02-15' });
  assert.deepEqual(g3.accounts.map((a) => a.number), ['401', '4452']);
});

test('extourne : balance inchangée une fois les deux écritures validées', () => {
  const rev = E('5', '2026-03-05', 'OD-2', L.reverseLines(entries[3].lines), { reversalOf: '4' });
  const b = L.trialBalance([...entries, rev], accounts);
  assert.equal(b.rows.find((r) => r.number === '706').balanceCredit, 0);
  assert.equal(b.balanced, true);
});

test('résultat provisoire et trésorerie', () => {
  const s = L.summary(entries);
  assert.equal(s.produits, 300000);
  assert.equal(s.charges, 100000);
  assert.equal(s.resultat, 200000);
  assert.equal(s.tresorerie, 382000);
});

test('contrôles : brouillon, caisse négative, client créditeur, doublon, compte d’attente', () => {
  const more = [
    ...entries,
    E('6', '2026-04-01', '', [D('601', 5000), C('571', 5000)], { status: 'brouillon' }),
    E('7', '2026-04-02', 'OD-3', [D('601', 5000), C('571', 5000)]),
    E('8', '2026-04-03', 'OD-4', [D('471', 400000), C('411', 400000)], {}),
    E('9', '2026-04-04', 'OD-5', [D('601', 7000), C('401', 7000)], { pieceRef: 'DUP' }),
    E('10', '2026-04-04', 'OD-6', [D('601', 7000), C('401', 7000)], { pieceRef: 'DUP' }),
  ];
  const ids = L.runChecks(more, accounts, 0).map((c) => c.id);
  assert.ok(ids.includes('drafts'));
  assert.ok(ids.includes('abn_571'));
  assert.ok(ids.includes('abn_411'));
  assert.ok(ids.includes('dup'));
  assert.ok(ids.includes('att_471'));
  assert.ok(!ids.includes('unbalanced'));
});

test('CSV : séparateur, guillemets et neutralisation des formules', () => {
  const csv = L.toCsv([['a;b', 'x"y', '=SUM(A1)', '-500', '+33']]);
  assert.equal(csv, '\uFEFF"a;b";"x""y";\'=SUM(A1);-500;\'+33\r\n');
});
