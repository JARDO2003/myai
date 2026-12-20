// Authentification (jeton signé HMAC) et droits d'accès par rôle.
// En production : Firebase Authentication + règles de sécurité Firestore équivalentes.
const crypto = require('node:crypto');
const db = require('./db');

const SECRET = () => process.env.SESSION_SECRET || 'dev-secret-a-changer';
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

const ROLES = {
  administrateur: 'Administrateur',
  chef_cabinet: 'Chef de cabinet',
  chef_mission: 'Chef de mission',
  comptable: 'Comptable',
  assistant: 'Assistant',
};

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (payload.exp < Date.now()) return null;
  return payload;
}

function login(email, password) {
  const user = db.load().users.find((u) => u.email === String(email).toLowerCase().trim());
  if (!user || !db.verifyPassword(String(password), user.password)) return null;
  db.log(user.id, 'connexion');
  return { token: sign({ uid: user.id, exp: Date.now() + TOKEN_TTL_MS }), user: publicUser(user) };
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, roleLabel: ROLES[u.role] };
}

function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const payload = verify(header.replace(/^Bearer\s+/i, ''));
  const user = payload && db.load().users.find((u) => u.id === payload.uid);
  if (!user) return res.status(401).json({ error: 'Authentification requise.' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Accès refusé pour votre rôle.' });
}

const SEES_ALL = ['administrateur', 'chef_cabinet'];

function canSeeDossier(user, dossier) {
  if (SEES_ALL.includes(user.role)) return true;
  return dossier.chefMissionId === user.id || dossier.teamIds.includes(user.id);
}

function visibleDossiers(user) {
  return db.load().dossiers.filter((d) => canSeeDossier(user, d));
}

// Un comptable ou un assistant voit ses propres tâches ; un chef de mission voit
// toutes les tâches des dossiers dont il est responsable.
function canSeeTask(user, task) {
  if (SEES_ALL.includes(user.role)) return true;
  const dossier = db.load().dossiers.find((d) => d.id === task.dossierId);
  if (!dossier) return false;
  if (user.role === 'chef_mission') return dossier.chefMissionId === user.id || task.assigneeId === user.id;
  return task.assigneeId === user.id;
}

function visibleTasks(user) {
  return db.load().tasks.filter((t) => canSeeTask(user, t));
}

function canEditTask(user, task) {
  if (SEES_ALL.includes(user.role)) return true;
  if (user.role === 'chef_mission') return canSeeTask(user, task);
  return task.assigneeId === user.id;
}

function canCreateTask(user, dossierId) {
  if (user.role === 'assistant') return false;
  const dossier = db.load().dossiers.find((d) => d.id === dossierId);
  return !!dossier && canSeeDossier(user, dossier);
}

// Les coordonnées du client sont réservées aux profils de supervision et à l'équipe du dossier,
// sauf l'assistant (accès limité aux pièces).
function canSeeClientContact(user) {
  return user.role !== 'assistant';
}

module.exports = {
  ROLES, login, publicUser, requireAuth, requireRole, canSeeDossier, visibleDossiers,
  canSeeTask, visibleTasks, canEditTask, canCreateTask, canSeeClientContact,
};
