# Module graphique Three.js — Arena Engine v0.1

Module `engine/modules/three3d/` : rendu 3D WebGL pour les jeux Arena, à partir du monde du moteur.
Il respecte le contrat de module (`MODULE-CONTRACT.md`) : `id`, `dependencies: []`, `init` asynchrone,
`frame`, `destroy` synchrone et idempotent. Le module ne crée aucune boucle : le rendu a lieu dans la phase `frame`
du moteur, après la mise à jour des instantanés.

Statut : **v0.1, non validé dans un navigateur réel**. Voir « Ce qui n'est pas vérifié ».

## Utilisation

```js
import { v1 } from '../engine/index.js';
import { createThree3D } from '../engine/modules/three3d/index.js';

const session = v1.create(container, null, {
  modules: [() => createThree3D({ quality: 'auto', background: '#87ceeb' })]
});
await session.start({
  setup(sim) {
    sim.world.createEntity({
      position: [0, 2, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      components: { render3d: { geometry: 'box', size: [1, 1, 1], color: '#4488ff', visible: true } }
    });
  },
  mount(view) {
    const renderer = view.services.get('render3d');
    renderer.camera.setPosition([0, 5, 10]);
    renderer.camera.lookAt([0, 0, 0]);
  }
});
```

Le conteneur (`container`) doit être positionné (`position: relative` ou `absolute`) : le module y ajoute une bande
absolue qui commence **56 px** sous le haut du conteneur, réservés au Studio. Rien n'est dessiné dans cette bande.

`createThree3D(options)` ne charge **aucun** code Three.js. Le chargement a lieu à `init`, depuis les fichiers
vendorisés (voir « Dépendances »).

## Conventions

