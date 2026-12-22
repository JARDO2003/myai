// Stockage local (démonstration) : métadonnées dans le fichier JSON, fichiers dans un dossier.
// Sur Vercel ces données sont éphémères : utiliser le stockage Firebase pour de vrais clients.
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');

const UPLOAD_DIR = path.join(db.DATA_DIR, 'uploads');
const clone = (v) => structuredClone(v);

function seedCompanies() {
  const day = (n) => db.isoDay(n);
  const base = { cabinetId: 'cab1', country: 'CI', currency: 'XOF', accountingSystem: 'SYSCOHADA révisé', chartOfAccounts: 'SYSCOHADA révisé', createdBy: 'u2', updatedAt: new Date().toISOString() };
  const companies = [
    { ...base, id: 'co1', name: 'SARL ABC', tradeName: 'ABC Distribution', legalForm: 'SARL', sector: 'Commerce', activity: 'Commerce de gros de produits alimentaires.',
      creationDate: '2021-03-15', address: 'Abidjan, Koumassi', phone: '+225 07 00 00 01', email: 'contact@abc.demo', rccm: 'CI-ABJ-2021-B-00000', idu: '', taxId: '',
      taxOffice: 'Direction des grandes entreprises', manager: 'M. Bamba', status: 'actif', chefMissionId: 'u3', teamIds: ['u3', 'u4', 'u5'], createdAt: day(-400) },
    { ...base, id: 'co2', name: 'ENTREPRISE XYZ', tradeName: '', legalForm: 'SA', sector: 'BTP', activity: 'Travaux de bâtiment.',
      creationDate: '2019-06-01', address: 'Abidjan, Plateau', phone: '+225 07 00 00 02', email: 'compta@xyz.demo', rccm: '', idu: '', taxId: '', taxOffice: '', manager: 'Mme Kouassi',
      status: 'actif', chefMissionId: 'u3', teamIds: ['u3', 'u4'], createdAt: day(-300) },
    { ...base, id: 'co3', name: 'NOUVELLE VISION SARL', tradeName: '', legalForm: 'SARL', sector: 'Services', activity: 'Conseil en organisation.',
      creationDate: '', address: 'Abidjan, Cocody', phone: '', email: '', rccm: '', idu: '', taxId: '', taxOffice: '', manager: 'M. Soro',
      status: 'en_creation', chefMissionId: 'u2', teamIds: ['u2', 'u5'], createdAt: day(-5) },
  ];
  const events = companies.map((c) => ({ id: db.nextId('ev'), companyId: c.id, type: 'dossier_ouvert', label: 'Ouverture du dossier numérique', userId: c.createdBy, at: new Date(Date.now() - (c.id === 'co3' ? 5 : 100) * 86400000).toISOString(), details: {} }));
  return { companies, company_documents: [], company_events: events };
}

function state() {
  const s = db.load();
  let dirty = false;
  if (!s.companies) {
    Object.assign(s, seedCompanies());
    dirty = true;
  }
  for (const name of ['company_folders', 'company_accounts', 'company_journals', 'company_exercises', 'company_entries']) {
    if (!s[name]) { s[name] = []; dirty = true; }
  }
  if (!s.counters) { s.counters = {}; dirty = true; }
  if (dirty) db.persist();
  return s;
}

const store = {
  kind: 'local',

  async listCompanies({ userId, all }) {
    const list = state().companies.filter((c) => all || c.teamIds.includes(userId));
    return clone(list);
  },
  async getCompany(id) {
    const c = state().companies.find((x) => x.id === id);
    return c ? clone(c) : null;
  },
  async createCompany(data) {
    const c = { id: db.nextId('co'), ...data };
    state().companies.push(c);
    db.persist();
    return clone(c);
  },
  async updateCompany(id, patch) {
    const c = state().companies.find((x) => x.id === id);
    Object.assign(c, patch);
    db.persist();
    return clone(c);
  },

  async listDocuments(companyId) {
    return clone(state().company_documents.filter((d) => d.companyId === companyId));
  },
  async getDocument(id) {
    const d = state().company_documents.find((x) => x.id === id);
    return d ? clone(d) : null;
  },
  async addDocument(meta, buffer) {
    const d = { id: db.nextId('doc'), ...meta };
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, d.id), buffer);
    state().company_documents.push(d);
    db.persist();
    return clone(d);
  },
  async updateDocument(id, patch) {
    const d = state().company_documents.find((x) => x.id === id);
    Object.assign(d, patch);
    db.persist();
    return clone(d);
  },
  async deleteDocument(id) {
    const s = state();
    s.company_documents = s.company_documents.filter((x) => x.id !== id);
    fs.rmSync(path.join(UPLOAD_DIR, id), { force: true });
    db.persist();
  },
  async readDocumentFile(doc) {
    return fs.readFileSync(path.join(UPLOAD_DIR, doc.id));
  },

  async listEvents(companyId) {
    return clone(state().company_events.filter((e) => e.companyId === companyId)).sort((a, b) => b.at.localeCompare(a.at));
  },
  async addEvent(event) {
    const e = { id: db.nextId('ev'), at: new Date().toISOString(), ...event };
    state().company_events.push(e);
    db.persist();
    return e;
  },

  // ---- Accès générique (dossiers, comptabilité) ----
  async find(name, where = {}) {
    const rows = state()[name].filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
    return clone(rows);
  },
  async get(name, id) {
    const r = state()[name].find((x) => x.id === id);
    return r ? clone(r) : null;
  },
  async insert(name, data) {
    const r = { id: db.nextId(name.slice(0, 3)), ...data };
    state()[name].push(r);
    db.persist();
    return clone(r);
  },
  async patch(name, id, patch) {
    const r = state()[name].find((x) => x.id === id);
    Object.assign(r, patch);
    db.persist();
    return clone(r);
  },
  async remove(name, id) {
    const s = state();
    s[name] = s[name].filter((x) => x.id !== id);
    db.persist();
  },
  // Compteur séquentiel (numérotation des écritures).
  async nextSeq(key) {
    const s = state();
    s.counters[key] = (s.counters[key] || 0) + 1;
    db.persist();
    return s.counters[key];
  },
};

module.exports = store;
