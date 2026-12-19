// Gestionnaire de lumières : création et suppression explicites, identifiants numériques stables non recyclés.
import { normalizeLight, entityId } from './spec.js';

export function createLightManager({ THREE, scene }) {
  const lights = new Map();
  let nextId = 1;
  let shadowState = { enabled: false, type: 'pcf', mapSize: 1024 };

  function configureShadow(entry) {
    const { light, desc } = entry;
    const casts = desc.castShadow && shadowState.enabled && desc.type !== 'ambient';
    light.castShadow = casts;
    if (!light.shadow) return;
    if (light.shadow.mapSize.x !== shadowState.mapSize) {
      light.shadow.mapSize.set(shadowState.mapSize, shadowState.mapSize);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    if (desc.type === 'directional') {
      const e = desc.shadowExtent, cam = light.shadow.camera;
      cam.left = -e; cam.right = e; cam.top = e; cam.bottom = -e; cam.near = 0.5; cam.far = Math.max(100, e * 10);
      cam.updateProjectionMatrix();
    }
  }

  function create(input) {
    const desc = normalizeLight(input);
    let light;
    if (desc.type === 'ambient') {
      light = new THREE.AmbientLight(desc.color, desc.intensity);
    } else if (desc.type === 'directional') {
      light = new THREE.DirectionalLight(desc.color, desc.intensity);
      light.position.set(...desc.position);
      light.target.position.set(...desc.target);
      scene.add(light.target);
    } else {
      light = new THREE.PointLight(desc.color, desc.intensity, desc.distance, desc.decay);
      light.position.set(...desc.position);
    }
    const id = nextId++;
    const entry = { id, light, desc };
    lights.set(id, entry);
    scene.add(light);
    configureShadow(entry);
    return id;
  }

  function release(entry) {
    scene.remove(entry.light);
    if (entry.light.target) scene.remove(entry.light.target);
    entry.light.shadow?.dispose?.();
    entry.light.shadow?.map?.dispose?.();
    entry.light.dispose?.();
  }

  return {
    create,
    remove(id) {
      const key = entityId(id);
      const entry = lights.get(key);
      if (!entry) return false;
      lights.delete(key);
      release(entry);
      return true;
    },
    ids() { return [...lights.keys()]; },
    count() { return lights.size; },
    applyShadows(state) {
      shadowState = { ...state };
      for (const entry of lights.values()) configureShadow(entry);
    },
    resetShadowMaps() {
      for (const entry of lights.values()) { entry.light.shadow?.map?.dispose(); if (entry.light.shadow) entry.light.shadow.map = null; }
    },
    clear() {
      for (const entry of lights.values()) release(entry);
      lights.clear();
    }
  };
}
