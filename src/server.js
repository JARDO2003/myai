const path = require('node:path');
const express = require('express');
const db = require('./db');
const access = require('./access');
const rules = require('./rules');
const gemini = require('./gemini');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
  });
  next();
});
app.use(express.static(path.join(__dirname, '..', 'public')));

const STATUSES = Object.keys(rules.STATUS_LABELS).filter((s) => s !== 'en_retard'); // « en retard » est calculé
const PRIORITIES = ['haute', 'moyenne', 'basse'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

const lookups = () => {
  const d = db.load();
  return {
    userName: (id) => d.users.find((u) => u.id === id)?.name || '—',
    dossier: (id) => d.dossiers.find((x) => x.id === id),
    client: (id) => d.clients.find((c) => c.id === id),
  };
};

function presentTask(t) {
  const { userName, dossier, client } = lookups();
  const d = dossier(t.dossierId);
  return { ...rules.decorate(t), assigneeName: userName(t.assigneeId), dossierTitle: d?.title, clientName: client(d?.clientId)?.name };
}

// ---------- Authentification ----------
const attempts = new Map();
app.post('/api/login', (req, res) => {
  const key = req.ip;
  const recent = (attempts.get(key) || []).filter((t) => Date.now() - t < 600000);
  if (recent.length >= 10) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
  const result = access.login(req.body?.email, req.body?.password);
  if (!result) {
    recent.push(Date.now());
    attempts.set(key, recent);
    return res.status(401).json({ error: 'Identifiants incorrects.' });
  }
  res.json(result);
});

app.get('/api/health', (req, res) => res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) }));

const api = express.Router();
api.use(access.requireAuth);

api.get('/me', (req, res) => res.json(access.publicUser(req.user)));

api.get('/users', (req, res) => {
  const list = db.load().users.map(access.publicUser);
  res.json(req.user.role === 'assistant' ? list.filter((u) => u.id === req.user.id) : list);
});

// ---------- Tableau de bord ----------
api.get('/dashboard', (req, res) => {
  const data = db.load();
  const dossiers = access.visibleDossiers(req.user);
  const ids = new Set(dossiers.map((d) => d.id));
  const tasks = access.visibleTasks(req.user);
  const deadlines = data.deadlines
    .filter((e) => ids.has(e.dossierId))
    .map((e) => ({ ...e, daysLeft: rules.daysUntil(e.date), dossierTitle: dossiers.find((d) => d.id === e.dossierId)?.title }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const team = ['administrateur', 'chef_cabinet', 'chef_mission'].includes(req.user.role)
    ? data.users.filter((u) => u.role !== 'administrateur').map((u) => {
        const mine = tasks.filter((t) => t.assigneeId === u.id && t.status !== 'terminee');
        return { id: u.id, name: u.name, open: mine.length, late: mine.filter((t) => rules.assess(t).kind === 'retard_imputable').length };
      })
    : [];
  res.json({
    stats: rules.stats(tasks, dossiers),
    alerts: rules.alerts(tasks, data.users),
    deadlines: deadlines.filter((e) => e.daysLeft >= -2).slice(0, 8),
    priorities: rules.sortByUrgency(tasks.filter((t) => t.status !== 'terminee')).slice(0, 5).map(presentTask),
    team,
  });
});

// ---------- Tâches ----------
api.get('/tasks', (req, res) => {
  let list = access.visibleTasks(req.user);
  if (req.query.dossierId) list = list.filter((t) => t.dossierId === req.query.dossierId);
  if (req.query.status) list = list.filter((t) => rules.decorate(t).effectiveStatus === req.query.status);
  res.json(rules.sortByUrgency(list).map(presentTask));
});

api.post('/tasks', (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'Le titre est obligatoire.' });
  if (!access.canCreateTask(req.user, b.dossierId)) return res.status(403).json({ error: 'Création non autorisée sur ce dossier.' });
  if (!isDate(b.dueDate)) return res.status(400).json({ error: 'Échéance invalide (AAAA-MM-JJ).' });
  const dossier = db.load().dossiers.find((d) => d.id === b.dossierId);
  const assigneeId = b.assigneeId || req.user.id;
  if (!dossier.teamIds.includes(assigneeId) && dossier.chefMissionId !== assigneeId) {
    return res.status(400).json({ error: 'Le responsable doit faire partie de l’équipe du dossier.' });
  }
  const task = {
    id: db.nextId('t'), title, description: String(b.description || '').slice(0, 1000),
    dossierId: b.dossierId, assigneeId, createdAt: rules.today(), dueDate: b.dueDate,
    priority: PRIORITIES.includes(b.priority) ? b.priority : 'moyenne',
    status: 'a_faire', waitingOn: null, blockedReason: '', attachments: [],
  };
  const data = db.load();
  data.tasks.push(task);
  db.persist();
  db.log(req.user.id, 'tache_creee', { taskId: task.id, viaIA: Boolean(b.fromAI) });
  res.status(201).json(presentTask(task));
});

