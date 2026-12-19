export type Vec3 = [number, number, number];
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ReadonlyJson = null | boolean | number | string | readonly ReadonlyJson[] | { readonly [key: string]: ReadonlyJson };
export interface EntityDescriptor { tag?: string; owner?: number; position?: Vec3; rotation?: Vec3; scale?: Vec3; components?: { [key: string]: Json } }
export interface Entity { readonly id: number; tag?: string; owner?: number; position: Vec3; rotation: Vec3; scale: Vec3; components?: { readonly [key: string]: ReadonlyJson } }
export interface EntitySnapshot { readonly id: number; readonly tag?: string; readonly owner?: number; readonly position: readonly [number, number, number]; readonly rotation: readonly [number, number, number]; readonly scale: readonly [number, number, number]; readonly components?: { readonly [key: string]: ReadonlyJson } }
export interface ReadonlyWorld { get(id: number): EntitySnapshot | undefined; list(): readonly EntitySnapshot[]; query(tag: string): readonly EntitySnapshot[] }
export interface World { createEntity(descriptor?: EntityDescriptor): Entity; get(id: number): Entity | undefined; remove(id: number): boolean; list(): Entity[]; query(tag: string): Entity[] }
export interface ServiceReader { get(name: string): unknown; has(name: string): boolean }
export interface ServiceRegistry extends ServiceReader { provide(name: string, service: unknown): void }
export interface Sim { world: World; services: ServiceReader; net: unknown; signal: AbortSignal }
export interface View { container: unknown; world: ReadonlyWorld; services: ServiceReader; net: unknown; signal: AbortSignal }
export interface Rules { setup?(sim: Sim): void | Promise<void>; step?(sim: Sim, dt: number): void; mount?(view: View): void | Promise<void>; frame?(view: View, dt: number): void }
export interface ReplicatedEntity extends EntityDescriptor { id: number }
export interface Context { sim: Omit<Sim, 'world'> & { world: World | ReadonlyWorld }; view: View; net: unknown; signal: AbortSignal; authoritative: boolean; services: ServiceRegistry; replication: { replace(records: ReplicatedEntity[]): void } }
export interface Module { id: string; dependencies: string[]; init?(context: Context): void | Promise<void>; input?(context: Context, dt: number): void; messages?(context: Context, dt: number): void; step?(context: Context, dt: number): void; physics?(context: Context, dt: number): void; publish?(context: Context, dt: number): void; frame?(context: Context, dt: number): void; destroy?(context: Context): void }
export interface Clock { now(): number; request(cb: (time: number) => void): unknown; cancel(handle: unknown): void }
export interface Options { hz?: 30 | 60; clock?: Clock; modules?: Array<() => Module>; onError?: (error: unknown) => void }
export interface Session { start(rules: Rules): Promise<void>; destroy(): void }
export interface Net { isHost?: boolean; isSolo?: boolean }
export interface EngineV1 { create(container: unknown, net?: Net | null, options?: Options): Session }
declare global { interface Window { ArenaEngine: { v1: EngineV1 } } }
