import test from 'node:test';
import assert from 'node:assert/strict';
import { v1 } from '../index.js';
import { createWorld } from '../core/world.js';
function fakeClock() { let now=0, n=0; const callbacks=new Map(); return { now:()=>now, request(cb){callbacks.set(++n,cb);return n},cancel(id){callbacks.delete(id)},tick(ms){now+=ms; const all=[...callbacks.values()]; callbacks.clear(); for(const cb of all)cb(now)},get size(){return callbacks.size} }; }
test('entités : création, copies entrantes, recherche, filtre, suppression et non-recyclage',()=>{
 const {world}=createWorld(), d={tag:'player',owner:0,position:[1,2,3],rotation:[0,1,0],scale:[1,1,1],components:{hp:100,nested:{n:1}}};
 const a=world.createEntity(d), b=world.createEntity({tag:'enemy'}); d.position[0]=55; d.components.nested.n=8;
 assert.equal(a.position[0],1); assert.equal(a.components.nested.n,1); assert.equal(world.get(a.id),a);
 assert.deepEqual(world.query('player'),[a]); assert.deepEqual(world.list(),[a,b]);
 assert.equal(world.remove(a.id),true); assert.equal(world.remove(a.id),false); assert.equal(world.get(a.id),undefined);
 assert.equal(world.createEntity().id,3); assert.throws(()=>{b.id=99},TypeError);
 assert.throws(()=>{a.components.nested.n=9},TypeError); a.components={hp:5}; assert.equal(a.components.hp,5); assert.throws(()=>{a.components={bad:new Date()}},TypeError);
});
test('validation stricte sans consommer les identifiants sur échec',()=>{
 const {world}=createWorld(); const cyclic={}; cyclic.self=cyclic;
 for(const d of [null,[],{id:9},{tag:1},{owner:-1},{owner:1.1},{position:[1,2]},{rotation:[0,NaN,0]},{scale:[1,2,'3']},{components:[]},{components:{x:undefined}},{components:{x:Infinity}},{components:{x:cyclic}},{components:{x:new Date()}},{components:{x:()=>{}}},{components:{x:[,1]}}]) assert.throws(()=>world.createEntity(d),TypeError);
 assert.equal(world.createEntity().id,1);
});
test('états répliqués atomiques, identifiants conservés et usage limité aux invités',async()=>{
 const clock=fakeClock(); let guestCtx, hostCtx, view;
 const guest=v1.create(null,{isHost:false},{clock,modules:[()=>({id:'rep',dependencies:[],init(c){guestCtx=c}})]});
 await guest.start({mount(v){view=v}});
 assert.equal(guestCtx.sim.world.createEntity,undefined);
 guestCtx.replication.replace([{id:9,tag:'player',components:{hp:7}},{id:42,position:[2,3,4]}]);
 assert.deepEqual(view.world.list().map(e=>e.id),[9,42]); assert.equal(view.world.get(9).components.hp,7);
 for (const records of [[{id:1},{id:1}],[{id:0}],[{id:44,position:[0]}]]) assert.throws(()=>guestCtx.replication.replace(records),TypeError);
 assert.deepEqual(view.world.list().map(e=>e.id),[9,42]);
 guestCtx.replication.replace([{id:2}]); assert.deepEqual(view.world.list().map(e=>e.id),[2]);
 const host=v1.create(null,{isHost:true},{clock,modules:[()=>({id:'rep',dependencies:[],init(c){hostCtx=c}})]}); await host.start({});
 assert.throws(()=>hostCtx.replication.replace([]),/guest-only/); guest.destroy(); assert.throws(()=>guestCtx.replication.replace([]),/destroyed/); host.destroy();
 const local=createWorld(); local.replaceReplicated([{id:42}]); local.replaceReplicated([]); assert.equal(local.world.createEntity().id,43);
});
test('service registry isolé et accès lecture seulement',async()=>{
 const clock=fakeClock(); let c1,c2,sv,vv; const service={value:5};
 const make = cb => ()=>({id:'m',dependencies:[],init(c){cb(c)}});
 const a=v1.create(null,null,{clock,modules:[make(c=>{c1=c;c.services.provide('data',service)})]});
 const b=v1.create(null,null,{clock,modules:[make(c=>{c2=c})]});
 await a.start({setup(s){sv=s.services},mount(v){vv=v.services}}); await b.start({});
 assert.equal(sv.get('data'),service); assert.equal(vv.has('data'),true); assert.equal(vv.provide,undefined); assert.equal(c2.services.has('data'),false);
 assert.throws(()=>c1.services.provide('data',{}),/Duplicate/); assert.throws(()=>c1.services.provide('',{}),/Invalid/);
 a.destroy(); assert.equal(sv.has('data'),false); assert.throws(()=>c1.services.provide('late',{}),/closed/); b.destroy();
});
test('ordre des phases par image et pas fixe, hôte et invité',async()=>{
 for (const isHost of [true,false]) {
  const clock=fakeClock(), log=[]; const mod=(id,dependencies=[])=>()=>({id,dependencies,...Object.fromEntries(['input','messages','step','physics','publish','frame'].map(h=>[h,()=>log.push(id+':'+h)]))});
  const s=v1.create(null,{isHost},{clock,modules:[mod('b',['a']),mod('a')]}); await s.start({step(){log.push('rules')},frame(){log.push('view')}});
  clock.tick(1000/60);
  const expected=['a:input','b:input','a:messages','b:messages'];
  if(isHost) expected.push('a:step','b:step','rules','a:physics','b:physics','a:publish','b:publish');
  expected.push('a:frame','b:frame','view'); assert.deepEqual(log,expected); s.destroy();
 }
});
test('rattrapage : input et messages une fois, phases fixes répétées',async()=>{
 const clock=fakeClock(),log=[]; const s=v1.create(null,null,{clock,modules:[()=>({id:'x',dependencies:[],input(){log.push('i')},messages(){log.push('m')},step(){log.push('s')},physics(){log.push('p')},publish(){log.push('u')},frame(){log.push('f')}})]});
 await s.start({step(){log.push('r')}}); clock.tick(1000); assert.deepEqual(log,['i','m',...Array(4).fill(['s','r','p','u']).flat(),'f']); s.destroy();
});
test('vue : instantanés profondément immuables, isolés et périmés après mutation',async()=>{
 const clock=fakeClock(); let world,view; const s=v1.create(null,null,{clock}); await s.start({setup(sim){world=sim.world;world.createEntity({tag:'a',components:{nested:{n:1}}})},mount(v){view=v}});
 const before=view.world.get(1); assert.equal(view.world.createEntity,undefined); assert.equal(view.world.remove,undefined);
 assert.throws(()=>{before.position[0]=9},TypeError); assert.throws(()=>{before.components.nested.n=5},TypeError); assert.throws(()=>view.world.list().push(before),TypeError);
 world.get(1).position[0]=3; assert.equal(before.position[0],0); assert.equal(view.world.get(1).position[0],3); assert.equal(view.world.query('a').length,1); s.destroy(); assert.deepEqual(view.world.list(),[]);
});
test('destruction en cours init : aucun service tardif, pas de montage ni boucle',async()=>{
 const clock=fakeClock();let finish,ctx,mounted=false,cleanups=0,lateError;
 const s=v1.create(null,null,{clock,modules:[()=>({id:'x',dependencies:[],async init(c){ctx=c; await new Promise(r=>finish=r); try{c.services.provide('late',1)}catch(e){lateError=e}},destroy(){cleanups++}})]});
 const start=s.start({mount(){mounted=true}}); s.destroy(); assert.equal(ctx.signal.aborted,true); assert.equal(cleanups,1); finish(); await start;
 assert.match(lateError.message,/closed/); assert.equal(mounted,false); assert.equal(clock.size,0); assert.equal(cleanups,2);
});
