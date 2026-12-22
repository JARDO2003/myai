// Moteur comptable déterministe : validation des écritures, grand livre, balance, contrôles.
// Aucune IA ici : tous les chiffres des états viennent des écritures, par calcul.
// Les montants sont des entiers dans la plus petite unité de la devise (aucun nombre à virgule flottante).
const { LIMITS, CLASS_LABELS } = require('./accounting-config');

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

// ---------- Montants ----------
function parseAmount(raw, decimals) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const s = String(raw).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const re = decimals > 0 ? new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`) : /^\d+$/;
  if (!re.test(s)) return NaN;
  const [int, frac = ''] = s.split('.');
  const minor = Number(int) * 10 ** decimals + Number(frac.padEnd(decimals, '0').slice(0, decimals) || 0);
  return minor > LIMITS.maxAmount * 10 ** decimals ? NaN : minor;
}

function formatAmount(minor, decimals) {
  const neg = minor < 0;
  const s = String(Math.abs(minor)).padStart(decimals + 1, '0');
  const out = decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
  return neg ? `-${out}` : out;
}

// ---------- Exercices ----------
const exerciseFor = (exercises, date) => exercises.find((x) => date >= x.start && date <= x.end) || null;

function validateExercise({ start, end }, existing) {
  const errors = [];
  if (!isDate(start) || !isDate(end)) return ['Dates de l’exercice invalides.'];
  if (end < start) errors.push('La date de fin précède la date de début.');
  else {
    const months = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7));
    if (months > LIMITS.maxExerciseMonths) errors.push(`Un exercice ne peut pas dépasser ${LIMITS.maxExerciseMonths} mois.`);
  }
  if (existing.some((x) => start <= x.end && end >= x.start)) errors.push('Cet exercice chevauche un exercice existant.');
  return errors;
}

// ---------- Validation d'une écriture ----------
// ctx : { accounts: Map(numéro → compte), journals: Map(code → journal), exercises: [], decimals }
function validateEntryInput(input, ctx, { requireOpenExercise = true } = {}) {
  const errors = [];
  const journal = ctx.journals.get(String(input.journal || '').toUpperCase());
  if (!journal) errors.push('Journal inconnu.');
  else if (journal.active === false) errors.push('Ce journal est désactivé.');

  const date = String(input.date || '');
  let exercise = null;
  if (!isDate(date)) errors.push('Date invalide.');
  else {
    exercise = exerciseFor(ctx.exercises, date);
    if (!exercise) errors.push('Aucun exercice ne couvre cette date : créez l’exercice d’abord.');
    else if (requireOpenExercise && exercise.status !== 'ouvert') errors.push(`L’exercice « ${exercise.label} » est clôturé : saisie impossible.`);
  }

  const label = String(input.label || '').trim();
  if (!label) errors.push('Le libellé est obligatoire.');
  const pieceRef = String(input.pieceRef || '').trim();
  if (pieceRef.length > 50) errors.push('Numéro de pièce trop long (50 caractères maximum).');

  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length < 2) errors.push('Une écriture comporte au moins deux lignes.');
  if (rawLines.length > LIMITS.maxLines) errors.push(`Maximum ${LIMITS.maxLines} lignes par écriture.`);

  const lines = [];
  let totalDebit = 0;
  let totalCredit = 0;
  rawLines.slice(0, LIMITS.maxLines).forEach((l, i) => {
    const n = i + 1;
    const number = String(l?.account || '').trim();
    const account = ctx.accounts.get(number);
    if (!number) { errors.push(`Ligne ${n} : compte manquant.`); return; }
    if (!account) { errors.push(`Ligne ${n} : le compte ${number} n’existe pas dans le plan comptable.`); return; }
    if (account.active === false) { errors.push(`Ligne ${n} : le compte ${number} est désactivé.`); return; }
    const debit = parseAmount(l.debit, ctx.decimals);
    const credit = parseAmount(l.credit, ctx.decimals);
    if (Number.isNaN(debit) || Number.isNaN(credit)) { errors.push(`Ligne ${n} : montant invalide.`); return; }
    if ((debit > 0) === (credit > 0)) { errors.push(`Ligne ${n} : indiquez un montant au débit OU au crédit.`); return; }
    totalDebit += debit;
    totalCredit += credit;
    lines.push({ account: number, debit, credit });
  });
  if (!errors.length && totalDebit !== totalCredit) {
    errors.push(`Écriture déséquilibrée : débit ${formatAmount(totalDebit, ctx.decimals)} ≠ crédit ${formatAmount(totalCredit, ctx.decimals)}.`);
  }
  if (!errors.length && totalDebit === 0) errors.push('Le montant de l’écriture est nul.');

  return {
    errors,
    entry: { journal: journal?.code, date, exerciseId: exercise?.id, pieceRef, label: label.slice(0, 200), lines },
    totals: { debit: totalDebit, credit: totalCredit },
  };
}

const entryTotal = (e) => e.lines.reduce((s, l) => s + l.debit, 0);

// Extourne : mêmes comptes, sens inverse. La correction reste traçable (l'écriture d'origine n'est jamais modifiée).
const reverseLines = (lines) => lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit }));

// ---------- États ----------
const sortEntries = (entries) => [...entries].sort((a, b) =>
  a.date.localeCompare(b.date) || String(a.number || `~${a.createdAt}`).localeCompare(String(b.number || `~${b.createdAt}`)));

function trialBalance(entries, accounts) {
  const map = new Map();
  for (const e of entries) {
    for (const l of e.lines) {
      const r = map.get(l.account) || { number: l.account, debit: 0, credit: 0 };
      r.debit += l.debit;
      r.credit += l.credit;
      map.set(l.account, r);
    }
  }
  const rows = [...map.values()].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  const totals = { debit: 0, credit: 0, balanceDebit: 0, balanceCredit: 0 };
  const classes = {};
  for (const r of rows) {
    r.label = accounts.get(r.number)?.label || '(compte supprimé)';
    const s = r.debit - r.credit;
    r.balanceDebit = s > 0 ? s : 0;
    r.balanceCredit = s < 0 ? -s : 0;
    r.class = r.number[0];
    totals.debit += r.debit; totals.credit += r.credit;
    totals.balanceDebit += r.balanceDebit; totals.balanceCredit += r.balanceCredit;
    const c = classes[r.class] || (classes[r.class] = { class: r.class, label: CLASS_LABELS[r.class] || '', debit: 0, credit: 0, balanceDebit: 0, balanceCredit: 0 });
    c.debit += r.debit; c.credit += r.credit; c.balanceDebit += r.balanceDebit; c.balanceCredit += r.balanceCredit;
  }
  return { rows, totals, classes: Object.values(classes), balanced: totals.debit === totals.credit && totals.balanceDebit === totals.balanceCredit };
}

// Grand livre : un bloc par compte (préfixe), avec solde progressif. Les mouvements antérieurs à « from » forment le report.
function generalLedger(entries, accounts, { prefix = '', from = '', to = '' } = {}) {
  const blocks = new Map();
  let count = 0;
  let truncated = false;
  for (const e of sortEntries(entries)) {
    for (const l of e.lines) {
      if (prefix && !l.account.startsWith(prefix)) continue;
      if (to && e.date > to) continue;
      let b = blocks.get(l.account);
      if (!b) { b = { number: l.account, label: accounts.get(l.account)?.label || '(compte supprimé)', opening: 0, lines: [], debit: 0, credit: 0 }; blocks.set(l.account, b); }
      if (from && e.date < from) { b.opening += l.debit - l.credit; continue; }
      if (count >= LIMITS.maxLedgerLines) { truncated = true; continue; }
      count++;
      b.lines.push({ entryId: e.id, date: e.date, journal: e.journal, number: e.number || '', status: e.status, pieceRef: e.pieceRef, label: e.label, debit: l.debit, credit: l.credit });
      b.debit += l.debit; b.credit += l.credit;
    }
  }
  const out = [...blocks.values()].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  for (const b of out) {
    let running = b.opening;
    for (const ln of b.lines) { running += ln.debit - ln.credit; ln.balance = running; }
    b.closing = running;
  }
  return { accounts: out.filter((b) => b.lines.length || b.opening), truncated };
}

// Indicateurs : résultat provisoire = produits (classe 7) − charges (classe 6), trésorerie = classe 5.
function summary(entries) {
  let charges = 0; let produits = 0; let tresorerie = 0; let debit = 0;
  for (const e of entries) {
    for (const l of e.lines) {
      debit += l.debit;
      if (l.account[0] === '6') charges += l.debit - l.credit;
      else if (l.account[0] === '7') produits += l.credit - l.debit;
      else if (l.account[0] === '5') tresorerie += l.debit - l.credit;
    }
  }
  return { entries: entries.length, totalDebit: debit, charges, produits, resultat: produits - charges, tresorerie };
}

// ---------- Contrôles automatiques ----------
// level : danger | warning | info. Chaque contrôle est une règle déterministe, expliquée à l'utilisateur.
function runChecks(entries, accounts, decimals) {
  const out = [];
  const drafts = entries.filter((e) => e.status === 'brouillon');
  const valid = entries.filter((e) => e.status === 'valide');
  if (drafts.length) out.push({ id: 'drafts', level: 'warning', text: `${drafts.length} écriture(s) en brouillon à vérifier et valider (les états ne les incluent pas).`, entryIds: drafts.map((e) => e.id) });

  const noPiece = valid.filter((e) => !e.pieceRef && !e.documentId && e.journal !== 'AN' && !e.reversalOf);
  if (noPiece.length) out.push({ id: 'no_piece', level: 'info', text: `${noPiece.length} écriture(s) validée(s) sans numéro de pièce ni pièce justificative rattachée.`, entryIds: noPiece.map((e) => e.id) });

  const dup = new Map();
  for (const e of valid) {
    const key = e.pieceRef ? `P|${e.pieceRef.toLowerCase()}|${entryTotal(e)}` : `L|${e.date}|${e.label.toLowerCase()}|${entryTotal(e)}`;
    dup.set(key, [...(dup.get(key) || []), e]);
  }
  for (const group of dup.values()) {
    if (group.length > 1 && !group.some((e) => e.reversalOf || e.reversedBy)) {
      out.push({ id: 'dup', level: 'warning', text: `Doublon possible : ${group.map((e) => e.number).join(', ')} (même ${group[0].pieceRef ? 'pièce' : 'date et libellé'}, même montant).`, entryIds: group.map((e) => e.id) });
    }
  }

  const bal = trialBalance(valid, accounts);
  const fmt = (n) => { const [int, frac] = formatAmount(n, decimals).split('.'); return int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (frac ? `,${frac}` : ''); };
  for (const r of bal.rows) {
    if (r.number.startsWith('411') && r.balanceCredit) out.push({ id: `abn_${r.number}`, level: 'warning', text: `Compte ${r.number} ${r.label} : solde créditeur de ${fmt(r.balanceCredit)} (un compte client est normalement débiteur : avance reçue ou erreur d’imputation ?).` });
    if (r.number.startsWith('401') && r.balanceDebit) out.push({ id: `abn_${r.number}`, level: 'warning', text: `Compte ${r.number} ${r.label} : solde débiteur de ${fmt(r.balanceDebit)} (un compte fournisseur est normalement créditeur).` });
    if (r.number.startsWith('57') && r.balanceCredit) out.push({ id: `abn_${r.number}`, level: 'danger', text: `Caisse ${r.number} : solde créditeur de ${fmt(r.balanceCredit)}. Une caisse ne peut pas être négative.` });
    if (r.number.startsWith('52') && r.balanceCredit) out.push({ id: `abn_${r.number}`, level: 'info', text: `Banque ${r.number} : solde créditeur de ${fmt(r.balanceCredit)} (découvert ou erreur de saisie).` });
    if (r.number.startsWith('471') && (r.balanceDebit || r.balanceCredit)) out.push({ id: `att_${r.number}`, level: 'warning', text: `Compte d’attente ${r.number} non soldé (${fmt(r.balanceDebit || r.balanceCredit)}) : à régulariser avant clôture.` });
  }
  if (!bal.balanced) out.push({ id: 'unbalanced', level: 'danger', text: 'La balance n’est pas équilibrée : anomalie de données, contactez l’administrateur.' });
  return out;
}

// ---------- CSV (Excel) ----------
// Les cellules commençant par = + - @ sont neutralisées (injection de formules dans Excel).
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = `'${s}`; // un nombre négatif reste un nombre
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (rows) => `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;

module.exports = {
  isDate, parseAmount, formatAmount, exerciseFor, validateExercise, validateEntryInput, entryTotal, reverseLines,
  sortEntries, trialBalance, generalLedger, summary, runChecks, toCsv,
};
