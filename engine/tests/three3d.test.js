import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createServer } from 'node:http';
import { v1 } from '../index.js';
import { createThree3D, STUDIO_TOP_RESERVED_PX } from '../modules/three3d/index.js';
import * as THREE from '../modules/three3d/vendor/three-0.180.0/build/three.module.js';

const here = dirname(fileURLToPath(import.meta.url));
const moduleDir = join(here, '..', 'modules', 'three3d');

// ---------- Outils de test : horloge, DOM factice, renderer factice ----------

function fakeClock() {
  let time = 0, next = 0; const pending = new Map();
  return {
    now: () => time,
    request(cb) { const id = ++next; pending.set(id, cb); return id; },
    cancel(id) { pending.delete(id); },
    advance(ms) { time += ms; const cbs = [...pending.values()]; pending.clear(); cbs.forEach(cb => cb(time)); },
    get size() { return pending.size; },
    get requests() { return next; }
  };
}

class FakeNode extends EventTarget {
  constructor(tag) { super(); this.tagName = tag; this.style = {}; this.children = []; this.parent = null; this.clientWidth = 0; this.clientHeight = 0; }
  appendChild(c) { this.children.push(c); c.parent = this; return c; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; return c; }
  remove() { this.parent?.removeChild(this); }
  getContext() { return null; } // WebGL indisponible
}
function fakeContainer(width = 800, height = 600) {
  const c = new FakeNode('div');
  c.clientWidth = width; c.clientHeight = height;
  c.ownerDocument = { createElement: tag => new FakeNode(tag) };
  return c;
}

function fakeRendererFactory(log) {
  return (_THREE, params) => {
    const r = {
      params, domElement: params.canvas, shadowMap: { enabled: false, type: null },
      pixelRatios: [], sizes: [], rendered: 0, disposed: false, forced: false, failNextRender: false,
      setPixelRatio(v) { this.pixelRatios.push(v); },
      setSize(w, h, updateStyle) { this.sizes.push([w, h, updateStyle]); },
      render(scene, camera) {
        if (this.failNextRender) { this.failNextRender = false; throw new Error('shader boom'); }
        this.rendered++; this.scene = scene; this.camera = camera;
      },
      dispose() { this.disposed = true; },
      forceContextLoss() { this.forced = true; }
    };
    log.gl = r;
    return r;
  };
}

// Démarre une session moteur avec le module three3d ; renvoie les accès utiles aux tests.
async function boot({ options = {}, setup, container = fakeContainer(), net = null, extraModules = [] } = {}) {
  const clock = fakeClock();
  const log = { warnings: [], errors: [], statuses: [], gl: null, sim: null, view: null, renderer: null, module: null, frames: 0 };
  const session = v1.create(container, net, {
    clock,
    onError: e => log.errors.push(e),
    modules: [
      () => (log.module = createThree3D({
        createRenderer: fakeRendererFactory(log),
        onWarning: m => log.warnings.push(m),
        onStatus: s => log.statuses.push(s),
        onError: e => log.errors.push(e),
        ...options
      })),
      ...extraModules
    ]
  });
  await session.start({
    setup(sim) { log.sim = sim; setup?.(sim); },
    mount(view) { log.view = view; log.renderer = view.services.get('render3d'); },
    frame() { log.frames++; }
  });
  return { session, clock, container, log, renderer: log.renderer, world: () => log.sim.world };
}

// Accès diagnostic à l'objet d'une entité (réservé aux tests).
const objectOf = (env, id) => env.renderer.debug.objectOf(id);
const meshIn = (env, id) => objectOf(env, id).children[0];

// ---------- Tests ----------

