// Pool de ressources GPU partagées par clé, à comptage de références.
// Chaque entité qui utilise une ressource en détient une référence ; la ressource est libérée
// (dispose) lorsque plus aucune entité ne la référence. Aucune ressource n'est conservée au-delà.

export function createResourcePool() {
  const entries = new Map();
  return {
    acquire(kind, key, create) {
      const id = `${kind}|${key}`;
      let entry = entries.get(id);
      if (!entry) { entry = { kind, value: create(), refs: 0 }; entries.set(id, entry); }
      entry.refs++;
      return entry.value;
    },
    release(kind, key) {
      const id = `${kind}|${key}`;
      const entry = entries.get(id);
      if (!entry) return;
      entry.refs--;
      if (entry.refs <= 0) { entries.delete(id); entry.value.dispose?.(); }
    },
    stats() {
      const out = { geometries: 0, materials: 0, textures: 0 };
      const names = { geometry: 'geometries', material: 'materials', texture: 'textures' };
      for (const e of entries.values()) out[names[e.kind]]++;
      return out;
    },
    // Réinitialise les objets GPU (contexte WebGL restauré) sans les retirer de la scène.
    refreshGPU() {
      for (const e of entries.values()) e.value.dispose?.();
    },
    disposeAll() {
      for (const e of entries.values()) e.value.dispose?.();
      entries.clear();
    }
  };
}

export function parseHexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Texture damier procédurale : DataTexture, aucune dépendance DOM.
export function createCheckerTexture(THREE, spec) {
  const size = spec.size, [c1, c2] = spec.colors.map(parseHexRgb);
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = ((x < half) === (y < half)) ? c1 : c2;
      const i = (y * size + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(spec.repeat[0], spec.repeat[1]);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// Texture chargée depuis une URL de même origine. L'objet existe immédiatement ; l'image arrive plus tard.
export function createUrlTexture(THREE, url, repeat, onError) {
  const texture = new THREE.TextureLoader().load(url, undefined, undefined, onError);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  return texture;
}

export function createPrimitiveGeometry(THREE, geometry, size) {
  let g;
  switch (geometry) {
    case 'box': g = new THREE.BoxGeometry(size[0], size[1], size[2]); break;
    case 'sphere': g = new THREE.SphereGeometry(size[0], 32, 16); break;
    // Plan horizontal (normale +Y), cohérent avec la convention Y vers le haut.
    case 'plane': g = new THREE.PlaneGeometry(size[0], size[1]); g.rotateX(-Math.PI / 2); break;
    case 'cylinder': g = new THREE.CylinderGeometry(size[0], size[1], size[2], 24); break;
    case 'cone': g = new THREE.ConeGeometry(size[0], size[1], 24); break;
    default: throw new TypeError(`unknown primitive: ${geometry}`);
  }
  return g;
}

export function createMeshGeometry(THREE, mesh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
  if (mesh.indices) {
    const indices = mesh.indices.length > 65535 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices);
    g.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  if (mesh.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normals, 3));
  else g.computeVertexNormals();
  return g;
}

export function createMaterial(THREE, m, texture) {
  return new THREE.MeshStandardMaterial({
    color: m.color,
    emissive: m.emissive,
    roughness: m.roughness,
    metalness: m.metalness,
    opacity: m.opacity,
    transparent: m.opacity < 1,
    wireframe: m.wireframe,
    flatShading: m.flatShading,
    side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    map: texture ?? null
  });
}

// Libère un sous-graphe chargé (GLTF) : géométries, matériaux et textures lui appartiennent.
export function disposeTree(root) {
  root.traverse(node => {
    node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose?.();
    }
  });
}
