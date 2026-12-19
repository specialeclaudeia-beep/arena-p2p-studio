# CORE v0.1 — rapport d'implémentation

Branche : `engine/core-v0.1`. Le commit contenant ce rapport s'identifie avec `git rev-parse HEAD` (un commit ne peut pas contenir son propre identifiant sans en modifier le contenu). Aucun changement à main ni au réseau.

## Livré

Noyau modulaire ES, façade `window.ArenaEngine.v1`, horloge injectable, monde par session, dépendances triées, boucle à pas fixe, autorité hôte/solo, adaptateur explicite pour le contrat `GamePlugin`, types et documentation dans `engine/docs/INTEGRATION.md`. Aucun moteur graphique, physique ou transport.

## Vérification exécutée

Depuis la racine : `cd engine && npm test` ; Node v20.20.2. Résultat : **9 tests réussis, 0 échec, 0 ignoré**. Tests Node sans DOM ni PeerJS : cycle, 60 et 30 Hz, rattrapage, ID et isolation, destruction, échec de module, dépendances, autorité, annulation tardive, adaptateur et erreur de rendu.

## Limites

Aucun test navigateur, réseau réel ou intégration au studio n'a été exécuté. Le dépôt initial présente le contrat du studio sous forme de texte ; aucun hôte exécutable n'y a été identifié. L'adaptateur ES module nécessite une intégration ou un empaquetage par le consommateur. Le moteur ne réplique pas l'état des invités. L'annulation des opérations asynchrones est coopérative ; `destroy` des modules doit être idempotent, et les règles doivent gérer leurs ressources via le signal. L'API des entités est provisoire et n'est pas une spécification publique consolidée. Voir la documentation pour les détails.
