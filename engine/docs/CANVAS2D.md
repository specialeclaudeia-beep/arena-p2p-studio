# Module Canvas 2D — `render2d` v0.1

Rendu 2D lecture seule pour Arena Game Engine. Le module lit `context.view.world.list()`
à chaque image et ne modifie **jamais** la simulation. Aucune boucle `requestAnimationFrame`
propre : seul le hook `frame()` du noyau dessine. Aucune dépendance externe.

## Emplacement

- Module : `engine/modules/canvas2d/index.js`
- Tests : `engine/tests/canvas2d.test.js`
- Documentation : `engine/docs/CANVAS2D.md`
- Exemple : `engine/examples/canvas2d/`

## Utilisation

```js
import { ArenaEngine } from '...';
import { createCanvas2D } from 'engine/modules/canvas2d/index.js';

ArenaEngine.v1.create(container, net, {
  modules: [() => createCanvas2D()]
});
```

Le service public est enregistré sous `render2d` pendant `init` :

```js
mount(view) {
  const renderer = view.services.get("render2d");
  renderer.camera.setZoom(1.5);
}
```

## Contrat de fabrique

```js
export function createCanvas2D(options = {}) {
  return {
    id: "canvas2d",
    dependencies: [],
    init(context) {},
    frame(context, dt) {},
    destroy(context) {}
  };
}
```

Chaque appel à la fabrique retourne une **instance neuve** : deux sessions partagent
exactement zéro état (caméra, canvas, cache d'images, observateurs).

## Options

| Option | Type | Défaut | Rôle |
| --- | --- | --- | --- |
| `background` | string | `#0c1730` | Couleur de fond |
| `maxPixelRatio` | number | `2` | Densité plafonnée (bornée à 4) |
| `topInset` | number | `56` | Pixels réservés en haut (bouton Studio) |
| `document` | object | global | Injection (tests) |
| `window` | object | global | Injection (tests) |
| `ResizeObserver` | class | global | Injection (tests) |

## Entités et composant `render2d`

Convention : **X vers la droite, Y vers le bas, rotation Z en radians** (cohérent avec le monde A04/A05).

```js
sim.world.createEntity({
  tag: "player",
  owner: 0,
  position: [100, 150, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  components: {
    render2d: { shape: "circle", radius: 20, color: "#4488ff", layer: 0, visible: true }
  }
});
```

Le composant `render2d` est **gelé** (profondément immuable) : ne jamais le modifier
directement — pour changer l'apparence, réaffecter un objet JSON complet à `entity.components`.

Champs communs : `shape`, `color`, `alpha` (0–1), `layer` (entier), `visible` (booléen),
`offsetX`, `offsetY`, `strokeColor`, `lineWidth`, `image` (sprites).

### Formes supportées

| `shape` | Champs spécifiques |
| --- | --- |
| `circle` | `radius` (ou `size`), `strokeColor`, `lineWidth` |
| `rect` / `rectangle` | `width`/`w`, `height`/`h` (ou `size`), `strokeColor`, `lineWidth` |
| `line` | `points` `[[x,y],...]`, ou `x2`/`y2` depuis l'origine ; `lineWidth` |
| `polygon` | `points` `[[x,y],...]` (≥ 3 sommets) ; `strokeColor`, `lineWidth` |
| `text` | `text`, `fontSize`/`size`, `font`, `textAlign`, `textBaseline` |
| `sprite` / `image` | `image` (url), `width`, `height` ; animation ci-dessous |

Si `render2d` est absent, `visible === false`, `shape` inconnu, ou `position` invalide,
l'entité est silencieusement ignorée (aucune erreur de rendu ne tue la session).

## Ordre des calques

Les entités visibles sont triées par `layer` croissant, puis par `id` croissant.
Une entité `layer: 0` est donc dessinée avant `layer: 1`.

## Caméra

```js
renderer.camera.setPosition(x, y);   // recentre la vue ; annule le suivi
renderer.camera.getPosition();       // [x, y]
renderer.camera.setZoom(zoom);       // > 0 ; lève si invalide
renderer.camera.getZoom();
renderer.camera.panBy(dx, dy);       // translation relative
renderer.camera.follow(entityId);    // la caméra suit l'entité à chaque image
renderer.camera.unfollow();
renderer.camera.isFollowing();
renderer.camera.getFollowId();
renderer.camera.reset();             // position 0, zoom 1, pas de suivi
```

## Conversions écran ↔ monde

```js
const [sx, sy] = renderer.worldToScreen(wx, wy);
const [wx, wy] = renderer.screenToWorld(sx, sy);
```

Ces conversions tiennent compte de la position/zoom de la caméra **et** de l'inset
haut (les coordonnées écran sont relatives à la zone de dessin, sous la réserve Studio).

## Sprites et animations simples

Sprites statiques : `shape: "sprite"`, `image` (url), `width`, `height`.

Animation par spritesheet (image unique, frames alignées horizontalement) :

```js
components: {
  render2d: {
    shape: "sprite",
    image: "hero.png",
    frameWidth: 32, frameHeight: 32,
    frameCount: 4, fps: 10, loop: true,
    width: 32, height: 32
  }
}
```

Le module calcule l'index de frame à partir du temps écoulé (`animTime`) ; `loop: false`
fige à la dernière frame. Les images sont mises en cache par URL (une seule `<img>` par URL).
Aucune boucle propre : l'animation avance avec `dt` transmis au `frame()`.

## Adaptations automatiques

- **Redimensionnement** : observe le conteneur via `ResizeObserver` et la fenêtre via
  `resize`/`orientationchange`. `renderer.resize(width, height)` force une taille.
- **Mobile / portrait** : le canvas remplit le conteneur (`touch-action: none`, `box-sizing`).
- **Densité de pixels plafonnée** : `devicePixelRatio` borné à `maxPixelRatio` (défaut 2, max 4)
  pour éviter les canvas géants sur les écrans Retina.
- **Réserve Studio** : les 56 premiers pixels du haut sont laissés libres
  (`topInset`), le canvas est décalé dessous.

## Cycle de vie et nettoyage

- `init` : crée le `<canvas>`, l'observe, s'enregistre comme service `render2d`.
- `frame` : relecture du monde, application caméra, dessin. Ignore un signal déjà `aborted`.
- `destroy` : **synchrone et idempotent**. Déconnecte l'observateur, retire les
  écouteurs fenêtre, retire le canvas du DOM, vide le cache d'images, annule le suivi.
  Appelé une seconde fois après un `init` interrompu, et plusieurs fois de suite en toute sûreté.

Le module respecte `context.signal` : un `abort` déclenche le nettoyage immédiat, et
le `frame` suivant ne dessine plus.

## Tests

`cd engine && npm test` — 32 tests au total : les 17 historiques (noyau) plus
15 tests Canvas 2D couvrant transformations, caméra/conversions, ordre des calques,
ajout/suppression d'entités, redimensionnement, composants absents, destruction
répétée, isolation de deux sessions, non-modification du monde, formes, suivi,
animations, mode sans DOM et signal `abort`.

> **Limite connue** : tous les tests tournent sous Node avec un DOM *simulé*
> (`fakeCanvas`/`fakeCtx`), pas dans un vrai navigateur. Le dessin réel (pixels,
> chargement d'images réseau) n'est donc pas vérifié automatiquement ; l'exemple
> `engine/examples/canvas2d/` sert de validation manuelle navigateur.
