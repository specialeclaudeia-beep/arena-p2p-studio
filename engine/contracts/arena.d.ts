export type Vec3 = [number, number, number];
/** Provisional internal representation, not a stable public entity API. */
export interface Entity { readonly id: number; position: Vec3; rotation: Vec3; scale: Vec3 }
export interface World { createEntity(): Entity }
export interface Sim { world: World; net: unknown; signal: AbortSignal }
export interface View { container: unknown; net: unknown; signal: AbortSignal }
export interface Rules { setup?(sim: Sim): void | Promise<void>; step?(sim: Sim, dt: number): void; mount?(view: View): void | Promise<void>; frame?(view: View, dt: number): void }
export interface Context { sim: Sim; view: View; net: unknown; signal: AbortSignal; authoritative: boolean }
export interface Module { id: string; dependencies: string[]; init?(context: Context): void | Promise<void>; step?(context: Context, dt: number): void; frame?(context: Context, dt: number): void; destroy?(context: Context): void }
export interface Clock { now(): number; request(cb: (time: number) => void): unknown; cancel(handle: unknown): void }
export interface Options { hz?: 30 | 60; clock?: Clock; modules?: Array<() => Module>; onError?: (error: unknown) => void }
export interface Session { start(rules: Rules): Promise<void>; destroy(): void }
export interface Net { isHost?: boolean; isSolo?: boolean }
export interface EngineV1 { create(container: unknown, net?: Net | null, options?: Options): Session }
declare global { interface Window { ArenaEngine: { v1: EngineV1 } } }
