// Couche entités : correspondance entité Arena <-> Group Three.js, synchronisée depuis des instantanés immuables.
// Ne modifie jamais le monde. Un Group par entité ; les ressources sont partagées via le pool et libérées à la suppression.
import { normalizeRender, Render3DError, resolveAssetUrl } from './spec.js';
import {
  createPrimitiveGeometry, createMeshGeometry, createMaterial, createCheckerTexture,
  createUrlTexture, disposeTree
} from './resources.js';

export function createEntityLayer({ THREE, scene, pool, assetBase, warn, loadGLTFLoader }) {
  const records = new Map();
  let disposed = false;

  function applyTransform(object, s) {
    object.position.set(s.position[0], s.position[1], s.position[2]);
    object.rotation.set(s.rotation[0], s.rotation[1], s.rotation[2], 'XYZ');
    object.scale.set(s.scale[0], s.scale[1], s.scale[2]);
  }

  // Détache les ressources actuelles de l'entité ; la libération est faite par freeDetached après acquisition des nouvelles.
  function detach(rec) {
    rec.token++; // invalide les chargements GLTF en cours pour cette entité
    const old = { res: rec.res, mesh: rec.mesh, gltfRoot: rec.gltfRoot };
    rec.res = null; rec.mesh = null; rec.gltfRoot = null;
    if (old.mesh) rec.object.remove(old.mesh);
    if (old.gltfRoot) rec.object.remove(old.gltfRoot);
    return old;
  }

  function freeDetached(old) {
    const r = old.res;
    if (r) {
      if (r.geomKey !== undefined) pool.release('geometry', r.geomKey);
      if (r.ownGeom) r.ownGeom.dispose();
      if (r.matKey !== undefined) pool.release('material', r.matKey);
      if (r.texKey !== undefined) pool.release('texture', r.texKey);
    }
    if (old.gltfRoot) disposeTree(old.gltfRoot);
  }

  function acquireTexture(res, tex) {
    if (tex.kind === 'checker') {
      res.texKey = `checker:${tex.size}:${tex.colors.join('/')}:${tex.repeat.join('x')}`;
      return pool.acquire('texture', res.texKey, () => createCheckerTexture(THREE, tex));
    }
    let url;
    try { url = resolveAssetUrl(tex.url, assetBase); } catch (e) { warn(e.message); return null; }
    res.texKey = `url:${url}:${tex.repeat.join('x')}`;
    return pool.acquire('texture', res.texKey, () => createUrlTexture(THREE, url, tex.repeat,
      () => warn(`texture non chargée : ${url}`)));
  }

  function materialKey(spec, texKey) {
    return [spec.color, spec.emissive, spec.roughness, spec.metalness, spec.opacity,
      spec.wireframe, spec.doubleSided, spec.flatShading, texKey ?? '-'].join('|');
  }

  function loadScene(rec, spec) {
    let url;
    try { url = resolveAssetUrl(spec.url, assetBase); } catch (e) { warn(e.message); return; }
    const token = rec.token;
    const current = () => !disposed && records.get(rec.id) === rec && rec.token === token;
    loadGLTFLoader()
      .then(GLTFLoader => new GLTFLoader().loadAsync(url))
      .then(gltf => {
        if (!current()) { disposeTree(gltf.scene); return; } // résultat tardif : ignoré et libéré
        gltf.scene.traverse(n => { if (n.isMesh) { n.castShadow = spec.castShadow; n.receiveShadow = spec.receiveShadow; } });
        rec.gltfRoot = gltf.scene;
        rec.object.add(gltf.scene);
      }, err => { if (current()) warn(`GLTF non chargé (${url}) : ${err?.message ?? err}`); });
  }

  function rebuild(rec, sig, raw) {
    const old = detach(rec);
    rec.sig = sig;
    try {
      build(rec, raw);
    } finally {
      freeDetached(old);
    }
  }

  function build(rec, raw) {
    let spec;
    try { spec = normalizeRender(raw); } catch (e) {
      if (!(e instanceof Render3DError)) throw e;
      warn(`entité ${rec.id} : ${e.message}`);
      rec.visible = false;
      return;
    }
    rec.visible = spec.visible;
    const res = {};
    rec.res = res;
    if (spec.geometry === 'gltf') { loadScene(rec, spec); return; }

    const texture = spec.texture ? acquireTexture(res, spec.texture) : null;
    let geometry;
    if (spec.geometry === 'custom') {
      res.ownGeom = createMeshGeometry(THREE, spec.mesh);
      geometry = res.ownGeom;
    } else {
      res.geomKey = `${spec.geometry}|${spec.size.join(',')}`;
      geometry = pool.acquire('geometry', res.geomKey, () => createPrimitiveGeometry(THREE, spec.geometry, spec.size));
    }
    res.matKey = materialKey(spec, res.texKey);
    const material = pool.acquire('material', res.matKey, () => createMaterial(THREE, spec, texture));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = spec.castShadow;
    mesh.receiveShadow = spec.receiveShadow;
    rec.mesh = mesh;
    rec.object.add(mesh);
  }

  function destroyRecord(rec) {
    freeDetached(detach(rec));
    scene.remove(rec.object);
  }

  return {
    // list : instantanés view.world.list(). Crée, met à jour et supprime les objets.
    sync(list) {
      if (disposed) return;
      const alive = new Set();
      for (const s of list) {
        const raw = s.components?.render3d;
        if (raw === undefined) continue;
        alive.add(s.id);
        let rec = records.get(s.id);
        if (!rec) {
          rec = { id: s.id, object: new THREE.Group(), sig: null, visible: false, res: null, mesh: null, gltfRoot: null, token: 0 };
          records.set(s.id, rec);
          scene.add(rec.object);
        }
        applyTransform(rec.object, s);
        const sig = JSON.stringify(raw);
        if (sig !== rec.sig) rebuild(rec, sig, raw);
        rec.object.visible = rec.visible;
      }
      for (const [id, rec] of records) {
        if (!alive.has(id)) { destroyRecord(rec); records.delete(id); }
      }
    },
    objectOf(id) { return records.get(id)?.object; },
    count() { return records.size; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const rec of records.values()) destroyRecord(rec);
      records.clear();
    }
  };
}