- Y vers le haut ; distances en mètres ; angles en radians ; rotation Euler **XYZ** (`rotation` de l'entité).
- Un plan (`plane`) est **horizontal** (normale +Y), taille `[largeur, profondeur]`.
- Les entités ne contiennent aucun objet Three.js. Le module tient une correspondance interne identifiant → groupe.
- Le rendu ne modifie jamais le monde : il lit `view.world` (instantanés immuables).

## Composant `render3d`

| Champ | Défaut | Description |
|---|---|---|
| `geometry` | `"box"` | `box`, `sphere`, `plane`, `cylinder`, `cone`, `custom`, `gltf` |
| `size` | selon forme | box `[x,y,z]` = `[1,1,1]` ; sphere `[rayon]` = `[0.5]` ; plane `[l,p]` = `[1,1]` ; cylinder `[rayonHaut, rayonBas, hauteur]` = `[0.5,0.5,1]` ; cone `[rayon, hauteur]` = `[0.5,1]`. Tous les nombres sont strictement positifs. |
| `color` | `"#ffffff"` | `#rrggbb` |
| `visible` | `true` | |
| `roughness`, `metalness` | `0.8`, `0` | Matériau standard, dans `[0,1]` |
| `opacity` | `1` | Dans `[0,1]` ; < 1 active la transparence |
| `emissive` | `"#000000"` | |
| `wireframe`, `doubleSided`, `flatShading` | `false` | |
| `castShadow`, `receiveShadow` | `false` | Effectifs seulement si les ombres sont activées (`setShadows`) |
| `texture` | — | `{ type: "checker", size: 2..256, colors: [c1, c2], repeat: [x, y] }` (procédurale) ou `{ url, repeat }` (même origine) |
| `vertices`, `indices`, `normals` | — | Pour `custom` : `vertices` = liste plate de triplets, multiple de 9 (triangles entiers), au plus 200 000 sommets ; `indices` optionnels ; `normals` optionnels (sinon calculées) |
| `url` | — | Pour `gltf` : fichier `.gltf`/`.glb` de même origine, relatif à `assetBase` |

Toute valeur invalide (champ inconnu, type, plage) : **avertissement** via `onWarning`, objet masqué, session intacte.
La validation est refaite à chaque changement du composant.

Les changements de composant reconstruisent l'apparence : les ressources partagées (géométries, matériaux, textures)
sont **acquises avant** la libération des anciennes, pour éviter les recréations inutiles.

### Ressources partagées et libération

Les géométries de primitives, les matériaux et les textures sont mis en cache par clé et comptés par entité.
Quand la dernière entité qui les utilise disparaît (ou change), la ressource est libérée (`dispose`).
Les géométries `custom` appartiennent à l'entité. Les GLTF sont libérés entièrement (géométries, matériaux, textures).
À la destruction de la session, tout est libéré et le canvas retiré du DOM.

## Lumières

```js
const id = renderer.lights.create({ type: 'point', color: '#ffb36b', intensity: 4, position: [0, 3, 0], distance: 12, castShadow: true });
renderer.lights.remove(id);      // true si supprimée, false si inconnue
renderer.lights.ids();           // identifiants existants
renderer.lights.defaults;        // identifiants des lumières par défaut
```

| Type | Champs |
|---|---|
| `ambient` | `color`, `intensity` (défaut 0.5) |
| `directional` | `color`, `intensity`, `position`, `target` (défaut `[0,0,0]`), `castShadow`, `shadowExtent` (demi-côté d'ombre, défaut 20) |
| `point` | `color`, `intensity`, `position`, `distance` (0 = infinie), `decay` (défaut 2), `castShadow` |

Les lumières par défaut (`defaultLights: true`, option par défaut) sont une ambiante et une directionnelle projetant
des ombres. Désactivables avec `defaultLights: false`. Les identifiants sont numériques, croissants, non recyclés.
La suppression libère l'ombre et la lumière.

## Caméra

```js
renderer.camera.setPosition([0, 5, 10]);   // annule le suivi
renderer.camera.lookAt([0, 0, 0]);         // annule le suivi
renderer.camera.follow(entityId, [0, 5, 10]); // décalage monde ; l'orientation vise l'entité
renderer.camera.unfollow();
renderer.camera.setProjection({ type: 'orthographic', size: 12 }); // size = hauteur visible en mètres
renderer.camera.setProjection({ type: 'perspective', fov: Math.PI / 3, near: 0.1, far: 1000 });
renderer.camera.state();                   // { type, position, fov, size, follow }
```

- `follow` sur une entité **jamais vue** attend son apparition. Si l'entité suivie **disparaît après avoir été vue**,
  le suivi s'arrête automatiquement (`state().follow` vaut `null`).
- Changer de projection conserve la position et l'orientation.
- `fov` est en radians (converti en degrés pour Three.js).

## Qualité, résolution et ombres

```js
renderer.setQuality('low' | 'medium' | 'high' | 'auto');
renderer.setBackground('#87ceeb');
renderer.setFog({ color: '#87ceeb', near: 20, far: 80 }); // ou renderer.setFog(null)
renderer.setShadows({ enabled: true, type: 'pcf', mapSize: 1024 }); // type : basic | pcf | vsm
renderer.resize();                         // force la mesure du conteneur
```

| Niveau | Ratio de pixels max | Taille d'ombre max | Antialias |
|---|---|---|---|
| `low` | 1 | 512 | non |
| `medium` | 1,5 | 1024 | oui |
| `high` | 2 | 2048 | oui |

- Le ratio réel est `min(devicePixelRatio, plafond)`.
- `auto` démarre en `medium`, descend d'un niveau si la fréquence moyenne sur 2 s est < 40 images/s,
  remonte jusqu'à `high` si elle est > 55 ; délai de 4 s entre deux changements.
- **L'antialiasing est fixé à la création** (niveau initial) ; les autres réglages s'appliquent en direct.
- Le redimensionnement est signalé par `ResizeObserver` quand il existe, et de toute façon re-mesuré toutes les 30 images.

## Statuts et erreurs

`renderer.status` ou `onStatus(status, detail)` :

| Statut | Signification |
|---|---|
| `loading` | Chargement de Three.js |
| `ready` | Rendu actif |
| `headless` | Pas de conteneur : entités suivies, aucun rendu |
| `unavailable` | WebGL indisponible (`detail` = message) ; la bande est retirée, la simulation continue |
| `context-lost` | Contexte WebGL perdu : rendu suspendu, restauration demandée au navigateur |
| `error` | Exception pendant le rendu : rendu arrêté, session et monde intacts (`onError` reçoit l'erreur) |
| `destroyed` | Module détruit |

Perte de contexte : `preventDefault` est appelé pour permettre la restauration ; à la restauration, les ressources
GPU sont réinitialisées (`dispose` des objets partagés) et le rendu reprend.

`onWarning(message)` reçoit les entités invalides et les actifs refusés ou non chargés.

Les mutateurs (`camera.*`, `lights.*`, `setQuality`, `setBackground`, `setFog`, `setShadows`, `resize`) lèvent une
erreur après destruction.

## Destruction

`destroy` est synchrone et idempotent. Il arrête les écouteurs et l'observateur de taille, supprime les entités,
les lumières et les ressources du pool, appelle `renderer.dispose()` et `forceContextLoss()`, puis retire la bande du DOM.
Une destruction pendant `init` (chargement en cours) n'alloue rien : le chargement tardif est ignoré.
Un chargement GLTF tardif est libéré à son arrivée.

## Authenticité des actifs

Les textures et les GLTF sont refusés s'ils ne sont **pas de la même origine** que `assetBase` (ou que la page).
Aucun CDN n'est sollicité. L'origine opaque (`null`, fichiers locaux) est refusée. Les données de l'entité sont vérifiées
par le module, mais le moteur ne garantit pas l'origine des messages réseau.

## Options

| Option | Défaut | Description |
|---|---|---|
| `quality` | `"auto"` | Niveau initial ou `auto` |
| `background` | `"#87ceeb"` | Couleur de fond |
| `fog` | `null` | `{ color, near, far }` |
| `shadows` | `{ enabled: false, type: "pcf", mapSize: 1024 }` | |
| `defaultLights` | `true` | Ambiante + directionnelle |
| `camera` | perspective, fov π/3, near 0.1, far 1000, size 10 | Projection initiale |
| `assetBase` | origine de la page | Base des textures et GLTF |
| `onStatus`, `onWarning`, `onError` | console | Retours |
| `loadThree` | import vendorisé | Remplacement du chargement de Three.js (intégrations groupées) |
| `createRenderer` | `new WebGLRenderer(params)` | Fabrique du renderer (tests, hôtes spécifiques) |

Options inconnues : `TypeError` à la création.

## Dépendances et empaquetage

- Three.js est **épinglé** à `0.180.0` dans `modules/three3d/manifest.json` (version exacte, sans plage).
- Les fichiers nécessaires sont vendorisés dans `modules/three3d/vendor/three-0.180.0/` :
  `build/three.module.js`, `build/three.core.js`, `examples/jsm/loaders/GLTFLoader.js`,
  `examples/jsm/utils/BufferGeometryUtils.js`, `LICENSE` (MIT). Le manifeste liste leurs empreintes SHA-256 ;
  un test les vérifie.
- Deux fichiers ont été **modifiés** pour fonctionner sans import map : le spécificateur nu `'three'` a été remplacé
  par un chemin relatif vers `build/three.module.js`. Consigné dans `manifest.json`, section `patched`.
- `engine/package.json` n'est pas modifié (contrainte du sujet). Le module déclare ses dépendances dans son propre manifeste.
- Aucun CDN ; aucune connexion réseau n'est requise pour charger le module.
- Le chargement est **paresseux** : `createThree3D()` n'importe rien ; `init` charge le module une seule fois.

## Tests

Fichier : `engine/tests/three3d.test.js` (25 tests). Les 17 tests existants sont conservés.
Commande : `cd engine && npm test`.

Couverture : correspondance entité/objet, transformations (position, rotation XYZ, échelle), suppressions et libération
des ressources, changements d'apparence, formes et géométries personnalisées, validation, lumières, caméra (position,
suivi, arrêt, projections), redimensionnement et bande de 56 px, qualité et adaptation, fond, brouillard, ombres, perte
et restauration de contexte, WebGL indisponible, erreur de rendu, absence de boucle supplémentaire, monde inchangé,
destruction synchrone et idempotente, destruction pendant le chargement, initialisation interrompue, actifs inter-origines,
mode sans DOM, chargement GLTF réel depuis un serveur HTTP local, empreintes des fichiers vendorisés.

Environnement de test : Node 22, Three.js réel pour la scène ; DOM minimal ; renderer factice (`createRenderer`) pour
la boucle de rendu ; `WebGLRenderer` réel uniquement pour vérifier l'échec propre sans contexte WebGL. Un shim
`ProgressEvent` est fourni dans le test GLTF (absent de Node).

## Ce qui n'est pas vérifié

- **Aucun test dans un navigateur réel.** Le rendu WebGL, les ombres, les textures chargées, la perte de contexte
  réelle et la restauration n'ont pas été observés.
- Les textures par URL ne sont pas testées (le chargeur d'image exige un DOM).
- Performances sur téléphone : non mesurées. `view.world.list()` produit des instantanés à chaque image (coût du moteur) ;
  le module recalcule une signature JSON du composant `render3d` de chaque entité à chaque image.
- Le comportement de `WebGLRenderer` après restauration de contexte repose sur la gestion interne de Three.js et sur
  le `dispose` des objets partagés ; à valider.

## Non implémenté

- Animation de squelettes et clips GLTF, matériaux GLTF personnalisés au-delà de leur rendu natif.
- Instanciation (`InstancedMesh`), LOD, culling avancé.
- Post-traitement, environnement HDR, texture vidéo.
- Entrées (raycasting, picking).
- Interpolation de caméra (le suivi est instantané).
- Intégration au Studio HTML et packaging monofichier (le module est un fichier ES par entrée).
- Chargement de textures et GLTF hors même origine.
