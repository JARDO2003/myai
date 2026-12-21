// Configuration métier du module « Entreprises clientes ».
// Tout ce qui dépend du pays est ici pour pouvoir ajouter d'autres pays de la CEDEAO
// sans toucher au reste du code. Aucun taux ni règle fiscale n'est codé ici : ils relèveront
// du référentiel fiscal administrable (priorité 5 du cahier des charges).

const RUBRIQUES = [
  { id: '01', label: 'Identité et documents juridiques', hint: 'Pièces d’identité, statuts, RCCM, identifiant fiscal, autorisations, contrats' },
  { id: '02', label: 'Documents clients', hint: 'Factures, reçus, relevés bancaires, bons de commande et de livraison' },
  { id: '03', label: 'Comptabilité', hint: 'Journaux, écritures, grand livre, balance, états financiers, rapprochements' },
  { id: '04', label: 'Fiscalité', hint: 'Déclarations, justificatifs de paiement, quittances, courriers fiscaux' },
  { id: '05', label: 'Social et personnel', hint: 'Salariés, contrats, bulletins de paie, déclarations et cotisations' },
  { id: '06', label: 'Rapports et missions', hint: 'Rapports, comptes rendus, observations, correspondances' },
  { id: '07', label: 'Archives', hint: 'Exercices précédents, anciennes déclarations, dossiers clôturés' },
];
const RUBRIQUE_IDS = RUBRIQUES.map((r) => r.id);
const TO_CLASSIFY = 'a_classer'; // dépôt dont le classement reste à confirmer

const COUNTRIES = {
  CI: {
    name: 'Côte d’Ivoire',
    currency: 'XOF',
    accountingFramework: 'SYSCOHADA révisé',
    legalForms: ['Entreprise individuelle', 'SARL', 'SARL unipersonnelle', 'SA', 'SAS', 'SAS unipersonnelle', 'SNC', 'SCS', 'GIE', 'Association', 'Autre'],
    // Champs dont l'absence est signalée comme « à compléter » (non bloquant : une entreprise en création n'a pas encore ses numéros).
    completenessFields: ['rccm', 'idu', 'taxId', 'taxOffice', 'manager'],
  },
};

const STATUSES = { en_creation: 'En création', actif: 'Actif', en_attente: 'En attente', archive: 'Archivé' };

const FIELDS = {
  name: { label: 'Dénomination sociale', type: 'text', max: 150, required: true },
  tradeName: { label: 'Nom commercial', type: 'text', max: 150 },
  legalForm: { label: 'Forme juridique', type: 'legalForm', max: 60, required: true },
  sector: { label: 'Secteur d’activité', type: 'text', max: 100 },
  activity: { label: 'Description de l’activité', type: 'textarea', max: 1000 },
  creationDate: { label: 'Date de création', type: 'date' },
  address: { label: 'Adresse du siège social', type: 'textarea', max: 300 },
  phone: { label: 'Téléphone', type: 'text', max: 40 },
  email: { label: 'Adresse électronique', type: 'email', max: 120 },
  country: { label: 'Pays d’implantation', type: 'country', required: true },
  currency: { label: 'Devise', type: 'text', max: 10, required: true },

  rccm: { label: 'RCCM', type: 'text', max: 60 },
  idu: { label: 'Identifiant unique (IDU)', type: 'text', max: 60 },
  taxId: { label: 'Identifiant fiscal', type: 'text', max: 60 },
  taxOffice: { label: 'Centre des impôts compétent', type: 'text', max: 120 },
  manager: { label: 'Dirigeant', type: 'text', max: 120 },
  shareCapital: { label: 'Capital social', type: 'text', max: 40 },
  shareholders: { label: 'Associés et répartition du capital', type: 'textarea', max: 1000 },

  taxRegime: { label: 'Régime fiscal', type: 'text', max: 100 },
  vatRegime: { label: 'Régime de TVA', type: 'text', max: 100 },
  activityStart: { label: 'Début d’activité', type: 'date' },
  obligationsPeriod: { label: 'Périodicité des obligations', type: 'text', max: 100 },
  fiscalYearEnd: { label: 'Clôture de l’exercice (jour/mois)', type: 'text', max: 20 },
  accountingSystem: { label: 'Système comptable', type: 'text', max: 100 },
  chartOfAccounts: { label: 'Plan de comptes applicable', type: 'text', max: 100 },
  journals: { label: 'Journaux comptables', type: 'textarea', max: 500 },
};

const SECTIONS = [
  { id: 'identification', label: 'Identification de l’entreprise', fields: ['name', 'tradeName', 'legalForm', 'sector', 'activity', 'creationDate', 'address', 'phone', 'email', 'country', 'currency'] },
  { id: 'legal', label: 'Informations juridiques', fields: ['rccm', 'idu', 'taxId', 'taxOffice', 'manager', 'shareCapital', 'shareholders'] },
  { id: 'fiscal', label: 'Informations fiscales et comptables', fields: ['taxRegime', 'vatRegime', 'activityStart', 'obligationsPeriod', 'fiscalYearEnd', 'accountingSystem', 'chartOfAccounts', 'journals'] },
];
const SENSITIVE_SECTIONS = ['legal', 'fiscal']; // masquées à l'assistant (accès limité aux pièces)

const UPLOAD = {
  maxBytes: 4 * 1024 * 1024, // limite des fonctions serverless Vercel (~4,5 Mo par requête)
  extensions: {
    pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv', txt: 'text/plain',
  },
};

module.exports = { RUBRIQUES, RUBRIQUE_IDS, TO_CLASSIFY, COUNTRIES, STATUSES, FIELDS, SECTIONS, SENSITIVE_SECTIONS, UPLOAD };
