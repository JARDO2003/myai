// Module « Entreprises clientes » : dossiers numériques, documents, historique.
// Les droits sont vérifiés ici, côté serveur, avant chaque lecture ou écriture.
const express = require('express');
const multer = require('multer');
const db = require('./db');
const access = require('./access');
const store = require('./store');
const C = require('./companies-config');

const router = express.Router();
const SUPERVISORS = ['administrateur', 'chef_cabinet', 'chef_mission'];
const SEES_ALL = ['administrateur', 'chef_cabinet'];
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Droits ----------
const canSee = (user, c) => SEES_ALL.includes(user.role) || c.teamIds.includes(user.id);
const canCreate = (user) => user.role !== 'assistant';
const canEdit = (user, c) => user.role !== 'assistant' && canSee(user, c);
const canManageTeam = (user, c) => SEES_ALL.includes(user.role) || (user.role === 'chef_mission' && c.teamIds.includes(user.id));
const canSeeSensitive = (user) => user.role !== 'assistant';
const isSupervisor = (user) => SUPERVISORS.includes(user.role);

const userName = (id) => db.load().users.find((u) => u.id === id)?.name || '—';

function sectionsFor(user) {
  return C.SECTIONS
    .filter((s) => canSeeSensitive(user) || !C.SENSITIVE_SECTIONS.includes(s.id))
    .map((s) => ({ id: s.id, label: s.label, fields: s.fields.map((k) => ({ key: k, ...C.FIELDS[k] })) }));
}

function missingInfo(c) {
  const cfg = C.COUNTRIES[c.country];
  if (!cfg) return [];
  return cfg.completenessFields.filter((k) => !String(c[k] || '').trim()).map((k) => C.FIELDS[k].label);
}

// Version présentée à l'utilisateur : champs sensibles retirés pour l'assistant.
function present(user, c) {
  const out = { ...c };
  const hidden = canSeeSensitive(user) ? [] : C.SECTIONS.filter((s) => C.SENSITIVE_SECTIONS.includes(s.id)).flatMap((s) => s.fields);
  hidden.forEach((k) => delete out[k]);
  out.statusLabel = C.STATUSES[c.status];
  out.countryName = C.COUNTRIES[c.country]?.name || c.country;
  out.missingInfo = canSeeSensitive(user) ? missingInfo(c) : [];
  out.teamNames = c.teamIds.map((id) => ({ id, name: userName(id) }));
  out.chefMissionName = userName(c.chefMissionId);
  out.permissions = {
    edit: canEdit(user, c), manageTeam: canManageTeam(user, c),
    deleteDocuments: isSupervisor(user), archive: isSupervisor(user), seeSensitive: canSeeSensitive(user),
  };
  return out;
}

// ---------- Validation ----------
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

function readFields(body, user, { partial }) {
  const out = {};
  const errors = [];
  const allowed = new Set(sectionsFor(user).flatMap((s) => s.fields.map((f) => f.key)));
  for (const [key, def] of Object.entries(C.FIELDS)) {
    if (!allowed.has(key) || body[key] === undefined) {
      if (!partial && def.required && allowed.has(key)) errors.push(`${def.label} est obligatoire.`);
      continue;
    }
    let v = String(body[key] ?? '').trim();
    if (def.max) v = v.slice(0, def.max);
    if (def.required && !v) errors.push(`${def.label} est obligatoire.`);
    else if (v && def.type === 'date' && !isDate(v)) errors.push(`${def.label} : date invalide.`);
    else if (v && def.type === 'email' && !isEmail(v)) errors.push(`${def.label} : adresse invalide.`);
    else if (v && def.type === 'country' && !C.COUNTRIES[v]) errors.push(`${def.label} : pays non configuré.`);
    out[key] = v;
  }
  return { values: out, errors };
}

const validTeam = (ids) => Array.isArray(ids) && ids.every((id) => db.load().users.some((u) => u.id === id && u.role !== 'administrateur'));

async function logEvent(companyId, user, type, label, details = {}) {
  await store.addEvent({ companyId, type, label, userId: user.id, details });
}

