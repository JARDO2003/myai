// Module comptable d'une entreprise : plan comptable propre, journaux, exercices, écritures,
// grand livre et balance calculés automatiquement, contrôles et saisie assistée par l'IA.
// Droits vérifiés côté serveur. Les états ne s'appuient que sur les écritures validées (brouillons en option, signalés provisoires).
const express = require('express');
const store = require('./store');
const db = require('./db');
const L = require('./ledger');
const gemini = require('./gemini');
const A = require('./accounting-config');

const WRITE_ROLES = ['comptable', 'chef_mission', 'chef_cabinet'];
const READ_ROLES = [...WRITE_ROLES, 'administrateur'];
const CLOSE_ROLES = ['chef_mission', 'chef_cabinet'];
const REOPEN_ROLES = ['chef_cabinet'];
const JOURNAL_TYPES = A.JOURNAL_TEMPLATE.map((j) => j.type);
const AI_MIMES = { 'application/pdf': 'bin', 'image/png': 'bin', 'image/jpeg': 'bin', 'text/plain': 'text', 'text/csv': 'text' };

const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const today = () => db.isoDay(0);
const byNumber = (a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0);

module.exports = ({ loadCompany, userName, logEvent }) => {
  const router = express.Router({ mergeParams: true });

  // ---------- Accès : lecture pour 4 profils, écriture pour 3 (l'assistant n'a pas accès à la comptabilité) ----------
  router.use(asyncH(async (req, res, next) => {
    const company = await loadCompany(req, res);
    if (!company) return;
    if (!READ_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'La comptabilité n’est pas accessible avec votre profil.' });
    req.company = company;
    req.decimals = A.decimalsFor(company.currency);
    req.canWrite = WRITE_ROLES.includes(req.user.role);
    next();
  }));
  const needWrite = (req, res, next) => (req.canWrite ? next() : res.status(403).json({ error: 'Saisie comptable non autorisée pour votre profil.' }));

  const loadBase = async (req) => {
    const id = req.company.id;
    const [accounts, journals, exercises] = await Promise.all([
      store.find('company_accounts', { companyId: id }), store.find('company_journals', { companyId: id }), store.find('company_exercises', { companyId: id }),
    ]);
    return {
      accounts, journals, exercises: exercises.sort((a, b) => b.start.localeCompare(a.start)),
      ctx: { accounts: new Map(accounts.map((a) => [a.number, a])), journals: new Map(journals.map((j) => [j.code, j])), exercises, decimals: req.decimals },
    };
  };
  const pickExercise = (exercises, wanted) => exercises.find((x) => x.id === wanted) || exercises.find((x) => x.status === 'ouvert') || exercises[0] || null;
  const loadEntries = (req, exerciseId) => store.find('company_entries', { companyId: req.company.id, exerciseId });

  const presentEntry = (e, ctx) => ({
    id: e.id, journal: e.journal, date: e.date, number: e.number || '', status: e.status, pieceRef: e.pieceRef, label: e.label,
    documentId: e.documentId || null, aiSuggested: Boolean(e.aiSuggested), reversalOf: e.reversalOf || null, reversedBy: e.reversedBy || null,
    total: L.entryTotal(e), createdByName: userName(e.createdBy), validatedByName: e.validatedBy ? userName(e.validatedBy) : null, validatedAt: e.validatedAt || null,
    lines: e.lines.map((l) => ({ ...l, label: ctx.accounts.get(l.account)?.label || '(compte supprimé)' })),
  });

  // ---------- Vue d'ensemble ----------
  router.get('/', asyncH(async (req, res) => {
    const { accounts, journals, exercises, ctx } = await loadBase(req);
    const exercise = pickExercise(exercises, req.query.exercise);
    const entries = exercise ? await loadEntries(req, exercise.id) : [];
    res.json({
      initialized: accounts.length > 0 || exercises.length > 0, currency: req.company.currency, decimals: req.decimals,
      accountCount: accounts.length, journalCount: journals.length, exercises, exercise,
      summary: L.summary(entries.filter((e) => e.status === 'valide')), drafts: entries.filter((e) => e.status === 'brouillon').length,
      checks: exercise ? L.runChecks(entries, ctx.accounts, req.decimals) : [],
      permissions: { write: req.canWrite, close: CLOSE_ROLES.includes(req.user.role), reopen: REOPEN_ROLES.includes(req.user.role) },
    });
  }));

  // Initialisation : modèle de départ (modifiable) + journaux + premier exercice. Jamais écrasant.
  router.post('/init', needWrite, asyncH(async (req, res) => {
    const { accounts, journals, exercises } = await loadBase(req);
    const withTemplate = req.body?.template !== false;
    if (accounts.length && withTemplate) return res.status(409).json({ error: 'Le plan comptable existe déjà.' });
    const companyId = req.company.id;
    const jobs = [];
    if (withTemplate) A.CHART_TEMPLATE.forEach((a) => jobs.push(store.insert('company_accounts', { companyId, ...a, active: true })));
    if (!journals.length) A.JOURNAL_TEMPLATE.forEach((j) => jobs.push(store.insert('company_journals', { companyId, ...j, active: true })));
    if (!exercises.length) {
      const y = new Date().getFullYear();
      jobs.push(store.insert('company_exercises', { companyId, label: String(y), start: `${y}-01-01`, end: `${y}-12-31`, status: 'ouvert', createdBy: req.user.id }));
    }
    await Promise.all(jobs);
    await logEvent(companyId, req.user, 'compta_initialisee', withTemplate ? 'Comptabilité initialisée avec le modèle de plan comptable de départ' : 'Comptabilité initialisée avec un plan comptable vide');
    res.status(201).json({ ok: true });
  }));

  // ---------- Plan comptable ----------
  router.get('/accounts', asyncH(async (req, res) => {
    res.json((await store.find('company_accounts', { companyId: req.company.id })).sort(byNumber).map((a) => ({ id: a.id, number: a.number, label: a.label, active: a.active !== false })));
  }));

  router.post('/accounts', needWrite, asyncH(async (req, res) => {
    const number = String(req.body?.number || '').trim();
    const label = String(req.body?.label || '').trim().slice(0, 120);
    if (!/^[1-9]\d{1,9}$/.test(number)) return res.status(400).json({ error: 'Numéro de compte invalide (2 à 10 chiffres, la première indiquant la classe 1 à 9).' });
    if (!label) return res.status(400).json({ error: 'L’intitulé est obligatoire.' });
    const existing = await store.find('company_accounts', { companyId: req.company.id, number });
    if (existing.length) return res.status(409).json({ error: `Le compte ${number} existe déjà.` });
    const a = await store.insert('company_accounts', { companyId: req.company.id, number, label, active: true });
    res.status(201).json({ id: a.id, number, label, active: true });
  }));

  const loadOwned = async (req, res, name, id, what) => {
    const row = await store.get(name, id);
    if (!row || row.companyId !== req.company.id) { res.status(404).json({ error: `${what} introuvable.` }); return null; }
    return row;
  };

  router.patch('/accounts/:aid', needWrite, asyncH(async (req, res) => {
    const a = await loadOwned(req, res, 'company_accounts', req.params.aid, 'Compte');
    if (!a) return;
    const patch = {};
    if (req.body?.label !== undefined) { patch.label = String(req.body.label).trim().slice(0, 120); if (!patch.label) return res.status(400).json({ error: 'L’intitulé est obligatoire.' }); }
    if (req.body?.active !== undefined) patch.active = Boolean(req.body.active);
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Rien à modifier.' });
    const u = await store.patch('company_accounts', a.id, patch); // le numéro reste figé : il est référencé par les écritures
    res.json({ id: u.id, number: u.number, label: u.label, active: u.active !== false });
  }));

  router.delete('/accounts/:aid', needWrite, asyncH(async (req, res) => {
    const a = await loadOwned(req, res, 'company_accounts', req.params.aid, 'Compte');
    if (!a) return;
    const entries = await store.find('company_entries', { companyId: req.company.id });
    if (entries.some((e) => e.lines.some((l) => l.account === a.number))) return res.status(409).json({ error: 'Ce compte est utilisé par des écritures : désactivez-le plutôt que de le supprimer.' });
    await store.remove('company_accounts', a.id);
    res.json({ ok: true });
  }));

  // ---------- Journaux ----------
  router.get('/journals', asyncH(async (req, res) => {
    res.json((await store.find('company_journals', { companyId: req.company.id })).map((j) => ({ id: j.id, code: j.code, label: j.label, type: j.type, active: j.active !== false })).sort((a, b) => a.code.localeCompare(b.code)));
  }));
  router.post('/journals', needWrite, asyncH(async (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const label = String(req.body?.label || '').trim().slice(0, 80);
    const type = JOURNAL_TYPES.includes(req.body?.type) ? req.body.type : 'od';
    if (!/^[A-Z0-9]{2,4}$/.test(code)) return res.status(400).json({ error: 'Code journal invalide (2 à 4 lettres ou chiffres).' });
    if (!label) return res.status(400).json({ error: 'L’intitulé est obligatoire.' });
    if ((await store.find('company_journals', { companyId: req.company.id, code })).length) return res.status(409).json({ error: `Le journal ${code} existe déjà.` });
    const j = await store.insert('company_journals', { companyId: req.company.id, code, label, type, active: true });
    res.status(201).json({ id: j.id, code, label, type, active: true });
  }));
  router.patch('/journals/:jid', needWrite, asyncH(async (req, res) => {
    const j = await loadOwned(req, res, 'company_journals', req.params.jid, 'Journal');
    if (!j) return;
    const patch = {};
    if (req.body?.label !== undefined) patch.label = String(req.body.label).trim().slice(0, 80);
    if (req.body?.active !== undefined) patch.active = Boolean(req.body.active);
    if (!Object.keys(patch).length || patch.label === '') return res.status(400).json({ error: 'Modification invalide.' });
    const u = await store.patch('company_journals', j.id, patch);
    res.json({ id: u.id, code: u.code, label: u.label, type: u.type, active: u.active !== false });
  }));

  // ---------- Exercices ----------
  router.post('/exercises', needWrite, asyncH(async (req, res) => {
    const { exercises } = await loadBase(req);
    const start = String(req.body?.start || ''); const end = String(req.body?.end || '');
    const errors = L.validateExercise({ start, end }, exercises);
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });
    const label = String(req.body?.label || '').trim().slice(0, 40) || (start.slice(0, 4) === end.slice(0, 4) ? start.slice(0, 4) : `${start.slice(0, 4)}-${end.slice(0, 4)}`);
    const x = await store.insert('company_exercises', { companyId: req.company.id, label, start, end, status: 'ouvert', createdBy: req.user.id });
    await logEvent(req.company.id, req.user, 'exercice_cree', `Exercice créé : ${label} (${start} au ${end})`);
    res.status(201).json(x);
  }));

  router.post('/exercises/:xid/close', asyncH(async (req, res) => {
    if (!CLOSE_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Seul un chef de mission ou le chef de cabinet peut clôturer un exercice.' });
    const x = await loadOwned(req, res, 'company_exercises', req.params.xid, 'Exercice');
    if (!x) return;
    if (x.status !== 'ouvert') return res.status(409).json({ error: 'Cet exercice est déjà clôturé.' });
    const drafts = (await loadEntries(req, x.id)).filter((e) => e.status === 'brouillon');
    if (drafts.length) return res.status(409).json({ error: `${drafts.length} écriture(s) en brouillon : validez-les ou supprimez-les avant la clôture.` });
    await store.patch('company_exercises', x.id, { status: 'cloture', closedBy: req.user.id, closedAt: new Date().toISOString() });
    await logEvent(req.company.id, req.user, 'exercice_cloture', `Exercice clôturé : ${x.label}`);
    res.json({ ok: true });
  }));

  router.post('/exercises/:xid/reopen', asyncH(async (req, res) => {
    if (!REOPEN_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Seul le chef de cabinet peut rouvrir un exercice clôturé.' });
    const x = await loadOwned(req, res, 'company_exercises', req.params.xid, 'Exercice');
    if (!x) return;
    if (x.status === 'ouvert') return res.status(409).json({ error: 'Cet exercice est déjà ouvert.' });
    await store.patch('company_exercises', x.id, { status: 'ouvert', reopenedBy: req.user.id, reopenedAt: new Date().toISOString() });
    await logEvent(req.company.id, req.user, 'exercice_rouvert', `Exercice rouvert : ${x.label}`);
    res.json({ ok: true });
  }));

  // ---------- Écritures ----------
  const entryInput = async (req, res) => {
    const base = await loadBase(req);
    const b = req.body || {};
    const result = L.validateEntryInput(b, base.ctx);
    if (result.errors.length) { res.status(400).json({ error: result.errors.join(' ') }); return null; }
    let documentId = null;
    if (b.documentId) {
      const d = await store.getDocument(String(b.documentId));
      if (!d || d.companyId !== req.company.id) { res.status(400).json({ error: 'Pièce justificative introuvable dans ce dossier.' }); return null; }
      documentId = d.id;
    }
    return { base, entry: { ...result.entry, documentId } };
  };

  router.get('/entries', asyncH(async (req, res) => {
    const { exercises, ctx } = await loadBase(req);
    const exercise = pickExercise(exercises, req.query.exercise);
    if (!exercise) return res.json([]);
    let list = await loadEntries(req, exercise.id);
    const { journal, status, q, from, to } = req.query;
    if (journal) list = list.filter((e) => e.journal === journal);
    if (status) list = list.filter((e) => e.status === status);
    if (from && L.isDate(from)) list = list.filter((e) => e.date >= from);
    if (to && L.isDate(to)) list = list.filter((e) => e.date <= to);
    if (q) { const s = String(q).toLowerCase(); list = list.filter((e) => `${e.label} ${e.pieceRef} ${e.number}`.toLowerCase().includes(s)); }
    list = L.sortEntries(list).reverse().slice(0, 500);
    res.json(list.map((e) => presentEntry(e, ctx)));
  }));

  router.get('/entries/:eid', asyncH(async (req, res) => {
    const e = await loadOwned(req, res, 'company_entries', req.params.eid, 'Écriture');
    if (!e) return;
    res.json(presentEntry(e, (await loadBase(req)).ctx));
  }));

  router.post('/entries', needWrite, asyncH(async (req, res) => {
    const parsed = await entryInput(req, res);
    if (!parsed) return;
    const e = await store.insert('company_entries', {
      companyId: req.company.id, ...parsed.entry, status: 'brouillon', number: '',
      aiSuggested: Boolean(req.body.aiSuggested), createdBy: req.user.id, createdAt: new Date().toISOString(),
    });
    res.status(201).json(presentEntry(e, parsed.base.ctx));
  }));

  const loadDraft = async (req, res) => {
    const e = await loadOwned(req, res, 'company_entries', req.params.eid, 'Écriture');
    if (!e) return null;
    if (e.status !== 'brouillon') { res.status(409).json({ error: 'Une écriture validée ne peut plus être modifiée : utilisez l’extourne pour la corriger.' }); return null; }
    return e;
  };

  router.patch('/entries/:eid', needWrite, asyncH(async (req, res) => {
    const e = await loadDraft(req, res);
    if (!e) return;
    const parsed = await entryInput(req, res);
    if (!parsed) return;
    const u = await store.patch('company_entries', e.id, { ...parsed.entry, updatedBy: req.user.id, updatedAt: new Date().toISOString() });
    res.json(presentEntry(u, parsed.base.ctx));
  }));

  router.delete('/entries/:eid', needWrite, asyncH(async (req, res) => {
    const e = await loadDraft(req, res);
    if (!e) return;
    if (e.createdBy !== req.user.id && !CLOSE_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Seul l’auteur ou un responsable peut supprimer ce brouillon.' });
    await store.remove('company_entries', e.id);
    res.json({ ok: true });
  }));

  // Validation : revérifie tout (plan, exercice) au moment de figer l'écriture, puis numérote.
  async function validateOne(req, base, e) {
    if (e.status !== 'brouillon') return { ok: false, error: 'Déjà validée.' };
    const asInput = { journal: e.journal, date: e.date, pieceRef: e.pieceRef, label: e.label, lines: e.lines.map((l) => ({ account: l.account, debit: String(l.debit), credit: String(l.credit) })) };
    const ctx = { ...base.ctx, decimals: 0 }; // montants stockés en unités mineures : relecture sans conversion décimale
    const r = L.validateEntryInput(asInput, ctx);
    if (r.errors.length) return { ok: false, error: r.errors.join(' ') };
    const seq = await store.nextSeq(`${req.company.id}:${r.entry.exerciseId}:${e.journal}`);
    const number = `${e.journal}-${e.date.slice(0, 4)}-${String(seq).padStart(5, '0')}`;
    await store.patch('company_entries', e.id, { status: 'valide', number, exerciseId: r.entry.exerciseId, validatedBy: req.user.id, validatedAt: new Date().toISOString() });
    await logEvent(req.company.id, req.user, 'ecriture_validee', `Écriture validée : ${number} — ${e.label}`, { entryId: e.id });
    return { ok: true, number };
  }

  router.post('/entries/validate-batch', needWrite, asyncH(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 100) : [];
    if (!ids.length) return res.status(400).json({ error: 'Aucune écriture sélectionnée.' });
    const base = await loadBase(req);
    const results = [];
    for (const id of ids) {
      const e = await store.get('company_entries', id);
      results.push({ id, ...(e && e.companyId === req.company.id ? await validateOne(req, base, e) : { ok: false, error: 'Écriture introuvable.' }) });
    }
    res.json({ results });
  }));

  router.post('/entries/:eid/validate', needWrite, asyncH(async (req, res) => {
    const e = await loadOwned(req, res, 'company_entries', req.params.eid, 'Écriture');
    if (!e) return;
    const r = await validateOne(req, await loadBase(req), e);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r);
  }));

  // Extourne : écriture miroir validée immédiatement, l'original reste intact (traçabilité).
  router.post('/entries/:eid/reverse', needWrite, asyncH(async (req, res) => {
    const e = await loadOwned(req, res, 'company_entries', req.params.eid, 'Écriture');
    if (!e) return;
    if (e.status !== 'valide') return res.status(409).json({ error: 'Seule une écriture validée peut être extournée.' });
    if (e.reversedBy || e.reversalOf) return res.status(409).json({ error: e.reversedBy ? 'Cette écriture a déjà été extournée.' : 'Une extourne ne peut pas être extournée : saisissez une nouvelle écriture.' });
    const { exercises } = await loadBase(req);
    const date = req.body?.date ? String(req.body.date) : today();
    if (!L.isDate(date)) return res.status(400).json({ error: 'Date invalide.' });
    const x = L.exerciseFor(exercises, date);
    if (!x) return res.status(400).json({ error: 'Aucun exercice ne couvre cette date.' });
    if (x.status !== 'ouvert') return res.status(400).json({ error: `L’exercice « ${x.label} » est clôturé.` });
    const seq = await store.nextSeq(`${req.company.id}:${x.id}:${e.journal}`);
    const number = `${e.journal}-${date.slice(0, 4)}-${String(seq).padStart(5, '0')}`;
    const rev = await store.insert('company_entries', {
      companyId: req.company.id, journal: e.journal, date, exerciseId: x.id, pieceRef: e.pieceRef, documentId: e.documentId || null,
      label: `Extourne de ${e.number} — ${e.label}`.slice(0, 200), lines: L.reverseLines(e.lines), status: 'valide', number, reversalOf: e.id,
      createdBy: req.user.id, createdAt: new Date().toISOString(), validatedBy: req.user.id, validatedAt: new Date().toISOString(),
    });
    await store.patch('company_entries', e.id, { reversedBy: rev.id });
    await logEvent(req.company.id, req.user, 'ecriture_extournee', `Écriture ${e.number} extournée par ${number}`, { entryId: e.id });
    res.status(201).json({ ok: true, number });
  }));

  // ---------- États ----------
  const reportData = async (req) => {
    const { accounts, exercises, ctx } = await loadBase(req);
    const exercise = pickExercise(exercises, req.query.exercise);
    const includeDrafts = req.query.drafts === '1';
    const all = exercise ? await loadEntries(req, exercise.id) : [];
    const entries = all.filter((e) => e.status === 'valide' || (includeDrafts && e.status === 'brouillon'));
    return { accounts, ctx, exercise, entries, includeDrafts, provisional: includeDrafts && all.some((e) => e.status === 'brouillon') };
  };
  const sendCsv = (res, name, rows) => {
    const safe = name.normalize('NFD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_');
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${safe}.csv"; filename*=UTF-8''${encodeURIComponent(name)}.csv`, 'Cache-Control': 'private, no-store' }).send(L.toCsv(rows));
  };
  const f = (n, req) => L.formatAmount(n, req.decimals);

  router.get('/reports/balance', asyncH(async (req, res) => {
    const d = await reportData(req);
    const bal = L.trialBalance(d.entries, d.ctx.accounts);
    if (req.query.format === 'csv') {
      return sendCsv(res, `Balance ${req.company.name} ${d.exercise?.label || ''}${d.includeDrafts ? ' (provisoire)' : ''}`, [
        ['Compte', 'Libellé', 'Total débit', 'Total crédit', 'Solde débiteur', 'Solde créditeur'],
        ...bal.rows.map((r) => [r.number, r.label, f(r.debit, req), f(r.credit, req), f(r.balanceDebit, req), f(r.balanceCredit, req)]),
        ['', 'TOTAL', f(bal.totals.debit, req), f(bal.totals.credit, req), f(bal.totals.balanceDebit, req), f(bal.totals.balanceCredit, req)],
      ]);
    }
    res.json({ exercise: d.exercise, provisional: d.provisional, ...bal });
  }));

  router.get('/reports/ledger', asyncH(async (req, res) => {
    const d = await reportData(req);
    const prefix = String(req.query.account || '').replace(/\D/g, '');
    const from = L.isDate(req.query.from) ? req.query.from : '';
    const to = L.isDate(req.query.to) ? req.query.to : '';
    const gl = L.generalLedger(d.entries, d.ctx.accounts, { prefix, from, to });
    if (req.query.format === 'csv') {
      const rows = [['Compte', 'Libellé du compte', 'Date', 'Journal', 'N° écriture', 'Pièce', 'Libellé', 'Débit', 'Crédit', 'Solde']];
      for (const a of gl.accounts) {
        if (a.opening) rows.push([a.number, a.label, from, '', '', '', 'Report', '', '', f(a.opening, req)]);
        for (const l of a.lines) rows.push([a.number, a.label, l.date, l.journal, l.number || 'brouillon', l.pieceRef, l.label, f(l.debit, req), f(l.credit, req), f(l.balance, req)]);
      }
      return sendCsv(res, `Grand livre ${req.company.name} ${d.exercise?.label || ''}${d.includeDrafts ? ' (provisoire)' : ''}`, rows);
    }
    res.json({ exercise: d.exercise, provisional: d.provisional, ...gl });
  }));

  router.get('/reports/journal', asyncH(async (req, res) => {
    const d = await reportData(req);
    let list = L.sortEntries(d.entries);
    if (req.query.journal) list = list.filter((e) => e.journal === req.query.journal);
    if (L.isDate(req.query.from)) list = list.filter((e) => e.date >= req.query.from);
    if (L.isDate(req.query.to)) list = list.filter((e) => e.date <= req.query.to);
    if (req.query.format === 'csv') {
      const rows = [['Date', 'Journal', 'N° écriture', 'Pièce', 'Libellé', 'Compte', 'Libellé du compte', 'Débit', 'Crédit']];
      for (const e of list) for (const l of e.lines) rows.push([e.date, e.journal, e.number || 'brouillon', e.pieceRef, e.label, l.account, d.ctx.accounts.get(l.account)?.label || '', f(l.debit, req), f(l.credit, req)]);
      return sendCsv(res, `Journal ${req.company.name} ${d.exercise?.label || ''}${d.includeDrafts ? ' (provisoire)' : ''}`, rows);
    }
    res.json({ exercise: d.exercise, provisional: d.provisional, entries: list.slice(0, 500).map((e) => presentEntry(e, d.ctx)) });
  }));

  // ---------- Saisie assistée par l'IA ----------
  router.post('/ai/suggest', needWrite, asyncH(async (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 1500);
    const { accounts, journals, exercises, ctx } = await loadBase(req);
    if (!accounts.length) return res.status(400).json({ error: 'Initialisez d’abord le plan comptable : l’IA ne propose que des comptes existants.' });

    let file = null;
    if (req.body?.documentId) {
      const d = await store.getDocument(String(req.body.documentId));
      if (!d || d.companyId !== req.company.id) return res.status(400).json({ error: 'Pièce justificative introuvable dans ce dossier.' });
      const kind = AI_MIMES[d.mime];
      if (!kind) return res.status(400).json({ error: 'Cette pièce ne peut pas être analysée (formats : PDF, image, texte). Décrivez l’opération par écrit.' });
      const buffer = await store.readDocumentFile(d);
      file = kind === 'text' ? { text: buffer.toString('utf8') } : { mime: d.mime, buffer };
    }
    if (!text && !file) return res.status(400).json({ error: 'Décrivez l’opération ou choisissez une pièce justificative.' });

    let raw;
    try {
      raw = await gemini.suggestEntry({
        user: req.user, text, file, today: today(), currency: req.company.currency, decimals: req.decimals,
        accounts: accounts.filter((a) => a.active !== false).sort(byNumber).map((a) => ({ numero: a.number, intitule: a.label })),
        journals: journals.filter((j) => j.active !== false).map((j) => ({ code: j.code, intitule: j.label })),
      });
    } catch (e) {
      console.error('[gemini:entry]', e.message);
      return res.status(e.status || 502).json({ error: e.status === 429 ? e.message : 'L’assistant IA est indisponible pour le moment. Vous pouvez saisir l’écriture manuellement.' });
    }

    // Rien de ce que renvoie l'IA n'est fait confiance : tout est revérifié, et rien n'est enregistré.
    const asStr = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? (req.decimals ? n.toFixed(req.decimals) : String(Math.round(n))) : ''; };
    const proposal = {
      journal: ctx.journals.has(String(raw.journal || '').toUpperCase()) ? String(raw.journal).toUpperCase() : '',
      date: L.isDate(raw.date) ? raw.date : today(),
      pieceRef: String(raw.pieceRef || '').slice(0, 50),
      label: String(raw.label || '').slice(0, 200),
      lines: (Array.isArray(raw.lines) ? raw.lines : []).slice(0, A.LIMITS.maxLines).map((l) => ({ account: String(l?.account || '').trim(), debit: asStr(l?.debit), credit: asStr(l?.credit) })),
    };
    const warnings = (Array.isArray(raw.warnings) ? raw.warnings : []).slice(0, 8).map((w) => String(w).slice(0, 300));
    if (!proposal.journal) warnings.push('Journal à choisir.');
    const check = L.validateEntryInput({ ...proposal, journal: proposal.journal || [...ctx.journals.keys()][0] }, ctx, { requireOpenExercise: false });
    check.errors.filter((m) => !/Journal/.test(m)).forEach((m) => warnings.push(`À corriger : ${m}`));
    res.json({
      proposal, warnings, source: 'gemini', explanation: String(raw.explanation || '').slice(0, 800),
      confidence: ['haute', 'moyenne', 'faible'].includes(raw.confidence) ? raw.confidence : 'faible',
    });
  }));

  return router;
};
