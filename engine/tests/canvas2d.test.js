import test from 'node:test';
import assert from 'node:assert/strict';
import { v1 } from '../index.js';
import { createCanvas2D } from '../modules/canvas2d/index.js';

// --- Faux DOM (tests simulés en Node, pas un navigateur réel) ---
function makeFakeContext() {
  const calls = [];
  return {
    calls,
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    save() { calls.push(['save']); },
    restore() { calls.push(['restore']); },
    translate(x, y) { calls.push(['translate', x, y]); },
    rotate(a) { calls.push(['rotate', a]); },
    scale(x, y) { calls.push(['scale', x, y]); },
    setTransform(...a) { calls.push(['setTransform', ...a]); },
    beginPath() { calls.push(['beginPath']); },
    closePath() { calls.push(['closePath']); },
    moveTo(x, y) { calls.push(['moveTo', x, y]); },
    lineTo(x, y) { calls.push(['lineTo', x, y]); },
    arc(x, y, r, s, e) { calls.push(['arc', x, y, r, s, e]); },
    rect(x, y, w, h) { calls.push(['rect', x, y, w, h]); },
    fill() { calls.push(['fill', this.fillStyle]); },
    stroke() { calls.push(['stroke', this.strokeStyle]); },
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h, this.fillStyle]); },
    strokeRect(x, y, w, h) { calls.push(['strokeRect', x, y, w, h, this.strokeStyle]); },
    clearRect(x, y, w, h) { calls.push(['clearRect', x, y, w, h]); },
    fillText(t, x, y) { calls.push(['fillText', t, x, y, this.fillStyle]); },
    drawImage(...a) { calls.push(['drawImage', ...a]); },
  };
}

function makeFakeDom({ width = 800, height = 600, dpr = 1 } = {}) {
  const ctx = makeFakeContext();
  const canvas = { tagName: 'CANVAS', width: 0, height: 0, style: {}, parentNode: null, getContext() { return ctx; } };
  const images = [];
  const doc = {
    createElement(tag) {
      if (tag === 'canvas') return canvas;
      if (tag === 'img') {
        const img = { tagName: 'IMG', src: '', width: 64, height: 64, naturalWidth: 64, naturalHeight: 64, complete: true };
        images.push(img);
        return img;
      }
      return { tagName: String(tag).toUpperCase(), style: {} };
    },
  };
  const container = {
    clientWidth: width, clientHeight: height, offsetWidth: width, offsetHeight: height,
    children: [],
    appendChild(c) { this.children.push(c); c.parentNode = this; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c.parentNode === this) c.parentNode = null; },
  };
  const listeners = new Map();
  const win = {
    innerWidth: width, innerHeight: height, devicePixelRatio: dpr,
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    removeEventListener(t, fn) { const a = listeners.get(t); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
    dispatch(t) { (listeners.get(t) || []).slice().forEach(fn => fn({ type: t })); },
    listenerCount(t) { return (listeners.get(t) || []).length; },
  };
  let roInstance = null;
  class FakeRO {
    constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = 0; roInstance = this; }
    observe(el) { this.observed.push(el); }
    disconnect() { this.disconnected += 1; }
    trigger() { this.cb(); }
  }
  return { ctx, canvas, images, doc, container, win, FakeRO, getRO: () => roInstance };
}

function fakeClock() {
  let now = 0, n = 0; const callbacks = new Map();
  return {
    now: () => now,
    request(cb) { callbacks.set(++n, cb); return n; },
    cancel(id) { callbacks.delete(id); },
    tick(ms) { now += ms; const all = [...callbacks.values()]; callbacks.clear(); for (const cb of all) cb(now); },
    get size() { return callbacks.size; },
  };
}

async function startSession(dom, extraOptions = {}) {
  const clock = fakeClock();
  const session = v1.create(dom.container, null, {
    clock,
    modules: [() => createCanvas2D({ document: dom.doc, window: dom.win, ResizeObserver: dom.FakeRO, ...extraOptions })],
  });
  let simWorld, viewRef, renderer;
  await session.start({
    setup(sim) { simWorld = sim.world; },
    mount(view) { viewRef = view; renderer = view.services.get('render2d'); },
  });
  return { session, clock, simWorld, viewRef, renderer };
}

function callsOf(ctx, name) { return ctx.calls.filter(c => c[0] === name); }

