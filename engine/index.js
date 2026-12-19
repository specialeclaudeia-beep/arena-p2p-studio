import { createSession } from './core/session.js';
export const v1 = Object.freeze({ create: createSession });
// Do not replace the historical GamePlugin object.
if (typeof window !== 'undefined') {
  const namespace = window.ArenaEngine ?? (window.ArenaEngine = {});
  namespace.v1 = v1;
}