test('version épinglée et fichiers vendorisés conformes aux empreintes du manifeste', () => {
  const manifest = JSON.parse(readFileSync(join(moduleDir, 'manifest.json'), 'utf8'));
  const version = manifest.dependencies.three;
  assert.match(version, /^\d+\.\d+\.\d+$/, 'version exacte, sans plage');
  assert.equal(manifest.vendor.three.version, version);
  const root = join(moduleDir, manifest.vendor.three.root);
  assert.equal(manifest.vendor.three.root, `vendor/three-${version}`);
  for (const [file, expected] of Object.entries(manifest.vendor.three.files)) {
    const actual = createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
    assert.equal(actual, expected, `empreinte inattendue : ${file}`);
  }
  assert.equal(THREE.REVISION, '180', 'module vendorisé = 0.180.x');
  assert.equal(readFileSync(join(root, 'examples/jsm/loaders/GLTFLoader.js'), 'utf8').includes("from 'three'"), false, 'aucun spécificateur nu');
  const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined, 'engine/package.json inchangé');
});

test('chargement paresseux : créer le module ne charge rien, init charge une seule fois', async () => {
  let loads = 0;
  const module = createThree3D({ loadThree: async () => { loads++; return THREE; }, createRenderer: fakeRendererFactory({}) });
  assert.equal(loads, 0);
  assert.equal(module.id, 'three3d');
  assert.deepEqual(module.dependencies, []);
  const clock = fakeClock();
  const s = v1.create(fakeContainer(), null, { clock, modules: [() => createThree3D({ loadThree: async () => { loads++; return THREE; }, createRenderer: fakeRendererFactory({}) })] });
  assert.equal(loads, 0);
  await s.start({});
  assert.equal(loads, 1);
  s.destroy();
});

test('correspondance entité/objet, transformations, convention Y haut et Euler XYZ', async () => {
  const env = await boot({ setup(sim) {
    sim.world.createEntity({ position: [0, 2, 0], rotation: [0.1, 0.2, 0.3], scale: [2, 1, 3],
      components: { render3d: { geometry: 'box', size: [1, 2, 1], color: '#4488ff', visible: true } } });
    sim.world.createEntity({ position: [5, 0, 0], components: { other: { a: 1 } } }); // sans render3d : pas d'objet
  } });
  env.clock.advance(16);
  const [e1] = env.world().list();
  const obj = objectOf(env, e1.id);
  assert.ok(obj, 'entité avec render3d -> objet');
  assert.equal(env.world().list().length, 2);
  assert.equal(objectOf(env, 2), undefined, 'entité sans render3d : pas d\'objet');
  assert.equal(env.renderer.debug.objectOf(999), undefined);
  assert.deepEqual(obj.position.toArray(), [0, 2, 0]);
  assert.equal(obj.rotation.order, 'XYZ');
  assert.deepEqual([obj.rotation.x, obj.rotation.y, obj.rotation.z], [0.1, 0.2, 0.3]);
  assert.deepEqual(obj.scale.toArray(), [2, 1, 3]);
  assert.ok(meshIn(env, e1.id).geometry instanceof THREE.BoxGeometry);
  assert.equal(meshIn(env, e1.id).material.color.getHexString(THREE.SRGBColorSpace), '4488ff');
  // Une mutation de l'entité source est reflétée à la frame suivante.
  env.world().get(e1.id).position[0] = 7;
  env.world().get(e1.id).rotation[2] = 1.5;
  env.clock.advance(16);
  assert.equal(objectOf(env, e1.id).position.x, 7);
  assert.equal(objectOf(env, e1.id).rotation.z, 1.5);
  // Le monde n'est pas modifié par le rendu.
  assert.deepEqual(env.world().get(e1.id).position, [7, 2, 0]);
  env.session.destroy();
});

