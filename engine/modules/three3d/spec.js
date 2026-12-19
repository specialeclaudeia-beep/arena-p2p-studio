// Validation et normalisation des données JSON entrantes (composant render3d, lumières, options).
// Aucune dépendance à Three.js : ce fichier est testable sans WebGL.

export const PRIMITIVE_GEOMETRIES = Object.freeze(['box', 'sphere', 'plane', 'cylinder', 'cone']);
export const GEOMETRY_KINDS = Object.freeze([...PRIMITIVE_GEOMETRIES, 'custom', 'gltf']);
export const LIGHT_TYPES = Object.freeze(['ambient', 'directional', 'point']);
export const MAX_CUSTOM_VERTICES = 200000;
export const MAX_TEXTURE_SIZE = 256;

const SIZE_DEFAULTS = Object.freeze({
  box: [1, 1, 1],
  sphere: [0.5],
  plane: [1, 1],
  cylinder: [0.5, 0.5, 1],
  cone: [0.5, 1]
});
const HEX = /^#[0-9a-fA-F]{6}$/;

export class Render3DError extends TypeError {}

function bad(message) { throw new Render3DError(message); }
const isNum = v => typeof v === 'number' && Number.isFinite(v);

export function hexColor(value, fallback, name) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !HEX.test(value)) bad(`${name} must be a #rrggbb string`);
  return value.toLowerCase();
}

export function vec3(value, name, fallback) {
  if (value === undefined && fallback !== undefined) return fallback.slice();
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isNum)) bad(`${name} must be [x, y, z] finite numbers`);
  return [value[0], value[1], value[2]];
}

export function entityId(value) {
  if (!Number.isSafeInteger(value) || value < 1) bad('entity id must be a positive safe integer');
  return value;
}

function num(value, fallback, name, min = -Infinity, max = Infinity) {
  if (value === undefined) return fallback;
  if (!isNum(value) || value < min || value > max) bad(`${name} out of range`);
  return value;
}

function bool(value, fallback, name) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') bad(`${name} must be a boolean`);
  return value;
}

function positiveVector(value, fallback, name) {
  if (value === undefined) return fallback.slice();
  if (!Array.isArray(value) || value.length !== fallback.length || !value.every(v => isNum(v) && v > 0)) {
    bad(`${name} must be ${fallback.length} positive numbers`);
  }
  return value.slice();
}

function checkKeys(input, allowed, what) {
  for (const key of Object.keys(input)) if (!allowed.includes(key)) bad(`unknown ${what} field: ${key}`);
}

function normalizeTexture(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) bad('texture must be an object');
  const repeat = positiveVector(input.repeat, [1, 1], 'texture.repeat');
  if (input.url !== undefined) {
    checkKeys(input, ['url', 'repeat'], 'texture');
    if (typeof input.url !== 'string' || !input.url) bad('texture.url must be a non-empty string');
    return { kind: 'url', url: input.url, repeat };
  }
  checkKeys(input, ['type', 'size', 'colors', 'repeat'], 'texture');
  if (input.type !== undefined && input.type !== 'checker') bad('texture.type must be "checker" or use texture.url');
  const size = num(input.size, 64, 'texture.size', 2, MAX_TEXTURE_SIZE);
  if (!Number.isInteger(size)) bad('texture.size must be an integer');
  let colors = ['#ffffff', '#333333'];
  if (input.colors !== undefined) {
    if (!Array.isArray(input.colors) || input.colors.length !== 2) bad('texture.colors must contain two colors');
    colors = input.colors.map((c, i) => hexColor(c, '#000000', `texture.colors[${i}]`));
  }
  return { kind: 'checker', size, colors, repeat };
}

function normalizeMesh(input) {
  const { vertices, indices, normals } = input;
  if (!Array.isArray(vertices) || vertices.length === 0 || vertices.length % 9 !== 0) {
    bad('custom vertices must be a flat array of x,y,z triples forming whole triangles');
  }
  if (vertices.length / 3 > MAX_CUSTOM_VERTICES) bad(`custom geometry exceeds ${MAX_CUSTOM_VERTICES} vertices`);
  if (!vertices.every(isNum)) bad('custom vertices must be finite numbers');
  const count = vertices.length / 3;
  let idx = null;
  if (indices !== undefined) {
    if (!Array.isArray(indices) || indices.length === 0 || indices.length % 3 !== 0) bad('indices must be a flat array of triangles');
    if (!indices.every(i => Number.isInteger(i) && i >= 0 && i < count)) bad('indices out of range');
    idx = indices.slice();
  } else if (count % 3 !== 0) {
    bad('vertex count must be a multiple of 3 without indices');
  }
  let nrm = null;
  if (normals !== undefined) {
    if (!Array.isArray(normals) || normals.length !== vertices.length || !normals.every(isNum)) bad('normals must match vertices');
    nrm = normals.slice();
  }
  return { positions: vertices.slice(), indices: idx, normals: nrm };
}

