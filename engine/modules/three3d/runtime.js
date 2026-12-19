// Chargement paresseux de Three.js vendorisé (version exacte épinglée dans manifest.json).
// Rien n'est importé avant l'appel : createThree3D() seul ne charge aucun code Three.js.
export const THREE_VERSION = '0.180.0';
const VENDOR_ROOT = new URL(`./vendor/three-${THREE_VERSION}/`, import.meta.url);

export function loadDefaultThree() {
  return import(new URL('build/three.module.js', VENDOR_ROOT).href);
}

export function loadGLTFLoaderClass() {
  return import(new URL('examples/jsm/loaders/GLTFLoader.js', VENDOR_ROOT).href).then(m => m.GLTFLoader);
}