test('formes : cube, sphère, plan horizontal, cylindre, cône, texture damier et géométrie personnalisée', async () => {
  const env = await boot({ setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'sphere', size: [2] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'plane', size: [4, 6] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'cylinder', size: [0.5, 0.25, 2] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'cone', size: [1, 3] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'custom', vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], color: '#ff0000' } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'box', texture: { type: 'checker', size: 8, repeat: [2, 2] } } } });
  } });
  env.clock.advance(16);
  const ids = env.world().list().map(e => e.id);
  assert.ok(meshIn(env, ids[0]).geometry instanceof THREE.SphereGeometry);
  const plane = meshIn(env, ids[1]).geometry;
  assert.ok(plane instanceof THREE.PlaneGeometry);
  plane.computeBoundingBox();
  assert.ok(Math.abs(plane.boundingBox.max.y - plane.boundingBox.min.y) < 1e-9, 'plan horizontal : aucune étendue en Y');
  assert.ok(meshIn(env, ids[2]).geometry instanceof THREE.CylinderGeometry);
  assert.ok(meshIn(env, ids[3]).geometry instanceof THREE.ConeGeometry);
  const custom = meshIn(env, ids[4]).geometry;
  assert.equal(custom.attributes.position.count, 3);
  assert.ok(custom.attributes.normal, 'normales calculées');
  const material = meshIn(env, ids[5]).material;
  assert.ok(material.map?.isDataTexture, 'texture damier procédurale');
  assert.deepEqual(material.map.repeat.toArray(), [2, 2]);
  env.session.destroy();
});

test('entités invalides : avertissement, objet caché, session intacte', async () => {
  const env = await boot({ setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'torus' } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'custom', vertices: [0, 0, 0, 1] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'box', size: [1, -1, 1] } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'box', color: 'red' } } });
  } });
  env.clock.advance(16);
  assert.equal(env.log.warnings.length, 4);
  for (const e of env.world().list()) assert.equal(objectOf(env, e.id).visible, false);
  env.clock.advance(16);
  assert.equal(env.log.warnings.length, 4, 'avertissement une seule fois par changement');
  assert.equal(env.log.errors.length, 0);
  env.session.destroy();
});

test('suppression : objet retiré, ressources libérées, ressources partagées conservées jusqu\'au dernier usage', async () => {
  const env = await boot({ setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'box', color: '#112233' } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'box', color: '#112233' } } });
  } });
  env.clock.advance(16);
  const [a, b] = env.world().list().map(e => e.id);
  const geom = meshIn(env, a).geometry, mat = meshIn(env, a).material;
  assert.equal(meshIn(env, b).geometry, geom, 'géométrie partagée');
  assert.equal(meshIn(env, b).material, mat, 'matériau partagé');
  let disposedGeom = 0, disposedMat = 0;
  geom.addEventListener('dispose', () => disposedGeom++);
  mat.addEventListener('dispose', () => disposedMat++);
  env.world().remove(a);
  env.clock.advance(16);
  assert.equal(objectOf(env, a), undefined);
  assert.equal(env.log.gl.scene.children.filter(o => o.isGroup).length, 1, 'un seul groupe restant');
  assert.equal(disposedGeom + disposedMat, 0, 'ressources encore utilisées : pas de libération');
  env.world().remove(b);
  env.clock.advance(16);
  assert.equal(disposedGeom, 1);
  assert.equal(disposedMat, 1);
  assert.equal(env.log.gl.scene.children.filter(o => o.isGroup).length, 0);
  assert.equal(env.renderer.stats().resources.geometries, 0);
  env.session.destroy();
});

test('changement d\'apparence : nouveau matériau, ancien libéré ; géométrie inchangée réutilisée', async () => {
  const env = await boot({ setup(sim) { sim.world.createEntity({ components: { render3d: { geometry: 'sphere', size: [1], color: '#ff0000' } } }); } });
  env.clock.advance(16);
  const id = env.world().list()[0].id;
  const oldMat = meshIn(env, id).material, geom = meshIn(env, id).geometry;
  let oldDisposed = 0; oldMat.addEventListener('dispose', () => oldDisposed++);
  const entity = env.log.sim.world.get(id);
  entity.components = { render3d: { geometry: 'sphere', size: [1], color: '#00ff00' } };
  env.clock.advance(16);
  assert.equal(meshIn(env, id).material.color.getHexString(THREE.SRGBColorSpace), '00ff00');
  assert.equal(meshIn(env, id).geometry, geom);
  assert.equal(oldDisposed, 1);
  env.session.destroy();
});

