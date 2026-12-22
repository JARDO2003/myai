(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { a_faire: 'À faire', en_cours: 'En cours', en_attente: 'En attente', a_valider: 'À valider', terminee: 'Terminée', en_retard: 'En retard' };
  const PRIORITY = { haute: 'Haute', moyenne: 'Moyenne', basse: 'Basse' };
  const TITLES = { companies: 'Entreprises clientes', company: 'Entreprise', companyForm: 'Entreprise', dashboard: 'Tableau de bord', tasks: 'Tâches', dossiers: 'Dossiers clients', calendar: 'Calendrier et échéances', reports: 'Rapports et supervision', logs: 'Journal d’activité' };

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
    meta = null;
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
    const navView = { company: 'companies', companyForm: 'companies', dossier: 'dossiers' }[v] || v;
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === navView));
    $('#view-title').textContent = TITLES[v];
    $('#view').onclick = null; $('#view').onchange = null; // chaque vue installe ses propres gestionnaires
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

  // ---------- Entreprises clientes ----------
  let meta = null;
  const getMeta = async () => (meta ||= await api('/companies/meta'));
  let coState = { tab: 'dossier', rub: null, folder: null };
  const STATUS_CLS = { en_creation: 'a_valider', actif: 'terminee', en_attente: 'en_attente', archive: 'a_faire' };
  const fmtSize = (n) => (n < 1024 ? `${n} o` : n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1)} Mo`);
  const fmtDT = (iso) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const enc = encodeURIComponent;

  async function apiForm(path, formData) {
    const res = await fetch(`/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: formData });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Envoi impossible.');
    return data;
  }
  async function downloadDoc(companyId, doc) {
    const res = await fetch(`/api/companies/${enc(companyId)}/documents/${enc(doc.id)}/download`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Téléchargement impossible.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = doc.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function fieldHtml(f, v, m) {
    const val = v ?? '';
    const name = `name="${esc(f.key)}" id="f-${esc(f.key)}"`;
    const req = f.required ? 'required' : '';
    let input;
    if (f.type === 'textarea') input = `<textarea ${name} rows="2" maxlength="${f.max || 500}">${esc(val)}</textarea>`;
    else if (f.type === 'country') input = `<select ${name} ${req}>${Object.entries(m.countries).map(([k, c]) => `<option value="${esc(k)}" ${val === k ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
    else if (f.type === 'legalForm') input = `<select ${name} ${req}><option value="">Choisir…</option>${m.countries[$('#f-country')?.value || 'CI'].legalForms.map((x) => `<option ${val === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
    else input = `<input ${name} ${req} type="${f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : 'text'}" maxlength="${f.max || 100}" value="${esc(val)}">`;
    return `<label class="${f.type === 'textarea' ? 'wide' : ''}">${esc(f.label)}${f.required ? ' *' : ''}${input}</label>`;
  }

  Object.assign(RENDER, {
    async companies() {
      const m = await getMeta();
      $('#view').innerHTML = `
        <div class="filters">
          <input id="co-q" type="search" placeholder="Rechercher une entreprise…" style="min-width:240px">
          <select id="co-status"><option value="">Tous les statuts</option>${Object.entries(m.statuses).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select>
          ${m.permissions.create ? '<button class="btn primary" id="co-add">+ Ajouter une entreprise</button>' : ''}
        </div>
        <div class="card table-wrap"><table><thead><tr><th>Entreprise</th><th>Forme</th><th>Secteur</th><th>Statut</th><th>Équipe</th><th>Dossier</th></tr></thead><tbody id="co-rows"></tbody></table></div>`;
      const draw = async () => {
        const list = await api(`/companies?${new URLSearchParams({ q: $('#co-q').value, status: $('#co-status').value })}`);
        $('#co-rows').innerHTML = list.map((c) => `
          <tr class="clickable" data-co="${esc(c.id)}"><td><strong>${esc(c.name)}</strong>${c.tradeName ? `<br><small class="muted">${esc(c.tradeName)}</small>` : ''}</td>
          <td>${esc(c.legalForm)}</td><td>${esc(c.sector || '—')}</td><td><span class="pill ${STATUS_CLS[c.status]}">${esc(c.statusLabel)}</span></td>
          <td>${esc(c.teamNames.map((t) => t.name.split(' ')[0]).join(', '))}</td>
          <td>${c.missingCount ? `<span class="pill en_attente">${c.missingCount} info(s) à compléter</span>` : '<span class="pill terminee">Complet</span>'}</td></tr>`).join('')
          || '<tr><td colspan="6" class="muted">Aucune entreprise.</td></tr>';
      };
      await draw();
      let t; $('#co-q').oninput = () => { clearTimeout(t); t = setTimeout(draw, 250); };
      $('#co-status').onchange = draw;
      if ($('#co-add')) $('#co-add').onclick = () => go('companyForm');
      $('#view').onclick = (e) => { const r = e.target.closest('tr[data-co]'); if (r) { coState = { tab: 'dossier', rub: null, folder: null }; go('company', r.dataset.co); } };
    },

    async companyForm(id) {
      const m = await getMeta();
      const c = id ? await api(`/companies/${enc(id)}`) : {
        country: 'CI', currency: m.countries.CI.currency, accountingSystem: m.countries.CI.accountingFramework,
        chartOfAccounts: m.countries.CI.accountingFramework, teamNames: [{ id: me.id }], status: 'en_creation', permissions: { manageTeam: m.permissions.manageTeam, archive: true },
      };
      $('#view-title').textContent = id ? `Modifier ${c.name}` : 'Ajouter une entreprise';
      const teamIds = new Set(c.teamNames.map((t) => t.id));
      $('#view').innerHTML = `
        <p><button class="link" id="back">← Retour</button></p>
        <form id="co-form" class="grid">
          ${m.sections.map((s) => `<fieldset class="card"><legend>${esc(s.label)}</legend><div class="form-grid">${s.fields.map((f) => fieldHtml(f, c[f.key], m)).join('')}</div></fieldset>`).join('')}
          ${id || c.permissions.manageTeam ? `<fieldset class="card"><legend>Suivi du dossier</legend><div class="form-grid">
            ${id ? `<label>Statut<select name="status">${Object.entries(m.statuses).map(([k, l]) => `<option value="${esc(k)}" ${c.status === k ? 'selected' : ''} ${k === 'archive' && !c.permissions.archive ? 'disabled' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
            ${c.permissions.manageTeam ? `<div class="wide"><strong>Collaborateurs affectés</strong><div class="checks">${m.users.map((u) => `<label class="check"><input type="checkbox" name="team" value="${esc(u.id)}" ${teamIds.has(u.id) ? 'checked' : ''}> ${esc(u.name)} <small class="muted">${esc(u.roleLabel)}</small></label>`).join('')}</div></div>` : ''}
          </div></fieldset>` : ''}
          <div><button class="btn primary" type="submit">${id ? 'Enregistrer' : 'Créer le dossier numérique'}</button></div>
        </form>`;
      $('#back').onclick = () => (id ? go('company', id) : go('companies'));
      const form = $('#co-form');
      form.elements.country.onchange = () => { // met à jour devise, formes juridiques et référentiel selon le pays
        const cfg = m.countries[form.elements.country.value];
        form.elements.currency.value = cfg.currency;
        if (form.elements.accountingSystem) form.elements.accountingSystem.value = cfg.accountingFramework;
        form.elements.legalForm.innerHTML = '<option value="">Choisir…</option>' + cfg.legalForms.map((x) => `<option>${esc(x)}</option>`).join('');
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = {};
        m.sections.forEach((s) => s.fields.forEach((f) => { body[f.key] = form.elements[f.key].value; }));
        if (form.elements.status) body.status = form.elements.status.value;
        if (c.permissions.manageTeam) body.teamIds = [...form.querySelectorAll('input[name=team]:checked')].map((i) => i.value);
        try {
          const r = id ? await api(`/companies/${enc(id)}`, { method: 'PATCH', body }) : await api('/companies', { method: 'POST', body });
          toast(id ? 'Entreprise mise à jour.' : 'Dossier numérique créé.');
          coState = { tab: 'dossier', rub: null, folder: null }; go('company', r.id);
        } catch (err) { toast(err.message); }
      };
    },

    async company(id) {
      const [c, m, folders] = await Promise.all([api(`/companies/${enc(id)}`), getMeta(), api(`/companies/${enc(id)}/folders`)]);
      $('#view-title').textContent = c.name;
      const rubLabel = (r) => (r === m.toClassify ? 'À classer' : `${r} — ${m.rubriques.find((x) => x.id === r)?.label || r}`);
      const rubOptions = m.rubriques.map((r) => `<option value="${esc(r.id)}">${esc(r.id)} — ${esc(r.label)}</option>`).join('');
      const tabs = [['dossier', 'Dossier numérique'], ...(me.role !== 'assistant' ? [['compta', 'Comptabilité']] : []), ['infos', 'Informations'], ['history', 'Historique']];
      if (!tabs.some(([k]) => k === coState.tab)) coState.tab = 'dossier';
      const folderById = new Map(folders.map((f) => [f.id, f]));
      const chain = (fid) => { const out = []; for (let f = folderById.get(fid); f; f = folderById.get(f.parentId)) out.unshift(f); return out; };
      const pathOf = (fid) => chain(fid).map((f) => f.name).join(' / ');
      if (coState.folder && !folderById.has(coState.folder)) coState.folder = null;
      const inRub = () => coState.rub && coState.rub !== m.toClassify;

      $('#view').innerHTML = `
        <p><button class="link" id="back">← Entreprises clientes</button></p>
        <div class="card co-head"><div><h2 style="font-size:20px;margin:0">${esc(c.name)}</h2>
          <p class="muted" style="margin:4px 0 0">${esc(c.legalForm)} · ${esc(c.sector || 'Secteur non renseigné')} · ${esc(c.countryName)} · ${esc(c.currency)}</p></div>
          <div><span class="pill ${STATUS_CLS[c.status]}">${esc(c.statusLabel)}</span> ${c.permissions.edit ? '<button class="btn small" id="co-edit">Modifier</button>' : ''}</div></div>
        ${c.missingInfo.length ? `<div class="alert warning" style="margin-top:12px">Informations à compléter : ${esc(c.missingInfo.join(', '))}.</div>` : ''}
        <div class="tabs" id="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${coState.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div id="tab"></div>`;
      $('#back').onclick = () => go('companies');
      if ($('#co-edit')) $('#co-edit').onclick = () => go('companyForm', id);
      $('#tabs').onclick = (e) => { const b = e.target.closest('button[data-tab]'); if (b) { coState.tab = b.dataset.tab; document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b)); drawTab(); } };

      async function drawDocs() {
        const searching = ['q', 'from', 'to'].some((k) => $(`#d-${k}`)?.value);
        const p = new URLSearchParams();
        if (coState.rub) p.set('rubrique', coState.rub);
        if (inRub() && !searching) p.set('folderId', coState.folder || 'root');
        ['q', 'from', 'to'].forEach((k) => { const v = $(`#d-${k}`)?.value; if (v) p.set(k, v); });
        const docs = await api(`/companies/${enc(id)}/documents?${p}`);
        $('#docs').innerHTML = docs.map((d) => {
          const sameRub = folders.filter((f) => f.rubrique === d.rubrique);
          const move = d.rubrique !== m.toClassify && (sameRub.length || d.folderId)
            ? `<select data-move="${esc(d.id)}" aria-label="Déplacer"><option value="">Déplacer vers…</option><option value="root">(racine de la rubrique)</option>${sameRub.map((f) => `<option value="${esc(f.id)}">${esc(pathOf(f.id))}</option>`).join('')}</select>` : '';
          return `<li class="row"><div class="grow"><span class="title">${esc(d.name)}</span>
          <small>${esc(rubLabel(d.rubrique))}${d.folderId ? ` / ${esc(pathOf(d.folderId))}` : ''} · ${esc(fmtSize(d.size))} · ${esc(d.uploadedByName)} · ${esc(fmtDT(d.uploadedAt))}${d.note ? ` · ${esc(d.note)}` : ''}</small></div>
          ${d.rubrique === m.toClassify ? `<select data-reclass="${esc(d.id)}" aria-label="Classer"><option value="">Classer dans…</option>${rubOptions}</select>` : move}
          <button class="btn small" data-dl="${esc(d.id)}" data-name="${esc(d.name)}">Télécharger</button>
          ${c.permissions.deleteDocuments ? `<button class="btn small" data-del="${esc(d.id)}">Supprimer</button>` : ''}</li>`;
        }).join('') || `<li class="muted">${searching ? 'Aucun document ne correspond.' : 'Aucun document ici.'}</li>`;
      }

      // Import d'un dossier entier de l'ordinateur : recrée l'arborescence et envoie les fichiers.
      async function importDir(fileList) {
        const SKIP = /^(\.|~\$|thumbs\.db$|desktop\.ini$|autorun\.inf$)/i;
        const allowed = new Set(m.upload.extensions);
        const todo = []; const skipped = { hidden: 0, format: 0, size: 0 };
        for (const f of [...fileList]) {
          const rel = (f.webkitRelativePath || f.name).split('/');
          const fname = rel.pop();
          if (SKIP.test(fname) || rel.some((p) => p.startsWith('.'))) { skipped.hidden++; continue; }
          if (!fname.includes('.') || !allowed.has(fname.split('.').pop().toLowerCase())) { skipped.format++; continue; }
          if (f.size > m.upload.maxBytes) { skipped.size++; continue; }
          todo.push({ f, dirs: rel });
        }
        if (!todo.length) return toast('Aucun fichier importable dans ce dossier (formats acceptés ou taille).');
        if (todo.length > 300) return toast('Plus de 300 fichiers : importez le dossier en plusieurs fois.');
        const dest = coState.folder ? `${rubLabel(coState.rub)} / ${pathOf(coState.folder)}` : rubLabel(coState.rub);
        if (!confirm(`Importer ${todo.length} fichier(s) et leurs sous-dossiers dans « ${dest} » ?`)) return;
        const status = $('#imp-status'); const ids = new Map(); const errors = []; let ok = 0;
        const ensure = async (parts) => {
          let parent = coState.folder || null; let key = '';
          for (const name of parts) {
            key += `/${name}`;
            if (!ids.has(key)) ids.set(key, (await api(`/companies/${enc(id)}/folders`, { method: 'POST', body: { name, rubrique: coState.rub, parentId: parent } })).id);
            parent = ids.get(key);
          }
          return parent;
        };
        for (const [i, { f, dirs }] of todo.entries()) {
          status.textContent = `Import en cours… ${i + 1} / ${todo.length}`;
          try {
            const folderId = await ensure(dirs);
            const fd = new FormData(); fd.append('rubrique', coState.rub); if (folderId) fd.append('folderId', folderId); fd.append('file', f);
            await apiForm(`/companies/${enc(id)}/documents`, fd); ok++;
          } catch (err) { errors.push(`${f.name} : ${err.message}`); }
        }
        const ign = skipped.hidden + skipped.format + skipped.size;
        toast(`${ok} fichier(s) importé(s)${ign ? ` · ${ign} ignoré(s) (format, taille ou fichier système)` : ''}${errors.length ? ` · ${errors.length} erreur(s) : ${errors.slice(0, 2).join(' ; ')}` : ''}`);
        RENDER.company(id);
      }

      async function drawTab() {
        const tab = $('#tab');
        $('#view').onclick = null; $('#view').onchange = null;
        tab.onclick = null; tab.onchange = null; tab.oninput = null; tab.onsubmit = null;
        if (coState.tab === 'dossier') {
          const counts = c.documentCounts;
          const subs = inRub() ? folders.filter((f) => f.rubrique === coState.rub && (f.parentId || null) === (coState.folder || null)) : [];
          const crumbs = inRub() ? `<nav class="crumbs"><button type="button" data-crumb="">${esc(rubLabel(coState.rub))}</button>${chain(coState.folder).map((f) => ` › <button type="button" data-crumb="${esc(f.id)}">${esc(f.name)}</button>`).join('')}</nav>` : '';
          tab.innerHTML = `
            <div class="rubs">${m.rubriques.map((r) => `<button type="button" class="rub ${coState.rub === r.id ? 'on' : ''}" data-rub="${esc(r.id)}" title="${esc(r.hint)}"><b>${esc(r.id)}</b><span>${esc(r.label)}</span><small>${counts[r.id] || 0} document(s)</small></button>`).join('')}
              ${counts[m.toClassify] ? `<button type="button" class="rub warn ${coState.rub === m.toClassify ? 'on' : ''}" data-rub="${esc(m.toClassify)}"><b>?</b><span>À classer</span><small>${counts[m.toClassify]} document(s) à confirmer</small></button>` : ''}</div>
            <div class="card" style="margin-top:14px">
              <h2>${coState.rub ? esc(rubLabel(coState.rub)) : 'Tous les documents'}</h2>
              ${crumbs}
              ${inRub() ? `<div class="filters"><button class="btn small" id="f-new" type="button">+ Nouveau dossier</button>
                <button class="btn small" id="f-imp" type="button">Importer un dossier de l’ordinateur</button>
                <input id="up-dir" type="file" webkitdirectory multiple hidden><small class="muted" id="imp-status"></small></div>
                ${subs.length ? `<div class="folders">${subs.map((f) => `<div class="folder" data-folder="${esc(f.id)}" tabindex="0"><span class="ico" aria-hidden="true">📁</span><span class="nm">${esc(f.name)}</span>
                  <span class="acts"><button type="button" data-fren="${esc(f.id)}" title="Renommer" aria-label="Renommer">✎</button><button type="button" data-fdel="${esc(f.id)}" title="Supprimer" aria-label="Supprimer">✕</button></span></div>`).join('')}</div>` : ''}` : ''}
              <div class="filters"><input id="d-q" type="search" placeholder="Rechercher par nom ou note…"><label class="inline">Du <input id="d-from" type="date"></label><label class="inline">au <input id="d-to" type="date"></label>
                ${coState.rub ? '<button class="btn small" id="d-all">Voir toutes les rubriques</button>' : ''}</div>
              <form id="up-form" class="filters">${inRub() ? '' : `<select id="up-rub"><option value="">À classer plus tard</option>${rubOptions}</select>`}
                <input id="up-file" type="file" multiple accept="${m.upload.extensions.map((x) => `.${x}`).join(',')}" required>
                <button class="btn primary small" type="submit">Importer</button>
                <small class="muted">Max. ${m.upload.maxBytes / 1048576} Mo par fichier (${esc(m.upload.extensions.join(', '))})</small></form>
              <ul class="list" id="docs"></ul></div>`;
          await drawDocs();
          let t; ['#d-q', '#d-from', '#d-to'].forEach((s) => { $(s).oninput = () => { clearTimeout(t); t = setTimeout(drawDocs, 250); }; });
          if ($('#d-all')) $('#d-all').onclick = () => { coState.rub = null; coState.folder = null; RENDER.company(id); };
          $('#up-form').onsubmit = async (e) => {
            e.preventDefault();
            const files = [...$('#up-file').files]; const errs = []; let ok = 0;
            for (const f of files) {
              if (f.size > m.upload.maxBytes) { errs.push(`${f.name} : trop volumineux`); continue; }
              const fd = new FormData(); fd.append('rubrique', inRub() ? coState.rub : $('#up-rub').value);
              if (inRub() && coState.folder) fd.append('folderId', coState.folder);
              fd.append('file', f);
              try { await apiForm(`/companies/${enc(id)}/documents`, fd); ok++; } catch (err) { errs.push(err.message.startsWith(f.name) ? err.message : `${f.name} : ${err.message}`); }
            }
            toast(`${ok} document(s) importé(s)${errs.length ? ` · ${errs.join(' · ')}` : ''}`);
            if (ok) RENDER.company(id);
          };
          if ($('#f-imp')) $('#f-imp').onclick = () => $('#up-dir').click();
          if ($('#f-new')) $('#f-new').onclick = () => modal(`<h2>Nouveau dossier</h2><label>Nom du dossier<input name="name" required maxlength="80" autofocus></label>
            <div class="modal-actions"><button class="btn" value="cancel">Annuler</button><button class="btn primary">Créer</button></div>`,
          async (f) => { await api(`/companies/${enc(id)}/folders`, { method: 'POST', body: { name: f.name, rubrique: coState.rub, parentId: coState.folder } }); toast('Dossier créé.'); RENDER.company(id); });
          $('#view').onclick = async (e) => {
            const rub = e.target.closest('[data-rub]'); const dl = e.target.closest('[data-dl]'); const del = e.target.closest('[data-del]');
            const fren = e.target.closest('[data-fren]'); const fdel = e.target.closest('[data-fdel]'); const fold = e.target.closest('[data-folder]'); const crumb = e.target.closest('[data-crumb]');
            if (rub) { coState.rub = rub.dataset.rub; coState.folder = null; return RENDER.company(id); }
            if (crumb) { coState.folder = crumb.dataset.crumb || null; return RENDER.company(id); }
            if (fren) {
              const f = folderById.get(fren.dataset.fren);
              return modal(`<h2>Renommer le dossier</h2><label>Nom<input name="name" required maxlength="80" value="${esc(f.name)}"></label>
                <div class="modal-actions"><button class="btn" value="cancel">Annuler</button><button class="btn primary">Renommer</button></div>`,
              async (v) => { await api(`/companies/${enc(id)}/folders/${enc(f.id)}`, { method: 'PATCH', body: { name: v.name } }); RENDER.company(id); });
            }
            if (fdel) {
              const f = folderById.get(fdel.dataset.fdel);
              if (!confirm(`Supprimer le dossier « ${f.name} » ? Il doit être vide.`)) return;
              try { await api(`/companies/${enc(id)}/folders/${enc(f.id)}`, { method: 'DELETE' }); toast('Dossier supprimé.'); RENDER.company(id); } catch (err) { toast(err.message); }
              return;
            }
            if (fold) { coState.folder = fold.dataset.folder; return RENDER.company(id); }
            if (dl) { try { await downloadDoc(id, { id: dl.dataset.dl, name: dl.dataset.name }); } catch (err) { toast(err.message); } }
            if (del && confirm('Supprimer définitivement ce document ? L’opération sera inscrite dans l’historique.')) {
              try { await api(`/companies/${enc(id)}/documents/${enc(del.dataset.del)}`, { method: 'DELETE' }); toast('Document supprimé.'); RENDER.company(id); } catch (err) { toast(err.message); }
            }
          };
          $('#view').onchange = async (e) => {
            if (e.target.id === 'up-dir') { const files = e.target.files; return importDir(files); }
            const s = e.target.closest('[data-reclass]'); const mv = e.target.closest('[data-move]');
            if (s && s.value) {
              try { await api(`/companies/${enc(id)}/documents/${enc(s.dataset.reclass)}`, { method: 'PATCH', body: { rubrique: s.value } }); toast('Document classé.'); RENDER.company(id); } catch (err) { toast(err.message); }
            } else if (mv && mv.value) {
              try { await api(`/companies/${enc(id)}/documents/${enc(mv.dataset.move)}`, { method: 'PATCH', body: { folderId: mv.value === 'root' ? null : mv.value } }); toast('Document déplacé.'); RENDER.company(id); } catch (err) { toast(err.message); }
            }
          };
        } else if (coState.tab === 'compta') {
          await window.CB.accounting.render(tab, id, c);
        } else if (coState.tab === 'infos') {
          tab.innerHTML = `<div class="grid cols">${c.sections.map((s) => `<div class="card"><h2>${esc(s.label)}</h2><dl class="dl">${s.fields.map((f) => `<dt>${esc(f.label)}</dt><dd>${c[f.key] ? esc(c[f.key]) : '<span class="muted">—</span>'}</dd>`).join('')}</dl></div>`).join('')}
            <div class="card"><h2>Suivi</h2><dl class="dl"><dt>Responsable de mission</dt><dd>${esc(c.chefMissionName)}</dd><dt>Équipe affectée</dt><dd>${esc(c.teamNames.map((t) => t.name).join(', '))}</dd></dl>
            ${c.permissions.seeSensitive ? '' : '<p class="muted tiny">Les informations juridiques et fiscales sont réservées aux autres profils.</p>'}</div></div>`;
        } else {
          const ev = await api(`/companies/${enc(id)}/events`);
          tab.innerHTML = `<div class="card"><h2>Historique du dossier</h2><ol class="tl">${ev.map((e) => `<li><time>${esc(fmtDT(e.at))}</time><div>${esc(e.label)}<small class="muted"> — ${esc(e.userName)}</small></div></li>`).join('') || '<li class="muted">Aucun événement.</li>'}</ol></div>`;
        }
      }
      await drawTab();
    },
  });

  // Passerelle pour les modules chargés séparément (comptabilité).
  async function downloadPath(path, filename) {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Téléchargement impossible.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  window.CB = { api, esc, toast, modal, enc, fmtDT, fmtDate, fmtSize, downloadPath, me: () => me };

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