test('transformations : position, rotation Z et échelle appliquées', async () => {
  const dom = makeFakeDom({ width: 800, height: 600 });
  const { session, clock, simWorld, renderer } = await startSession(dom);
  assert.ok(renderer, 'service render2d fourni');
  assert.equal(renderer.canvas, dom.canvas);
  simWorld.createEntity({ tag: 'player', position: [100, 150, 0], rotation: [0, 0, Math.PI / 2], scale: [2, 3, 1], components: { render2d: { shape: 'circle', radius: 20, color: '#4488ff', layer: 0, visible: true } } });
  dom.ctx.calls.length = 0;
  clock.tick(16);
  const [tx, ty] = renderer.worldToScreen(100, 150);
  assert.deepEqual(callsOf(dom.ctx, 'translate'), [['translate', tx, ty]]);
  assert.deepEqual(callsOf(dom.ctx, 'rotate'), [['rotate', Math.PI / 2]]);
  assert.deepEqual(callsOf(dom.ctx, 'scale'), [['scale', 2, 3]]);
  const arcs = callsOf(dom.ctx, 'arc');
  assert.equal(arcs.length, 1);
  assert.equal(arcs[0][3], 20);
  session.destroy();
});

test('caméra et conversions écran/monde (aller-retour, zoom, déplacement)', async () => {
  const dom = makeFakeDom({ width: 800, height: 600 });
  const { session, renderer } = await startSession(dom);
  const vp = renderer.getViewport();
  assert.equal(vp.width, 800);
  assert.equal(vp.height, 544); // 600 - 56 réservés au Studio
  assert.equal(vp.topInset, 56);
  renderer.camera.setPosition(100, 200);
  renderer.camera.setZoom(2);
  assert.deepEqual(renderer.camera.getPosition(), [100, 200]);
  assert.equal(renderer.camera.getZoom(), 2);
  assert.deepEqual(renderer.worldToScreen(100, 200), [400, 272]);
  assert.deepEqual(renderer.screenToWorld(400, 272), [100, 200]);
  const screen = renderer.worldToScreen(150, 250);
  const back = renderer.screenToWorld(screen[0], screen[1]);
  assert.ok(Math.abs(back[0] - 150) < 1e-9 && Math.abs(back[1] - 250) < 1e-9);
  assert.throws(() => renderer.camera.setZoom(0), RangeError);
  assert.throws(() => renderer.camera.setPosition(NaN, 0), TypeError);
  session.destroy();
});

test('ordre des calques : layer croissant puis id', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld } = await startSession(dom);
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#111111', layer: 2 } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#222222', layer: 0 } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#333333', layer: 1 } } });
  dom.ctx.calls.length = 0;
  clock.tick(16);
  const fills = callsOf(dom.ctx, 'fill').map(c => c[1]);
  assert.deepEqual(fills, ['#222222', '#333333', '#111111']);
  session.destroy();
});

test('entités ajoutées et supprimées reflétées à l\'image suivante', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld } = await startSession(dom);
  const a = simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#aaaaaa' } } });
  dom.ctx.calls.length = 0; clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'fill').map(c => c[1]), ['#aaaaaa']);
  const b = simWorld.createEntity({ position: [10, 10, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#bbbbbb' } } });
  dom.ctx.calls.length = 0; clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'fill').map(c => c[1]), ['#aaaaaa', '#bbbbbb']);
  assert.equal(simWorld.remove(a.id), true);
  dom.ctx.calls.length = 0; clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'fill').map(c => c[1]), ['#bbbbbb']);
  assert.equal(simWorld.remove(b.id), true);
  dom.ctx.calls.length = 0; clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'fill'), []);
  session.destroy();
});

test('redimensionnement : ResizeObserver, resize manuel et densité plafonnée', async () => {
  const dom = makeFakeDom({ width: 800, height: 600, dpr: 4 });
  const { session, renderer } = await startSession(dom);
  // dpr 4 plafonné à 2 par défaut
  assert.equal(renderer.getViewport().pixelRatio, 2);
  assert.equal(dom.canvas.width, 1600);
  assert.equal(dom.canvas.height, 1088); // 544 * 2
  dom.container.clientWidth = 400; dom.container.clientHeight = 300;
  dom.getRO().trigger();
  assert.deepEqual(renderer.getViewport(), { width: 400, height: 244, pixelRatio: 2, topInset: 56 });
  assert.equal(dom.canvas.width, 800);
  renderer.resize(200, 100);
  assert.deepEqual(renderer.getViewport(), { width: 200, height: 100, pixelRatio: 2, topInset: 56 });
  assert.equal(dom.canvas.width, 400);
  session.destroy();
});

test('composants absents, invisibles ou formes inconnues ignorés sans erreur', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld } = await startSession(dom);
  simWorld.createEntity({ tag: 'bare' });
  simWorld.createEntity({ components: {} });
  simWorld.createEntity({ components: { other: { x: 1 } } });
  simWorld.createEntity({ components: { render2d: { shape: 'circle', radius: 5, color: '#ff0000', visible: false } } });
  simWorld.createEntity({ components: { render2d: { shape: 'inconnue', color: '#00ff00' } } });
  simWorld.createEntity({ components: { render2d: { shape: 'circle', radius: 5, color: '#0000ff' } } });
  dom.ctx.calls.length = 0;
  clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'fill').map(c => c[1]), ['#0000ff']);
  session.destroy();
});

