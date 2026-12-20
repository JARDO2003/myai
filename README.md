# ComptaBot AI — prototype (phases 1 et 2)

Plateforme de pilotage d'un cabinet comptable avec assistant Gemini, conforme au document de vision.

## Lancer
```bash
npm install
cp .env.example .env     # puis renseigner GEMINI_API_KEY et SESSION_SECRET
npm start                # http://localhost:3000
```
Comptes de démonstration (mot de passe `demo1234`) : marcio@ (chef de cabinet), jonathan@ (chef de mission),
kolo@ (comptable), fatou@ (assistant), admin@ — tous en `@comptabot.demo`.

## Ce qui est implémenté
- Connexion, 5 rôles, droits par dossier et par tâche (`src/access.js`).
- Tableau de bord, tâches (statuts, priorités, échéances), dossiers clients, calendrier, rapports jour/semaine/mois, journal d'activité.
- Détection des oublis par règles fiables (`src/rules.js`) : retard imputable, à surveiller, et dépendance externe
  (tâche en attente d'un document client) distinguée d'un oubli du collaborateur.
- Assistant Gemini appelé uniquement côté serveur (`src/gemini.js`) : contexte filtré par droits, sans coordonnées clients,
  limitation d'appels par heure, réponse de secours par règles locales si Gemini est indisponible.
- Propositions de tâches par l'IA : jamais créées sans validation humaine.
- Validation humaine : un comptable ou un assistant ne peut pas clôturer une tâche, il la passe « À valider ».
- Échéances réglementaires saisies depuis une source validée (champ `source`), jamais générées par l'IA.

## Passage en production (phase 3 et suivantes)
- `src/db.js` (fichier JSON) : réimplémenter ses fonctions avec Firebase Firestore, les collections du document de vision.
- `src/access.js` : remplacer le jeton maison par Firebase Authentication et reproduire les règles dans les Firestore Security Rules.
- Pièces jointes : Firebase Storage. Analyse documentaire par Gemini, rappels planifiés, prédiction des risques : phases 3-4.
- Déploiement : Vercel (convertir `src/server.js` en fonctions ou garder un hébergement Node).
- Ne jamais commiter `.env`.
