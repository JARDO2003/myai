(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { a_faire: 'À faire', en_cours: 'En cours', en_attente: 'En attente', a_valider: 'À valider', terminee: 'Terminée', en_retard: 'En retard' };
  const PRIORITY = { haute: 'Haute', moyenne: 'Moyenne', basse: 'Basse' };
  const TITLES = { dashboard: 'Tableau de bord', tasks: 'Tâches', dossiers: 'Dossiers clients', calendar: 'Calendrier et échéances', reports: 'Rapports et supervision', logs: 'Journal d’activité' };

  let token = sessionStorage.getItem('cb_token');
  let me = null;
  let view = 'dashboard';
  const history = [];

  // ---------- Utilitaires ----------
  async function api(path, opts = {}) {
    const res = await fetch(`/api${path}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) { logout(); throw new Error('Session expirée.'); }
    if (!res.ok) throw new Error(data.error || 'Erreur inattendue.');
    return data;
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3500);
  }
  const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const rel = (n) => (n === 0 ? 'Aujourd’hui' : n === 1 ? 'Demain' : n === -1 ? 'Hier' : n > 0 ? `Dans ${n} j` : `Il y a ${-n} j`);
  const statusPill = (t) => `<span class="pill ${esc(t.effectiveStatus)}">${esc(STATUS[t.effectiveStatus])}</span>`;
  const prioPill = (p) => `<span class="pill ${esc(p)}">${esc(PRIORITY[p])}</span>`;
  const canSupervise = () => ['administrateur', 'chef_cabinet', 'chef_mission'].includes(me.role);

  function modal(html, onSubmit) {
    const dlg = $('#modal'); const form = $('#modal-form');
    form.innerHTML = html;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (e.submitter?.value === 'cancel') return dlg.close();
      try { await onSubmit(Object.fromEntries(new FormData(form))); dlg.close(); } catch (err) { toast(err.message); }
    };
    dlg.showModal();
  }

  // ---------- Connexion ----------
  const DEMO = [
    ['marcio@comptabot.demo', 'Marcio Jardel', 'Chef de cabinet'],
    ['jonathan@comptabot.demo', 'Jonathan Yao', 'Chef de mission'],
    ['kolo@comptabot.demo', 'Kolo Traoré', 'Comptable'],
    ['fatou@comptabot.demo', 'Fatou Diallo', 'Assistant'],
    ['admin@comptabot.demo', 'Awa Koné', 'Administrateur'],
  ];
  $('#demo-accounts').innerHTML = DEMO.map(([e, n, r]) => `<button type="button" data-email="${esc(e)}">${esc(n)} — ${esc(r)}</button>`).join('');
  $('#demo-accounts').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $('#email').value = b.dataset.email; $('#password').value = 'demo1234';
    $('#login-form').requestSubmit();
  });
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const r = await api('/login', { method: 'POST', body: { email: $('#email').value, password: $('#password').value } });
      token = r.token; sessionStorage.setItem('cb_token', token);
      await start();
    } catch (err) { $('#login-error').textContent = err.message; }
  });
  function logout() {
    sessionStorage.removeItem('cb_token'); token = null; me = null;
    $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  }
  $('#logout').addEventListener('click', logout);

  async function start() {
    try { me = await api('/me'); } catch { return logout(); }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
    $('#me-name').textContent = me.name; $('#me-role').textContent = me.roleLabel;
    $('#me-avatar').textContent = me.name.split(' ').map((p) => p[0]).join('').slice(0, 2);
    $('#nav-logs').classList.toggle('hidden', !['administrateur', 'chef_cabinet'].includes(me.role));
    $('#new-task').classList.toggle('hidden', me.role === 'assistant');
    $('#chips').innerHTML = ['Quelles sont mes tâches prioritaires aujourd’hui ?', 'Quelles tâches risquent de dépasser leur échéance ?', 'Quels dossiers attendent encore des pièces ?', 'Prépare un bilan de ma semaine.']
      .map((q) => `<button type="button">${esc(q)}</button>`).join('');
    $('#chat-log').innerHTML = '';
    addMsg('bot', `Bonjour ${me.name.split(' ')[0]} ! Comment puis-je vous aider aujourd’hui ?`);
    go('dashboard');
  }

  // ---------- Navigation ----------
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.view); });
  async function go(v, arg) {
    view = v;
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('#view-title').textContent = TITLES[v];
    $('#view').innerHTML = '<p class="muted">Chargement…</p>';
    try { await RENDER[v](arg); } catch (err) { $('#view').innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  // ---------- Vues ----------
  const taskRow = (t) => `<li class="row"><div class="grow"><span class="title">${esc(t.title)}</span><small>${esc(t.clientName)} · ${esc(t.assigneeName)} · ${esc(rel(t.assessment.daysLeft))}</small></div>${prioPill(t.priority)} ${statusPill(t)}</li>`;

  const RENDER = {
    async dashboard() {
      const d = await api('/dashboard');
      const s = d.stats;
      $('#view').innerHTML = `
        <div class="grid kpis">
          <div class="card kpi blue"><div><div class="num">${s.total}</div><div class="lbl">Tâches totales</div></div></div>
          <div class="card kpi green"><div><div class="num">${s.done}</div><div class="lbl">Terminées</div></div></div>
          <div class="card kpi amber"><div><div class="num">${s.late}</div><div class="lbl">En retard</div></div></div>
          <div class="card kpi blue"><div><div class="num">${s.activeDossiers}</div><div class="lbl">Dossiers actifs</div></div></div>
        </div>
        <div class="grid cols">
          <div class="card"><h2>Progression globale</h2><div class="big-num">${s.progress}%</div>
            <div class="progress"><span style="width:${s.progress}%"></span></div>
            <p class="muted">Taux de respect des échéances : <strong>${s.onTimeRate}%</strong>${s.blockedExternal ? ` · ${s.blockedExternal} tâche(s) en attente du client` : ''}</p></div>
          <div class="card"><h2>Alertes à traiter</h2><div class="list">${d.alerts.length ? d.alerts.map((a) => `<div class="alert ${esc(a.level)}">${esc(a.text)}</div>`).join('') : '<p class="muted">Aucune alerte. Bon travail !</p>'}</div></div>
          <div class="card"><h2>Échéances proches</h2><ul class="list">${d.deadlines.map((e) => `<li class="row"><div class="grow"><span class="title">${esc(e.title)}</span><small>${esc(fmtDate(e.date))}</small></div><span class="pill ${e.daysLeft < 0 ? 'en_retard' : e.daysLeft <= 1 ? 'haute' : 'a_faire'}">${esc(rel(e.daysLeft))}</span></li>`).join('') || '<li class="muted">Aucune échéance.</li>'}</ul></div>
          <div class="card"><h2>Mes priorités</h2><ul class="list">${d.priorities.map(taskRow).join('') || '<li class="muted">Rien d’urgent.</li>'}</ul></div>
          ${d.team.length ? `<div class="card"><h2>Charge de travail de l’équipe</h2>${d.team.map((m) => `<div class="bar"><span>${esc(m.name.split(' ')[0])}</span><div class="progress"><span style="width:${Math.min(100, m.open * 20)}%;background:${m.late ? 'var(--red)' : 'var(--violet)'}"></span></div><span>${m.open}</span></div>`).join('')}<p class="muted tiny">Tâches ouvertes par collaborateur (rouge : au moins un retard).</p></div>` : ''}
        </div>`;
    },

    async tasks() {
      const [tasks, dossiers] = await Promise.all([api('/tasks'), api('/dossiers')]);
      const render = () => {
        const st = $('#f-status').value, dos = $('#f-dossier').value;
        const rows = tasks.filter((t) => (!st || t.effectiveStatus === st) && (!dos || t.dossierId === dos));
        $('#task-rows').innerHTML = rows.map((t) => `
          <tr><td><strong>${esc(t.title)}</strong><br><small class="muted">${esc(t.clientName)} — ${esc(t.dossierTitle)}</small>${t.blockedReason ? `<br><small class="muted">⏳ ${esc(t.blockedReason)}</small>` : ''}</td>
          <td>${esc(t.assigneeName)}</td><td>${esc(fmtDate(t.dueDate))}<br><small class="muted">${esc(rel(t.assessment.daysLeft))}</small></td>
          <td>${prioPill(t.priority)}</td>
          <td>${statusPill(t)}<br><select data-id="${esc(t.id)}" aria-label="Changer le statut">${Object.entries(STATUS).filter(([k]) => k !== 'en_retard' && (k !== 'terminee' || canSupervise())).map(([k, l]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Aucune tâche.</td></tr>';
      };
      $('#view').innerHTML = `
        <div class="filters">
          <select id="f-status"><option value="">Tous les statuts</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
          <select id="f-dossier"><option value="">Tous les dossiers</option>${dossiers.map((d) => `<option value="${esc(d.id)}">${esc(d.clientName)} — ${esc(d.title)}</option>`).join('')}</select>
        </div>
        <div class="card table-wrap"><table><thead><tr><th>Tâche</th><th>Responsable</th><th>Échéance</th><th>Priorité</th><th>Statut</th></tr></thead><tbody id="task-rows"></tbody></table></div>`;
      render();
      $('#f-status').onchange = render; $('#f-dossier').onchange = render;
      $('#task-rows').onchange = (e) => {
        const sel = e.target.closest('select'); if (!sel) return;
        changeStatus(sel.dataset.id, sel.value);
      };
    },

    async dossiers() {
      const list = await api('/dossiers');
      $('#view').innerHTML = `<div class="grid cols">${list.map((d) => `
        <div class="card row clickable" data-id="${esc(d.id)}" style="display:block">
          <h2>${esc(d.clientName)}</h2><p class="muted" style="margin:0 0 10px">${esc(d.title)} · ${esc(d.mission)}</p>
          <div class="progress"><span style="width:${d.progress}%"></span></div>
          <p class="muted tiny">${d.progress}% terminé · ${d.taskCount} tâche(s)${d.lateCount ? ` · <span style="color:var(--red)">${d.lateCount} en retard</span>` : ''}</p></div>`).join('')}</div>`;
      $('#view').onclick = (e) => { const c = e.target.closest('[data-id].clickable'); if (c) go('dossier', c.dataset.id); };
    },

    async dossier(id) {
      const d = await api(`/dossiers/${encodeURIComponent(id)}`);
      $('#view-title').textContent = `${d.client.name} — ${d.title}`;
      $('#view').innerHTML = `
        <p><button class="link" id="back">← Retour aux dossiers</button></p>
        <div class="grid cols">
          <div class="card"><h2>Informations</h2>
            <p>Secteur : <strong>${esc(d.client.sector)}</strong><br>Mission : <strong>${esc(d.mission)}</strong></p>
            ${d.client.contact ? `<p class="muted">Contact : ${esc(d.client.contact)} · ${esc(d.client.phone)} · ${esc(d.client.email)}</p>` : '<p class="muted tiny">Coordonnées masquées pour votre profil.</p>'}
            <p>Équipe : ${d.team.map((u) => `<span class="pill a_faire">${esc(u.name)}</span>`).join(' ')}</p></div>
          <div class="card"><h2>Échéances</h2><ul class="list">${d.deadlines.map((e) => `<li class="row"><div class="grow"><span class="title">${esc(e.title)}</span><small>Source : ${esc(e.source)}</small></div><span>${esc(fmtDate(e.date))}</span></li>`).join('') || '<li class="muted">Aucune.</li>'}</ul></div>
          <div class="card"><h2>Documents</h2><ul class="list">${d.documents.map((x) => `<li class="row"><div class="grow"><span class="title">${esc(x.name)}</span><small>${esc(x.type)}</small></div><span class="pill ${x.status === 'classe' ? 'terminee' : 'en_attente'}">${x.status === 'classe' ? 'Classé' : 'À confirmer'}</span></li>`).join('') || '<li class="muted">Aucun document.</li>'}</ul></div>
        </div>
        <div class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0">Tâches du dossier</h2>
          ${me.role !== 'assistant' ? '<button class="btn small primary" id="suggest">✨ Proposer des tâches (IA)</button>' : ''}</div>
          <ul class="list">${d.tasks.map(taskRow).join('') || '<li class="muted">Aucune tâche visible.</li>'}</ul>
          <div id="proposals" class="list" style="margin-top:12px"></div></div>
        <div class="card" style="margin-top:16px"><h2>Historique récent</h2><ul class="list">${d.history.map((l) => `<li class="muted tiny">${esc(new Date(l.at).toLocaleString('fr-FR'))} — ${esc(l.action.replace('_', ' '))}</li>`).join('') || '<li class="muted">Aucun événement.</li>'}</ul></div>`;
      $('#back').onclick = () => go('dossiers');
      const btn = $('#suggest');
      if (btn) btn.onclick = async () => {
        btn.disabled = true; btn.textContent = 'Analyse en cours…';
        try {
          const r = await api('/assistant/suggest-tasks', { method: 'POST', body: { dossierId: id } });
          if (r.error) toast(r.error);
          $('#proposals').innerHTML = r.proposals.length
            ? '<p class="muted tiny">Propositions de l’IA : rien n’est créé sans votre validation.</p>' + r.proposals.map((p, i) => `
              <div class="row proposal"><div class="grow"><span class="title">${esc(p.title)}</span><small>${esc(p.description)} · ${esc(PRIORITY[p.priority])} · sous ${p.dueInDays} j</small></div>
              <button class="btn small primary" data-i="${i}">Valider</button></div>`).join('')
            : '<p class="muted">Aucune proposition disponible.</p>';
          $('#proposals').onclick = async (e) => {
            const b = e.target.closest('button[data-i]'); if (!b) return;
            const p = r.proposals[b.dataset.i];
            const due = new Date(); due.setDate(due.getDate() + p.dueInDays);
            try {
              await api('/tasks', { method: 'POST', body: { dossierId: id, title: p.title, description: p.description, priority: p.priority, dueDate: due.toISOString().slice(0, 10), fromAI: true } });
              b.closest('.row').remove(); toast('Tâche créée.');
            } catch (err) { toast(err.message); }
          };
        } catch (err) { toast(err.message); }
        btn.disabled = false; btn.textContent = '✨ Proposer des tâches (IA)';
      };
    },

    async calendar() {
      const list = await api('/deadlines');
      const groups = {};
      list.forEach((e) => { (groups[e.date] ||= []).push(e); });
      $('#view').innerHTML = `<div class="card">${Object.entries(groups).map(([date, items]) => `
        <h2 style="margin-top:12px">${esc(fmtDate(date))} <span class="pill ${items[0].daysLeft < 0 ? 'en_retard' : 'a_faire'}">${esc(rel(items[0].daysLeft))}</span></h2>
        <ul class="list">${items.map((e) => `<li class="row"><div class="grow"><span class="title">${esc(e.title)}</span><small>${esc(e.dossierTitle)} · ${esc(e.category)} · source : ${esc(e.source)}</small></div></li>`).join('')}</ul>`).join('') || '<p class="muted">Aucune échéance.</p>'}
        <p class="muted tiny" style="margin-top:14px">Les échéances proviennent de sources validées par le cabinet. L’IA ne les invente pas.</p></div>`;
    },

    async reports() {
      const period = $('#period')?.value || 'week';
      const r = await api(`/report?period=${period}`);
      const sec = (title, arr, cls) => `<div class="card"><h2>${esc(title)} <span class="pill ${cls}">${arr.length}</span></h2><ul class="list">${arr.map(taskRow).join('') || '<li class="muted">Rien à signaler.</li>'}</ul></div>`;
      $('#view').innerHTML = `
        <div class="filters"><select id="period"><option value="day">Quotidien</option><option value="week">Hebdomadaire</option><option value="month">Mensuel</option></select></div>
        <div class="grid cols">${sec('Travaux réalisés', r.completed, 'terminee')}${sec('Tâches en retard', r.late, 'en_retard')}${sec('Bloquées (attente client)', r.blocked, 'en_attente')}${sec('À valider', r.toValidate, 'a_valider')}${sec('En cours, dans les délais', r.pending, 'en_cours')}</div>`;
      $('#period').value = period;
      $('#period').onchange = () => RENDER.reports();
    },

    async logs() {
      const l = await api('/logs');
      $('#view').innerHTML = `<div class="card table-wrap"><table><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th></tr></thead><tbody>${l.map((x) => `<tr><td>${esc(new Date(x.at).toLocaleString('fr-FR'))}</td><td>${esc(x.userName)}</td><td>${esc(x.action.replaceAll('_', ' '))}</td></tr>`).join('')}</tbody></table></div>`;
    },
  };

  // ---------- Actions ----------
  async function changeStatus(id, status) {
    const send = async (extra = {}) => {
      await api(`/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status, ...extra } });
      toast('Tâche mise à jour.'); go(view);
    };
    try {
      if (status === 'en_attente') {
        return modal(`<h2>Mettre en attente</h2>
          <label>En attente de<select name="waitingOn"><option value="client">Un document ou une réponse du client</option><option value="interne">Un collaborateur interne</option></select></label>
          <label>Motif<input name="blockedReason" required maxlength="300" placeholder="Ex. relevés bancaires non reçus"></label>
          <div class="modal-actions"><button class="btn" value="cancel">Annuler</button><button class="btn primary">Enregistrer</button></div>`,
        (f) => send({ waitingOn: f.waitingOn, blockedReason: f.blockedReason }));
      }
      await send();
    } catch (err) { toast(err.message); go(view); }
  }

  $('#new-task').addEventListener('click', async () => {
    const dossiers = await api('/dossiers');
    const users = await api('/users');
    const day = new Date(); day.setDate(day.getDate() + 7);
    modal(`<h2>Nouvelle tâche</h2>
      <label>Titre<input name="title" required maxlength="120"></label>
      <label>Description<textarea name="description" rows="2" maxlength="1000"></textarea></label>
      <label>Dossier<select name="dossierId">${dossiers.map((d) => `<option value="${esc(d.id)}">${esc(d.clientName)} — ${esc(d.title)}</option>`).join('')}</select></label>
      <label>Responsable<select name="assigneeId">${users.map((u) => `<option value="${esc(u.id)}" ${u.id === me.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label>Échéance<input type="date" name="dueDate" required value="${day.toISOString().slice(0, 10)}"></label>
      <label>Priorité<select name="priority"><option value="haute">Haute</option><option value="moyenne" selected>Moyenne</option><option value="basse">Basse</option></select></label>
      <div class="modal-actions"><button class="btn" value="cancel">Annuler</button><button class="btn primary">Créer</button></div>`,
    async (f) => { await api('/tasks', { method: 'POST', body: f }); toast('Tâche créée.'); go(view === 'dossier' ? 'tasks' : view); });
  });

  // ---------- Assistant ----------
  function addMsg(who, text, note) {
    const el = document.createElement('div');
    el.className = `msg ${who}`;
    el.textContent = text;
    if (note) { const s = document.createElement('small'); s.textContent = note; el.append(s); }
    $('#chat-log').append(el); $('#chat-log').scrollTop = 1e9;
    return el;
  }
  async function ask(text) {
    if (!text.trim()) return;
    addMsg('user', text);
    const wait = addMsg('bot', '…');
    try {
      const r = await api('/assistant', { method: 'POST', body: { message: text, history: history.slice(-6) } });
      history.push({ role: 'user', text }, { role: 'assistant', text: r.answer });
      wait.remove();
      addMsg('bot', r.answer, r.source === 'gemini' ? 'Généré par Gemini · à vérifier par un professionnel' : 'Gemini indisponible : réponse issue des règles de suivi du cabinet');
    } catch (err) { wait.remove(); addMsg('bot', err.message); }
  }
  $('#chat-form').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#chat-input').value; $('#chat-input').value = ''; ask(v); });
  $('#chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
  $('#toggle-chat').addEventListener('click', () => $('#chat').classList.toggle('hidden'));
  $('#close-chat').addEventListener('click', () => $('#chat').classList.add('hidden'));

  // ---------- Démarrage ----------
  if (token) start(); else $('#login').classList.remove('hidden');
})();