async function loadCompany(req, res) {
  const c = await store.getCompany(req.params.id);
  if (!c || !canSee(req.user, c)) {
    res.status(404).json({ error: 'Entreprise introuvable.' });
    return null;
  }
  return c;
}

// ---------- Comptabilité (sous-module) ----------
router.use('/:id/accounting', require('./accounting')({ loadCompany, userName, logEvent }));

// ---------- Métadonnées pour les formulaires ----------
router.get('/meta', (req, res) => {
  const users = isSupervisor(req.user)
    ? db.load().users.filter((u) => u.role !== 'administrateur').map((u) => ({ id: u.id, name: u.name, roleLabel: access.ROLES[u.role] }))
    : [];
  res.json({
    rubriques: C.RUBRIQUES, toClassify: C.TO_CLASSIFY, statuses: C.STATUSES, sections: sectionsFor(req.user), users,
    countries: Object.fromEntries(Object.entries(C.COUNTRIES).map(([k, v]) => [k, { name: v.name, currency: v.currency, legalForms: v.legalForms, accountingFramework: v.accountingFramework }])),
    upload: { maxBytes: C.UPLOAD.maxBytes, extensions: Object.keys(C.UPLOAD.extensions) },
    permissions: { create: canCreate(req.user), manageTeam: isSupervisor(req.user) },
  });
});

// ---------- Entreprises ----------
router.get('/', asyncH(async (req, res) => {
  let list = await store.listCompanies({ userId: req.user.id, all: SEES_ALL.includes(req.user.role) });
  const q = String(req.query.q || '').toLowerCase().trim();
  if (q) list = list.filter((c) => [c.name, c.tradeName, c.sector].some((x) => String(x || '').toLowerCase().includes(q)));
  if (req.query.status) list = list.filter((c) => c.status === req.query.status);
  list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  res.json(list.map((c) => {
    const p = present(req.user, c);
    return { id: p.id, name: p.name, tradeName: p.tradeName, legalForm: p.legalForm, sector: p.sector, status: p.status, statusLabel: p.statusLabel, countryName: p.countryName, missingCount: p.missingInfo.length, teamNames: p.teamNames, createdAt: p.createdAt };
  }));
}));

router.post('/', asyncH(async (req, res) => {
  if (!canCreate(req.user)) return res.status(403).json({ error: 'Création d’entreprise non autorisée pour votre profil.' });
  const { values, errors } = readFields(req.body || {}, req.user, { partial: false });
  if (errors.length) return res.status(400).json({ error: errors.join(' ') });
  const cfg = C.COUNTRIES[values.country];
  if (!cfg.legalForms.includes(values.legalForm)) return res.status(400).json({ error: 'Forme juridique non reconnue pour ce pays.' });

  let teamIds = [req.user.id];
  if (isSupervisor(req.user) && req.body.teamIds !== undefined) {
    if (!validTeam(req.body.teamIds)) return res.status(400).json({ error: 'Équipe invalide.' });
    teamIds = [...new Set([req.user.id, ...req.body.teamIds])];
  }
  const company = await store.createCompany({
    ...values,
    accountingSystem: values.accountingSystem || cfg.accountingFramework,
    chartOfAccounts: values.chartOfAccounts || cfg.accountingFramework,
    cabinetId: 'cab1', status: 'en_creation', chefMissionId: req.user.id, teamIds,
    createdBy: req.user.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  await logEvent(company.id, req.user, 'dossier_ouvert', 'Ouverture du dossier numérique');
  db.log(req.user.id, 'entreprise_creee', { companyId: company.id });
  res.status(201).json(present(req.user, company));
}));

router.get('/:id', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const docs = await store.listDocuments(c.id);
  const counts = Object.fromEntries([...C.RUBRIQUE_IDS, C.TO_CLASSIFY].map((r) => [r, docs.filter((d) => d.rubrique === r).length]));
  db.log(req.user.id, 'entreprise_consultee', { companyId: c.id });
  res.json({ ...present(req.user, c), documentCounts: counts, sections: sectionsFor(req.user) });
}));

