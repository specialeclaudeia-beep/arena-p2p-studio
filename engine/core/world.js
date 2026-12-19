// JSON cloning rejects class instances, accessors, holes, cycles and non-finite numbers.
function jsonCopy(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object') throw new TypeError('Expected JSON data');
  if (seen.has(value)) throw new TypeError('Cyclic JSON data');
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (!array && proto !== Object.prototype && proto !== null) throw new TypeError('Expected plain JSON object');
  if (Reflect.ownKeys(value).some(k => typeof k !== 'string')) throw new TypeError('Invalid JSON key');
  seen.add(value);
  const result = array ? [] : {};
  const keys = Object.keys(value);
  if (array && (keys.length !== value.length || keys.some((key, i) => key !== String(i)))) throw new TypeError('Expected dense array');
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property || !('value' in property)) throw new TypeError('Accessors are not JSON data');
    Object.defineProperty(result, key, {value: jsonCopy(property.value, seen), writable: true, enumerable: true, configurable: true});
  }
  seen.delete(value); return result;
}
function freezeDeep(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeDeep); Object.freeze(value); }
  return value;
}
function descriptor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new TypeError('Invalid descriptor');
  const d = jsonCopy(input);
  for (const key of Object.keys(d)) if (!['tag', 'owner', 'position', 'rotation', 'scale', 'components'].includes(key)) throw new TypeError(`Unknown descriptor field: ${key}`);
  if ('tag' in d && typeof d.tag !== 'string') throw new TypeError('Invalid tag');
  if ('owner' in d && (!Number.isSafeInteger(d.owner) || d.owner < 0)) throw new TypeError('Invalid owner');
  for (const k of ['position','rotation','scale']) if (k in d && (!Array.isArray(d[k]) || d[k].length !== 3 || d[k].some(n => typeof n !== 'number' || !Number.isFinite(n)))) throw new TypeError(`Invalid ${k}`);
  if ('components' in d && (!d.components || Array.isArray(d.components) || typeof d.components !== 'object')) throw new TypeError('Invalid components');
  return d;
}
function makeEntity(id, input) {
  const d = descriptor(input);
  const e = { id, position: d.position ?? [0,0,0], rotation: d.rotation ?? [0,0,0], scale: d.scale ?? [1,1,1] };
  Object.defineProperty(e, 'id', {value:id, enumerable:true, writable:false, configurable:false});
  if ('tag' in d) e.tag = d.tag;
  if ('owner' in d) e.owner = d.owner;
  let components;
  function setComponents(value) {
    const copy = jsonCopy(value);
    if (!copy || Array.isArray(copy) || typeof copy !== 'object') throw new TypeError('Invalid components');
    components = freezeDeep(copy);
    Object.defineProperty(e, 'components', { get: () => components, set: setComponents, enumerable: true, configurable: true });
  }
  Object.defineProperty(e, 'components', { get: () => components, set: setComponents, enumerable: false, configurable: true });
  if ('components' in d) e.components = d.components;
  return e;
}
export function createWorld() {
  let nextId = 1, closed = false;
  const entities = new Map();
  const snapshot = e => {
    if (e === undefined) return undefined;
    const copy = {};
    for (const key of Object.keys(e)) copy[key] = key === 'components' ? jsonCopy(e.components) : jsonCopy(e[key]);
    return freezeDeep(copy);
  };
  const readOnly = Object.freeze({
    get(id) { return snapshot(entities.get(id)); },
    list() { return Object.freeze([...entities.values()].map(snapshot)); },
    query(tag) { return Object.freeze([...entities.values()].filter(e => e.tag === tag).map(snapshot)); }
  });
  const world = Object.freeze({
    createEntity(input = {}) {
      if (closed) throw new Error('World is closed');
      if (!Number.isSafeInteger(nextId)) throw new RangeError('Entity IDs exhausted');
      const e = makeEntity(nextId, input); nextId++; entities.set(e.id, e); return e;
    },
    get(id) { return entities.get(id); },
    remove(id) { if (closed) throw new Error('World is closed'); return entities.delete(id); },
    list() { return [...entities.values()]; },
    query(tag) { return [...entities.values()].filter(e => e.tag === tag); }
  });
  function replaceReplicated(records) {
    if (closed) throw new Error('World is closed');
    if (!Array.isArray(records)) throw new TypeError('Expected replicated array');
    const incoming = new Map(); let max = 0;
    for (const record of records) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('Invalid replicated entity');
      const copy = jsonCopy(record), {id, ...rest} = copy;
      if (!Number.isSafeInteger(id) || id < 1 || incoming.has(id)) throw new TypeError('Invalid or duplicate replicated ID');
      incoming.set(id, makeEntity(id, rest)); max = Math.max(max, id);
    }
    entities.clear(); for (const [id,e] of incoming) entities.set(id,e);
    nextId = Math.max(nextId, max + 1);
  }
  return { world, readOnly, replaceReplicated, clear() { closed = true; entities.clear(); } };
}