test('lumières : ambiante, directionnelle, ponctuelle ; création et suppression documentées', async () => {
  const env = await boot();
  env.clock.advance(16);
  const defaults = env.renderer.lights.defaults;
  assert.equal(defaults.length, 2, 'lumières par défaut');
  const countLights = () => env.log.gl.scene.children.filter(o => o.isLight).length;
  assert.equal(countLights(), 2);
  const point = env.renderer.lights.create({ type: 'point', color: '#ffaa00', intensity: 3, position: [0, 3, 0], distance: 10, castShadow: true });
  const amb = env.renderer.lights.create({ type: 'ambient', intensity: 0.2 });
  const dir = env.renderer.lights.create({ type: 'directional', position: [1, 2, 3], target: [0, 0, 0] });
  assert.equal(new Set([point, amb, dir]).size, 3, 'identifiants uniques');
  env.clock.advance(16);
  assert.equal(countLights(), 5);
  const pl = env.log.gl.scene.children.find(o => o.isPointLight && o.intensity === 3);
  assert.ok(pl, 'lumière ponctuelle présente');
  assert.equal(pl.distance, 10);
  assert.equal(pl.castShadow, false, 'ombres désactivées par défaut');
  assert.equal(env.renderer.lights.remove(point), true);
  assert.equal(env.renderer.lights.remove(point), false);
  env.clock.advance(16);
  assert.equal(countLights(), 4);
  assert.throws(() => env.renderer.lights.create({ type: 'spot' }), TypeError);
  assert.throws(() => env.renderer.lights.create({ type: 'ambient', position: [0, 0, 0] }), TypeError);
  assert.throws(() => env.renderer.lights.create({ type: 'point', intensity: -1 }), TypeError);
  env.session.destroy();
});

test('caméra : position, orientation, suivi avec décalage, arrêt à la suppression, orthographique', async () => {
  let target;
  const env = await boot({ setup(sim) { target = sim.world.createEntity({ position: [1, 0, 1], components: { render3d: { geometry: 'box' } } }).id; } });
  const cam = () => env.log.gl.camera;
  env.renderer.camera.setPosition([0, 5, 10]);
  env.renderer.camera.lookAt([0, 0, 0]);
  env.clock.advance(16);
  assert.deepEqual(cam().position.toArray(), [0, 5, 10]);
  env.renderer.camera.follow(target, [0, 5, 10]);
  env.clock.advance(16);
  assert.deepEqual(cam().position.toArray(), [1, 5, 11]);
  env.world().get(target); // lecture seule
  env.log.sim.world.get(target).position[0] = 4;
  env.clock.advance(16);
  assert.deepEqual(cam().position.toArray(), [4, 5, 11]);
  assert.equal(env.renderer.camera.state().follow, target);
  env.renderer.camera.unfollow();
  env.clock.advance(16);
  assert.deepEqual(cam().position.toArray(), [4, 5, 11], 'sans suivi : position conservée');
  env.renderer.camera.follow(9999, [0, 2, 0]);
  env.clock.advance(16);
  assert.equal(env.renderer.camera.state().follow, 9999, 'entité pas encore vue : le suivi attend');
  env.renderer.camera.follow(target, [0, 2, 0]);
  env.clock.advance(16);
  env.log.sim.world.remove(target);
  env.clock.advance(16);
  assert.equal(env.renderer.camera.state().follow, null, 'suivi arrêté à la suppression');
  env.renderer.camera.setProjection({ type: 'orthographic', size: 8 });
  env.clock.advance(16);
  assert.equal(cam().isOrthographicCamera, true);
  assert.equal(cam().top, 4);
  assert.deepEqual(cam().position.toArray(), [4, 2, 1], 'position conservée au changement de projection (dernier suivi)');
  env.renderer.camera.setProjection({ type: 'perspective', fov: Math.PI / 2 });
  env.clock.advance(16);
  assert.equal(cam().isPerspectiveCamera, true);
  assert.ok(Math.abs(cam().fov - 90) < 1e-9, 'fov converti en degrés pour Three.js');
  assert.throws(() => env.renderer.camera.setPosition([0, NaN, 0]), TypeError);
  assert.throws(() => env.renderer.camera.follow(-1), TypeError);
  assert.throws(() => env.renderer.camera.setProjection({ type: 'fisheye' }), TypeError);
  assert.throws(() => env.renderer.camera.setProjection({ near: 10, far: 5 }), RangeError);
  env.session.destroy();
});

