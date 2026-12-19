// Module graphique Three.js d'Arena Game Engine (v0.1).
// Couche graphique indépendante : lit view.world (instantanés immuables), n'écrit jamais dans le monde,
// n'ajoute aucune boucle de rendu (rendu dans la phase frame du moteur), et publie le service "render3d".
import { hexColor, entityId } from './spec.js';
import { createResourcePool } from './resources.js';
import { createEntityLayer } from './layer.js';
import { createLightManager } from './lights.js';
import { createCameraRig, normalizeProjection, DEFAULT_PROJECTION } from './camera.js';
import { QUALITY_PRESETS, createAdaptiveQuality, resolveQuality } from './quality.js';
import { loadDefaultThree, loadGLTFLoaderClass, THREE_VERSION } from './runtime.js';

// Bande réservée en haut du Studio (bouton « Retour au salon ») : jamais dessinée.
export const STUDIO_TOP_RESERVED_PX = 56;
export { THREE_VERSION };

const OPTION_KEYS = ['quality', 'background', 'fog', 'shadows', 'defaultLights', 'camera', 'assetBase',
  'onStatus', 'onWarning', 'onError', 'loadThree', 'createRenderer'];
const SHADOW_TYPES = ['basic', 'pcf', 'vsm'];
const STATUSES = ['idle', 'loading', 'ready', 'headless', 'unavailable', 'context-lost', 'error', 'destroyed'];

function fail(message) { throw new TypeError(`createThree3D: ${message}`); }

function normalizeShadows(input, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('shadows must be an object');
  for (const k of Object.keys(input)) if (!['enabled', 'type', 'mapSize'].includes(k)) fail(`unknown shadows field: ${k}`);
  const enabled = input.enabled ?? current.enabled;
  if (typeof enabled !== 'boolean') fail('shadows.enabled must be a boolean');
  const type = input.type ?? current.type;
  if (!SHADOW_TYPES.includes(type)) fail(`shadows.type must be ${SHADOW_TYPES.join(', ')}`);
  const mapSize = input.mapSize ?? current.mapSize;
  if (!Number.isInteger(mapSize) || mapSize < 256 || mapSize > 4096) fail('shadows.mapSize must be an integer from 256 to 4096');
  return { enabled, type, mapSize };
}

function normalizeFog(input) {
  if (input === null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('fog must be null or an object');
  for (const k of Object.keys(input)) if (!['color', 'near', 'far'].includes(k)) fail(`unknown fog field: ${k}`);
  const near = input.near ?? 10, far = input.far ?? 100;
  if (typeof near !== 'number' || !(near >= 0) || typeof far !== 'number' || !(far > near)) fail('fog requires 0 <= near < far');
  return { color: hexColor(input.color, '#87ceeb', 'fog.color'), near, far };
}

function normalizeOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('options must be an object');
  for (const k of Object.keys(options)) if (!OPTION_KEYS.includes(k)) fail(`unknown option: ${k}`);
  const quality = options.quality ?? 'auto';
  if (quality !== 'auto') resolveQuality(quality);
  for (const hook of ['onStatus', 'onWarning', 'onError', 'loadThree', 'createRenderer']) {
    if (options[hook] !== undefined && typeof options[hook] !== 'function') fail(`${hook} must be a function`);
  }
  if (options.defaultLights !== undefined && typeof options.defaultLights !== 'boolean') fail('defaultLights must be a boolean');
  if (options.assetBase !== undefined && typeof options.assetBase !== 'string') fail('assetBase must be a string');
  return {
    quality,
    background: hexColor(options.background, '#87ceeb', 'background'),
    fog: normalizeFog(options.fog ?? null),
    shadows: normalizeShadows(options.shadows ?? {}, { enabled: false, type: 'pcf', mapSize: 1024 }),
    defaultLights: options.defaultLights ?? true,
    camera: normalizeProjection(options.camera ?? {}, DEFAULT_PROJECTION),
    assetBase: options.assetBase,
    onStatus: options.onStatus,
    onWarning: options.onWarning,
    onError: options.onError,
    loadThree: options.loadThree ?? loadDefaultThree,
    createRenderer: options.createRenderer ?? ((THREE, params) => new THREE.WebGLRenderer(params))
  };
}

function removeMount(mount) {
  const { container, wrapper } = mount;
  if (typeof wrapper.remove === 'function') wrapper.remove(); else container.removeChild?.(wrapper);
}

function mountCanvas(container) {
  if (!container || typeof container.appendChild !== 'function') return null;
  const doc = container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') return null;
  const wrapper = doc.createElement('div');
  Object.assign(wrapper.style, {
    position: 'absolute', left: '0', right: '0', bottom: '0',
    top: `${STUDIO_TOP_RESERVED_PX}px`, overflow: 'hidden'
  });
  const canvas = doc.createElement('canvas');
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%' });
  wrapper.appendChild(canvas);
  container.appendChild(wrapper);
  return { container, wrapper, canvas };
}

