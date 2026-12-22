import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

// Environnement isolé : données dans le dossier temporaire, Gemini simulé (aucun appel réseau réel).
process.env.VERCEL = '1';
process.env.SESSION_SECRET = 'test-secret';
process.env.GEMINI_API_KEY = 'test-key-not-real';
process.env.AI_RATE_LIMIT_PER_HOUR = '30';
fs.rmSync(path.join(os.tmpdir(), 'comptabot'), { recursive: true, force: true });
const require = createRequire(import.meta.url);
const app = require('../src/server.js');
const server = app.listen(0);
const B = `http://localhost:${server.address().port}/api`;

const realFetch = globalThis.fetch;
let geminiHandler = () => ({ status: 503, body: {} });
let lastCall = null;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://generativelanguage.googleapis.com')) {
    lastCall = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
    const out = geminiHandler(lastCall.body);
    return new Response(JSON.stringify(out.body ?? {}), { status: out.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, init);
};
const geminiSays = (text) => ({ body: { candidates: [{ content: { parts: [{ text: typeof text === 'string' ? text : JSON.stringify(text) }] } }] } });

const Y = new Date().getFullYear();
const dt = (md) => `${Y}-${md}`;

test('API : dossiers, comptabilité, IA, droits', async (t) => {
  t.after(() => server.close());
  let fails = 0;
const tok = {};
const login = async (u) => (tok[u] = (await (await fetch(`${B}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${u}@comptabot.demo`, password: 'demo1234' }) })).json()).token);
const call = async (u, method, path, body, raw) => {
  const r = await fetch(`${B}${path}`, { method, headers: { Authorization: `Bearer ${tok[u]}`, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  if (raw) { const buf = Buffer.from(await r.arrayBuffer()); return { status: r.status, text: buf.toString('utf8'), bom: buf.subarray(0, 3).toString('hex'), headers: r.headers }; }
  const j = await r.json().catch(() => ({}));
  if (Array.isArray(j)) { j.status = r.status; return j; }
  return { ...j, entryStatus: j.status, status: r.status };
};
const check = (name, cond, extra = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : ' -> ' + extra}`); if (!cond) fails++; };
for (const u of ['kolo', 'fatou', 'marcio', 'jonathan', 'admin']) await login(u);
const C = '/companies/co1';

// --- Dossiers
let r = await call('fatou', 'POST', `${C}/folders`, { name: 'Contrats 2026', rubrique: '01' });
check('assistant crée un dossier', r.status === 201, JSON.stringify(r)); const f1 = r.id;
r = await call('fatou', 'POST', `${C}/folders`, { name: 'Sous dossier', parentId: f1 });
check('sous-dossier hérite de la rubrique', r.status === 201 && r.rubrique === '01', JSON.stringify(r)); const f2 = r.id;
r = await call('fatou', 'POST', `${C}/folders`, { name: '../../etc/passwd', rubrique: '01' });
check('nom dangereux assaini', r.status === 201 && !/[\/]/.test(r.name), JSON.stringify(r));
r = await call('fatou', 'POST', `${C}/folders`, { name: 'contrats 2026', rubrique: '01' });
check('doublon de nom idempotent', r.status === 200 && r.existed && r.id === f1, JSON.stringify(r));
r = await call('fatou', 'POST', `${C}/folders`, { name: 'X', rubrique: '99' });
check('rubrique invalide refusée', r.status === 400);
let fd = new FormData(); fd.append('folderId', f2); fd.append('file', new Blob(['%PDF-1.4 contrat'], { type: 'application/pdf' }), 'Contrat bail.pdf');
r = await call('fatou', 'POST', `${C}/documents`, fd);
check('upload dans un sous-dossier (rubrique suit le dossier)', r.status === 201 && r.rubrique === '01' && r.folderId === f2, JSON.stringify(r)); const d1 = r.id;
r = await call('kolo', 'GET', `${C}/documents?folderId=${f2}`); check('liste filtrée par dossier', r.length === 1 || (Array.isArray(r) && r.length === 1), JSON.stringify(r));
r = await call('kolo', 'GET', `${C}/documents?folderId=root&rubrique=01`); check('racine de la rubrique vide', Array.isArray(r) && r.length === 0, JSON.stringify(r));
r = await call('jonathan', 'DELETE', `${C}/folders/${f2}`); check('dossier non vide : suppression refusée', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'PATCH', `${C}/documents/${d1}`, { folderId: f1 }); check('déplacement vers un autre dossier', r.status === 200 && r.folderId === f1, JSON.stringify(r));
r = await call('kolo', 'PATCH', `${C}/documents/${d1}`, { folderId: f2, rubrique: '02' }); check('dossier d\'une autre rubrique refusé', r.status === 400, JSON.stringify(r));
r = await call('kolo', 'DELETE', `${C}/folders/${f2}`); check('dossier vide supprimé (créateur autre : refusé pour kolo)', r.status === 403, JSON.stringify(r));
r = await call('jonathan', 'DELETE', `${C}/folders/${f2}`); check('dossier vide supprimé par un responsable', r.status === 200, JSON.stringify(r));

// --- Comptabilité : droits
r = await call('fatou', 'GET', `${C}/accounting`); check('assistant : comptabilité interdite', r.status === 403, JSON.stringify(r));
r = await call('kolo', 'GET', '/companies/co3/accounting'); check('comptable non affecté : 404', r.status === 404, JSON.stringify(r));
r = await call('kolo', 'GET', `${C}/accounting`); check('non initialisée', r.status === 200 && r.initialized === false, JSON.stringify(r));
r = await call('admin', 'POST', `${C}/accounting/init`, {}); check('admin : lecture seule (init refusé)', r.status === 403, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/init`, {}); check('initialisation', r.status === 201, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/init`, {}); check('ré-initialisation refusée', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'GET', `${C}/accounting`); check('plan, journaux et exercice créés', r.accountCount > 40 && r.journalCount === 8 && r.exercise?.status === 'ouvert', JSON.stringify(r).slice(0, 300)); const X = r.exercise.id;
r = await call('kolo', 'POST', `${C}/accounting/accounts`, { number: '6051', label: 'Fournitures de bureau' }); check('compte personnalisé', r.status === 201, JSON.stringify(r)); const acc = r.id;
r = await call('kolo', 'POST', `${C}/accounting/accounts`, { number: '6051', label: 'x' }); check('compte en double refusé', r.status === 409);
r = await call('kolo', 'POST', `${C}/accounting/accounts`, { number: '0abc', label: 'x' }); check('numéro invalide refusé', r.status === 400);

// --- Saisie
const e1 = { journal: 'AC', date: dt('12-10'), pieceRef: 'F-100', label: 'Achat fournitures', lines: [{ account: '6051', debit: '118 000' }, { account: '401', credit: '118000' }] };
r = await call('kolo', 'POST', `${C}/accounting/entries`, { ...e1, lines: [{ account: '6051', debit: '100' }, { account: '401', credit: '99' }] }); check('déséquilibrée refusée', r.status === 400 && /déséquilibrée/.test(r.error), JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries`, { ...e1, lines: [{ account: '9999', debit: '100' }, { account: '401', credit: '100' }] }); check('compte inconnu refusé', r.status === 400, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries`, { ...e1, lines: [{ account: '6051', debit: '12,5' }, { account: '401', credit: '12,5' }] }); check('décimales refusées en XOF', r.status === 400, JSON.stringify(r));
r = await call('fatou', 'POST', `${C}/accounting/entries`, e1); check('assistant ne saisit pas', r.status === 403);
r = await call('kolo', 'POST', `${C}/accounting/entries`, e1); check('brouillon créé', r.status === 201 && r.status !== 400 && r.total === 118000 && r.number === '', JSON.stringify(r)); const en1 = r.id;
r = await call('kolo', 'GET', `${C}/accounting/reports/balance`); check('balance sans brouillon vide', r.rows?.length === 0, JSON.stringify(r).slice(0, 200));
r = await call('kolo', 'GET', `${C}/accounting/reports/balance?drafts=1`); check('balance provisoire avec brouillon', r.rows?.length === 2 && r.provisional === true && r.balanced, JSON.stringify(r).slice(0, 200));
r = await call('kolo', 'PATCH', `${C}/accounting/entries/${en1}`, { ...e1, label: 'Achat fournitures de bureau' }); check('brouillon modifiable', r.status === 200 && /bureau/.test(r.label), JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries/${en1}/validate`); check('validation + numéro', r.status === 200 && r.number === `AC-${Y}-00001`, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries/${en1}/validate`); check('double validation refusée', r.status === 400, JSON.stringify(r));
r = await call('kolo', 'PATCH', `${C}/accounting/entries/${en1}`, e1); check('écriture validée non modifiable', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'DELETE', `${C}/accounting/entries/${en1}`); check('écriture validée non supprimable', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries`, { journal: 'BQ', date: dt('12-15'), pieceRef: 'VIR-1', label: 'Règlement fournisseur', lines: [{ account: '401', debit: '118000' }, { account: '521', credit: '118000' }] }); const en2 = r.id;
r = await call('kolo', 'POST', `${C}/accounting/entries`, { journal: 'VT', date: dt('12-16'), pieceRef: 'FV-7', label: 'Vente de marchandises', lines: [{ account: '411', debit: '500000' }, { account: '701', credit: '500000' }] }); const en3 = r.id;
r = await call('kolo', 'POST', `${C}/accounting/entries/validate-batch`, { ids: [en2, en3, 'inconnu'] }); check('validation par lot', r.results?.filter((x) => x.ok).length === 2 && r.results[2].ok === false, JSON.stringify(r));

r = await call('kolo', 'GET', `${C}/accounting/reports/balance`);
const row = (n) => r.rows.find((x) => x.number === n);
check('balance équilibrée', r.balanced && r.totals.debit === 118000 + 118000 + 500000, JSON.stringify(r.totals));
check('soldes : fournisseur soldé, client débiteur, banque créditrice', !row('401').balanceDebit && !row('401').balanceCredit && row('411').balanceDebit === 500000 && row('521').balanceCredit === 118000, JSON.stringify(r.rows));
r = await call('kolo', 'GET', `${C}/accounting/reports/ledger?account=401`);
check('grand livre 401 : 2 lignes, solde progressif', r.accounts?.[0]?.lines.length === 2 && r.accounts[0].lines[1].balance === 0 && r.accounts[0].lines[0].balance === -118000, JSON.stringify(r).slice(0, 400));
r = await call('kolo', 'GET', `${C}/accounting`); check('indicateurs', r.summary.produits === 500000 && r.summary.charges === 118000 && r.summary.resultat === 382000 && r.summary.tresorerie === -118000, JSON.stringify(r.summary));
check('contrôle banque créditrice signalé', r.checks.some((c) => c.id === 'abn_521'), JSON.stringify(r.checks));

// --- Extourne
r = await call('kolo', 'POST', `${C}/accounting/entries/${en3}/reverse`, {}); check('extourne', r.status === 201 && new RegExp(`^VT-${Y}-`).test(r.number), JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries/${en3}/reverse`, {}); check('double extourne refusée', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'GET', `${C}/accounting/reports/balance`); check('après extourne : 411 et 701 soldés', !r.rows.find((x) => x.number === '411').balanceDebit && !r.rows.find((x) => x.number === '701').balanceCredit && r.balanced, JSON.stringify(r.rows));

// --- Exports
r = await call('kolo', 'GET', `${C}/accounting/reports/balance?format=csv`, null, true);
check('export CSV balance', r.status === 200 && /text\/csv/.test(r.headers.get('content-type')) && r.bom === 'efbbbf' && r.text.includes('Compte;Libellé') && /TOTAL/.test(r.text), r.text.slice(0, 200));
r = await call('kolo', 'GET', `${C}/accounting/reports/ledger?format=csv`, null, true); check('export CSV grand livre', r.status === 200 && /Fournisseurs/.test(r.text));
r = await call('kolo', 'GET', `${C}/accounting/reports/journal?journal=AC`); check('journal AC', r.entries?.length === 1, JSON.stringify(r).slice(0, 200));

// --- Clôture
await call('kolo', 'POST', `${C}/accounting/entries`, { journal: 'OD', date: dt('12-20'), label: 'Brouillon', lines: [{ account: '601', debit: '10' }, { account: '571', credit: '10' }] });
r = await call('kolo', 'POST', `${C}/accounting/exercises/${X}/close`); check('comptable ne clôture pas', r.status === 403, JSON.stringify(r));
r = await call('jonathan', 'POST', `${C}/accounting/exercises/${X}/close`); check('clôture refusée avec brouillon', r.status === 409, JSON.stringify(r));
r = await call('kolo', 'GET', `${C}/accounting/entries?status=brouillon`); for (const e of r) await call('kolo', 'DELETE', `${C}/accounting/entries/${e.id}`);
r = await call('jonathan', 'POST', `${C}/accounting/exercises/${X}/close`); check('clôture par chef de mission', r.status === 200, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries`, e1); check('saisie refusée sur exercice clôturé', r.status === 400 && /clôturé/.test(r.error), JSON.stringify(r));
r = await call('jonathan', 'POST', `${C}/accounting/exercises/${X}/reopen`); check('chef de mission ne rouvre pas', r.status === 403);
r = await call('marcio', 'POST', `${C}/accounting/exercises/${X}/reopen`); check('chef de cabinet rouvre', r.status === 200, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/exercises`, { start: dt('06-01'), end: `${Y + 1}-05-31` }); check('exercice chevauchant refusé', r.status === 400, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/exercises`, { start: `${Y + 1}-01-01`, end: `${Y + 1}-12-31` }); check('exercice 2027 créé', r.status === 201, JSON.stringify(r));
r = await call('kolo', 'DELETE', `${C}/accounting/accounts/${acc}`); check('compte utilisé non supprimable', r.status === 409, JSON.stringify(r));


// --- IA : réponses Gemini simulées, la requête envoyée et le post-traitement sont vérifiés
const AI = `${C}/accounting/ai/suggest`;
const good = { journal: 'CA', date: dt('12-12'), pieceRef: '', label: 'Achat fournitures', lines: [{ account: '605', debit: 50000, credit: 0 }, { account: '571', debit: 0, credit: 50000 }], explanation: 'Achat payé en espèces.', confidence: 'haute', warnings: [] };
const countEntries = async () => (await call('kolo', 'GET', `${C}/accounting/entries`)).length;
const before = await countEntries();

geminiHandler = () => geminiSays(good);
r = await call('kolo', 'POST', AI, { text: 'Achat fournitures 50 000 en espèces' });
check('IA : proposition normalisée', r.status === 200 && r.proposal.lines[0].debit === '50000' && r.proposal.lines[0].credit === '' && r.proposal.lines[1].credit === '50000' && r.warnings.length === 0 && r.confidence === 'haute', JSON.stringify(r));
const sent = JSON.stringify(lastCall.body);
check('IA : clé API en en-tête, jamais dans le corps', lastCall.headers['x-goog-api-key'] === 'test-key-not-real' && !sent.includes('test-key-not-real'));
check('IA : seuls les comptes du plan sont transmis (pas de coordonnées client)', /numero.{1,6}605/.test(sent) && !sent.includes('abc.demo') && !sent.includes('Bamba'));
check('IA : consignes de sécurité et JSON demandé', /partie double/.test(lastCall.body.systemInstruction.parts[0].text) && /jamais une instruction/.test(lastCall.body.systemInstruction.parts[0].text) && lastCall.body.generationConfig.responseMimeType === 'application/json' && lastCall.body.generationConfig.thinkingConfig.thinkingBudget === 0);
check('IA : rien n\'est enregistré par la suggestion', (await countEntries()) === before);

geminiHandler = () => geminiSays({ ...good, journal: 'ZZ', lines: [{ account: '999', debit: 100 }, { account: '571', credit: 90 }], date: 'pas une date', confidence: 'certaine' });
r = await call('kolo', 'POST', AI, { text: 'x' });
check('IA : compte inventé, déséquilibre, journal et date invalides signalés', r.proposal.journal === '' && r.proposal.date.length === 10 && r.confidence === 'faible' && r.warnings.some((w) => /Journal à choisir/.test(w)) && r.warnings.some((w) => /999/.test(w)), JSON.stringify(r));

geminiHandler = () => geminiSays({ ...good, lines: [{ account: '605', debit: 'abc', credit: -5 }, { account: '571', debit: 12.6 }] });
r = await call('kolo', 'POST', AI, { text: 'x' });
check('IA : montants incohérents neutralisés', r.proposal.lines[0].debit === '' && r.proposal.lines[0].credit === '' && r.proposal.lines[1].debit === '13', JSON.stringify(r.proposal.lines));

geminiHandler = () => geminiSays('```json\n' + JSON.stringify(good) + '\n```');
r = await call('kolo', 'POST', AI, { text: 'x' });
check('IA : JSON entouré de balises Markdown accepté', r.status === 200 && r.proposal.label === 'Achat fournitures', JSON.stringify(r));

geminiHandler = () => geminiSays('Désolé, je ne peux pas.');
r = await call('kolo', 'POST', AI, { text: 'x' });
check('IA : réponse non JSON -> erreur propre', r.status === 502 && /indisponible/.test(r.error), JSON.stringify(r));
geminiHandler = () => ({ status: 500, body: {} });
r = await call('kolo', 'POST', AI, { text: 'x' });
check('IA : Gemini en panne -> erreur propre, saisie manuelle possible', r.status === 502 && /manuellement/.test(r.error), JSON.stringify(r));
r = await call('kolo', 'POST', AI, {}); check('IA : demande vide refusée', r.status === 400);
r = await call('fatou', 'POST', AI, { text: 'x' }); check('IA : assistant refusé', r.status === 403);

// Pièce justificative : PDF transmis en base64 ; format non analysable refusé
geminiHandler = () => geminiSays(good);
let fdp = new FormData(); fdp.append('rubrique', '02'); fdp.append('file', new Blob(['%PDF-1.4 facture 118000'], { type: 'application/pdf' }), 'facture.pdf');
const pdf = await call('kolo', 'POST', `${C}/documents`, fdp);
r = await call('kolo', 'POST', AI, { text: '', documentId: pdf.id });
const inline = lastCall.body.contents[0].parts.find((p) => p.inlineData);
check('IA : pièce PDF transmise', r.status === 200 && inline?.inlineData.mimeType === 'application/pdf' && Buffer.from(inline.inlineData.data, 'base64').toString().includes('facture 118000'), JSON.stringify(r));
fdp = new FormData(); fdp.append('rubrique', '02'); fdp.append('file', new Blob(['x']), 'note.docx');
const docx = await call('kolo', 'POST', `${C}/documents`, fdp);
r = await call('kolo', 'POST', AI, { documentId: docx.id }); check('IA : docx non analysable refusé', r.status === 400 && /analysée/.test(r.error), JSON.stringify(r));
r = await call('kolo', 'POST', AI, { documentId: 'inconnu' }); check('IA : pièce inconnue refusée', r.status === 400);
r = await call('kolo', 'POST', `${C}/accounting/entries`, { journal: 'CA', date: dt('12-12'), label: 'Avec pièce', documentId: pdf.id, aiSuggested: true, lines: [{ account: '605', debit: '10' }, { account: '571', credit: '10' }] });
check('écriture rattachée à une pièce et marquée IA', r.status === 201 && r.documentId === pdf.id && r.aiSuggested === true, JSON.stringify(r));
r = await call('kolo', 'POST', `${C}/accounting/entries`, { journal: 'CA', date: dt('12-12'), label: 'Pièce étrangère', documentId: 'inconnu', lines: [{ account: '605', debit: '10' }, { account: '571', credit: '10' }] });
check('pièce inexistante refusée à la saisie', r.status === 400, JSON.stringify(r));

// Limite d'appels par heure et par utilisateur
process.env.AI_RATE_LIMIT_PER_HOUR = '2';
const codes = [];
for (let i = 0; i < 3; i++) codes.push((await call('jonathan', 'POST', AI, { text: 'x' })).status);
process.env.AI_RATE_LIMIT_PER_HOUR = '30';
check('IA : limite horaire (2 puis 429)', codes.join() === '200,200,429', codes.join());
r = await call('kolo', 'GET', `${C}/events`); console.log('Historique:', r.slice(0, 6).map((e) => e.label).join(' | '));


  assert.equal(fails, 0, `${fails} vérification(s) en échec`);
});