router.patch('/:id', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  if (!canEdit(req.user, c)) return res.status(403).json({ error: 'Modification non autorisée.' });
  const b = req.body || {};
  const { values, errors } = readFields(b, req.user, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join(' ') });
  if (values.legalForm && !C.COUNTRIES[values.country || c.country].legalForms.includes(values.legalForm)) {
    return res.status(400).json({ error: 'Forme juridique non reconnue pour ce pays.' });
  }
  const patch = { ...values };
  const changed = Object.keys(values).filter((k) => String(c[k] || '') !== values[k]).map((k) => C.FIELDS[k].label);

  if (b.status !== undefined && b.status !== c.status) {
    if (!C.STATUSES[b.status]) return res.status(400).json({ error: 'Statut invalide.' });
    if (b.status === 'archive' && !isSupervisor(req.user)) return res.status(403).json({ error: 'Seul un responsable peut archiver une entreprise.' });
    patch.status = b.status;
  }
  if (b.teamIds !== undefined) {
    if (!canManageTeam(req.user, c)) return res.status(403).json({ error: 'Seul un responsable peut affecter le dossier.' });
    if (!validTeam(b.teamIds) || !b.teamIds.length) return res.status(400).json({ error: 'Équipe invalide.' });
    patch.teamIds = [...new Set(b.teamIds)];
    if (!patch.teamIds.includes(c.chefMissionId)) patch.chefMissionId = patch.teamIds[0];
  }
  patch.updatedAt = new Date().toISOString();
  const updated = await store.updateCompany(c.id, patch);

  // L'historique conserve l'auteur et les rubriques modifiées, sans recopier les valeurs sensibles.
  if (changed.length) await logEvent(c.id, req.user, 'infos_modifiees', `Informations modifiées : ${changed.join(', ')}`);
  if (patch.status) await logEvent(c.id, req.user, 'statut_modifie', `Statut : ${C.STATUSES[c.status]} → ${C.STATUSES[patch.status]}`);
  if (patch.teamIds) await logEvent(c.id, req.user, 'equipe_modifiee', `Équipe affectée : ${patch.teamIds.map(userName).join(', ')}`);
  res.json(present(req.user, updated));
}));

// ---------- Documents ----------
function cleanName(raw) {
  const decoded = Buffer.from(String(raw || ''), 'latin1').toString('utf8'); // noms accentués envoyés par les navigateurs
  const base = decoded.split(/[\\/]/).pop();
  return base.replace(/[^\p{L}\p{N} ._()\-]/gu, '_').replace(/\.{2,}/g, '.').slice(0, 120) || 'document';
}

// Contrôle sommaire de la signature pour les formats courants.
function signatureOk(ext, buf) {
  const sig = { pdf: [0x25, 0x50, 0x44, 0x46], png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff] }[ext];
  return !sig || sig.every((b, i) => buf[i] === b);
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: C.UPLOAD.maxBytes, files: 1 } });

router.get('/:id/documents', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  let docs = await store.listDocuments(c.id);
  const { q, rubrique, from, to } = req.query;
  if (rubrique) docs = docs.filter((d) => d.rubrique === rubrique);
  if (req.query.folderId === 'root') docs = docs.filter((d) => !d.folderId);
  else if (req.query.folderId) docs = docs.filter((d) => d.folderId === req.query.folderId);
  if (q) docs = docs.filter((d) => `${d.name} ${d.note || ''}`.toLowerCase().includes(String(q).toLowerCase()));
  if (from && isDate(from)) docs = docs.filter((d) => d.uploadedAt.slice(0, 10) >= from);
  if (to && isDate(to)) docs = docs.filter((d) => d.uploadedAt.slice(0, 10) <= to);
  docs.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  res.json(docs.map((d) => ({ ...d, uploadedByName: userName(d.uploadedBy) })));
}));

