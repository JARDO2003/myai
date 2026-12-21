// Choix automatique du stockage : Firebase si le compte de service est configuré, sinon local.
const useFirebase = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT);
const store = useFirebase ? require('./firebase') : require('./local');
if (!useFirebase && process.env.VERCEL) {
  console.warn('[store] Firebase non configuré : stockage local éphémère (démonstration uniquement).');
}
module.exports = store;
