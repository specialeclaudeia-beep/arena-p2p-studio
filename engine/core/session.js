import { createWorld } from './world.js';
import { defaultClock } from './clock.js';
import { resolveModules } from './lifecycle.js';
import { createServices } from './services.js';

export function createSession(container, net, options = {}) {
  const hz = options.hz ?? 60;
  if (hz !== 30 && hz !== 60) throw new RangeError('hz must be 30 or 60');
  const clock = options.clock ?? defaultClock();
  if (!clock || ['now', 'request', 'cancel'].some(k => typeof clock[k] !== 'function')) throw new TypeError('Invalid clock');
  const modules = resolveModules(options.modules ?? []);
  const controller = new AbortController();
  const store = createWorld();
  const services = createServices();
  const authoritative = !net || net.isHost === true || net.isSolo === true;
  const sim = { world: authoritative ? store.world : store.readOnly, services: services.readOnly, net, signal: controller.signal };
  const view = { container, world: store.readOnly, services: services.readOnly, net, signal: controller.signal };
  const replication = Object.freeze({ replace(records) {
    if (authoritative) throw new Error('Replication replacement is guest-only');
    if (controller.signal.aborted) throw new Error('Session is destroyed');
    store.replaceReplicated(records);
  } });
  const context = { sim, view, net, signal: controller.signal, authoritative, services: services.registry, replication };
  let state = 'new', handle = null, previous = 0, accumulator = 0;
  let active = [], rules;
  const fixed = 1 / hz;
  function cleanupModule(m) { try { m.destroy?.(context); } catch (e) { options.onError?.(e); } }
  function destroy() {
    if (state === 'destroyed') return;
    state = 'destroyed'; controller.abort();
    if (handle !== null) { clock.cancel(handle); handle = null; }
    for (const m of active.splice(0).reverse()) cleanupModule(m);
    store.clear();
    services.clear();
  }
  function tick(now) {
    handle = null;
    if (state !== 'running') return;
    try {
      const dt = Math.max(0, (now - previous) / 1000); previous = now;
      for (const m of modules) { m.input?.(context, dt); if (state !== 'running') return; }
      for (const m of modules) { m.messages?.(context, dt); if (state !== 'running') return; }
      if (authoritative) {
        accumulator += dt;
        let count = 0;
        while (accumulator + 1e-10 >= fixed && count < 4 && state === 'running') {
          for (const m of modules) { m.step?.(context, fixed); if (state !== 'running') return; }
          rules.step?.(sim, fixed); if (state !== 'running') return;
          for (const m of modules) { m.physics?.(context, fixed); if (state !== 'running') return; }
          for (const m of modules) { m.publish?.(context, fixed); if (state !== 'running') return; }
          accumulator -= fixed; count++;
        }
        // Drop excess whole steps but preserve the fractional remainder.
        if (count === 4 && accumulator >= fixed) accumulator %= fixed;
      }
      for (const m of modules) { m.frame?.(context, dt); if (state !== 'running') return; }
      rules.frame?.(view, dt); if (state !== 'running') return;
      handle = clock.request(tick);
    } catch (e) { destroy(); if (options.onError) options.onError(e); else throw e; }
  }
  async function start(input) {
    if (state !== 'new') throw new Error('Session can only be started once');
    if (!input || typeof input !== 'object') throw new TypeError('Invalid rules');
    state = 'starting'; rules = input;
    try {
      for (const m of modules) {
        if (state === 'destroyed') return;
        active.push(m);
        try { await m.init?.(context); } finally {
          // In-flight initialization can acquire resources after synchronous destroy.
          if (state === 'destroyed') cleanupModule(m);
        }
      }
      if (state === 'destroyed') return;
      if (authoritative) await rules.setup?.(sim);
      if (state === 'destroyed') return;
      await rules.mount?.(view);
      if (state === 'destroyed') return;
      state = 'running'; previous = clock.now(); handle = clock.request(tick);
    } catch (e) { destroy(); throw e; }
  }
  return { start, destroy };
}
