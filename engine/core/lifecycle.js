// Factories must return fresh instances: no module state shared between sessions.
export function resolveModules(factories) {
  const modules = factories.map(factory => {
    if (typeof factory !== 'function') throw new TypeError('Modules must be factories');
    const m = factory();
    if (!m || typeof m.id !== 'string' || !m.id || !Array.isArray(m.dependencies) || m.dependencies.some(x => typeof x !== 'string')) throw new TypeError('Invalid module');
    return m;
  });
  const byId = new Map();
  for (const m of modules) { if (byId.has(m.id)) throw new Error(`Duplicate module: ${m.id}`); byId.set(m.id, m); }
  const sorted = [], state = new Map();
  function visit(m) {
    if (state.get(m.id) === 1) throw new Error(`Cyclic dependency: ${m.id}`);
    if (state.get(m.id) === 2) return;
    state.set(m.id, 1);
    for (const id of m.dependencies) { const dep = byId.get(id); if (!dep) throw new Error(`Missing dependency: ${id}`); visit(dep); }
    state.set(m.id, 2); sorted.push(m);
  }
  modules.forEach(visit);
  return sorted;
}
