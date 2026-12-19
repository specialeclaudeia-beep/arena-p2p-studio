# Rapport A04B — fondation v0.1

## Références et périmètre

Les objets Git demandés existent localement : Studio `5aa00e96fe7eaf71cd20bb08d486a403a84e53a2` et noyau `17b31ae26c86084acc20aa498e99f498ba075b40`, tous deux descendants de `05830b6`. Ils ont été réunis par un merge dans `engine/foundation-v0.1`. Au contrôle, GitHub ne présentait que `main` à `05830b6` : les deux références étaient locales, non publiées. Le fichier Studio n'a pas été modifié et le réseau historique est intact. Le rapport est inclus dans le commit final dont le SHA est obtenu avec `git rev-parse HEAD`.

## Réalisé

Monde par session avec validation à l'entrée, identifiants stables, lecture en instantanés gelés, remplacement atomique des états invités, services par session, phases documentées, types actualisés ; préservation des hooks existants. Aucun transport, moteur graphique ou physique, packaging monofichier ou intégration au Studio n'est implémenté. Le contrat et les réserves sont dans `MODULE-CONTRACT.md`.

## Vérification

Tests A04 initiaux avant modifications : `cd engine && npm test` — 9 réussis. Après modifications : même commande — 17 réussis, 0 échec. Node v20.20.2. Les nouveaux tests vérifient aussi l'atomicité en cas d'état invalide, les snapshots imbriqués, l'ordre des phases sur hôte/invité et pendant le rattrapage. Aucun navigateur, connexion PeerJS réelle, test d'intégration Studio ni compilation TypeScript n'a été exécuté.

## Limites

Le moteur est en modules ES et n'est pas encore distribuable tel quel comme jeu autonome monofichier. L'accès en lecture aux services ne gèle pas les services eux-mêmes. Les transformations restent mutables sans validation après création pour compatibilité A04. L'annulation asynchrone repose sur la coopération des modules. Aucune défense contre les états réseau falsifiés, obsolètes ou volumineux n'est fournie. Les champs optionnels du descripteur ne sont pas ajoutés par défaut pour conserver la forme des entités A04. La publication GitHub dépend des autorisations disponibles dans l'environnement.
