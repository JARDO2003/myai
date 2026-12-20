// Règles fiables de suivi (sans IA) : retards, alertes, indicateurs, rapports.
// L'IA ne fait qu'expliquer et proposer à partir de ces résultats.
const db = require('./db');

const STATUS_LABELS = {
  a_faire: 'À faire', en_cours: 'En cours', en_attente: 'En attente',
  a_valider: 'À valider', terminee: 'Terminée', en_retard: 'En retard',
};
const PRIORITY_LABELS = { haute: 'Haute', moyenne: 'Moyenne', basse: 'Basse' };
const PRIORITY_ORDER = { haute: 0, moyenne: 1, basse: 2 };

function today() {
  return db.isoDay(0);
}

function daysUntil(dateStr) {
  const a = new Date(`${today()}T12:00:00`);
  const b = new Date(`${dateStr}T12:00:00`);
  return Math.round((b - a) / 86400000);
}

// Distingue les retards imputables au collaborateur des dépendances externes.
// kind : 'ok' | 'a_surveiller' | 'retard_imputable' | 'dependance_externe'
function assess(task) {
  if (task.status === 'terminee') return { kind: 'ok', daysLeft: daysUntil(task.dueDate) };
  const daysLeft = daysUntil(task.dueDate);
  if (daysLeft < 0) {
    if (task.status === 'en_attente' && task.waitingOn) {
      return { kind: 'dependance_externe', daysLeft, overdue: true };
    }
    return { kind: 'retard_imputable', daysLeft, overdue: true };
  }
  if (daysLeft <= 2) return { kind: 'a_surveiller', daysLeft, overdue: false };
  return { kind: 'ok', daysLeft, overdue: false };
}

function decorate(task) {
  const a = assess(task);
  const effectiveStatus = a.kind === 'retard_imputable' ? 'en_retard' : task.status;
  return { ...task, effectiveStatus, statusLabel: STATUS_LABELS[effectiveStatus], priorityLabel: PRIORITY_LABELS[task.priority], assessment: a };
}

function sortByUrgency(tasks) {
  return [...tasks].sort((x, y) =>
    PRIORITY_ORDER[x.priority] - PRIORITY_ORDER[y.priority] || x.dueDate.localeCompare(y.dueDate));
}

function stats(tasks, dossiers) {
  const d = tasks.map(decorate);
  const total = d.length;
  const done = d.filter((t) => t.status === 'terminee').length;
  const late = d.filter((t) => t.assessment.kind === 'retard_imputable').length;
  const blockedExternal = d.filter((t) => t.assessment.kind === 'dependance_externe').length;
  return {
    total, done, late, blockedExternal,
    activeDossiers: dossiers.filter((x) => x.status === 'en_cours').length,
    progress: total ? Math.round((done / total) * 100) : 0,
    onTimeRate: total ? Math.round(((total - late) / total) * 100) : 100,
  };
}

// Alertes : chaque tâche non terminée proche de l'échéance, en retard, ou bloquée.
function alerts(tasks, users) {
  const name = (id) => users.find((u) => u.id === id)?.name || '—';
  const out = [];
  for (const t of tasks.map(decorate)) {
    const { kind, daysLeft } = t.assessment;
    if (kind === 'retard_imputable') {
      out.push({ level: 'danger', taskId: t.id, text: `« ${t.title} » est en retard de ${Math.abs(daysLeft)} j (${name(t.assigneeId)}).` });
    } else if (kind === 'dependance_externe') {
      out.push({ level: 'info', taskId: t.id, text: `« ${t.title} » attend le client : ${t.blockedReason || 'dépendance externe'} (non imputable au collaborateur).` });
    } else if (kind === 'a_surveiller') {
      out.push({ level: 'warning', taskId: t.id, text: `« ${t.title} » arrive à échéance ${daysLeft === 0 ? "aujourd'hui" : `dans ${daysLeft} j`}.` });
    }
  }
  return out;
}

function report(tasks, users, periodDays) {
  const since = db.isoDay(-periodDays);
  const d = tasks.map(decorate);
  return {
    periodDays,
    since,
    completed: d.filter((t) => t.status === 'terminee' && t.dueDate >= since),
    pending: d.filter((t) => t.status !== 'terminee' && t.assessment.kind === 'ok'),
    late: d.filter((t) => t.assessment.kind === 'retard_imputable'),
    blocked: d.filter((t) => t.assessment.kind === 'dependance_externe'),
    toValidate: d.filter((t) => t.status === 'a_valider'),
  };
}

module.exports = { STATUS_LABELS, PRIORITY_LABELS, today, daysUntil, assess, decorate, sortByUrgency, stats, alerts, report };