export function createThree3D(options = {}) {
  const opts = normalizeOptions(options);
  let phase = 'idle';   // idle | loading | running | destroyed
  let status = 'idle';  // voir STATUSES
  let p = null;         // état construit à l'initialisation
  let service = null;

  const warn = message => {
    try { if (opts.onWarning) opts.onWarning(message); else console.warn(`[three3d] ${message}`); } catch { /* ignoré */ }
  };
  const report = error => {
    try { if (opts.onError) opts.onError(error); else console.error('[three3d]', error); } catch { /* ignoré */ }
  };
  const safely = fn => { try { fn(); } catch (e) { report(e); } };
  function setStatus(next, detail) {
    if (!STATUSES.includes(next)) throw new Error(`unknown status ${next}`);
    if (status === next) return;
    status = next;
    try { opts.onStatus?.(next, detail); } catch (e) { report(e); }
  }

  const effectivePixelRatio = level => Math.min(globalThis.devicePixelRatio || 1, QUALITY_PRESETS[level].maxPixelRatio);
  const effectiveShadows = () => ({ enabled: p.shadows.enabled, type: p.shadows.type,
    mapSize: Math.min(p.shadows.mapSize, QUALITY_PRESETS[p.level].shadowMapSize) });
  const shadowTypeOf = (THREE, type) => ({ basic: THREE.BasicShadowMap, pcf: THREE.PCFShadowMap, vsm: THREE.VSMShadowMap })[type];

  function applyShadowSettings() {
    if (p.glr) {
      p.glr.shadowMap.enabled = p.shadows.enabled;
      p.glr.shadowMap.type = shadowTypeOf(p.THREE, p.shadows.type);
    }
    p.lights.applyShadows(effectiveShadows());
  }

  function applyQualityLevel(level) {
    p.level = level;
    p.pendingResize = true;
    if (p.glr) p.glr.setPixelRatio(effectivePixelRatio(level));
    p.lights.applyShadows(effectiveShadows());
  }

  function applySize(force) {
    if (!p.glr || !p.mount) return;
    const w = Math.max(1, p.mount.wrapper.clientWidth || 1);
    const h = Math.max(1, p.mount.wrapper.clientHeight || 1);
    p.pendingResize = false;
    if (!force && w === p.lastW && h === p.lastH) return;
    p.lastW = w; p.lastH = h;
    p.glr.setPixelRatio(effectivePixelRatio(p.level));
    p.glr.setSize(w, h, false);
    p.rig.resize(w / h);
  }

  function onContextLost(event) {
    event?.preventDefault?.(); // autorise la restauration par le navigateur
    if (phase === 'running') setStatus('context-lost');
  }
  function onContextRestored() {
    if (phase !== 'running' || !p.glr) return;
    // Réinitialise les objets GPU : ils seront renvoyés au prochain rendu. Comportement à valider dans un navigateur.
    p.pool.refreshGPU();
    p.lights.resetShadowMaps();
    p.pendingResize = true;
    setStatus('ready');
  }

  function teardown(state) {
    safely(() => state.ro?.disconnect());
    if (state.canvas) {
      safely(() => state.canvas.removeEventListener('webglcontextlost', onContextLost));
      safely(() => state.canvas.removeEventListener('webglcontextrestored', onContextRestored));
    }
    safely(() => state.layer.dispose());
    safely(() => state.lights.clear());
    safely(() => state.pool.disposeAll());
    if (state.glr) {
      safely(() => state.glr.dispose());
      safely(() => state.glr.forceContextLoss?.());
    }
    if (state.mount) safely(() => removeMount(state.mount));
  }

  function buildService() {
    const alive = () => { if (phase === 'destroyed') throw new Error('render3d: renderer destroyed'); };
    const camera = Object.freeze({
      setPosition(v) { alive(); p.rig.setPosition(v); },
      lookAt(v) { alive(); p.rig.lookAt(v); },
      follow(id, offset) { alive(); p.rig.follow(id, offset); },
      unfollow() { alive(); p.rig.unfollow(); },
      setProjection(projection) { alive(); p.rig.setProjection(projection); },
      state() { alive(); return p.rig.state(); }
    });
    const lights = Object.freeze({
      create(desc) { alive(); return p.lights.create(desc); },
      remove(id) { alive(); return p.lights.remove(id); },
      ids() { alive(); return p.lights.ids(); },
      defaults: Object.freeze([...p.defaultIds])
    });
    return Object.freeze({
      camera,
      lights,
      get status() { return status; },
      get quality() { return p.mode === 'auto' ? 'auto' : p.level; },
      setQuality(level) {
        alive();
        if (level === 'auto') { p.mode = 'auto'; p.adaptive.reset(p.level); return; }
        resolveQuality(level);
        p.mode = 'manual';
        applyQualityLevel(level);
      },
      setBackground(hex) {
        alive();
        p.scene.background.set(hexColor(hex, '#87ceeb', 'background'));
      },
      setFog(fog) {
        alive();
        const f = normalizeFog(fog);
        p.scene.fog = f ? new p.THREE.Fog(f.color, f.near, f.far) : null;
      },
      setShadows(input) {
        alive();
        p.shadows = normalizeShadows(input, p.shadows);
        applyShadowSettings();
      },
      resize() { alive(); applySize(true); },
      stats() {
        alive();
        return { status, quality: p.level, entities: p.layer.count(), lights: p.lights.count(), resources: p.pool.stats() };
      },
      // Diagnostic uniquement : ne pas conserver ni modifier l'objet retourné.
      debug: Object.freeze({
        objectOf(id) { alive(); return p.layer.objectOf(entityId(id)); }
      })
    });
  }

  return {
    id: 'three3d',
    dependencies: [],
    async init(context) {
      if (phase !== 'idle') return;
      phase = 'loading';
      setStatus('loading');
      const THREE = await opts.loadThree();
      if (phase !== 'loading') return; // destruction pendant le chargement : rien à construire
      const startLevel = opts.quality === 'auto' ? 'medium' : opts.quality;
      const mount = mountCanvas(context.view.container);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(opts.background);
      if (opts.fog) scene.fog = new THREE.Fog(opts.fog.color, opts.fog.near, opts.fog.far);
      const pool = createResourcePool();
      const rig = createCameraRig(THREE, { aspect: 1, projection: opts.camera });
      const lights = createLightManager({ THREE, scene });
      const layer = createEntityLayer({ THREE, scene, pool, assetBase: opts.assetBase, warn, loadGLTFLoader: loadGLTFLoaderClass });
      p = {
        THREE, scene, pool, rig, lights, layer, mount,
        glr: null, canvas: mount?.canvas ?? null, ro: null,
        level: startLevel, mode: opts.quality === 'auto' ? 'auto' : 'manual',
        shadows: opts.shadows, defaultIds: [],
        pendingResize: true, lastW: 0, lastH: 0, frameCount: 0
      };
      p.adaptive = createAdaptiveQuality({
        initial: startLevel,
        onChange: level => { if (p.mode === 'auto') applyQualityLevel(level); }
      });
      if (opts.defaultLights) {
        p.defaultIds = [
          lights.create({ type: 'ambient', intensity: 0.6 }),
          lights.create({ type: 'directional', intensity: 1, position: [5, 10, 7], castShadow: true })
        ];
      }
      lights.applyShadows(effectiveShadows());

      if (mount) {
        try {
          p.glr = opts.createRenderer(THREE, {
            canvas: mount.canvas, antialias: QUALITY_PRESETS[startLevel].antialias,
            alpha: false, powerPreference: 'default'
          });
          if (!p.glr || typeof p.glr.render !== 'function') throw new Error('createRenderer must return a renderer');
          p.glr.setPixelRatio(effectivePixelRatio(startLevel));
          applyShadowSettings();
          mount.canvas.addEventListener('webglcontextlost', onContextLost, false);
          mount.canvas.addEventListener('webglcontextrestored', onContextRestored, false);
          if (typeof globalThis.ResizeObserver === 'function') {
            p.ro = new globalThis.ResizeObserver(() => { if (p) p.pendingResize = true; });
            p.ro.observe(mount.wrapper);
          }
          applySize(true);
        } catch (error) {
          // WebGL indisponible : la simulation continue, le rendu est désactivé et l'état est signalé.
          p.glr = null;
          if (p.ro) { p.ro.disconnect(); p.ro = null; }
          if (mount.canvas) {
            mount.canvas.removeEventListener('webglcontextlost', onContextLost);
            mount.canvas.removeEventListener('webglcontextrestored', onContextRestored);
          }
          removeMount(mount);
          p.mount = null;
          p.canvas = null;
          setStatus('unavailable', error?.message ?? String(error));
        }
      }
      service = buildService();
      context.services.provide('render3d', service);
      phase = 'running';
      if (p.glr) setStatus('ready');
      else if (!p.mount && status !== 'unavailable') setStatus('headless');
    },
    frame(context, dt) {
      if (phase !== 'running' || !p) return;
      const list = context.view.world.list();
      p.layer.sync(list);
      if (p.rig.isFollowing()) {
        const byId = new Map();
        for (const s of list) byId.set(s.id, s);
        p.rig.update(byId);
      }
      if (p.glr) {
        p.frameCount++;
        if (p.pendingResize || p.frameCount % 30 === 0) applySize(false);
        if (status === 'ready') {
          if (p.mode === 'auto') p.adaptive.sample(dt);
          try {
            p.glr.render(p.scene, p.rig.camera);
          } catch (error) {
            setStatus('error', error?.message ?? String(error));
            report(error);
          }
        }
      }
    },
    destroy(context) {
      if (phase === 'destroyed') return;
      const state = p;
      phase = 'destroyed';
      p = null;
      if (state) teardown(state);
      setStatus('destroyed');
    }
  };
}