api.patch('/tasks/:id', (req, res) => {
  const data = db.load();
  const task = data.tasks.find((t) => t.id === req.params.id);
  if (!task || !access.canSeeTask(req.user, task)) return res.status(404).json({ error: 'Tâche introuvable.' });
  if (!access.canEditTask(req.user, task)) return res.status(403).json({ error: 'Modification non autorisée.' });
  const b = req.body || {};
  const before = { status: task.status, dueDate: task.dueDate, assigneeId: task.assigneeId };

  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Statut invalide.' });
    // Validation humaine : seuls les profils de supervision clôturent une tâche ; les autres la soumettent « à valider ».
    if (b.status === 'terminee' && ['comptable', 'assistant'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Passez la tâche « À valider » : un chef de mission ou le chef de cabinet doit la clôturer.' });
    }
    task.status = b.status;
    if (b.status !== 'en_attente') { task.waitingOn = null; task.blockedReason = ''; }
  }
  if (task.status === 'en_attente') {
    if (b.waitingOn !== undefined) task.waitingOn = ['client', 'interne', null].includes(b.waitingOn) ? b.waitingOn : null;
    if (b.blockedReason !== undefined) task.blockedReason = String(b.blockedReason).slice(0, 300);
  }
  if (b.dueDate !== undefined) {
    if (!isDate(b.dueDate)) return res.status(400).json({ error: 'Échéance invalide.' });
    task.dueDate = b.dueDate;
  }
  if (b.priority !== undefined && PRIORITIES.includes(b.priority)) task.priority = b.priority;
  if (b.description !== undefined) task.description = String(b.description).slice(0, 1000);
  if (b.assigneeId !== undefined && b.assigneeId !== task.assigneeId) {
    if (req.user.role === 'comptable' || req.user.role === 'assistant') return res.status(403).json({ error: 'Seul un responsable peut réaffecter une tâche.' });
    const dossier = data.dossiers.find((d) => d.id === task.dossierId);
    if (!dossier.teamIds.includes(b.assigneeId) && dossier.chefMissionId !== b.assigneeId) return res.status(400).json({ error: 'Responsable hors équipe du dossier.' });
    task.assigneeId = b.assigneeId;
  }
  db.persist();
  db.log(req.user.id, 'tache_modifiee', { taskId: task.id, before, after: { status: task.status, dueDate: task.dueDate, assigneeId: task.assigneeId } });
  res.json(presentTask(task));
});