test('destruction répétée : synchrone, idempotente, nettoyage complet', async () => {
  const dom = makeFakeDom();
  const { session } = await startSession(dom);
  assert.equal(dom.container.children.length, 1);
  assert.equal(dom.win.listenerCount('resize'), 1);
  session.destroy();
  assert.equal(dom.container.children.length, 0);
  assert.equal(dom.win.listenerCount('resize'), 0);
  assert.equal(dom.getRO().disconnected, 1);
  session.destroy(); // ne doit pas lever
  assert.equal(dom.getRO().disconnected, 1);

  // destroy direct du module, même sans init complète
  const mod = createCanvas2D({ document: dom.doc, window: dom.win, ResizeObserver: dom.FakeRO });
  mod.destroy(); mod.destroy();
  const dom2 = makeFakeDom();
  const mod2 = createCanvas2D({ document: dom2.doc, window: dom2.win, ResizeObserver: dom2.FakeRO });
  const provided = {};
  const controller = new AbortController();
  mod2.init({ view: { container: dom2.container, world: { list: () => [] } }, services: { provide(n, s) { provided[n] = s; } }, signal: controller.signal });
  assert.ok(provided.render2d);
  mod2.destroy(); mod2.destroy();
  assert.equal(dom2.container.children.length, 0);
});

test('isolation de deux sessions : caméras, services et canvas indépendants', async () => {
  const domA = makeFakeDom(); const domB = makeFakeDom();
  const a = await startSession(domA); const b = await startSession(domB);
  assert.notEqual(a.renderer, b.renderer);
  assert.notEqual(a.renderer.canvas, b.renderer.canvas);
  a.renderer.camera.setZoom(3); a.renderer.camera.setPosition(50, 60);
  assert.equal(b.renderer.camera.getZoom(), 1);
  assert.deepEqual(b.renderer.camera.getPosition(), [0, 0]);
  a.simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#a00000' } } });
  domA.ctx.calls.length = 0; domB.ctx.calls.length = 0;
  a.clock.tick(16); b.clock.tick(16);
  assert.equal(callsOf(domA.ctx, 'fill').length, 1);
  assert.equal(callsOf(domB.ctx, 'fill').length, 0);
  a.session.destroy();
  assert.equal(domA.container.children.length, 0);
  assert.equal(domB.container.children.length, 1);
  b.simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#b00000' } } });
  domB.ctx.calls.length = 0; b.clock.tick(16);
  assert.equal(callsOf(domB.ctx, 'fill').length, 1);
  b.session.destroy();
});

test('le rendu ne modifie jamais le monde', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld, viewRef } = await startSession(dom);
  const e = simWorld.createEntity({ tag: 'player', position: [10, 20, 0], rotation: [0, 0, 0.5], scale: [1, 2, 1], components: { render2d: { shape: 'rect', width: 30, height: 40, color: '#123456', layer: 1 } } });
  const before = JSON.stringify(viewRef.world.list());
  const liveBefore = JSON.stringify(simWorld.list().map(x => ({ id: x.id, position: x.position, rotation: x.rotation, scale: x.scale, components: x.components })));
  for (let i = 0; i < 5; i += 1) clock.tick(16);
  assert.equal(JSON.stringify(viewRef.world.list()), before);
  assert.equal(JSON.stringify(simWorld.list().map(x => ({ id: x.id, position: x.position, rotation: x.rotation, scale: x.scale, components: x.components }))), liveBefore);
  assert.equal(simWorld.get(e.id).position[0], 10);
  session.destroy();
});

test('formes : rectangle, ligne, polygone, texte et sprite', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld } = await startSession(dom);
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'rect', width: 40, height: 20, color: '#111111' } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'line', x2: 30, y2: 40, color: '#222222', lineWidth: 3 } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'polygon', points: [[0, 0], [10, 0], [0, 10]], color: '#333333' } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'text', text: 'Bonjour', fontSize: 18, color: '#444444' } } });
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'sprite', image: 'hero.png', width: 32, height: 32 } } });
  dom.ctx.calls.length = 0;
  clock.tick(16);
  assert.ok(callsOf(dom.ctx, 'fillRect').some(c => c[3] === 40 && c[4] === 20));
  assert.ok(callsOf(dom.ctx, 'lineTo').length >= 1);
  assert.ok(callsOf(dom.ctx, 'stroke').length >= 1);
  assert.ok(callsOf(dom.ctx, 'fill').length >= 1); // polygone
  assert.deepEqual(callsOf(dom.ctx, 'fillText').map(c => c[1]), ['Bonjour']);
  const draws = callsOf(dom.ctx, 'drawImage');
  assert.equal(draws.length, 1);
  assert.equal(dom.images.length, 1);
  assert.equal(dom.images[0].src, 'hero.png');
  session.destroy();
});

