export function createServices() {
  const entries = new Map(); let closed = false;
  function nameOk(name) { if (typeof name !== 'string' || !name.trim()) throw new TypeError('Invalid service name'); }
  const readOnly = Object.freeze({
    get(name) { nameOk(name); return entries.get(name); },
    has(name) { nameOk(name); return entries.has(name); }
  });
  const registry = Object.freeze({ ...readOnly, provide(name, service) {
    nameOk(name); if (closed) throw new Error('Services are closed');
    if (entries.has(name)) throw new Error(`Duplicate service: ${name}`);
    if (service === undefined) throw new TypeError('Undefined service');
    entries.set(name, service);
  } });
  return { registry, readOnly, clear() { closed = true; entries.clear(); } };
}
