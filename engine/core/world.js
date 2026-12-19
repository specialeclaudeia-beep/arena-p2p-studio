// A deliberately small internal world; this is not a final public entity API.
export function createWorld() {
  let nextId = 1;
  const entities = new Map();
  return {
    createEntity() {
      if (!Number.isSafeInteger(nextId)) throw new RangeError('Entity IDs exhausted');
      const entity = { id: nextId++, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
      entities.set(entity.id, entity);
      return entity;
    },
    clear() { entities.clear(); }
  };
}
