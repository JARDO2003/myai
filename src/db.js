// Couche de données du prototype : fichier JSON local.
// Chaque fonction exportée correspond à une opération qu'il suffira de réimplémenter
// avec Firebase Firestore (collections : users, clients, dossiers, tasks, deadlines,
// activity_logs, ai_conversations...) pour passer en production.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const os = require('node:os');

// Sur Vercel (et autres hébergements serverless), le dossier du projet est en lecture seule :
// on écrit dans le dossier temporaire. Les données y sont éphémères (jeu de démonstration).
const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'comptabot')
  : path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function hashPassword(password, salt = crypto.randomBytes(8).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}

function isoDay(offsetDays) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function seed() {
  const pwd = hashPassword('demo1234');
  const users = [
    { id: 'u1', name: 'Awa Koné', email: 'admin@comptabot.demo', role: 'administrateur', password: pwd },
    { id: 'u2', name: 'Marcio Jardel', email: 'marcio@comptabot.demo', role: 'chef_cabinet', password: pwd },
    { id: 'u3', name: 'Jonathan Yao', email: 'jonathan@comptabot.demo', role: 'chef_mission', password: pwd },
    { id: 'u4', name: 'Kolo Traoré', email: 'kolo@comptabot.demo', role: 'comptable', password: pwd },
    { id: 'u5', name: 'Fatou Diallo', email: 'fatou@comptabot.demo', role: 'assistant', password: pwd },
  ];

  const clients = [
    { id: 'c1', name: 'SARL ABC', sector: 'Commerce', contact: 'M. Bamba', phone: '+225 07 00 00 01', email: 'contact@abc.demo' },
    { id: 'c2', name: 'ENTREPRISE XYZ', sector: 'BTP', contact: 'Mme Kouassi', phone: '+225 07 00 00 02', email: 'compta@xyz.demo' },
    { id: 'c3', name: 'GROUPE EXPRESS', sector: 'Transport', contact: 'M. Soro', phone: '+225 07 00 00 03', email: 'direction@express.demo' },
    { id: 'c4', name: 'PHARMA PLUS', sector: 'Santé', contact: 'Dr Aka', phone: '+225 07 00 00 04', email: 'admin@pharmaplus.demo' },
    { id: 'c5', name: 'ÉCOLE LES TALENTS', sector: 'Éducation', contact: 'Mme Ouattara', phone: '+225 07 00 00 05', email: 'gestion@talents.demo' },
  ];

  // teamIds : collaborateurs affectés. chefMissionId : responsable de la mission.
  const dossiers = [
    { id: 'd1', clientId: 'c1', title: 'Déclaration fiscale annuelle', mission: 'Fiscalité', chefMissionId: 'u3', teamIds: ['u3', 'u4', 'u5'], status: 'en_cours' },
    { id: 'd2', clientId: 'c2', title: 'Clôture comptable 2026', mission: 'Clôture', chefMissionId: 'u3', teamIds: ['u3', 'u4'], status: 'en_cours' },
    { id: 'd3', clientId: 'c3', title: 'Tenue comptable mensuelle', mission: 'Comptabilité', chefMissionId: 'u3', teamIds: ['u3', 'u4', 'u5'], status: 'en_cours' },
    { id: 'd4', clientId: 'c4', title: 'Paie et déclarations sociales', mission: 'Social', chefMissionId: 'u2', teamIds: ['u2', 'u5'], status: 'en_cours' },
    { id: 'd5', clientId: 'c5', title: 'Rapprochement bancaire T4', mission: 'Comptabilité', chefMissionId: 'u2', teamIds: ['u2', 'u4'], status: 'en_cours' },
  ];

  // waitingOn : 'client' = dépendance externe, ne doit pas être comptée comme un oubli du collaborateur.
  const t = (id, title, description, dossierId, assigneeId, dueOffset, priority, status, extra = {}) => ({
    id, title, description, dossierId, assigneeId,
    createdAt: isoDay(-14), dueDate: isoDay(dueOffset), priority, status,
    waitingOn: null, blockedReason: '', attachments: [], ...extra,
  });

  const tasks = [
    t('t1', 'Finaliser le dossier SARL ABC', 'Contrôler les écritures et préparer la liasse.', 'd1', 'u4', 0, 'haute', 'en_cours'),
    t('t2', 'Préparer la déclaration fiscale', 'Calcul de l’impôt et vérification des justificatifs.', 'd1', 'u3', 1, 'haute', 'a_faire'),
    t('t3', 'Vérifier le rapprochement bancaire', 'Rapprochement du compte principal, mois de novembre.', 'd5', 'u4', 2, 'moyenne', 'a_faire'),
    t('t4', 'Classer les pièces du client', 'Trier et rattacher les factures reçues.', 'd3', 'u5', 3, 'basse', 'a_faire'),
    t('t5', 'Remise de documents GROUPE EXPRESS', 'Relancer le client pour les relevés manquants.', 'd3', 'u4', -2, 'haute', 'en_attente',
      { waitingOn: 'client', blockedReason: 'Relevés bancaires de novembre non transmis par le client.' }),
    t('t6', 'Saisir les factures fournisseurs XYZ', 'Saisie des factures de novembre.', 'd2', 'u4', -3, 'moyenne', 'en_cours'),
    t('t7', 'Valider les écritures de clôture XYZ', 'Revue du chef de mission avant clôture.', 'd2', 'u3', 4, 'haute', 'a_valider'),
    t('t8', 'Déclaration sociale mensuelle PHARMA PLUS', 'Préparer la DSN du mois.', 'd4', 'u5', -1, 'haute', 'a_faire'),
    t('t9', 'Vérifier les états financiers', 'Contrôle final avant envoi.', 'd1', 'u3', -5, 'moyenne', 'terminee'),
    t('t10', 'Envoyer le bilan intermédiaire ABC', 'Transmission au client après validation.', 'd1', 'u3', 6, 'moyenne', 'a_faire'),
    t('t11', 'Contrôler les notes de frais', 'Vérifier les justificatifs des notes de frais.', 'd5', 'u2', 5, 'basse', 'en_cours'),
    t('t12', 'Archiver les dossiers 2025', 'Archivage des pièces de l’exercice précédent.', 'd3', 'u5', 10, 'basse', 'a_faire'),
  ];

  // Échéances réglementaires : saisies depuis une source validée par le cabinet, jamais générées par l'IA.
  const deadlines = [
    { id: 'e1', title: 'Déclaration fiscale – SARL ABC', dossierId: 'd1', date: isoDay(0), category: 'fiscale', source: 'Calendrier fiscal validé par le cabinet' },
    { id: 'e2', title: 'Clôture comptable – ENTREPRISE XYZ', dossierId: 'd2', date: isoDay(1), category: 'comptable', source: 'Planning de mission' },
    { id: 'e3', title: 'Remise de documents – GROUPE EXPRESS', dossierId: 'd3', date: isoDay(2), category: 'administrative', source: 'Lettre de mission' },
    { id: 'e4', title: 'DSN mensuelle – PHARMA PLUS', dossierId: 'd4', date: isoDay(-1), category: 'sociale', source: 'Calendrier social validé par le cabinet' },
    { id: 'e5', title: 'Bilan intermédiaire – SARL ABC', dossierId: 'd1', date: isoDay(6), category: 'comptable', source: 'Planning de mission' },
  ];

  const documents = [
    { id: 'doc1', dossierId: 'd1', name: 'Facture_fournisseur_0412.pdf', type: 'Facture', status: 'classe', addedBy: 'u5', addedAt: isoDay(-3) },
    { id: 'doc2', dossierId: 'd5', name: 'Releve_banque_novembre.pdf', type: 'Relevé bancaire', status: 'a_confirmer', addedBy: 'u5', addedAt: isoDay(-1) },
  ];

  return { users, clients, dossiers, tasks, deadlines, documents, activity_logs: [], ai_conversations: [], notifications: [] };
}

let state = null;

function load() {
  if (state) return state;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      return state;
    }
  } catch (e) {
    console.error('[db] lecture impossible, démarrage en mémoire :', e.message);
  }
  state = seed();
  persist();
  return state;
}

// L'échec d'écriture ne doit jamais faire tomber l'application : l'état reste en mémoire.
function persist() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('[db] écriture impossible, données conservées en mémoire :', e.message);
  }
}

function resetDemo() {
  state = seed();
  persist();
}

function nextId(prefix) {
  return `${prefix}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
}

function log(userId, action, details = {}) {
  const db = load();
  db.activity_logs.push({ id: nextId('l'), userId, action, details, at: new Date().toISOString() });
  if (db.activity_logs.length > 1000) db.activity_logs.splice(0, db.activity_logs.length - 1000);
  persist();
}

module.exports = { load, persist, resetDemo, nextId, log, verifyPassword, isoDay, DATA_DIR };
