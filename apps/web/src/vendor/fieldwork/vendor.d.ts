declare module "@/vendor/fieldwork/grove/world.js" {
  const mod: any;
  export const CELL: number;
  export const CHUNK_CELLS: number;
  export const WATER_LEVEL: number;
  export const CORE_N: number;
  export class GroveWorld {
    constructor(seed?: number);
    seed: number;
    chunks: Map<string, any>;
    getHeightCell(ix: number, iz: number): number;
    getTreeCell(ix: number, iz: number): number;
    getClearedCell(ix: number, iz: number): number;
    normalAtCell(ix: number, iz: number): { x: number; y: number; z: number };
    slopeAtCell(ix: number, iz: number): number;
    heightAt(x: number, z: number): number;
    slopeAt(x: number, z: number): number;
    moistureAt(x: number, z: number): number;
    [key: string]: any;
  }
  export function hashCell(ix: number, iz: number, seed?: number, salt?: number): number;
  export function smoothstep(a: number, b: number, x: number): number;
  export function normalizeSeed(value: unknown): number;
  export default mod;
}
declare module "@/vendor/fieldwork/grove/ecosystem.js" {
  export function placeEcosystem(world: any): {
    pines: any[]; deciduous: any[]; birch: any[]; bushes: any[]; rocks: any[]; grass: any[]; flowers: any[];
    trees: any[]; counts: Record<string, number>;
  };
  const mod: any;
  export default mod;
}
declare module "@/vendor/fieldwork/grove/meshes.js" {
  import * as T from "@/vendor/fieldwork/world/vendor/three.module.min.js";
  export function buildVegetationGeometries(): any;
  export function buildPeopleGeometries(): any;
  export function makeColoredMaterial(options?: any): any;
  export { T };
  const mod: any;
  export default mod;
}
declare module "@/vendor/fieldwork/world/vendor/three.module.min.js" {
  const T: any;
  export = T;
}
