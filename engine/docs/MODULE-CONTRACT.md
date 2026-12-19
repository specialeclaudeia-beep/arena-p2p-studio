# Contrat commun des modules v0.1

## Compatibilité et cycle

`ArenaEngine.v1.create(container, net, options)`, `start(rules)` (promesse), `destroy()` (synchrone, idempotent), les fabriques `options.modules` et les hooks historiques restent disponibles. Les modules sont instanciés par fabrique et triés par dépendances ; doublons, absences et cycles échouent avant init. Initialisation dans cet ordre, destruction en ordre inverse. `init` et `setup`/`mount` peuvent être asynchrones ; les autres hooks sont synchrones. Chaque module et règle doit observer `signal`, annuler ses ressources et ignorer les résultats tardifs. `destroy` d'un module doit être idempotent : il est rappelé après un `init` interrompu, pour nettoyer d'éventuelles ressources tardives. Le registre et le monde sont fermés après destruction. Des références déjà conservées par du code utilisateur ne peuvent pas être révoquées.

## Phases et autorité

À chaque image RAF :
1. `input(context, dt)` de tous les modules : acquisition, sur hôte et invité.
2. `messages(context, dt)` de tous les modules : traitement, sur hôte et invité.
3. Pour chaque pas fixe, sur hôte/solo : `step(context, fixedDt)` des modules, puis `rules.step(sim, fixedDt)`.
4. `physics(context, fixedDt)` des modules, sur hôte/solo.
5. `publish(context, fixedDt)` des modules, sur hôte/solo.
6. `frame(context, dt)` des modules puis `rules.frame(view, dt)`, sur tous.

L'ordre des modules dans chaque phase suit le tri des dépendances. Les phases 3–5 sont répétées jusqu'à quatre fois par image selon l'accumulateur, et peuvent ne pas avoir lieu ; les autres ont lieu une seule fois par image. `dt` est exprimé en secondes : temps réel écoulé pour input/messages/frame, 1/60 ou 1/30 pour les pas fixes. Les pas entiers excédentaires sont abandonnés. `rules.setup` est réservé à l'autorité, `rules.mount` à tous. `context.authoritative` indique le rôle. Un module de publication doit limiter lui-même sa cadence réseau ; la phase ne transmet rien automatiquement. `input` et `messages` doivent respecter l'autorité : côté invité, ne faire aucune simulation autoritaire ; côté hôte, valider les messages non fiables.

## Monde

Sur l'autorité, `sim.world.createEntity(descriptor = {})`, `get(id)`, `remove(id)` (booléen), `list()` et `query(tag)` sont disponibles. Les deux dernières renvoient de nouveaux tableaux contenant les entités mutables de la session, par ordre d'insertion. Les identifiants sont des entiers sûrs positifs croissants, non recyclés ; l'identifiant est non modifiable. L'entrée est copiée. Descripteur : champs optionnels `tag` chaîne, `owner` entier sûr ≥ 0, `position`, `rotation`, `scale` vecteurs de 3 nombres finis, `components` objet JSON simple. Par compatibilité A04, seul l'identifiant et les trois vecteurs sont présents par défaut (`[0,0,0]`, `[0,0,0]`, `[1,1,1]`) ; les champs optionnels ne sont ajoutés que s'ils sont fournis. Les champs inconnus, classes, fonctions, cycles, trous dans les tableaux et nombres non finis sont refusés à la création ou au remplacement répliqué. Les composants sont copiés puis profondément gelés : pour les changer, réaffecter un objet JSON complet à `entity.components`.

Les vecteurs, `tag` et `owner` restent librement modifiables après création pour préserver le comportement A04 : leur validité n'est **pas** contrôlée après mutation. Les utilisateurs doivent conserver des vecteurs valides et ne pas ajouter d'objets de moteur ou DOM aux entités. Une mutation invalide peut faire échouer la lecture d'un instantané. Les angles sont en radians, rotation Euler XYZ ; en 2D X vers la droite et Y vers le bas ; en 3D Y vers le haut et distances en mètres. Aucun moteur de rendu ou de physique n'est fourni.

`view.world` et, côté invité, `context.sim.world` n'exposent que `get/list/query`. Ils produisent des instantanés JSON détachés et profondément gelés, pas des références vivantes ; relire pour observer les changements. Un résultat absent vaut `undefined`. Ils ne constituent pas une barrière de sécurité contre un module malveillant disposant d'autres références ou services.

## Réplication interne

`context.replication.replace(records)` est réservé à l'invité et remplace atomiquement tout le monde par les instantanés hôte (`[{ id, ...descriptor }]`). Les identifiants positifs sûrs sont conservés et vérifiés, y compris les doublons. Un état invalide ne change rien. Les IDs précédemment observés ne sont pas réutilisés pour les créations locales internes ; l'hôte peut réintroduire un ID dans un état ultérieur. L'appel est interdit après destruction et sur l'hôte. Les références d'anciennes entités et anciens instantanés deviennent périmées après remplacement. C'est un mécanisme interne, pas un transport, ni une validation d'authenticité, ni une protection contre les messages périmés : un futur module réseau doit vérifier l'origine, l'ordre, la taille et le contenu des messages.

## Services

`context.services.provide(name, service)` enregistre une valeur non `undefined` sous une chaîne non vide ; les doublons échouent. `get(name)` renvoie la valeur ou `undefined`, `has(name)` teste la présence. `sim.services` et `view.services` n'exposent que `get` et `has`. Le registre est propre à chaque session et vidé/fermé à la destruction. L'accès au registre est en lecture seule depuis sim/view, mais **les objets de service eux-mêmes ne sont ni copiés ni gelés** : leurs droits et leur cycle de vie appartiennent aux modules fournisseurs.