// ---------- Dossiers & clients ----------
api.get('/dossiers', (req, res) => {
  const { client } = lookups();
  const tasks = access.visibleTasks(req.user);
  res.json(access.visibleDossiers(req.user).map((d) => {
    const own = db.load().tasks.filter((t) => t.dossierId === d.id);
    const done = own.filter((t) => t.status === 'terminee').length;
    return {
      ...d, clientName: client(d.clientId)?.name, sector: client(d.clientId)?.sector,
      taskCount: own.length, progress: own.length ? Math.round((done / own.length) * 100) : 0,
      lateCount: own.filter((t) => rules.assess(t).kind === 'retard_imputable').length,
      myOpen: tasks.filter((t) => t.dossierId === d.id && t.status !== 'terminee').length,
    };
  }));
});

api.get('/dossiers/:id', (req, res) => {
  const data = db.load();
  const dossier = data.dossiers.find((d) => d.id === req.params.id);
  if (!dossier || !access.canSeeDossier(req.user, dossier)) return res.status(404).json({ error: 'Dossier introuvable.' });
  const c = data.clients.find((x) => x.id === dossier.clientId);
  const client = access.canSeeClientContact(req.user) ? c : { id: c.id, name: c.name, sector: c.sector };
  const team = dossier.teamIds.map((id) => access.publicUser(data.users.find((u) => u.id === id)));
  const tasks = access.visibleTasks(req.user).filter((t) => t.dossierId === dossier.id);
  db.log(req.user.id, 'dossier_consulte', { dossierId: dossier.id });
  res.json({
    ...dossier, client, team,
    tasks: rules.sortByUrgency(tasks).map(presentTask),
    deadlines: data.deadlines.filter((e) => e.dossierId === dossier.id).sort((a, b) => a.date.localeCompare(b.date)),
    documents: data.documents.filter((x) => x.dossierId === dossier.id),
    history: data.activity_logs.filter((l) => l.details?.dossierId === dossier.id || tasks.some((t) => t.id === l.details?.taskId)).slice(-10).reverse(),
  });
});

// ---------- Calendrier ----------
api.get('/deadlines', (req, res) => {
  const ids = new Set(access.visibleDossiers(req.user).map((d) => d.id));
  const { dossier } = lookups();
  res.json(db.load().deadlines.filter((e) => ids.has(e.dossierId))
    .map((e) => ({ ...e, daysLeft: rules.daysUntil(e.date), dossierTitle: dossier(e.dossierId)?.title }))
    .sort((a, b) => a.date.localeCompare(b.date)));
});

// ---------- Rapports ----------
api.get('/report', (req, res) => {
  const period = { day: 1, week: 7, month: 30 }[req.query.period] || 7;
  const r = rules.report(access.visibleTasks(req.user), db.load().users, period);
  const slim = (arr) => arr.map(presentTask);
  res.json({ ...r, completed: slim(r.completed), pending: slim(r.pending), late: slim(r.late), blocked: slim(r.blocked), toValidate: slim(r.toValidate) });
});

api.get('/logs', access.requireRole('administrateur', 'chef_cabinet'), (req, res) => {
  const { userName } = lookups();
  res.json(db.load().activity_logs.slice(-50).reverse().map((l) => ({ ...l, userName: userName(l.userId) })));
});

// ---------- Assistant Gemini ----------
api.post('/assistant', async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Message vide.' });
  try {
    res.json(await gemini.chat(req.user, message, Array.isArray(req.body.history) ? req.body.history : []));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

api.post('/assistant/suggest-tasks', async (req, res) => {
  const dossier = db.load().dossiers.find((d) => d.id === req.body?.dossierId);
  if (!dossier || !access.canSeeDossier(req.user, dossier)) return res.status(404).json({ error: 'Dossier introuvable.' });
  if (!access.canCreateTask(req.user, dossier.id)) return res.status(403).json({ error: 'Création de tâches non autorisée.' });
  try {
    res.json(await gemini.suggestTasks(req.user, dossier.id));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

api.use('/companies', require('./companies'));

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue.' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Erreur interne.' });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`ComptaBot AI : http://localhost:${port}  (Gemini ${process.env.GEMINI_API_KEY ? 'configuré' : 'non configuré'})`));
}

module.exports = app;
