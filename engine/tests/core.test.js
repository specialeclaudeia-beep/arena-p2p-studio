import test from 'node:test';
import assert from 'node:assert/strict';
import { v1 } from '../index.js';
import { createGamePlugin } from '../adapters/game-plugin.js';
function fakeClock() {
  let time = 0, next = 0; const pending = new Map();
  return { now: () => time, request(cb) { const id = ++next; pending.set(id, cb); return id; }, cancel(id) { pending.delete(id); }, advance(ms) { time += ms; const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(cb => cb(time)); }, get size() { return pending.size; } };
}
test('cycle de vie, fréquence fixe, rendu et destruction répétée', async () => {
  const clock = fakeClock(), events = [];
  const s = v1.create(null, null, { clock, modules: [() => ({ id: 'm', dependencies: [], init() { events.push('init'); }, step(_, dt) { events.push(dt); }, frame() { events.push('module-frame'); }, destroy() { events.push('destroy'); } })] });
  await s.start({ setup() { events.push('setup'); }, mount() { events.push('mount'); }, step(_, dt) { assert.equal(dt, 1 / 60); events.push('step'); }, frame() { events.push('frame'); } });
  assert.deepEqual(events, ['init', 'setup', 'mount']); assert.equal(clock.size, 1);
  clock.advance(1000 / 60); assert.deepEqual(events.slice(3), [1/60, 'step', 'module-frame', 'frame']);
  s.destroy(); s.destroy(); assert.equal(clock.size, 0); assert.equal(events.filter(x => x === 'destroy').length, 1);
  await assert.rejects(s.start({}), /once/);
});
test('30 Hz et rattrapage limité à quatre, arriéré abandonné', async () => {
  const clock = fakeClock(); let n = 0, frames = 0;
  const s = v1.create(null, null, {clock, hz:30}); await s.start({ step(_,dt) { assert.equal(dt,1/30); n++; }, frame() { frames++; } });
  clock.advance(1000); assert.equal(n,4); assert.equal(frames,1); clock.advance(1); assert.equal(n,4); s.destroy();
  assert.throws(() => v1.create(null, null, {clock,hz:45}), /hz/);
});
test('identifiants croissants et mondes isolés', async () => {
  const clock = fakeClock(); let a,b;
  const s1 = v1.create(null,null,{clock}), s2 = v1.create(null,null,{clock});
  await s1.start({setup(sim){ a = sim.world; }}); await s2.start({setup(sim){ b = sim.world; }});
  const e = a.createEntity(); assert.deepEqual(e, {id:1, position:[0,0,0], rotation:[0,0,0], scale:[1,1,1]});
  assert.equal(a.createEntity().id,2); assert.equal(b.createEntity().id,1); assert.notEqual(a,b); s1.destroy(); s2.destroy();
});
test('dépendances triées, erreurs et destruction inverse', async () => {
  const clock = fakeClock(), log = [];
  const f = (id, dependencies=[]) => () => ({id, dependencies, init(){log.push('+'+id)},destroy(){log.push('-'+id)}});
  const s = v1.create(null,null,{clock,modules:[f('b',['a']),f('a')]}); await s.start({}); s.destroy(); assert.deepEqual(log,['+a','+b','-b','-a']);
  assert.throws(()=>v1.create(null,null,{clock,modules:[f('a',['b'])]}),/Missing/);
  assert.throws(()=>v1.create(null,null,{clock,modules:[f('a',['b']),f('b',['a'])]}),/Cyclic/);
  assert.throws(()=>v1.create(null,null,{clock,modules:[f('a'),f('a')]}),/Duplicate/);
});
test('échec init nettoie aussi le module partiellement initialisé', async () => {
  const clock = fakeClock(), log = [];
  const s = v1.create(null,null,{clock,modules:[()=>({id:'a',dependencies:[],destroy(){log.push('a')}}),()=>({id:'b',dependencies:['a'],init(){throw Error('boom')},destroy(){log.push('b')}})]});
  await assert.rejects(s.start({}),/boom/); assert.deepEqual(log,['b','a']); assert.equal(clock.size,0); s.destroy(); assert.deepEqual(log,['b','a']);
});
test('hôte et solo simulent ; invité ne simule pas mais rend', async () => {
  for (const [net, expected] of [[{isHost:true},true],[{isHost:false,isSolo:true},true],[{isHost:false},false]]) {
    const clock=fakeClock(); let setups=0, steps=0, modSteps=0, frames=0;
    const s=v1.create(null,net,{clock,modules:[()=>({id:'m',dependencies:[],step(){modSteps++}})]});
    await s.start({setup(){setups++},step(){steps++},frame(){frames++}}); clock.advance(1000/60);
    assert.equal(setups,Number(expected)); assert.equal(steps,Number(expected)); assert.equal(modSteps,Number(expected)); assert.equal(frames,1); s.destroy();
  }
});
test('destruction synchrone pendant chargement tardif', async () => {
  const clock = fakeClock(), log = []; let resolve;
  const s=v1.create(null,null,{clock,modules:[()=>({id:'m',dependencies:[],async init({signal}) { await new Promise(r=>resolve=r); log.push(signal.aborted?'aborted':'active'); },destroy(){log.push('destroy')}})]});
  const starting=s.start({mount(){log.push('mount')}}); s.destroy(); assert.deepEqual(log,['destroy']); resolve(); await starting;
  assert.deepEqual(log,['destroy','aborted','destroy']); assert.equal(clock.size,0);
});
test('adaptateur respecte init/destroy et annule une ancienne session', async () => {
  const clock=fakeClock(); let mounts=0; const plugin=createGamePlugin({nom:'Jeu',joueursMin:1,joueursMax:2,bandePassanteKbps:32},()=>({mount(){mounts++}}),{clock});
  await plugin.init({}, {isHost:true}); assert.equal(clock.size,1); await plugin.init({}, {isHost:true}); assert.equal(clock.size,1); assert.equal(mounts,2); plugin.destroy(); plugin.destroy(); assert.equal(clock.size,0);
});
test('erreur de frame nettoie la session', async () => {
  const clock=fakeClock(); let err, destroyed=0;
  const s=v1.create(null,null,{clock,onError:e=>err=e,modules:[()=>({id:'m',dependencies:[],destroy(){destroyed++}})]});
  await s.start({frame(){throw Error('frame')}}); clock.advance(10); assert.equal(err.message,'frame'); assert.equal(destroyed,1); assert.equal(clock.size,0);
});
