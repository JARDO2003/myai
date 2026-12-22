# ComptaBot AI — prototype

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

## Module « Entreprises clientes » (priorités 1 et 2 du cahier des charges)
- Ajout d'une entreprise (identification, juridique, fiscal/comptable), champs configurables par pays (`src/companies-config.js`, Côte d'Ivoire pour l'instant).
- Dossier numérique à 7 rubriques : import, consultation, téléchargement, recherche (nom, rubrique, dates), classement à confirmer (« À classer »).
- Historique daté et signé de chaque dossier, jamais effacé. L'assistant n'a accès qu'aux pièces (infos juridiques et fiscales masquées).
- Limite de 4 Mo par fichier (limite des fonctions Vercel). Recherche dans le contenu des documents : pas encore faite.

## Stockage Firebase
Sans `FIREBASE_SERVICE_ACCOUNT`, le stockage est local (éphémère sur Vercel). Pour conserver les données :
1. Console Firebase : créer la base **Firestore** (mode production) et activer **Storage**.
2. Paramètres du projet, puis Comptes de service, puis « Générer une nouvelle clé privée » : un fichier JSON est téléchargé.
3. Dans Vercel (Environment Variables) : `FIREBASE_SERVICE_ACCOUNT` = contenu du JSON, `FIREBASE_STORAGE_BUCKET` = nom du bucket. Redéployer.
4. Publier `firestore.rules` et `storage.rules` (accès direct refusé : tout passe par le backend).
La config web Firebase (`apiKey`, `appId`...) n'est pas utilisée : le serveur utilise le compte de service.
Les utilisateurs et les tâches restent dans le stockage local pour l'instant : à migrer avec l'authentification Firebase.

## Dossiers et comptabilité (nouveau)

**Dossier numérique** : dans chaque entreprise, créer des dossiers et sous-dossiers (5 niveaux max), déplacer des documents, importer un dossier entier du réseau (bouton « Importer un dossier » ; fichiers système ignorés, 300 fichiers max, 4 Mo par fichier sur Vercel).

**Comptabilité** (onglet « Comptabilité », invisible pour l'assistant) :
- plan comptable propre à chaque entreprise (modèle de départ SYSCOHADA **à faire valider par le cabinet**, ou plan vide), journaux, exercices ;
- saisie en partie double, brouillon puis validation (numérotation `JNL-AAAA-00001`), écritures validées non modifiables (correction par extourne) ;
- grand livre, balance, journal : calculés automatiquement à partir des écritures validées, exports CSV, impression ;
- contrôles automatiques (déséquilibres, soldes anormaux, pièces manquantes, doublons) ;
- assistant IA : propose une écriture à partir d'un texte ou d'une pièce (PDF/image). **Jamais enregistrée automatiquement**, validation humaine obligatoire. Les calculs n'utilisent jamais l'IA.
- clôture : chef de mission / chef de cabinet ; réouverture : chef de cabinet seul.

Montants en entiers (XOF sans décimale). Non inclus pour l'instant : bilan, compte de résultat, à-nouveaux automatiques.

**Important** : sans Firebase, les données sont temporaires sur Vercel. Pour la production, configurer `FIREBASE_SERVICE_ACCOUNT` et `FIREBASE_STORAGE_BUCKET` dans les variables Vercel (jamais dans GitHub).

## Tests
`npm test` (moteur comptable + API, Gemini simulé).
