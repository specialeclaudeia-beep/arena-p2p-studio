export function defaultClock() {
  if (typeof globalThis.requestAnimationFrame !== 'function' || typeof globalThis.cancelAnimationFrame !== 'function') {
    throw new Error('Provide options.clock when requestAnimationFrame is unavailable');
  }
  return { now: () => performance.now(), request: cb => globalThis.requestAnimationFrame(cb), cancel: id => globalThis.cancelAnimationFrame(id) };
}