router.post('/:id/documents', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? `Fichier trop volumineux (maximum ${C.UPLOAD.maxBytes / 1024 / 1024} Mo).` : 'Envoi invalide.' });
  });
}, asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu.' });
  const name = cleanName(req.file.originalname);
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!C.UPLOAD.extensions[ext]) return res.status(400).json({ error: `Format non accepté (${Object.keys(C.UPLOAD.extensions).join(', ')}).` });
  if (!signatureOk(ext, req.file.buffer)) return res.status(400).json({ error: 'Le contenu du fichier ne correspond pas à son extension.' });

  let requested = String(req.body.rubrique || '');
  let folderId = null;
  if (req.body.folderId) {
    const folder = await store.get('company_folders', String(req.body.folderId));
    if (!folder || folder.companyId !== c.id) return res.status(400).json({ error: 'Dossier de destination introuvable.' });
    folderId = folder.id;
    requested = folder.rubrique; // un document suit la rubrique de son dossier
  }
  const rubrique = C.RUBRIQUE_IDS.includes(requested) ? requested : C.TO_CLASSIFY; // classement à confirmer si non précisé
  const doc = await store.addDocument({
    companyId: c.id, name, rubrique, folderId, size: req.file.size, mime: C.UPLOAD.extensions[ext],
    note: String(req.body.note || '').slice(0, 300), uploadedBy: req.user.id, uploadedAt: new Date().toISOString(),
  }, req.file.buffer);
  const where = rubrique === C.TO_CLASSIFY ? 'à classer' : `rubrique ${rubrique}`;
  await logEvent(c.id, req.user, 'document_ajoute', `Document ajouté : ${name} (${where})`, { documentId: doc.id });
  res.status(201).json({ ...doc, uploadedByName: req.user.name });
}));

async function loadDocument(req, res, company) {
  const d = await store.getDocument(req.params.docId);
  if (!d || d.companyId !== company.id) {
    res.status(404).json({ error: 'Document introuvable.' });
    return null;
  }
  return d;
}

router.get('/:id/documents/:docId/download', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const d = await loadDocument(req, res, c);
  if (!d) return;
  const buf = await store.readDocumentFile(d);
  db.log(req.user.id, 'document_telecharge', { companyId: c.id, documentId: d.id });
  res.set({
    'Content-Type': d.mime || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  }).send(buf);
}));

router.patch('/:id/documents/:docId', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const d = await loadDocument(req, res, c);
  if (!d) return;
  const b = req.body || {};
  const patch = {};
  if (b.rubrique !== undefined) {
    if (!C.RUBRIQUE_IDS.includes(String(b.rubrique))) return res.status(400).json({ error: 'Rubrique invalide.' });
    patch.rubrique = String(b.rubrique);
    if (b.folderId === undefined) patch.folderId = null; // changer de rubrique sort le document de son dossier
  }
  if (b.folderId !== undefined) {
    if (b.folderId) {
      const folder = await store.get('company_folders', String(b.folderId));
      if (!folder || folder.companyId !== c.id) return res.status(400).json({ error: 'Dossier de destination introuvable.' });
      if (folder.rubrique !== (patch.rubrique ?? d.rubrique)) return res.status(400).json({ error: 'Le dossier appartient à une autre rubrique.' });
    }
    patch.folderId = b.folderId || null;
  }
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Rien à modifier.' });
  const updated = await store.updateDocument(d.id, patch);
  const label = patch.rubrique ? `Document classé en rubrique ${patch.rubrique}` : 'Document déplacé';
  await logEvent(c.id, req.user, 'document_reclasse', `${label} : ${d.name}`, { documentId: d.id });
  res.json({ ...updated, uploadedByName: userName(updated.uploadedBy) });
}));

// ---------- Dossiers (sous-dossiers d'une rubrique) ----------
const MAX_FOLDER_DEPTH = 5;
const cleanFolderName = (raw) => String(raw || '').normalize('NFC').replace(/[^\p{L}\p{N} ._()\-&'’]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 80);

router.get('/:id/folders', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const folders = await store.find('company_folders', { companyId: c.id });
  res.json(folders.sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((f) => ({ id: f.id, name: f.name, rubrique: f.rubrique, parentId: f.parentId || null })));
}));

