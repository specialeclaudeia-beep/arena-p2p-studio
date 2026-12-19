// Exemple : scène Three.js pilotée par les règles du moteur. Aucun framework.
// Lancer depuis la racine du dépôt avec un serveur statique (ex. python3 -m http.server 8000), puis ouvrir
// http://localhost:8000/engine/examples/three3d/ . Mode solo : net = null, donc le moteur est autoritaire.
import { v1 } from '../../index.js';
import { createThree3D } from '../../modules/three3d/index.js';

const stage = document.getElementById('stage');
const statusEl = document.getElementById('status');
const btnProjection = document.getElementById('btn-projection');
const btnLight = document.getElementById('btn-light');
const btnFollow = document.getElementById('btn-follow');

let renderer = null;
let ballId = 0;
let orbitTime = 0;
let pointLightId = null;
let following = true;
let statusTimer = null;

const rules = {
  setup(sim) {
    // Sol horizontal (plan) qui reçoit les ombres.
    sim.world.createEntity({ tag: 'ground', components: { render3d: { geometry: 'plane', size: [40, 40], color: '#5a9a4a', receiveShadow: true } } });
    // Piliers (cylindres) disposés en cercle.
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      sim.world.createEntity({ position: [Math.cos(angle) * 9, 1, Math.sin(angle) * 9],
        components: { render3d: { geometry: 'cylinder', size: [0.4, 0.4, 2], color: '#9aa7b8', castShadow: true } } });
    }
    // Arbre simplifié (cône).
    sim.world.createEntity({ position: [-4, 0, -3], components: { render3d: { geometry: 'cone', size: [1.2, 3], color: '#2e7d4f', castShadow: true } } });
    // Cube texturé (damier procédural).
    sim.world.createEntity({ position: [3, 0.75, -2], components: { render3d: { geometry: 'box', size: [1.5, 1.5, 1.5],
      texture: { type: 'checker', size: 16, colors: ['#f2d16b', '#7a5c1e'], repeat: [2, 2] }, castShadow: true } } });
    // Pyramide à base carrée, géométrie personnalisée (18 sommets, deux faces de base, quatre faces latérales).
    sim.world.createEntity({ position: [-2, 0, 4], components: { render3d: { geometry: 'custom', color: '#c0392b', castShadow: true, doubleSided: true,
      vertices: [0, 2, 0, -1, 0, 1, 1, 0, 1,  0, 2, 0, 1, 0, 1, 1, 0, -1,  0, 2, 0, 1, 0, -1, -1, 0, -1,  0, 2, 0, -1, 0, -1, -1, 0, 1,
        -1, 0, 1, 1, 0, 1, 1, 0, -1,  -1, 0, 1, 1, 0, -1, -1, 0, -1] } } });
    // Balle en orbite, suivie par la caméra.
    ballId = sim.world.createEntity({ position: [5, 1, 0], components: { render3d: { geometry: 'sphere', size: [0.6], color: '#ffffff', emissive: '#223344', castShadow: true } } }).id;
  },
  step(sim, dt) {
    orbitTime += dt;
    const ball = sim.world.get(ballId);
    if (ball) { // mutation autorisée côté autorité ; le rendu lit les instantanés à la frame suivante
      ball.position[0] = Math.cos(orbitTime * 0.8) * 5;
      ball.position[2] = Math.sin(orbitTime * 0.8) * 5;
    }
  },
  mount(view) {
    renderer = view.services.get('render3d');
    renderer.camera.setPosition([0, 6, 14]);
    renderer.camera.lookAt([0, 1, 0]);
    renderer.camera.follow(ballId, [0, 4, 8]);
    statusTimer = setInterval(() => {
      statusEl.textContent = `Rendu : ${renderer.status} · qualité ${renderer.quality} · ${renderer.stats().entities} entités`;
    }, 500);
  }
};

const session = v1.create(stage, null, {
  modules: [() => createThree3D({
    quality: 'auto',
    background: '#87ceeb',
    fog: { color: '#87ceeb', near: 25, far: 70 },
    shadows: { enabled: true, type: 'pcf', mapSize: 1024 },
    onStatus: (status, detail) => { if (status === 'unavailable' || status === 'error') statusEl.textContent = `Rendu indisponible : ${detail ?? status}`; },
    onError: error => console.error(error)
  })]
});

btnProjection.addEventListener('click', () => {
  if (!renderer) return;
  const perspective = renderer.camera.state().type === 'perspective';
  renderer.camera.setProjection(perspective ? { type: 'orthographic', size: 14 } : { type: 'perspective', fov: Math.PI / 3 });
  if (following) renderer.camera.follow(ballId, [0, 4, 8]);
  btnProjection.textContent = `Caméra : ${perspective ? 'orthographique' : 'perspective'}`;
});
btnLight.addEventListener('click', () => {
  if (!renderer) return;
  if (pointLightId === null) {
    pointLightId = renderer.lights.create({ type: 'point', color: '#ffb36b', intensity: 4, position: [0, 3, 0], distance: 12 });
    btnLight.textContent = 'Lumière ponctuelle : on';
  } else {
    renderer.lights.remove(pointLightId);
    pointLightId = null;
    btnLight.textContent = 'Lumière ponctuelle : off';
  }
});
btnFollow.addEventListener('click', () => {
  if (!renderer) return;
  following = !following;
  if (following) renderer.camera.follow(ballId, [0, 4, 8]); else renderer.camera.unfollow();
  btnFollow.textContent = `Suivi : ${following ? 'balle' : 'libre'}`;
});

session.start(rules).catch(error => { statusEl.textContent = `Erreur : ${error.message}`; console.error(error); });
window.addEventListener('pagehide', () => {
  clearInterval(statusTimer);
  session.destroy();
});
