// Niveaux de qualité graphique et adaptation à la fréquence d'images.
export const QUALITY_LEVELS = Object.freeze(['low', 'medium', 'high']);

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({ maxPixelRatio: 1, shadowMapSize: 512, antialias: false }),
  medium: Object.freeze({ maxPixelRatio: 1.5, shadowMapSize: 1024, antialias: true }),
  high: Object.freeze({ maxPixelRatio: 2, shadowMapSize: 2048, antialias: true })
});

export const ADAPTIVE = Object.freeze({
  windowSeconds: 2,      // durée d'observation avant décision
  cooldownSeconds: 4,    // délai minimal entre deux changements
  downFps: 40,           // en dessous : baisser la qualité
  upFps: 55              // au-dessus pendant la fenêtre : monter (jusqu'à high)
});

export function resolveQuality(level) {
  if (!QUALITY_LEVELS.includes(level)) throw new RangeError(`quality must be one of ${QUALITY_LEVELS.join(', ')} or auto`);
  return level;
}

// Décide des changements de niveau à partir des durées de frame réelles. Pas de horloge propre : dt fourni.
export function createAdaptiveQuality({ initial = 'medium', onChange }) {
  let index = QUALITY_LEVELS.indexOf(initial);
  let elapsed = 0, frames = 0, cooldown = 0;
  return {
    level() { return QUALITY_LEVELS[index]; },
    sample(dt) {
      if (!(dt > 0)) return;
      elapsed += dt; frames++; cooldown = Math.max(0, cooldown - dt);
      if (elapsed < ADAPTIVE.windowSeconds) return;
      const fps = frames / elapsed;
      elapsed = 0; frames = 0;
      if (cooldown > 0) return;
      let next = index;
      if (fps < ADAPTIVE.downFps && index > 0) next = index - 1;
      else if (fps > ADAPTIVE.upFps && index < QUALITY_LEVELS.length - 1) next = index + 1;
      if (next !== index) {
        index = next; cooldown = ADAPTIVE.cooldownSeconds;
        onChange(QUALITY_LEVELS[index]);
      }
    },
    reset(level) { index = QUALITY_LEVELS.indexOf(level); elapsed = 0; frames = 0; cooldown = 0; }
  };
}
