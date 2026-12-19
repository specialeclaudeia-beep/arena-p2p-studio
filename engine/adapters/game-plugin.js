import { v1 } from '../index.js';
// The caller explicitly assigns the returned object to window.GamePlugin.
export function createGamePlugin(metadata, rulesFactory, options = {}) {
  let session = null;
  return {
    ...metadata,
    init(container, net) {
      if (session) session.destroy();
      const current = v1.create(container, net, options);
      session = current;
      const started = current.start(rulesFactory());
      started.catch(error => { if (session === current) session = null; if (options.onError) options.onError(error); else console.error(error); });
      return started;
    },
    destroy() { if (session) { session.destroy(); session = null; } }
  };
}
