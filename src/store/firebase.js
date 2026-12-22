// Stockage de production : Firebase Firestore (métadonnées) + Firebase Storage (fichiers).
// Accès uniquement depuis le backend avec un compte de service (Admin SDK) : les règles
// Firestore/Storage du dépôt interdisent tout accès direct depuis un navigateur.
//
// Variables d'environnement :
//   FIREBASE_SERVICE_ACCOUNT  JSON du compte de service (brut ou encodé en base64)
//   FIREBASE_STORAGE_BUCKET   ex. mon-projet.firebasestorage.app
let admin = null;
let fdb = null;
let bucket = null;

function init() {
  if (fdb) return;
  admin = require('firebase-admin');
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT manquante.');
  const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert(JSON.parse(json)),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    });
  }
  fdb = admin.firestore();
  fdb.settings({ ignoreUndefinedProperties: true });
  bucket = admin.storage().bucket();
}

const col = (name) => { init(); return fdb.collection(name); };
const fromSnap = (s) => ({ id: s.id, ...s.data() });
const filePath = (doc) => `companies/${doc.companyId}/${doc.id}`;

const store = {
  kind: 'firebase',

  async listCompanies({ userId, all }) {
    const q = all ? col('companies') : col('companies').where('teamIds', 'array-contains', userId);
    return (await q.get()).docs.map(fromSnap);
  },
  async getCompany(id) {
    const s = await col('companies').doc(id).get();
    return s.exists ? fromSnap(s) : null;
  },
  async createCompany(data) {
    const ref = col('companies').doc();
    await ref.set(data);
    return { id: ref.id, ...data };
  },
  async updateCompany(id, patch) {
    const ref = col('companies').doc(id);
    await ref.update(patch);
    return fromSnap(await ref.get());
  },

  async listDocuments(companyId) {
    return (await col('company_documents').where('companyId', '==', companyId).get()).docs.map(fromSnap);
  },
  async getDocument(id) {
    const s = await col('company_documents').doc(id).get();
    return s.exists ? fromSnap(s) : null;
  },
  async addDocument(meta, buffer) {
    const ref = col('company_documents').doc();
    const doc = { id: ref.id, ...meta };
    await bucket.file(filePath(doc)).save(buffer, { contentType: meta.mime, resumable: false });
    await ref.set(meta);
    return doc;
  },
  async updateDocument(id, patch) {
    const ref = col('company_documents').doc(id);
    await ref.update(patch);
    return fromSnap(await ref.get());
  },
  async deleteDocument(id) {
    const ref = col('company_documents').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return;
    await bucket.file(filePath(fromSnap(snap))).delete({ ignoreNotFound: true });
    await ref.delete();
  },
  async readDocumentFile(doc) {
    const [buf] = await bucket.file(filePath(doc)).download();
    return buf;
  },

  async listEvents(companyId) {
    const docs = (await col('company_events').where('companyId', '==', companyId).get()).docs.map(fromSnap);
    return docs.sort((a, b) => b.at.localeCompare(a.at));
  },
  async addEvent(event) {
    const e = { at: new Date().toISOString(), ...event };
    const ref = await col('company_events').add(e);
    return { id: ref.id, ...e };
  },

  // ---- Accès générique (dossiers, comptabilité) ----
  async find(name, where = {}) {
    let q = col(name);
    for (const [k, v] of Object.entries(where)) q = q.where(k, '==', v);
    return (await q.get()).docs.map(fromSnap);
  },
  async get(name, id) {
    const s = await col(name).doc(id).get();
    return s.exists ? fromSnap(s) : null;
  },
  async insert(name, data) {
    const ref = col(name).doc();
    await ref.set(data);
    return { id: ref.id, ...data };
  },
  async patch(name, id, patch) {
    const ref = col(name).doc(id);
    await ref.update(patch);
    return fromSnap(await ref.get());
  },
  async remove(name, id) {
    await col(name).doc(id).delete();
  },
  // Compteur séquentiel atomique (numérotation des écritures).
  async nextSeq(key) {
    const ref = col('counters').doc(key.replace(/[/]/g, '_'));
    return fdb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const next = (snap.exists ? snap.data().value : 0) + 1;
      tx.set(ref, { value: next });
      return next;
    });
  },
};

module.exports = store;