// Normalise le composant render3d. Lève Render3DError si invalide.
export function normalizeRender(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) bad('render3d must be an object');
  checkKeys(input, ['geometry', 'size', 'color', 'visible', 'roughness', 'metalness', 'opacity', 'emissive',
    'wireframe', 'doubleSided', 'flatShading', 'texture', 'castShadow', 'receiveShadow', 'vertices', 'indices', 'normals', 'url'], 'render3d');
  const geometry = input.geometry ?? 'box';
  if (!GEOMETRY_KINDS.includes(geometry)) bad(`unknown geometry: ${geometry}`);
  const spec = {
    geometry,
    visible: bool(input.visible, true, 'visible'),
    color: hexColor(input.color, '#ffffff', 'color'),
    roughness: num(input.roughness, 0.8, 'roughness', 0, 1),
    metalness: num(input.metalness, 0, 'metalness', 0, 1),
    opacity: num(input.opacity, 1, 'opacity', 0, 1),
    emissive: hexColor(input.emissive, '#000000', 'emissive'),
    wireframe: bool(input.wireframe, false, 'wireframe'),
    doubleSided: bool(input.doubleSided, false, 'doubleSided'),
    flatShading: bool(input.flatShading, false, 'flatShading'),
    castShadow: bool(input.castShadow, false, 'castShadow'),
    receiveShadow: bool(input.receiveShadow, false, 'receiveShadow'),
    texture: normalizeTexture(input.texture)
  };
  if (geometry === 'custom') {
    checkKeys(input, ['geometry', 'vertices', 'indices', 'normals', 'color', 'visible', 'roughness', 'metalness', 'opacity', 'emissive',
      'wireframe', 'doubleSided', 'flatShading', 'texture', 'castShadow', 'receiveShadow'], 'custom render3d');
    spec.mesh = normalizeMesh(input);
  } else if (geometry === 'gltf') {
    checkKeys(input, ['geometry', 'url', 'visible', 'castShadow', 'receiveShadow'], 'gltf render3d');
    if (typeof input.url !== 'string' || !input.url) bad('gltf geometry requires a url string');
    spec.url = input.url;
  } else {
    spec.size = positiveVector(input.size, SIZE_DEFAULTS[geometry], 'size');
  }
  return spec;
}

// Normalise la description d'une lumière.
export function normalizeLight(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) bad('light must be an object');
  checkKeys(input, ['type', 'color', 'intensity', 'position', 'target', 'distance', 'decay', 'castShadow', 'shadowExtent'], 'light');
  if (!LIGHT_TYPES.includes(input.type)) bad(`light type must be one of ${LIGHT_TYPES.join(', ')}`);
  const light = {
    type: input.type,
    color: hexColor(input.color, '#ffffff', 'light.color'),
    intensity: num(input.intensity, input.type === 'ambient' ? 0.5 : 1, 'light.intensity', 0),
    castShadow: bool(input.castShadow, false, 'light.castShadow')
  };
  if (input.type === 'ambient') {
    if (input.position !== undefined || input.target !== undefined || input.distance !== undefined || input.decay !== undefined || input.castShadow !== undefined) {
      bad('ambient light accepts only type, color and intensity');
    }
    return light;
  }
  light.position = vec3(input.position, 'light.position', [0, 5, 0]);
  if (input.type === 'directional') {
    light.target = vec3(input.target, 'light.target', [0, 0, 0]);
    light.shadowExtent = num(input.shadowExtent, 20, 'light.shadowExtent', 0.01);
  } else {
    if (input.target !== undefined) bad('point light has no target');
    if (input.shadowExtent !== undefined) bad('shadowExtent applies to directional lights only');
    light.distance = num(input.distance, 0, 'light.distance', 0);
    light.decay = num(input.decay, 2, 'light.decay', 0);
  }
  return light;
}

// Valide une URL d'actif : même origine uniquement, jamais de CDN. Renvoie l'URL absolue ou lève.
export function resolveAssetUrl(url, base) {
  if (typeof url !== 'string' || !url) bad('asset url must be a non-empty string');
  const origin = base ?? (typeof location !== 'undefined' ? location.href : undefined);
  if (!origin) bad('asset url requires options.assetBase outside a browser');
  let resolved;
  try { resolved = new URL(url, origin); } catch { bad(`invalid asset url: ${url}`); }
  const baseUrl = new URL(origin);
  if (resolved.origin === 'null' || resolved.origin !== baseUrl.origin) bad(`cross-origin asset refused: ${url}`);
  return resolved.href;
}