test('redimensionnement : canvas sous la bande réservée de 56 px, ratio mis à jour', async () => {
  const container = fakeContainer(800, 600);
  const env = await boot({ container });
  const wrapper = container.children[0];
  const canvas = wrapper.children[0];
  assert.equal(wrapper.style.top, `${STUDIO_TOP_RESERVED_PX}px`);
  assert.equal(STUDIO_TOP_RESERVED_PX, 56);
  assert.equal(canvas.tagName, 'canvas');
  wrapper.clientWidth = 640; wrapper.clientHeight = 544;
  env.renderer.resize();
  assert.deepEqual(env.log.gl.sizes.at(-1), [640, 544, false]);
  wrapper.clientWidth = 700;
  for (let i = 0; i < 30; i++) env.clock.advance(16); // mesure périodique sans ResizeObserver
  assert.deepEqual(env.log.gl.sizes.at(-1), [700, 544, false]);
  wrapper.clientWidth = 640;
  env.renderer.resize();
  assert.ok(Math.abs(env.log.gl.camera.aspect - 640 / 544) < 1e-9);
  wrapper.clientWidth = 320; wrapper.clientHeight = 200;
  env.renderer.resize();
  assert.deepEqual(env.log.gl.sizes.at(-1), [320, 200, false]);
  const n = env.log.gl.sizes.length;
  env.clock.advance(16);
  assert.equal(env.log.gl.sizes.length, n, 'pas de redimensionnement inutile');
  env.session.destroy();
});

test('qualité : plafonds de ratio par niveau, adaptation descendante sous faible fréquence', async () => {
  const previous = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 3;
  try {
    const env = await boot({ options: { quality: 'low' } });
    assert.equal(env.renderer.quality, 'low');
    env.clock.advance(16);
    assert.equal(env.log.gl.pixelRatios.at(-1), 1);
    assert.equal(env.log.gl.params.antialias, false);
    env.renderer.setQuality('high');
    env.clock.advance(16);
    assert.equal(env.log.gl.pixelRatios.at(-1), 2);
    env.renderer.setQuality('medium');
    env.clock.advance(16);
    assert.equal(env.log.gl.pixelRatios.at(-1), 1.5);
    assert.throws(() => env.renderer.setQuality('ultra'), RangeError);
    env.session.destroy();

    const auto = await boot({ options: { quality: 'auto' } });
    assert.equal(auto.renderer.quality, 'auto');
    for (let i = 0; i < 200; i++) auto.clock.advance(50); // 20 images/s pendant 10 s
    assert.equal(auto.renderer.stats().quality, 'low');
    assert.equal(auto.log.gl.pixelRatios.at(-1), 1);
    auto.session.destroy();
  } finally {
    globalThis.devicePixelRatio = previous;
  }
});

