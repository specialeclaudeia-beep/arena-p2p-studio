// Caméra : perspective ou orthographique, position/orientation explicites, suivi d'entité.
// Le suivi lit les instantanés du monde ; il ne modifie jamais le monde.
import { vec3, entityId } from './spec.js';

export const DEFAULT_PROJECTION = Object.freeze({ type: 'perspective', fov: Math.PI / 3, size: 10, near: 0.1, far: 1000 });

export function normalizeProjection(input, current = DEFAULT_PROJECTION) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('projection must be an object');
  const allowed = ['type', 'fov', 'size', 'near', 'far'];
  for (const k of Object.keys(input)) if (!allowed.includes(k)) throw new TypeError(`unknown projection field: ${k}`);
  const type = input.type ?? current.type;
  if (type !== 'perspective' && type !== 'orthographic') throw new TypeError('projection type must be perspective or orthographic');
  const num = (v, fallback, name, min, max) => {
    if (v === undefined) return fallback;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new RangeError(`${name} out of range`);
    return v;
  };
  const near = num(input.near, current.near, 'near', 0.001, 1e6);
  const far = num(input.far, current.far, 'far', 0.01, 1e7);
  if (far <= near) throw new RangeError('far must be greater than near');
  return {
    type,
    fov: num(input.fov, current.fov, 'fov (radians)', 0.01, Math.PI - 0.01),
    size: num(input.size, current.size, 'size (orthographic visible height, metres)', 0.01, 1e6),
    near, far
  };
}

export function createCameraRig(THREE, { aspect = 1, projection = DEFAULT_PROJECTION } = {}) {
  let proj = { ...projection };
  let aspectRatio = aspect;
  const perspective = new THREE.PerspectiveCamera(proj.fov * 180 / Math.PI, aspectRatio, proj.near, proj.far);
  const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, proj.near, proj.far);
  let camera = proj.type === 'perspective' ? perspective : orthographic;
  let follow = null; // { id, offset, seen }
  let autoUnfollowed = false;

  function updateOrtho() {
    const half = proj.size / 2;
    orthographic.left = -half * aspectRatio; orthographic.right = half * aspectRatio;
    orthographic.top = half; orthographic.bottom = -half;
    orthographic.near = proj.near; orthographic.far = proj.far;
    orthographic.updateProjectionMatrix();
  }
  function updatePersp() {
    perspective.fov = proj.fov * 180 / Math.PI;
    perspective.aspect = aspectRatio;
    perspective.near = proj.near; perspective.far = proj.far;
    perspective.updateProjectionMatrix();
  }
  updatePersp(); updateOrtho();

  return {
    get camera() { return camera; },
    setPosition(v) {
      follow = null;
      camera.position.set(...vec3(v, 'position'));
    },
    lookAt(v) {
      follow = null;
      camera.lookAt(...vec3(v, 'target'));
    },
    follow(id, offset) {
      follow = { id: entityId(id), offset: vec3(offset, 'offset', [0, 5, 10]), seen: false };
      autoUnfollowed = false;
    },
    unfollow() { follow = null; },
    isFollowing() { return follow !== null; },
    followState() { return follow ? { entityId: follow.id, offset: [...follow.offset] } : null; },
    setProjection(next) {
      const merged = normalizeProjection(next, proj);
      const previous = camera;
      proj = merged;
      updatePersp(); updateOrtho();
      const target = proj.type === "perspective" ? perspective : orthographic;
      if (target !== previous) {
        camera = target;
        camera.position.copy(previous.position);
        camera.quaternion.copy(previous.quaternion);
      }
    },
    resize(newAspect) {
      aspectRatio = newAspect;
      updatePersp(); updateOrtho();
    },
    // byId : Map id -> instantané d'entité pour la frame courante.
    update(byId) {
      if (!follow) return;
      const s = byId.get(follow.id);
      if (!s) {
        if (follow.seen) { follow = null; autoUnfollowed = true; } // entité supprimée : arrêt du suivi
        return;
      }
      follow.seen = true;
      const [x, y, z] = s.position;
      camera.position.set(x + follow.offset[0], y + follow.offset[1], z + follow.offset[2]);
      camera.lookAt(x, y, z);
    },
    wasAutoUnfollowed() { return autoUnfollowed; },
    state() {
      return { type: proj.type, position: camera.position.toArray(), fov: proj.fov, size: proj.size, follow: follow ? follow.id : null };
    }
  };
}