test('suivi d\'entité : la caméra suit puis s\'arrête après unfollow', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld, renderer } = await startSession(dom);
  const e = simWorld.createEntity({ position: [10, 20, 0], components: { render2d: { shape: 'circle', radius: 5, color: '#ffffff' } } });
  renderer.camera.follow(e.id);
  assert.equal(renderer.camera.isFollowing(), true);
  clock.tick(16);
  assert.deepEqual(renderer.camera.getPosition(), [10, 20]);
  simWorld.get(e.id).position[0] = 99; simWorld.get(e.id).position[1] = 88;
  clock.tick(16);
  assert.deepEqual(renderer.camera.getPosition(), [99, 88]);
  assert.deepEqual(renderer.worldToScreen(99, 88), [400, 272]);
  renderer.camera.unfollow();
  simWorld.get(e.id).position[0] = 0;
  clock.tick(16);
  assert.deepEqual(renderer.camera.getPosition(), [99, 88]);
  session.destroy();
});

test('animation de sprite : la frame source avance avec le temps', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld } = await startSession(dom);
  simWorld.createEntity({ position: [0, 0, 0], components: { render2d: { shape: 'sprite', image: 'sheet.png', frameWidth: 32, frameHeight: 32, frameCount: 4, fps: 10, loop: true, width: 32, height: 32 } } });
  dom.ctx.calls.length = 0; clock.tick(16);
  let draws = callsOf(dom.ctx, 'drawImage');
  assert.equal(draws.length, 1);
  assert.equal(draws[0][2], 0); // sourceX frame 0
  dom.ctx.calls.length = 0; clock.tick(100);
  draws = callsOf(dom.ctx, 'drawImage');
  assert.equal(draws.length, 1);
  assert.equal(draws[0][2], 32); // frame 1 après ~0,1 s
  assert.equal(dom.images.length, 1); // cache : une seule image créée
  session.destroy();
});

test('mode sans DOM (conteneur null) : service utilisable, frame sans erreur', async () => {
  const mod = createCanvas2D();
  const provided = {};
  const controller = new AbortController();
  const context = {
    view: { container: null, world: { list: () => [{ id: 1, position: [5, 6, 0], rotation: [0, 0, 0], scale: [1, 1, 1], components: { render2d: { shape: 'circle', radius: 3 } } }] } },
    services: { provide(n, s) { provided[n] = s; } },
    signal: controller.signal,
  };
  mod.init(context);
  const renderer = provided.render2d;
  assert.ok(renderer);
  assert.equal(renderer.canvas, null);
  renderer.resize(800, 600);
  assert.deepEqual(renderer.getViewport(), { width: 800, height: 600, pixelRatio: 1, topInset: 56 });
  renderer.camera.setZoom(1.5);
  const s = renderer.worldToScreen(5, 6);
  const w = renderer.screenToWorld(s[0], s[1]);
  assert.ok(Math.abs(w[0] - 5) < 1e-9 && Math.abs(w[1] - 6) < 1e-9);
  mod.frame(context, 0.016); // ne doit pas lever sans canvas
  mod.destroy(context); mod.destroy(context);
});

test('signal aborté : nettoyage via context.signal', async () => {
  const dom = makeFakeDom();
  const mod = createCanvas2D({ document: dom.doc, window: dom.win, ResizeObserver: dom.FakeRO });
  const controller = new AbortController();
  const context = {
    view: { container: dom.container, world: { list: () => [] } },
    services: { provide() {} },
    signal: controller.signal,
  };
  mod.init(context);
  assert.equal(dom.container.children.length, 1);
  controller.abort();
  assert.equal(dom.container.children.length, 0);
  mod.destroy(context); // idempotent après abort
});

test('transparence et zoom appliqués aux formes', async () => {
  const dom = makeFakeDom();
  const { session, clock, simWorld, renderer } = await startSession(dom);
  renderer.camera.setZoom(2);
  simWorld.createEntity({ position: [0, 0, 0], scale: [1, 1, 1], components: { render2d: { shape: 'circle', radius: 10, color: '#ffffff', alpha: 0.5 } } });
  dom.ctx.calls.length = 0;
  clock.tick(16);
  assert.deepEqual(callsOf(dom.ctx, 'scale'), [['scale', 2, 2]]);
  assert.equal(dom.ctx.globalAlpha, 0.5);
  session.destroy();
});