router.post('/:id/folders', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const name = cleanFolderName(req.body?.name);
  if (!name || /^\.+$/.test(name)) return res.status(400).json({ error: 'Nom de dossier invalide.' });
  const all = await store.find('company_folders', { companyId: c.id });
  let rubrique = String(req.body?.rubrique || '');
  const parentId = req.body?.parentId || null;
  let depth = 1;
  if (parentId) {
    const parent = all.find((f) => f.id === parentId);
    if (!parent) return res.status(400).json({ error: 'Dossier parent introuvable.' });
    rubrique = parent.rubrique;
    for (let p = parent; p; p = all.find((f) => f.id === p.parentId)) depth++;
  }
  if (!C.RUBRIQUE_IDS.includes(rubrique)) return res.status(400).json({ error: 'Rubrique invalide.' });
  if (depth > MAX_FOLDER_DEPTH) return res.status(400).json({ error: `Profondeur maximale atteinte (${MAX_FOLDER_DEPTH} niveaux).` });
  const clash = all.find((f) => f.rubrique === rubrique && (f.parentId || null) === parentId && f.name.toLowerCase() === name.toLowerCase());
  if (clash) return res.status(200).json({ id: clash.id, name: clash.name, rubrique, parentId, existed: true }); // idempotent : utile pour l'import de dossiers
  const folder = await store.insert('company_folders', { companyId: c.id, name, rubrique, parentId, createdBy: req.user.id, createdAt: new Date().toISOString() });
  await logEvent(c.id, req.user, 'dossier_cree', `Dossier créé : ${name} (rubrique ${rubrique})`, { folderId: folder.id });
  res.status(201).json({ id: folder.id, name, rubrique, parentId });
}));

router.patch('/:id/folders/:fid', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const f = await store.get('company_folders', req.params.fid);
  if (!f || f.companyId !== c.id) return res.status(404).json({ error: 'Dossier introuvable.' });
  const name = cleanFolderName(req.body?.name);
  if (!name || /^\.+$/.test(name)) return res.status(400).json({ error: 'Nom de dossier invalide.' });
  const siblings = await store.find('company_folders', { companyId: c.id });
  if (siblings.some((x) => x.id !== f.id && x.rubrique === f.rubrique && (x.parentId || null) === (f.parentId || null) && x.name.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: 'Un dossier porte déjà ce nom ici.' });
  }
  await store.patch('company_folders', f.id, { name });
  await logEvent(c.id, req.user, 'dossier_renomme', `Dossier renommé : ${f.name} → ${name}`, { folderId: f.id });
  res.json({ id: f.id, name, rubrique: f.rubrique, parentId: f.parentId || null });
}));

router.delete('/:id/folders/:fid', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const f = await store.get('company_folders', req.params.fid);
  if (!f || f.companyId !== c.id) return res.status(404).json({ error: 'Dossier introuvable.' });
  if (!isSupervisor(req.user) && f.createdBy !== req.user.id) return res.status(403).json({ error: 'Seul son créateur ou un responsable peut supprimer ce dossier.' });
  const [subs, docs] = await Promise.all([store.find('company_folders', { companyId: c.id }), store.listDocuments(c.id)]);
  if (subs.some((x) => x.parentId === f.id) || docs.some((d) => d.folderId === f.id)) {
    return res.status(409).json({ error: 'Le dossier n’est pas vide : déplacez ou supprimez son contenu d’abord.' });
  }
  await store.remove('company_folders', f.id);
  await logEvent(c.id, req.user, 'dossier_supprime', `Dossier supprimé : ${f.name}`, { folderId: f.id });
  res.json({ ok: true });
}));

router.delete('/:id/documents/:docId', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  if (!isSupervisor(req.user)) return res.status(403).json({ error: 'Seul un responsable peut supprimer un document.' });
  const d = await loadDocument(req, res, c);
  if (!d) return;
  await store.deleteDocument(d.id);
  await logEvent(c.id, req.user, 'document_supprime', `Document supprimé : ${d.name}`, { documentId: d.id });
  res.json({ ok: true });
}));

// ---------- Historique ----------
router.get('/:id/events', asyncH(async (req, res) => {
  const c = await loadCompany(req, res);
  if (!c) return;
  const events = await store.listEvents(c.id);
  res.json(events.slice(0, 100).map((e) => ({ id: e.id, type: e.type, label: e.label, at: e.at, userName: userName(e.userId) })));
}));

module.exports = router;