test('fond, brouillard et ombres configurables', async () => {
  const env = await boot();
  env.renderer.setBackground('#87ceeb');
  env.clock.advance(16);
  assert.equal(env.log.gl.scene.background.getHexString(THREE.SRGBColorSpace), '87ceeb');
  env.renderer.setFog({ color: '#202030', near: 5, far: 50 });
  env.clock.advance(16);
  assert.equal(env.log.gl.scene.fog.far, 50);
  assert.equal(env.log.gl.scene.fog.near, 5);
  env.renderer.setFog(null);
  env.clock.advance(16);
  assert.equal(env.log.gl.scene.fog, null);
  assert.throws(() => env.renderer.setBackground('blue'), TypeError);
  assert.throws(() => env.renderer.setFog({ near: 10, far: 1 }), TypeError);

  assert.equal(env.log.gl.shadowMap.enabled, false);
  env.renderer.setShadows({ enabled: true, type: 'vsm', mapSize: 2048 });
  env.clock.advance(16);
  assert.equal(env.log.gl.shadowMap.enabled, true);
  assert.equal(env.log.gl.shadowMap.type, THREE.VSMShadowMap);
  const dirLight = env.log.gl.scene.children.find(o => o.isDirectionalLight);
  assert.equal(dirLight.castShadow, true, 'lumière par défaut projette une ombre');
  assert.equal(dirLight.shadow.mapSize.x, 1024, 'taille demandée 2048 plafonnée par la qualité medium (défaut auto)');
  env.renderer.setShadows({ enabled: false });
  env.clock.advance(16);
  assert.equal(dirLight.castShadow, false);
  assert.throws(() => env.renderer.setShadows({ mapSize: 100 }), TypeError);
  assert.throws(() => env.renderer.setShadows({ enabled: 'yes' }), TypeError);
  env.session.destroy();
});

test('perte et restauration du contexte WebGL : rendu suspendu puis repris', async () => {
  const container = fakeContainer();
  const env = await boot({ container });
  const canvas = container.children[0].children[0];
  env.clock.advance(16);
  const before = env.log.gl.rendered;
  const lost = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(lost);
  assert.equal(lost.defaultPrevented, true, 'restauration autorisée par le navigateur');
  assert.equal(env.renderer.status, 'context-lost');
  env.clock.advance(16);
  assert.equal(env.log.gl.rendered, before, 'aucun rendu pendant la perte');
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(env.renderer.status, 'ready');
  env.clock.advance(16);
  assert.equal(env.log.gl.rendered, before + 1);
  assert.ok(env.log.statuses.includes('context-lost'));
  env.session.destroy();
});

test('WebGL indisponible : état signalé, DOM nettoyé, simulation et service intacts', async () => {
  // Pas de createRenderer injecté : le vrai WebGLRenderer de Three.js échoue faute de contexte WebGL (getContext -> null).
  const container = fakeContainer();
  const env = await boot({ container, options: { createRenderer: undefined } });
  assert.equal(env.renderer.status, 'unavailable');
  assert.equal(container.children.length, 0, 'bande de rendu retirée');
  assert.ok(env.log.statuses.includes('unavailable'));
  assert.equal(env.log.errors.length, 0, 'pas d\'erreur de session');
  assert.equal(env.log.gl, null);
  assert.equal(env.renderer.stats().status, 'unavailable');
  env.renderer.camera.setPosition([0, 1, 2]);
  env.clock.advance(16);
  env.clock.advance(16);
  assert.equal(env.log.frames, 2, 'la boucle de simulation continue');
  env.session.destroy();
  assert.equal(env.clock.size, 0);
});

test('erreur de rendu : statut error signalé, session et monde intacts', async () => {
  const env = await boot({ setup(sim) { sim.world.createEntity({ components: { render3d: { geometry: 'box' } } }); } });
  env.clock.advance(16);
  env.log.gl.failNextRender = true;
  env.clock.advance(16);
  assert.equal(env.renderer.status, 'error');
  assert.match(env.log.errors[0]?.message ?? '', /shader boom/);
  const count = env.log.gl.rendered;
  env.clock.advance(16);
  assert.equal(env.log.gl.rendered, count, 'rendu désactivé après erreur');
  assert.equal(env.world().list().length, 1, 'monde intact');
  assert.ok(objectOf(env, env.world().list()[0].id), 'synchronisation toujours active');
  env.session.destroy();
});

