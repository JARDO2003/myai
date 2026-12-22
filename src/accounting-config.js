// Configuration comptable. AUCUNE règle fiscale ici : seulement une structure de départ
// que le cabinet peut modifier (plan comptable propre à chaque entreprise).

// Nombre de décimales par devise (XOF/XAF : aucune). Les montants sont stockés en entiers (plus petite unité).
const CURRENCY_DECIMALS = { XOF: 0, XAF: 0, GNF: 0, EUR: 2, USD: 2, GHS: 2, NGN: 2 };
const decimalsFor = (currency) => CURRENCY_DECIMALS[currency] ?? 2;

// Modèle de départ inspiré de la structure SYSCOHADA révisé (classes 1 à 7).
// Il s'agit d'un point de départ à valider par le cabinet avec les textes officiels, pas d'un référentiel certifié.
const CHART_TEMPLATE = [
  ['101', 'Capital social'], ['111', 'Réserve légale'], ['118', 'Autres réserves'],
  ['121', 'Report à nouveau créditeur'], ['129', 'Report à nouveau débiteur'],
  ['131', 'Résultat net : bénéfice'], ['139', 'Résultat net : perte'],
  ['162', 'Emprunts et dettes auprès des établissements de crédit'],
  ['213', 'Logiciels'], ['231', 'Bâtiments'], ['241', 'Matériel et outillage'],
  ['244', 'Matériel et mobilier de bureau'], ['245', 'Matériel de transport'],
  ['281', 'Amortissements des immobilisations incorporelles'], ['284', 'Amortissements du matériel'],
  ['311', 'Marchandises'], ['321', 'Matières premières'],
  ['401', 'Fournisseurs'], ['411', 'Clients'], ['421', 'Personnel, avances et acomptes'],
  ['422', 'Personnel, rémunérations dues'], ['431', 'Sécurité sociale'],
  ['441', 'État, impôt sur les bénéfices'], ['4431', 'TVA facturée sur ventes'],
  ['4441', 'TVA due'], ['4452', 'TVA récupérable sur achats'], ['471', 'Compte d’attente'],
  ['521', 'Banques'], ['571', 'Caisse'],
  ['601', 'Achats de marchandises'], ['602', 'Achats de matières premières'], ['605', 'Autres achats'],
  ['622', 'Locations et charges locatives'], ['624', 'Entretien, réparations et maintenance'],
  ['625', 'Primes d’assurance'], ['627', 'Publicité'], ['628', 'Frais de télécommunications'],
  ['631', 'Frais bancaires'], ['632', 'Honoraires et rémunérations d’intermédiaires'],
  ['641', 'Impôts et taxes directs'], ['661', 'Rémunérations du personnel'], ['664', 'Charges sociales'],
  ['671', 'Intérêts des emprunts'], ['681', 'Dotations aux amortissements'],
  ['701', 'Ventes de marchandises'], ['706', 'Services vendus'],
].map(([number, label]) => ({ number, label }));

const JOURNAL_TEMPLATE = [
  { code: 'AC', label: 'Journal des achats', type: 'achats' },
  { code: 'VT', label: 'Journal des ventes', type: 'ventes' },
  { code: 'BQ', label: 'Journal de banque', type: 'banque' },
  { code: 'CA', label: 'Journal de caisse', type: 'caisse' },
  { code: 'SAL', label: 'Journal des salaires', type: 'salaires' },
  { code: 'IMM', label: 'Journal des immobilisations', type: 'immobilisations' },
  { code: 'OD', label: 'Opérations diverses', type: 'od' },
  { code: 'AN', label: 'À-nouveaux', type: 'a_nouveau' },
];

const CLASS_LABELS = {
  1: 'Ressources durables', 2: 'Actif immobilisé', 3: 'Stocks', 4: 'Tiers', 5: 'Trésorerie',
  6: 'Charges', 7: 'Produits', 8: 'Autres charges et produits', 9: 'Engagements hors bilan et analytique',
};

// Comptes de trésorerie : un solde créditeur est anormal (hors découvert bancaire déclaré pour la banque, signalé en simple alerte).
const LIMITS = { maxLines: 40, maxAmount: 1e13, maxLedgerLines: 5000, maxExerciseMonths: 24 };

module.exports = { CURRENCY_DECIMALS, decimalsFor, CHART_TEMPLATE, JOURNAL_TEMPLATE, CLASS_LABELS, LIMITS };
