// Onglet « Comptabilité » d'une entreprise : saisie assistée, journal, grand livre, balance, plan comptable.
// Tous les états sont calculés par le serveur à partir des écritures : l'écran ne calcule que les totaux de saisie.
(() => {
  'use strict';
  const C = () => window.CB;
  const esc = (v) => C().esc(v);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const enc = (v) => encodeURIComponent(v);
  const today = () => new Date().toISOString().slice(0, 10);

  // Mémoire de l'écran : sous-onglet et filtres conservés quand on change d'onglet.
  const st = { sub: 'overview', exercise: '', ledger: { account: '', from: '', to: '', drafts: false }, balanceDrafts: false, journal: { journal: '', drafts: false }, entries: { journal: '', status: '', q: '' } };
  const S = {}; // contexte courant (entreprise, vue d'ensemble, plan, journaux)
  const SUBS = [['overview', 'Vue d’ensemble'], ['entries', 'Saisie'], ['journal', 'Journal'], ['ledger', 'Grand livre'], ['balance', 'Balance'], ['chart', 'Plan comptable'], ['setup', 'Journaux et exercices']];
  const JTYPES = { achats: 'Achats', ventes: 'Ventes', banque: 'Banque', caisse: 'Caisse', salaires: 'Salaires', immobilisations: 'Immobilisations', od: 'Opérations diverses', a_nouveau: 'À-nouveaux' };

  const api = (path, opts) => C().api(`/companies/${enc(S.id)}/accounting${path}`, opts);
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null && v !== false).map(([k, v]) => [k, v === true ? '1' : v])).toString();
  const toast = (m) => C().toast(m);

  // ---------- Montants ----------
  const dec = () => S.ov.decimals;
  const fmt = (n) => Number(n / 10 ** dec()).toLocaleString('fr-FR', { minimumFractionDigits: dec(), maximumFractionDigits: dec() });
  const fmtZ = (n) => (n ? fmt(n) : '');
  const plain = (n) => (n ? (dec() ? (n / 10 ** dec()).toFixed(dec()) : String(n)) : '');
  function toMinor(raw) {
    const s = String(raw || '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
    if (!s) return 0;
    const re = dec() ? new RegExp(`^\\d+(\\.\\d{1,${dec()}})?$`) : /^\d+$/;
    if (!re.test(s)) return NaN;
    const [i, f = ''] = s.split('.');
    return Number(i) * 10 ** dec() + Number(f.padEnd(dec(), '0').slice(0, dec()) || 0);
  }
  const accLabel = (n) => S.accounts.find((a) => a.number === String(n).trim())?.label || '';
  const isOpen = () => S.ex && S.ex.status === 'ouvert';
  const canWrite = () => S.ov.permissions.write;

  // ---------- Chargement ----------
  async function render(el, id, company) {
    Object.assign(S, { el, id, company, editing: null, aiFlag: false });
    el.onclick = onClick; el.onchange = onChange; el.oninput = onInput; el.onkeydown = onKey; el.onsubmit = (e) => e.preventDefault();
    await load();
  }

  async function load() {
    S.el.innerHTML = '<p class="muted">Chargement de la comptabilité…</p>';
    S.ov = await api(`?${qs({ exercise: st.exercise })}`);
    S.ex = S.ov.exercise;
    st.exercise = S.ex?.id || '';
    if (!S.ov.initialized) return drawInit();
    [S.accounts, S.journals] = await Promise.all([api('/accounts'), api('/journals')]);
    S.el.innerHTML = `
      <div class="acc-bar noprint"><label class="inline">Exercice
        <select id="acc-ex" data-chg="exercise">${S.ov.exercises.map((x) => `<option value="${esc(x.id)}" ${x.id === st.exercise ? 'selected' : ''}>${esc(x.label)} (${esc(x.start)} → ${esc(x.end)})</option>`).join('')}</select></label>
        ${S.ex ? `<span class="pill ${isOpen() ? 'terminee' : 'a_faire'}">${isOpen() ? 'Ouvert' : 'Clôturé : lecture seule'}</span>` : '<span class="pill en_attente">Aucun exercice</span>'}
        <span class="muted tiny">Devise : ${esc(S.ov.currency)}</span></div>
      <div class="subtabs noprint" id="acc-nav">${SUBS.map(([k, l]) => `<button type="button" data-act="sub" data-sub="${k}" class="${st.sub === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <datalist id="acc-list">${S.accounts.filter((a) => a.active).map((a) => `<option value="${esc(a.number)}" label="${esc(a.label)}"></option>`).join('')}</datalist>
      <div id="acc-body"></div>`;
    draw();
  }

  function draw() {
    const fn = { overview: drawOverview, entries: drawEntries, journal: drawJournal, ledger: drawLedger, balance: drawBalance, chart: drawChart, setup: drawSetup }[st.sub];
    $$('#acc-nav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === st.sub));
    Promise.resolve(fn()).catch((err) => { $('#acc-body').innerHTML = `<p class="error">${esc(err.message)}</p>`; });
  }

  function drawInit() {
    S.el.innerHTML = `<div class="card"><h2>Démarrer la comptabilité de ${esc(S.company.name)}</h2>
      <p>Chaque entreprise a son <strong>propre plan comptable</strong>, ses journaux et ses exercices. Le grand livre et la balance se calculent tout seuls à partir des écritures validées.</p>
      ${canWrite() ? `<p class="muted">Le modèle de départ reprend la structure SYSCOHADA révisé (classes 1 à 7). C’est une base de travail que vous modifiez librement : <strong>à valider par le cabinet</strong> avec les textes officiels.</p>
        <div class="filters"><button class="btn primary" data-act="init" data-tpl="1">Initialiser avec le modèle de départ</button><button class="btn" data-act="init" data-tpl="0">Partir d’un plan comptable vide</button></div>`
        : '<p class="muted">Un comptable, un chef de mission ou le chef de cabinet doit initialiser la comptabilité de cette entreprise.</p>'}</div>`;
  }

  // ---------- Vue d'ensemble ----------
  function drawOverview() {
    const s = S.ov.summary; const o = S.ov;
    const kpi = (n, l, cls = 'blue') => `<div class="card kpi ${cls}"><div><div class="num" style="font-size:22px">${n}</div><div class="lbl">${l}</div></div></div>`;
    $('#acc-body').innerHTML = `
      <div class="grid kpis">${kpi(s.entries, 'Écritures validées')}${kpi(o.drafts, 'Brouillons à valider', o.drafts ? 'amber' : 'green')}
        ${kpi(fmt(s.produits), 'Produits (classe 7)', 'green')}${kpi(fmt(s.charges), 'Charges (classe 6)', 'red')}
        ${kpi(fmt(s.resultat), 'Résultat provisoire', s.resultat >= 0 ? 'green' : 'red')}${kpi(fmt(s.tresorerie), 'Trésorerie (classe 5)')}</div>
      <p class="muted tiny">Chiffres calculés automatiquement à partir des écritures validées de l’exercice. Le résultat provisoire n’est pas un résultat comptable définitif.</p>
      <div class="card"><h2>Contrôles automatiques</h2>${o.checks.length ? o.checks.map((c) => `<div class="alert ${esc(c.level)}" style="margin-bottom:8px">${esc(c.text)}</div>`).join('') : '<p class="muted">Aucune anomalie détectée.</p>'}
        <p class="muted tiny">Règles déterministes (soldes anormaux, doublons, pièces manquantes, compte d’attente). L’IA propose, ces contrôles vérifient.</p></div>`;
  }

  // ---------- Saisie ----------
  async function drawEntries() {
    $('#acc-body').innerHTML = `
      <div class="filters noprint">${canWrite() && isOpen() ? '<button class="btn primary" data-act="new-entry">+ Nouvelle écriture</button><button class="btn" data-act="new-ai">✨ Saisie assistée par l’IA</button>' : ''}
        <select id="fl-journal" data-chg="flt"><option value="">Tous les journaux</option>${S.journals.map((j) => `<option value="${esc(j.code)}" ${st.entries.journal === j.code ? 'selected' : ''}>${esc(j.code)} — ${esc(j.label)}</option>`).join('')}</select>
        <select id="fl-status" data-chg="flt"><option value="">Tous les statuts</option><option value="brouillon" ${st.entries.status === 'brouillon' ? 'selected' : ''}>Brouillons</option><option value="valide" ${st.entries.status === 'valide' ? 'selected' : ''}>Validées</option></select>
        <input id="fl-q" type="search" data-inp="flt" placeholder="Libellé, pièce, numéro…" value="${esc(st.entries.q)}"></div>
      <div id="acc-form"></div><div id="acc-results"></div>`;
    if (!isOpen() && S.ex) $('#acc-body').insertAdjacentHTML('afterbegin', '<div class="alert info" style="margin-bottom:10px">Exercice clôturé : les écritures sont consultables mais plus modifiables.</div>');
    await drawEntryList();
  }

  async function drawEntryList() {
    const f = st.entries;
    const list = await api(`/entries?${qs({ exercise: st.exercise, journal: f.journal, status: f.status, q: f.q })}`);
    const pill = (e) => (e.status === 'brouillon' ? '<span class="pill a_valider">Brouillon</span>' : e.reversedBy ? '<span class="pill en_attente">Extournée</span>' : e.reversalOf ? '<span class="pill a_faire">Extourne</span>' : '<span class="pill terminee">Validée</span>');
    $('#acc-results').innerHTML = `<div class="card table-wrap"><table><thead><tr><th class="noprint"><input type="checkbox" data-chg="all-drafts" aria-label="Tout sélectionner"></th><th>Date</th><th>N°</th><th>Jnl</th><th>Pièce</th><th>Libellé</th><th class="r">Montant</th><th>Statut</th><th class="noprint"></th></tr></thead><tbody>
      ${list.map((e) => `<tr><td class="noprint">${e.status === 'brouillon' && canWrite() ? `<input type="checkbox" class="sel" value="${esc(e.id)}">` : ''}</td>
        <td>${esc(C().fmtDate(e.date))}</td><td>${esc(e.number || '—')}</td><td>${esc(e.journal)}</td><td>${esc(e.pieceRef)}</td>
        <td>${esc(e.label)}${e.aiSuggested ? ' <span class="pill a_valider" title="Proposée par l’IA, vérifiée par un humain">IA</span>' : ''}</td><td class="r">${fmt(e.total)}</td><td>${pill(e)}</td>
        <td class="noprint acts-cell"><button class="btn small" data-act="view" data-id="${esc(e.id)}">Voir</button>
          ${canWrite() && e.status === 'brouillon' ? `<button class="btn small" data-act="edit" data-id="${esc(e.id)}">Modifier</button><button class="btn small primary" data-act="validate" data-id="${esc(e.id)}">Valider</button><button class="btn small" data-act="del-entry" data-id="${esc(e.id)}">Supprimer</button>` : ''}
          ${canWrite() && e.status === 'valide' && !e.reversedBy && !e.reversalOf && isOpen() ? `<button class="btn small" data-act="reverse" data-id="${esc(e.id)}">Extourner</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Aucune écriture.</td></tr>'}</tbody></table></div>
      ${canWrite() && list.some((e) => e.status === 'brouillon') ? '<div class="filters noprint" style="margin-top:10px"><button class="btn small primary" data-act="validate-sel">Valider la sélection</button><small class="muted">Chaque écriture est revérifiée (équilibre, comptes, exercice) au moment de la validation.</small></div>' : ''}`;
    S.list = list;
  }

  const lineRow = (l = {}) => `<tr class="ln"><td><input class="acc" list="acc-list" value="${esc(l.account || '')}" autocomplete="off" aria-label="Compte"></td>
    <td class="muted lbl">${esc(accLabel(l.account || ''))}</td>
    <td><input class="dbt num" inputmode="decimal" value="${esc(l.debit || '')}" autocomplete="off" aria-label="Débit"></td>
    <td><input class="crd num" inputmode="decimal" value="${esc(l.credit || '')}" autocomplete="off" aria-label="Crédit"></td>
    <td><button type="button" class="link" data-act="rm-line" aria-label="Supprimer la ligne">✕</button></td></tr>`;

  async function openForm(entry, withAi) {
    S.editing = entry?.id || null; S.aiFlag = Boolean(entry?.aiSuggested);
    const docs = await C().api(`/companies/${enc(S.id)}/documents`);
    const aiOk = (d) => ['application/pdf', 'image/png', 'image/jpeg', 'text/plain', 'text/csv'].includes(d.mime);
    const t = today();
    const e = entry ? { ...entry, lines: entry.lines.map((l) => ({ account: l.account, debit: plain(l.debit), credit: plain(l.credit) })) }
      : { journal: S.journals.find((j) => j.active)?.code || '', date: t >= S.ex.start && t <= S.ex.end ? t : S.ex.end, pieceRef: '', label: '', documentId: '', lines: [{}, {}] };
    $('#acc-form').innerHTML = `<form id="en-form" class="card entry-form" autocomplete="off">
      <h2>${entry ? `Modifier le brouillon` : 'Nouvelle écriture'}</h2>
      ${!entry ? `<details class="ai-box" ${withAi ? 'open' : ''}><summary>✨ Saisie assistée par l’IA (Gemini)</summary>
        <p class="muted tiny">Décrivez l’opération ou choisissez une pièce du dossier : l’IA propose une écriture avec les comptes de <strong>votre</strong> plan. Rien n’est enregistré sans votre action, et vous vérifiez chaque ligne.</p>
        <textarea id="ai-text" rows="2" maxlength="1500" placeholder="Ex. Achat de fournitures de bureau, 50 000 payés en espèces le 12 décembre"></textarea>
        <div class="filters"><select id="ai-doc"><option value="">Aucune pièce</option>${docs.filter(aiOk).map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select>
          <button type="button" class="btn primary small" data-act="ai">Proposer une écriture</button><small class="muted">La pièce choisie est transmise à Gemini pour analyse.</small></div>
        <div id="ai-out"></div></details>` : ''}
      <div class="form-grid">
        <label>Journal<select name="journal">${S.journals.filter((j) => j.active || j.code === e.journal).map((j) => `<option value="${esc(j.code)}" ${j.code === e.journal ? 'selected' : ''}>${esc(j.code)} — ${esc(j.label)}</option>`).join('')}</select></label>
        <label>Date<input type="date" name="date" value="${esc(e.date)}" min="${esc(S.ex.start)}" max="${esc(S.ex.end)}" required></label>
        <label>N° de pièce<input name="pieceRef" maxlength="50" value="${esc(e.pieceRef)}"></label>
        <label class="wide">Libellé<input name="label" maxlength="200" value="${esc(e.label)}" required></label>
        <label class="wide">Pièce justificative<select name="documentId"><option value="">Aucune</option>${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === e.documentId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label></div>
      <div class="table-wrap"><table class="lines"><thead><tr><th>Compte</th><th>Intitulé</th><th class="r">Débit</th><th class="r">Crédit</th><th></th></tr></thead>
        <tbody id="ln-body">${e.lines.map(lineRow).join('')}</tbody>
        <tfoot><tr><td></td><td class="r"><strong>Totaux</strong></td><td class="r" id="t-d">0</td><td class="r" id="t-c">0</td><td></td></tr></tfoot></table></div>
      <div id="bal-state" class="alert info" style="margin:8px 0"></div>
      <p class="error" id="en-err" role="alert"></p>
      <div class="filters"><button type="button" class="btn small" data-act="add-line">+ Ligne</button><button type="button" class="btn small" data-act="balance-line">Ajouter la ligne d’équilibre</button>
        <span style="flex:1"></span><button type="button" class="btn" data-act="cancel-form">Annuler</button>
        <button type="button" class="btn" data-act="save">Enregistrer en brouillon</button><button type="button" class="btn primary" data-act="save-validate">Enregistrer et valider</button></div>
      <p class="muted tiny">Astuce : tapez le numéro du compte, Tab pour passer au montant, Entrée pour ajouter une ligne.</p></form>`;
    recalc();
    $('#en-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function recalc() {
    const f = $('#en-form'); if (!f) return;
    let d = 0; let c = 0; let bad = false;
    $$('tr.ln', f).forEach((tr) => {
      const dv = toMinor($('.dbt', tr).value); const cv = toMinor($('.crd', tr).value);
      $('.dbt', tr).classList.toggle('bad', Number.isNaN(dv)); $('.crd', tr).classList.toggle('bad', Number.isNaN(cv));
      if (Number.isNaN(dv) || Number.isNaN(cv)) { bad = true; return; }
      d += dv; c += cv;
      const acc = $('.acc', tr).value.trim();
      $('.lbl', tr).textContent = accLabel(acc) || (acc ? 'Compte inconnu' : '');
      $('.acc', tr).classList.toggle('bad', Boolean(acc) && !accLabel(acc));
    });
    $('#t-d', f).textContent = fmt(d); $('#t-c', f).textContent = fmt(c);
    const box = $('#bal-state', f);
    S.diff = d - c;
    box.className = `alert ${bad ? 'danger' : d === c && d > 0 ? 'info ok' : 'warning'}`;
    box.textContent = bad ? 'Un montant est invalide.' : d === c && d > 0 ? '✔ Écriture équilibrée' : d === c ? 'Saisissez les montants.' : `Écart : ${fmt(Math.abs(d - c))} (${d > c ? 'crédit' : 'débit'} à compléter)`;
  }

  function collect() {
    const f = $('#en-form');
    const lines = $$('tr.ln', f).map((tr) => ({ account: $('.acc', tr).value.trim(), debit: $('.dbt', tr).value.trim(), credit: $('.crd', tr).value.trim() })).filter((l) => l.account || l.debit || l.credit);
    return { journal: f.elements.journal.value, date: f.elements.date.value, pieceRef: f.elements.pieceRef.value, label: f.elements.label.value, documentId: f.elements.documentId.value || undefined, aiSuggested: S.aiFlag, lines };
  }

  async function save(validate) {
    const err = $('#en-err'); err.textContent = '';
    try {
      const body = collect();
      const r = S.editing ? await api(`/entries/${enc(S.editing)}`, { method: 'PATCH', body }) : await api('/entries', { method: 'POST', body });
      S.editing = r.id;
      if (validate) { const v = await api(`/entries/${enc(r.id)}/validate`, { method: 'POST' }); toast(`Écriture validée : ${v.number}`); } else toast('Brouillon enregistré.');
      await load();
    } catch (e) { err.textContent = e.message; if (S.editing) err.textContent += ' (le brouillon est enregistré, corrigez puis validez à nouveau)'; await drawEntryList().catch(() => {}); }
  }

  async function aiSuggest(btn) {
    const text = $('#ai-text').value.trim(); const documentId = $('#ai-doc').value || undefined;
    const out = $('#ai-out'); out.innerHTML = '<p class="muted">L’IA analyse…</p>'; btn.disabled = true;
    try {
      const r = await api('/ai/suggest', { method: 'POST', body: { text, documentId } });
      const f = $('#en-form'); const p = r.proposal;
      if (p.journal) f.elements.journal.value = p.journal;
      if (p.date) f.elements.date.value = p.date;
      f.elements.pieceRef.value = p.pieceRef; f.elements.label.value = p.label;
      if (documentId) f.elements.documentId.value = documentId;
      $('#ln-body').innerHTML = (p.lines.length ? p.lines : [{}, {}]).map(lineRow).join('');
      S.aiFlag = true; recalc();
      out.innerHTML = `<div class="alert info"><strong>Proposition de l’IA</strong> · confiance ${esc(r.confidence)} · à vérifier avant d’enregistrer.${r.explanation ? `<br>${esc(r.explanation)}` : ''}</div>${r.warnings.map((w) => `<div class="alert warning" style="margin-top:6px">${esc(w)}</div>`).join('')}`;
    } catch (e) { out.innerHTML = `<div class="alert danger">${esc(e.message)}</div>`; }
    btn.disabled = false;
  }

  function viewEntry(e) {
    C().modal(`<h2>${esc(e.number || 'Brouillon')} — ${esc(e.label)}</h2>
      <p class="muted">${esc(C().fmtDate(e.date))} · journal ${esc(e.journal)}${e.pieceRef ? ` · pièce ${esc(e.pieceRef)}` : ''} · saisie par ${esc(e.createdByName)}${e.validatedByName ? ` · validée par ${esc(e.validatedByName)} le ${esc(C().fmtDT(e.validatedAt))}` : ''}${e.aiSuggested ? ' · proposée par l’IA' : ''}</p>
      <table><thead><tr><th>Compte</th><th>Intitulé</th><th class="r">Débit</th><th class="r">Crédit</th></tr></thead><tbody>${e.lines.map((l) => `<tr><td>${esc(l.account)}</td><td>${esc(l.label)}</td><td class="r">${fmtZ(l.debit)}</td><td class="r">${fmtZ(l.credit)}</td></tr>`).join('')}</tbody></table>
      <div class="modal-actions"><button class="btn" value="cancel">Fermer</button></div>`, async () => {});
  }

  // ---------- États ----------
  const provBanner = (r) => (r.provisional ? '<div class="alert warning" style="margin-bottom:10px">État provisoire : il inclut des écritures en brouillon non validées.</div>' : '');

  function drawLedger() {
    const l = st.ledger;
    $('#acc-body').innerHTML = `<div class="filters noprint"><input id="lg-account" list="acc-list" data-inp="ledger" placeholder="Compte ou début de compte (ex. 401, 6)" value="${esc(l.account)}" style="min-width:240px">
      <label class="inline">Du <input id="lg-from" type="date" data-chg="ledger" value="${esc(l.from)}"></label><label class="inline">au <input id="lg-to" type="date" data-chg="ledger" value="${esc(l.to)}"></label>
      <label class="inline"><input id="lg-drafts" type="checkbox" data-chg="ledger" ${l.drafts ? 'checked' : ''}> Inclure les brouillons</label>
      <button class="btn small" data-act="csv-ledger">Exporter (Excel/CSV)</button><button class="btn small" data-act="print">Imprimer</button></div><div id="acc-results"></div>`;
    return drawLedgerResults();
  }
  async function drawLedgerResults() {
    const l = st.ledger;
    const r = await api(`/reports/ledger?${qs({ exercise: st.exercise, account: l.account, from: l.from, to: l.to, drafts: l.drafts })}`);
    $('#acc-results').innerHTML = `${provBanner(r)}<h2 class="print-title">Grand livre — ${esc(S.company.name)} — ${esc(S.ex.label)}</h2>${r.truncated ? '<div class="alert warning">Résultat tronqué : affinez par compte ou par période.</div>' : ''}
      ${r.accounts.map((a) => `<div class="card" style="margin-bottom:12px"><h2>${esc(a.number)} — ${esc(a.label)}</h2><div class="table-wrap"><table><thead><tr><th>Date</th><th>Jnl</th><th>N°</th><th>Pièce</th><th>Libellé</th><th class="r">Débit</th><th class="r">Crédit</th><th class="r">Solde</th></tr></thead><tbody>
        ${a.opening ? `<tr><td colspan="7" class="muted">Report</td><td class="r">${fmt(a.opening)}</td></tr>` : ''}
        ${a.lines.map((x) => `<tr><td>${esc(C().fmtDate(x.date))}</td><td>${esc(x.journal)}</td><td>${esc(x.number || 'brouillon')}</td><td>${esc(x.pieceRef)}</td><td>${esc(x.label)}</td><td class="r">${fmtZ(x.debit)}</td><td class="r">${fmtZ(x.credit)}</td><td class="r">${fmt(x.balance)}</td></tr>`).join('')}
        <tr class="tot"><td colspan="5">Total ${esc(a.number)}</td><td class="r">${fmt(a.debit)}</td><td class="r">${fmt(a.credit)}</td><td class="r">${fmt(a.closing)} ${a.closing > 0 ? 'D' : a.closing < 0 ? 'C' : ''}</td></tr></tbody></table></div></div>`).join('') || '<p class="muted">Aucun mouvement pour ces critères.</p>'}`;
  }

  async function drawBalance() {
    $('#acc-body').innerHTML = `<div class="filters noprint"><label class="inline"><input id="bl-drafts" type="checkbox" data-chg="balance" ${st.balanceDrafts ? 'checked' : ''}> Inclure les brouillons</label>
      <button class="btn small" data-act="csv-balance">Exporter (Excel/CSV)</button><button class="btn small" data-act="print">Imprimer</button></div><div id="acc-results"></div>`;
    return drawBalanceResults();
  }
  async function drawBalanceResults() {
    const r = await api(`/reports/balance?${qs({ exercise: st.exercise, drafts: st.balanceDrafts })}`);
    const t = r.totals;
    $('#acc-results').innerHTML = `${provBanner(r)}<h2 class="print-title">Balance générale — ${esc(S.company.name)} — ${esc(S.ex.label)}</h2>
      <div class="alert ${r.balanced ? 'info ok' : 'danger'}" style="margin-bottom:10px">${r.balanced ? '✔ Balance équilibrée : total des débits = total des crédits.' : 'Balance déséquilibrée : anomalie de données, contactez l’administrateur.'}</div>
      <div class="card table-wrap"><table><thead><tr><th>Compte</th><th>Intitulé</th><th class="r">Total débit</th><th class="r">Total crédit</th><th class="r">Solde débiteur</th><th class="r">Solde créditeur</th></tr></thead><tbody>
        ${r.rows.map((x) => `<tr class="clickable" data-act="to-ledger" data-acc="${esc(x.number)}" title="Voir le grand livre de ce compte"><td>${esc(x.number)}</td><td>${esc(x.label)}</td><td class="r">${fmtZ(x.debit)}</td><td class="r">${fmtZ(x.credit)}</td><td class="r">${fmtZ(x.balanceDebit)}</td><td class="r">${fmtZ(x.balanceCredit)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucune écriture validée.</td></tr>'}
        <tr class="tot"><td colspan="2">TOTAL</td><td class="r">${fmt(t.debit)}</td><td class="r">${fmt(t.credit)}</td><td class="r">${fmt(t.balanceDebit)}</td><td class="r">${fmt(t.balanceCredit)}</td></tr></tbody></table></div>
      ${r.classes.length ? `<div class="card" style="margin-top:12px"><h2>Par classe de comptes</h2><div class="table-wrap"><table><thead><tr><th>Classe</th><th class="r">Débit</th><th class="r">Crédit</th><th class="r">Solde débiteur</th><th class="r">Solde créditeur</th></tr></thead><tbody>${r.classes.map((c) => `<tr><td>${esc(c.class)} — ${esc(c.label)}</td><td class="r">${fmt(c.debit)}</td><td class="r">${fmt(c.credit)}</td><td class="r">${fmtZ(c.balanceDebit)}</td><td class="r">${fmtZ(c.balanceCredit)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  }

  function drawJournal() {
    const j = st.journal;
    $('#acc-body').innerHTML = `<div class="filters noprint"><select id="jr-journal" data-chg="journal"><option value="">Journal général (tous)</option>${S.journals.map((x) => `<option value="${esc(x.code)}" ${j.journal === x.code ? 'selected' : ''}>${esc(x.code)} — ${esc(x.label)}</option>`).join('')}</select>
      <label class="inline"><input id="jr-drafts" type="checkbox" data-chg="journal" ${j.drafts ? 'checked' : ''}> Inclure les brouillons</label>
      <button class="btn small" data-act="csv-journal">Exporter (Excel/CSV)</button><button class="btn small" data-act="print">Imprimer</button></div><div id="acc-results"></div>`;
    return drawJournalResults();
  }
  async function drawJournalResults() {
    const j = st.journal;
    const r = await api(`/reports/journal?${qs({ exercise: st.exercise, journal: j.journal, drafts: j.drafts })}`);
    $('#acc-results').innerHTML = `${provBanner(r)}<h2 class="print-title">Journal ${esc(j.journal || 'général')} — ${esc(S.company.name)} — ${esc(S.ex.label)}</h2><div class="card table-wrap"><table><thead><tr><th>Date</th><th>N°</th><th>Jnl</th><th>Pièce</th><th>Compte</th><th>Libellé</th><th class="r">Débit</th><th class="r">Crédit</th></tr></thead><tbody>
      ${r.entries.map((e) => e.lines.map((l, i) => `<tr class="${i === 0 ? 'grp' : ''}"><td>${i === 0 ? esc(C().fmtDate(e.date)) : ''}</td><td>${i === 0 ? esc(e.number || 'brouillon') : ''}</td><td>${i === 0 ? esc(e.journal) : ''}</td><td>${i === 0 ? esc(e.pieceRef) : ''}</td><td>${esc(l.account)} <span class="muted">${esc(l.label)}</span></td><td>${i === 0 ? esc(e.label) : ''}</td><td class="r">${fmtZ(l.debit)}</td><td class="r">${fmtZ(l.credit)}</td></tr>`).join('')).join('') || '<tr><td colspan="8" class="muted">Aucune écriture.</td></tr>'}</tbody></table></div>`;
  }

  // ---------- Plan comptable ----------
  function drawChart() {
    $('#acc-body').innerHTML = `<div class="card"><h2>Plan comptable de ${esc(S.company.name)}</h2>
      <p class="muted tiny">Ce plan est propre à l’entreprise : ajoutez, renommez ou désactivez des comptes. Un compte utilisé par des écritures ne peut pas être supprimé, seulement désactivé. Le modèle de départ est à valider par le cabinet.</p>
      ${canWrite() ? `<form id="acc-add" class="filters noprint"><input name="number" placeholder="N° de compte (ex. 6051)" required pattern="[1-9][0-9]{1,9}" style="width:190px"><input name="label" placeholder="Intitulé" required maxlength="120" style="flex:1;min-width:200px"><button class="btn primary small" type="submit" data-act="add-acc">Ajouter le compte</button></form>` : ''}
      <input id="ch-q" type="search" data-inp="chart-q" placeholder="Filtrer les comptes…" class="noprint" style="margin-bottom:10px">
      <div class="table-wrap"><table><thead><tr><th>Compte</th><th>Intitulé</th><th>État</th><th class="noprint"></th></tr></thead><tbody id="ch-rows"></tbody></table></div></div>`;
    drawChartRows();
  }
  function drawChartRows() {
    const q = ($('#ch-q')?.value || '').toLowerCase();
    $('#ch-rows').innerHTML = S.accounts.filter((a) => !q || `${a.number} ${a.label}`.toLowerCase().includes(q)).map((a) => `<tr class="${a.active ? '' : 'off'}"><td>${esc(a.number)}</td><td>${esc(a.label)}</td><td>${a.active ? 'Actif' : 'Désactivé'}</td>
      <td class="noprint acts-cell">${canWrite() ? `<button class="btn small" data-act="edit-acc" data-id="${esc(a.id)}">Renommer</button><button class="btn small" data-act="toggle-acc" data-id="${esc(a.id)}">${a.active ? 'Désactiver' : 'Réactiver'}</button><button class="btn small" data-act="del-acc" data-id="${esc(a.id)}">Supprimer</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aucun compte.</td></tr>';
  }

  // ---------- Journaux et exercices ----------
  function drawSetup() {
    const p = S.ov.permissions;
    $('#acc-body').innerHTML = `<div class="grid cols">
      <div class="card"><h2>Journaux</h2><ul class="list">${S.journals.map((j) => `<li class="row"><div class="grow"><span class="title">${esc(j.code)} — ${esc(j.label)}</span><small>${esc(JTYPES[j.type] || j.type)}${j.active ? '' : ' · désactivé'}</small></div>
        ${canWrite() ? `<button class="btn small" data-act="toggle-jnl" data-id="${esc(j.id)}">${j.active ? 'Désactiver' : 'Réactiver'}</button>` : ''}</li>`).join('')}</ul>
        ${canWrite() ? `<form id="jnl-add" class="filters" style="margin-top:10px"><input name="code" placeholder="Code (2-4)" required maxlength="4" style="width:100px"><input name="label" placeholder="Intitulé" required maxlength="80" style="flex:1;min-width:140px">
          <select name="type">${Object.entries(JTYPES).map(([k, l]) => `<option value="${k}" ${k === 'od' ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><button class="btn small primary" type="submit" data-act="add-jnl">Ajouter</button></form>` : ''}</div>
      <div class="card"><h2>Exercices</h2><ul class="list">${S.ov.exercises.map((x) => `<li class="row"><div class="grow"><span class="title">${esc(x.label)}</span><small>${esc(x.start)} → ${esc(x.end)}</small></div>
        <span class="pill ${x.status === 'ouvert' ? 'terminee' : 'a_faire'}">${x.status === 'ouvert' ? 'Ouvert' : 'Clôturé'}</span>
        ${x.status === 'ouvert' && p.close ? `<button class="btn small" data-act="close-ex" data-id="${esc(x.id)}">Clôturer</button>` : ''}${x.status !== 'ouvert' && p.reopen ? `<button class="btn small" data-act="reopen-ex" data-id="${esc(x.id)}">Rouvrir</button>` : ''}</li>`).join('') || '<li class="muted">Aucun exercice.</li>'}</ul>
        ${canWrite() ? `<form id="ex-add" class="filters" style="margin-top:10px"><label class="inline">Du <input type="date" name="start" required></label><label class="inline">au <input type="date" name="end" required></label><input name="label" placeholder="Nom (facultatif)" maxlength="40"><button class="btn small primary" type="submit" data-act="add-ex">Créer l’exercice</button></form>` : ''}
        <p class="muted tiny">La clôture est réservée aux chefs de mission et au chef de cabinet ; elle exige l’absence de brouillons. Seul le chef de cabinet peut rouvrir un exercice. Chaque action est inscrite dans l’historique.</p></div></div>`;
  }

  // ---------- Événements ----------
  const refreshList = () => (st.sub === 'entries' ? drawEntryList() : Promise.resolve());
  let timer;
  const debounced = (fn) => { clearTimeout(timer); timer = setTimeout(fn, 250); };

  async function onClick(e) {
    const t = e.target.closest('[data-act]'); if (!t) return;
    const act = t.dataset.act; const id = t.dataset.id;
    // Les boutons de soumission des petits formulaires sont gérés ici pour garder un seul point d'entrée.
    if (t.type === 'submit') e.preventDefault();
    try {
      if (act === 'sub') { st.sub = t.dataset.sub; return draw(); }
      if (act === 'init') { await api('/init', { method: 'POST', body: { template: t.dataset.tpl === '1' } }); toast('Comptabilité initialisée.'); return load(); }
      if (act === 'new-entry' || act === 'new-ai') return openForm(null, act === 'new-ai');
      if (act === 'cancel-form') { $('#acc-form').innerHTML = ''; S.editing = null; return; }
      if (act === 'add-line') { $('#ln-body').insertAdjacentHTML('beforeend', lineRow()); return $$('tr.ln .acc').pop().focus(); }
      if (act === 'rm-line') { if ($$('tr.ln').length > 2) t.closest('tr').remove(); recalc(); return; }
      if (act === 'balance-line') {
        if (!S.diff) return;
        $('#ln-body').insertAdjacentHTML('beforeend', lineRow(S.diff > 0 ? { credit: plain(S.diff) } : { debit: plain(-S.diff) }));
        recalc(); return $$('tr.ln .acc').pop().focus();
      }
      if (act === 'save') return save(false);
      if (act === 'save-validate') return save(true);
      if (act === 'ai') return aiSuggest(t);
      if (act === 'view') return viewEntry(await api(`/entries/${enc(id)}`));
      if (act === 'edit') { const full = await api(`/entries/${enc(id)}`); return openForm(full, false); }
      if (act === 'validate') { const r = await api(`/entries/${enc(id)}/validate`, { method: 'POST' }); toast(`Écriture validée : ${r.number}`); return load(); }
      if (act === 'validate-sel') {
        const ids = $$('.sel:checked').map((c) => c.value);
        if (!ids.length) return toast('Cochez les brouillons à valider.');
        const r = await api('/entries/validate-batch', { method: 'POST', body: { ids } });
        const bad = r.results.filter((x) => !x.ok);
        toast(`${r.results.length - bad.length} validée(s)${bad.length ? ` · ${bad.length} refusée(s) : ${bad[0].error}` : ''}`);
        return load();
      }
      if (act === 'del-entry') { if (!confirm('Supprimer ce brouillon ?')) return; await api(`/entries/${enc(id)}`, { method: 'DELETE' }); toast('Brouillon supprimé.'); return load(); }
      if (act === 'reverse') {
        if (!confirm('Extourner cette écriture ? Une écriture inverse, validée, sera créée à la date du jour. L’original reste inchangé.')) return;
        const r = await api(`/entries/${enc(id)}/reverse`, { method: 'POST', body: {} }); toast(`Extourne créée : ${r.number}`); return load();
      }
      if (act === 'to-ledger') { st.ledger.account = t.dataset.acc; st.sub = 'ledger'; return draw(); }
      if (act === 'print') return window.print();
      const csv = { 'csv-ledger': ['ledger', () => ({ account: st.ledger.account, from: st.ledger.from, to: st.ledger.to, drafts: st.ledger.drafts }), 'Grand_livre'], 'csv-balance': ['balance', () => ({ drafts: st.balanceDrafts }), 'Balance'], 'csv-journal': ['journal', () => ({ journal: st.journal.journal, drafts: st.journal.drafts }), 'Journal'] }[act];
      if (csv) return C().downloadPath(`/companies/${enc(S.id)}/accounting/reports/${csv[0]}?${qs({ exercise: st.exercise, ...csv[1](), format: 'csv' })}`, `${csv[2]}_${S.company.name.replace(/[^\w-]+/g, '_')}_${S.ex.label}.csv`);
      if (act === 'add-acc') { const f = t.closest('form'); if (!f.reportValidity()) return; await api('/accounts', { method: 'POST', body: { number: f.elements.number.value, label: f.elements.label.value } }); toast('Compte ajouté.'); return load(); }
      if (act === 'edit-acc') {
        const a = S.accounts.find((x) => x.id === id);
        return C().modal(`<h2>Renommer le compte ${esc(a.number)}</h2><label>Intitulé<input name="label" required maxlength="120" value="${esc(a.label)}"></label><div class="modal-actions"><button class="btn" value="cancel">Annuler</button><button class="btn primary">Enregistrer</button></div>`,
          async (v) => { await api(`/accounts/${enc(id)}`, { method: 'PATCH', body: { label: v.label } }); await load(); });
      }
      if (act === 'toggle-acc') { const a = S.accounts.find((x) => x.id === id); await api(`/accounts/${enc(id)}`, { method: 'PATCH', body: { active: !a.active } }); return load(); }
      if (act === 'del-acc') { if (!confirm('Supprimer ce compte ?')) return; await api(`/accounts/${enc(id)}`, { method: 'DELETE' }); toast('Compte supprimé.'); return load(); }
      if (act === 'add-jnl') { const f = t.closest('form'); if (!f.reportValidity()) return; await api('/journals', { method: 'POST', body: { code: f.elements.code.value, label: f.elements.label.value, type: f.elements.type.value } }); toast('Journal ajouté.'); return load(); }
      if (act === 'toggle-jnl') { const j = S.journals.find((x) => x.id === id); await api(`/journals/${enc(id)}`, { method: 'PATCH', body: { active: !j.active } }); return load(); }
      if (act === 'add-ex') { const f = t.closest('form'); if (!f.reportValidity()) return; await api('/exercises', { method: 'POST', body: { start: f.elements.start.value, end: f.elements.end.value, label: f.elements.label.value } }); toast('Exercice créé.'); return load(); }
      if (act === 'close-ex') {
        if (!confirm('Clôturer cet exercice ? Plus aucune écriture ne pourra y être saisie ni modifiée. Seul le chef de cabinet pourra le rouvrir.')) return;
        await api(`/exercises/${enc(id)}/close`, { method: 'POST' }); toast('Exercice clôturé.'); return load();
      }
      if (act === 'reopen-ex') { if (!confirm('Rouvrir cet exercice clôturé ? L’action sera inscrite dans l’historique.')) return; await api(`/exercises/${enc(id)}/reopen`, { method: 'POST' }); toast('Exercice rouvert.'); return load(); }
    } catch (err) { toast(err.message); }
  }

  async function onChange(e) {
    const t = e.target.closest('[data-chg]'); if (!t) return;
    const k = t.dataset.chg;
    try {
      if (k === 'exercise') { st.exercise = t.value; return load(); }
      if (k === 'flt') { st.entries = { journal: $('#fl-journal').value, status: $('#fl-status').value, q: $('#fl-q').value }; return drawEntryList(); }
      if (k === 'all-drafts') return $$('.sel').forEach((c) => { c.checked = t.checked; });
      if (k === 'ledger') { Object.assign(st.ledger, { account: $('#lg-account').value, from: $('#lg-from').value, to: $('#lg-to').value, drafts: $('#lg-drafts').checked }); return drawLedgerResults(); }
      if (k === 'balance') { st.balanceDrafts = $('#bl-drafts').checked; return drawBalanceResults(); }
      if (k === 'journal') { st.journal = { journal: $('#jr-journal').value, drafts: $('#jr-drafts').checked }; return drawJournalResults(); }
    } catch (err) { toast(err.message); }
  }

  function onInput(e) {
    if (e.target.closest('#en-form') && e.target.matches('.acc, .dbt, .crd')) {
      const tr = e.target.closest('tr');
      if (e.target.matches('.dbt') && e.target.value.trim()) $('.crd', tr).value = ''; // une ligne = débit OU crédit
      if (e.target.matches('.crd') && e.target.value.trim()) $('.dbt', tr).value = '';
      return recalc();
    }
    const k = e.target.dataset.inp;
    if (k === 'flt') debounced(() => { st.entries.q = $('#fl-q').value; drawEntryList().catch((err) => toast(err.message)); });
    if (k === 'ledger') debounced(() => { st.ledger.account = $('#lg-account').value; drawLedgerResults().catch((err) => toast(err.message)); });
    if (k === 'chart-q') drawChartRows();
  }

  function onKey(e) {
    if (e.key !== 'Enter') return;
    const inLine = e.target.closest('#en-form') && e.target.matches('.acc, .dbt, .crd');
    if (e.target.closest('#en-form') && !e.target.matches('textarea')) e.preventDefault();
    if (!inLine) return;
    const rows = $$('tr.ln'); const i = rows.indexOf(e.target.closest('tr'));
    if (i === rows.length - 1) $('#ln-body').insertAdjacentHTML('beforeend', lineRow());
    $$('tr.ln .acc')[i + 1].focus();
  }

  window.CB.accounting = { render };
})();