test('aucune boucle de rendu supplémentaire et monde jamais modifié par le rendu', async () => {
  const env = await boot({ setup(sim) { sim.world.createEntity({ position: [1, 2, 3], components: { render3d: { geometry: 'sphere' }, hp: 5 } }); } });
  const before = JSON.stringify(env.world().list());
  const requestsBefore = env.clock.requests;
  for (let i = 0; i < 5; i++) env.clock.advance(16);
  assert.equal(env.clock.requests - requestsBefore, 5, 'une seule demande de frame par frame du moteur');
  assert.equal(env.clock.size, 1);
  assert.equal(JSON.stringify(env.world().list()), before, 'monde identique');
  env.session.destroy();
});

test('destruction synchrone et idempotente : libération complète, canvas retiré, API inutilisable', async () => {
  const container = fakeContainer();
  const env = await boot({ container, setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'box', texture: { type: 'checker' } } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'cone' } } });
  } });
  env.clock.advance(16);
  const gl = env.log.gl, renderer = env.renderer;
  const geomDisposed = [];
  for (const e of env.world().list()) meshIn(env, e.id).geometry.addEventListener('dispose', () => geomDisposed.push(e.id));
  env.session.destroy();
  assert.equal(container.children.length, 0, 'retrait synchrone');
  assert.equal(gl.disposed, true);
  assert.equal(gl.forced, true);
  assert.equal(geomDisposed.length, 2);
  assert.equal(env.clock.size, 0);
  assert.equal(env.log.statuses.at(-1), 'destroyed');
  env.session.destroy();
  assert.equal(container.children.length, 0);
  assert.throws(() => renderer.camera.setPosition([0, 0, 0]), /destroyed/);
  assert.throws(() => renderer.lights.create({ type: 'ambient' }), /destroyed/);
  assert.throws(() => renderer.setQuality('low'), /destroyed/);
});

test('destruction pendant le chargement : rien n\'est construit ni publié', async () => {
  let release;
  let rendererCreated = 0, mounted = false;
  const container = fakeContainer();
  const clock = fakeClock();
  const session = v1.create(container, null, { clock, modules: [() => createThree3D({
    loadThree: () => new Promise(r => { release = () => r(THREE); }),
    createRenderer: () => { rendererCreated++; return {}; }
  })] });
  const starting = session.start({ mount() { mounted = true; } });
  session.destroy();
  release();
  await starting;
  assert.equal(rendererCreated, 0);
  assert.equal(container.children.length, 0);
  assert.equal(mounted, false);
  assert.equal(clock.size, 0);
});

test('initialisation interrompue par un autre module : nettoyage complet', async () => {
  const container = fakeContainer();
  const failing = () => ({ id: 'boom', dependencies: ['three3d'], init() { throw new Error('module en échec'); } });
  const clock = fakeClock();
  const log = { gl: null };
  const session = v1.create(container, null, { clock, modules: [
    () => createThree3D({ createRenderer: fakeRendererFactory(log) }), failing
  ] });
  await assert.rejects(session.start({}), /module en échec/);
  assert.equal(container.children.length, 0, 'bande retirée après échec');
  assert.equal(log.gl.disposed, true);
  assert.equal(clock.size, 0);
});

test('actifs inter-origines refusés (aucun CDN)', async () => {
  const env = await boot({ options: { assetBase: 'https://jeu.example.test/assets/' }, setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'gltf', url: 'https://cdn.example.org/tree.glb' } } });
    sim.world.createEntity({ components: { render3d: { geometry: 'box', texture: { url: 'https://cdn.example.org/t.png' } } } });
  } });
  env.clock.advance(16);
  assert.ok(env.log.warnings.some(w => /cross-origin/.test(w)), 'GLTF inter-origine refusé');
  assert.ok(env.log.warnings.length >= 2);
  assert.equal(env.renderer.stats().resources.textures, 0, 'aucune texture distante');
  env.session.destroy();
});

test('mode sans DOM : entités suivies, statut headless, aucun renderer', async () => {
  const env = await boot({ container: null, setup(sim) { sim.world.createEntity({ components: { render3d: { geometry: 'box' } } }); } });
  assert.equal(env.renderer.status, 'headless');
  env.clock.advance(16);
  assert.equal(env.log.gl, null);
  assert.ok(objectOf(env, 1), 'objet suivi sans rendu');
  env.session.destroy();
});

test('validation des options à la création', () => {
  assert.throws(() => createThree3D({ quality: 'ultra' }), RangeError);
  assert.throws(() => createThree3D({ background: 'skyblue' }), TypeError);
  assert.throws(() => createThree3D({ inconnue: 1 }), TypeError);
  assert.throws(() => createThree3D({ shadows: { mapSize: 100 } }), TypeError);
  assert.throws(() => createThree3D({ onStatus: 3 }), TypeError);
  assert.throws(() => createThree3D({ fog: { near: 9, far: 3 } }), TypeError);
  assert.equal(typeof createThree3D().init, 'function');
});

test('scène type exemple : création via sim, service disponible en mount, statut prêt', async () => {
  const env = await boot({ setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'box', color: '#4488ff' } } });
    sim.world.createEntity({ position: [0, 0, 0], components: { render3d: { geometry: 'plane', size: [20, 20], color: '#558855' } } });
  } });
  assert.ok(env.renderer);
  assert.equal(env.renderer.lights.defaults.length, 2);
  assert.equal(env.renderer.status, 'ready');
  env.clock.advance(16);
  assert.equal(env.renderer.stats().entities, 2);
  env.session.destroy();
});

// Shim de test uniquement : GLTFLoader émet des ProgressEvent, absents de Node.
if (!globalThis.ProgressEvent) {
  globalThis.ProgressEvent = class ProgressEvent extends Event {
    constructor(type, init = {}) { super(type); this.lengthComputable = init.lengthComputable ?? false; this.loaded = init.loaded ?? 0; this.total = init.total ?? 0; }
  };
}

test('GLTF : chargement réel depuis une origine autorisée, libération à la suppression', async () => {
  const floats = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString('base64');
  const gltf = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${floats}` }]
  });
  const server = createServer((req, res) => {
    if (req.url === '/tri.gltf') { res.writeHead(200, { 'content-type': 'model/gltf+json', 'access-control-allow-origin': '*' }); res.end(gltf); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const env = await boot({ options: { assetBase: `http://127.0.0.1:${port}/` }, setup(sim) {
      sim.world.createEntity({ position: [2, 0, 0], components: { render3d: { geometry: 'gltf', url: 'tri.gltf' } } });
    } });
    env.clock.advance(16);
    const id = env.world().list()[0].id;
    const deadline = Date.now() + 5000;
    while (objectOf(env, id).children.length === 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
    const root = objectOf(env, id);
    assert.equal(root.children.length, 1, 'scène GLTF attachée à l\'entité');
    assert.equal(root.position.x, 2);
    const mesh = root.children[0].children[0];
    assert.ok(mesh.isMesh, 'maillage chargé');
    let disposed = 0; mesh.geometry.addEventListener('dispose', () => disposed++);
    env.world().remove(id);
    env.clock.advance(16);
    assert.equal(disposed, 1, 'géométrie GLTF libérée à la suppression');
    assert.equal(objectOf(env, id), undefined);
    env.session.destroy();
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
  }
});

test('GLTF : URL inter-origine refusée sans requête réseau', async () => {
  const env = await boot({ options: { assetBase: 'https://jeu.example.test/' }, setup(sim) {
    sim.world.createEntity({ components: { render3d: { geometry: 'gltf', url: 'https://cdn.example.org/x.gltf' } } });
  } });
  env.clock.advance(16);
  assert.match(env.log.warnings.at(-1), /cross-origin/);
  assert.equal(objectOf(env, 1).children.length, 0);
  env.session.destroy();
});
