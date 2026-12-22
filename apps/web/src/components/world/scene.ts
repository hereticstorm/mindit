import { T as T3 } from "@/vendor/fieldwork/grove/meshes.js";
import { GroveWorld, hashCell, smoothstep } from "@/vendor/fieldwork/grove/world.js";
import { placeEcosystem } from "@/vendor/fieldwork/grove/ecosystem.js";
import { buildVegetationGeometries } from "@/vendor/fieldwork/grove/meshes.js";
import type { SceneStats, WorldEdge, WorldSettlement, WorldState } from "./types";

const T: any = T3;

const ISLAND_SCALE = 4.2;
const CELL = 0.25;
const TIMELINE_SECONDS = 22;

const PALETTE = {
  sand: new T.Color(0xd9c68f),
  wetSand: new T.Color(0xb8a776),
  grass: new T.Color(0x8fae5e),
  grassDark: new T.Color(0x70954c),
  forest: new T.Color(0x62884a),
  rock: new T.Color(0x8b8778),
  seabed: new T.Color(0x3f7d74),
  deep: new T.Color(0x1f4c5c),
  cleared: new T.Color(0x9e9a6d),
  skirt: new T.Color(0x46523f),
};

const SKY_DAY = new T.Color(0x9dcbe4);
const SKY_DUSK = new T.Color(0xd59a7a);
const SKY_NIGHT = new T.Color(0x0a1226);
const WATER_DAY = new T.Color(0x165a76);
const WATER_NIGHT = new T.Color(0x123a52);

const MODEL_COLORS: Record<string, number> = {
  base: 0x6ec6ff,
  adapter: 0xa58bff,
  finetune: 0x5fe3b0,
  quantized: 0xf4c56a,
  rag: 0xff9ad5,
};

const AGENT_COLORS: Record<string, number> = {
  active: 0x5fe3b0,
  running: 0xffc857,
  dormant: 0x7c8494,
  verified: 0x5fe3b0,
  unverified: 0xffc857,
};

function hash01(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100000) / 100000;
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

export type Quality = "low" | "medium" | "high";

export interface RookeryCallbacks {
  onSelect?: (selection: { kind: "settlement" | "island"; id: string } | null) => void;
  onStats?: (stats: SceneStats) => void;
  onTimeline?: (progress: number, stage: string) => void;
}

export interface Overlays {
  lineage: boolean;
  flows: boolean;
  labels: boolean;
}

interface IslandInfo {
  id: string;
  name: string;
  kind: string;
  center: any;
  world: any;
  terrain: any;
  group: any;
  label: any;
  radius: number;
}

interface SettlementInfo {
  settlement: WorldSettlement;
  islandId: string;
  position: any;
  height: number;
  hitMesh: any;
  beacon?: any;
  gem?: any;
  label: any;
  group: any;
}

interface EdgeVisual {
  edge: WorldEdge;
  line: any;
  curve: any;
  type: "lineage" | "binding" | "activity";
  particle?: any;
  phase: number;
  simulated: boolean;
}

function makeLabelSprite(text: string, sub: string, accent: string, big = false): any {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 160;
  const context = canvas.getContext("2d")!;
  context.clearRect(0, 0, 512, 160);
  context.fillStyle = "rgba(8, 10, 18, 0.62)";
  context.beginPath();
  context.roundRect(6, 22, 500, 116, 26);
  context.fill();
  context.fillStyle = accent;
  context.beginPath();
  context.arc(42, 62, 9, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#f4f5ff";
  context.font = `600 ${big ? 40 : 34}px ui-sans-serif, -apple-system, "Segoe UI", sans-serif`;
  context.fillText(text.length > 22 ? `${text.slice(0, 21)}…` : text, 64, 74);
  context.fillStyle = "rgba(190, 198, 225, 0.72)";
  context.font = "22px ui-monospace, Menlo, monospace";
  context.fillText(sub.length > 34 ? `${sub.slice(0, 33)}…` : sub, 30, 116);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  const material = new T.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false });
  const sprite = new T.Sprite(material);
  const scale = big ? 1.25 : 1;
  sprite.scale.set(24 * scale, 7.5 * scale, 1);
  return sprite;
}

export class RookeryScene {
  private renderer: any;
  private scene: any;
  private camera: any;
  private canvas: HTMLCanvasElement;
  private state: WorldState;
  private callbacks: RookeryCallbacks;
  private raf = 0;
  private disposed = false;

  private islands = new Map<string, IslandInfo>();
  private settlements = new Map<string, SettlementInfo>();
  private edges: EdgeVisual[] = [];
  private edgeGroup = new T.Group();
  private labelGroup = new T.Group();
  private pulseGroup = new T.Group();

  private water: any;
  private waterUniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
  private oceanFloor: any;
  private sun: any;
  private hemi: any;
  private stars: any;
  private terrainMaterial: any;
  private vegetationPools: Array<{ mesh: any; kind: string; baseMatrices: any[] }> = [];
  private grassPools: any[] = [];

  private quality: Quality = "high";
  private overlays: Overlays = { lineage: true, flows: true, labels: true };
  private isMobile = false;

  // camera rig
  private target = new T.Vector3(0, 3, 0);
  private desiredTarget = new T.Vector3(0, 3, 0);
  private radius = 240;
  private desiredRadius = 240;
  private theta = 0.62;
  private desiredTheta = 0.62;
  private phi = 1.02;
  private desiredPhi = 1.02;

  private timeline: number | null = null;
  private dayPhase = 0.22;
  private autoDay = true;
  private elapsed = 0;
  private lastFrame = 0;
  private fps = 60;
  private frameMs = 16;
  private statsTimer = 0;
  private lastStatsAt = 0;
  private pointer = { down: false, x: 0, y: 0, startX: 0, startY: 0, moved: false, pan: false, pointerId: -1 };
  private raycaster = new T.Raycaster();
  private activeSelection: string | null = null;
  private recording = false;

  constructor(canvas: HTMLCanvasElement, state: WorldState, callbacks: RookeryCallbacks = {}) {
    this.canvas = canvas;
    this.state = state;
    this.callbacks = callbacks;
    this.isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
    this.quality = this.isMobile ? "medium" : "high";

    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.6));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = T.SRGBColorSpace;

    this.scene = new T.Scene();
    this.scene.background = SKY_DAY.clone();
    this.scene.fog = new T.FogExp2(SKY_DAY.clone(), 0.00085);

    this.camera = new T.PerspectiveCamera(42, 1, 0.5, 3200);
    this.scene.add(this.edgeGroup, this.pulseGroup, this.labelGroup);

    this.hemi = new T.HemisphereLight(0xdcecff, 0x35503f, 1.1);
    this.scene.add(this.hemi);
    this.sun = new T.DirectionalLight(0xfff0d4, 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.camera.left = -320;
    this.sun.shadow.camera.right = 320;
    this.sun.shadow.camera.top = 320;
    this.sun.shadow.camera.bottom = -320;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.terrainMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: T.DoubleSide });

    this.buildOcean();
    this.buildStars();
    this.buildWorld();
    const overview = this.overviewRadius();
    this.radius = overview;
    this.desiredRadius = overview;
    this.applyQuality();
    this.bindEvents();
    this.resize();
    this.applyDaylight(0.22);
    this.updateCamera(1);
    this.lastFrame = performance.now();
    this.loop();
  }

  /* ------------------------------------------------------------------ build */

  private islandLayout(count: number): Array<{ x: number; z: number }> {
    const points: Array<{ x: number; z: number }> = [];
    for (let index = 0; index < count; index += 1) {
      const ring = index === 0 ? 0 : 1 + Math.floor((index - 1) / 3);
      const angle = index * 2.399963 + (index === 0 ? 0.4 : 0);
      const distance = index === 0 ? 0 : 150 + (ring - 1) * 135 + (index % 3) * 26;
      points.push({ x: Math.cos(angle) * distance, z: Math.sin(angle) * distance });
    }
    return points;
  }

  private buildOcean(): void {
    this.oceanFloor = new T.Mesh(
      new T.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2),
      new T.MeshStandardMaterial({ color: 0x163c47, roughness: 0.95, metalness: 0 }),
    );
    this.oceanFloor.position.y = -9;
    this.scene.add(this.oceanFloor);

    const material = new T.MeshStandardMaterial({
      color: WATER_DAY.clone(), roughness: 0.28, metalness: 0.08, transparent: true, opacity: 0.92, depthWrite: false,
    });
    material.onBeforeCompile = (shader: any) => {
      shader.uniforms.uTime = this.waterUniforms.uTime;
      shader.uniforms.uNight = this.waterUniforms.uNight;
      shader.vertexShader = "varying vec2 seaPos;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n seaPos = position.xz;",
      );
      shader.fragmentShader = "varying vec2 seaPos;\n uniform float uTime;\n uniform float uNight;\n" + shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         float wave = sin(seaPos.x * 0.13 + seaPos.y * 0.27 + uTime * 0.9 + sin(seaPos.x * 0.08 + uTime * 0.4) * 1.2);
         float crest = smoothstep(0.9, 0.995, wave);
         diffuseColor.rgb += (0.007 * wave + 0.03 * crest) * (1.0 - 0.6 * uNight);
         float shimmer = smoothstep(0.95, 1.0, sin(seaPos.y * 0.31 - uTime * 1.4 + sin(seaPos.x * 0.19) * 2.0));
         diffuseColor.rgb += shimmer * 0.035 * (1.0 - uNight);`,
      );
    };
    this.water = new T.Mesh(new T.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), material);
    this.water.position.y = 0;
    this.water.receiveShadow = true;
    this.water.renderOrder = -1;
    this.scene.add(this.water);
  }

  private buildStars(): void {
    const positions: number[] = [];
    for (let index = 0; index < 900; index += 1) {
      const theta = hash01(`star-u-${index}`) * Math.PI * 2;
      const phi = Math.acos(0.08 + hash01(`star-v-${index}`) * 0.9);
      const radius = 1500;
      positions.push(radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi) * 0.85 + 60, radius * Math.sin(phi) * Math.sin(theta));
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    const material = new T.PointsMaterial({ color: 0xdfe8ff, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new T.Points(geometry, material);
    this.scene.add(this.stars);
  }

  private terrainColor(target: any, world: any, ix: number, iz: number): any {
    const height = world.getHeightCell(ix, iz);
    const slope = world.slopeAtCell(ix, iz);
    const forest = world.getTreeCell(ix, iz);
    const variation = hashCell(ix, iz, world.seed, 301);
    const patch = hashCell(Math.floor(ix / 5), Math.floor(iz / 5), world.seed, 302);
    if (height < 0) {
      const depth = smoothstep(0, 3.2, -height);
      target.copy(PALETTE.seabed).lerp(PALETTE.deep, depth);
      target.lerp(PALETTE.wetSand, (1 - smoothstep(0, 0.18, -height)) * 0.55);
      return target.multiplyScalar(0.9 + variation * 0.16);
    }
    const shore = 1 - smoothstep(0.1, 0.62, height + (variation - 0.5) * 0.12);
    target.copy(PALETTE.grass).lerp(PALETTE.grassDark, patch * 0.55 + variation * 0.2);
    if (forest > 0.5) target.lerp(PALETTE.forest, 0.6);
    target.lerp(PALETTE.sand, shore);
    const rockWeight = smoothstep(1.4, 2.4, slope + (variation - 0.5) * 0.16) * smoothstep(0.08, 0.4, height);
    target.lerp(PALETTE.rock, rockWeight * 0.86);
    return target.multiplyScalar(0.88 + variation * 0.2);
  }

  private buildIslandGeometry(world: any, islandId: string): any {
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const color = new T.Color();
    const N = 17;
    const ring: number[] = [];
    for (let x = 0; x < N; x += 1) ring.push(x);
    for (let z = 1; z < N; z += 1) ring.push(z * N + N - 1);
    for (let x = N - 2; x >= 0; x -= 1) ring.push((N - 1) * N + x);
    for (let z = N - 2; z >= 1; z -= 1) ring.push(z * N);
    const skirtDepth = 2.6 * ISLAND_SCALE;

    for (const chunk of world.chunks.values()) {
      const baseVertex = positions.length / 3;
      const baseIx = chunk.cx * 16;
      const baseIz = chunk.cz * 16;
      const topCount = N * N;
      for (let lz = 0; lz < N; lz += 1) {
        for (let lx = 0; lx < N; lx += 1) {
          const ix = baseIx + lx;
          const iz = baseIz + lz;
          positions.push(ix * CELL * ISLAND_SCALE, world.getHeightCell(ix, iz) * ISLAND_SCALE, iz * CELL * ISLAND_SCALE);
          const normal = world.normalAtCell(ix, iz);
          normals.push(normal.x, normal.y, normal.z);
          this.terrainColor(color, world, ix, iz);
          colors.push(color.r, color.g, color.b);
        }
      }
      for (let lz = 0; lz < N - 1; lz += 1) {
        for (let lx = 0; lx < N - 1; lx += 1) {
          const a = baseVertex + lz * N + lx;
          const b = a + 1;
          const c = a + N;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      const ringBase = positions.length / 3;
      for (let k = 0; k < ring.length; k += 1) {
        const top = ring[k]!;
        positions.push(positions[(baseVertex + top) * 3]!, positions[(baseVertex + top) * 3 + 1]! - skirtDepth, positions[(baseVertex + top) * 3 + 2]!);
        normals.push(normals[(baseVertex + top) * 3]! * 0.5, 0.2, normals[(baseVertex + top) * 3 + 2]! * 0.5);
        colors.push(PALETTE.skirt.r, PALETTE.skirt.g, PALETTE.skirt.b);
      }
      for (let k = 0; k < ring.length; k += 1) {
        const next = (k + 1) % ring.length;
        const t0 = baseVertex + ring[k]!;
        const t1 = baseVertex + ring[next]!;
        const b0 = ringBase + k;
        const b1 = ringBase + next;
        indices.push(t0, b0, b1, t0, b1, t1);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    void islandId;
    return geometry;
  }

  private buildWorld(): void {
    const islands = [...this.state.world.islands];
    if (islands.length === 0) {
      // still render the ocean
      this.buildEmptyIsland();
      return;
    }
    const layout = this.islandLayout(islands.length);
    const vegGeos = buildVegetationGeometries();
    const vegMatrices = new Map<string, Array<{ matrix: any; color: number }>>();
    const dummy = new T.Object3D();

    islands.forEach((island, index) => {
      const world = new GroveWorld(island.seed);
      const center = new T.Vector3(layout[index]!.x, 0, layout[index]!.z);
      const geometry = this.buildIslandGeometry(world, island.id);
      const terrain = new T.Mesh(geometry, this.terrainMaterial);
      terrain.position.copy(center);
      terrain.receiveShadow = true;
      terrain.castShadow = true;
      terrain.userData.islandId = island.id;
      terrain.name = `terrain:${island.id}`;
      this.scene.add(terrain);

      const label = makeLabelSprite(island.name, `${island.models.length} models · ${island.agents.length} agents`, island.kind === "family" ? "#8b7cff" : "#5fe3b0", true);
      label.position.set(center.x, 46, center.z);
      this.labelGroup.add(label);

      const info: IslandInfo = { id: island.id, name: island.name, kind: island.kind, center, world, terrain, group: terrain, label, radius: 12 * ISLAND_SCALE };
      this.islands.set(island.id, info);

      // vegetation placement via Fieldwork's deterministic ecosystem
      const eco = placeEcosystem(world);
      const pushInstance = (key: string, x: number, y: number, z: number, scale: number, rot: number, color = 0xffffff) => {
        dummy.position.set(center.x + x * ISLAND_SCALE, y * ISLAND_SCALE, center.z + z * ISLAND_SCALE);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.setScalar(scale * ISLAND_SCALE * 0.62);
        dummy.updateMatrix();
        const list = vegMatrices.get(key) ?? [];
        list.push({ matrix: dummy.matrix.clone(), color });
        vegMatrices.set(key, list);
      };
      const treeTints = [0xffffff, 0xf4f2e2, 0xe4f0dc, 0xfff1dd];
      for (const pine of eco.pines) pushInstance(`pine-${pine.variant ?? 0}`, pine.x, pine.y, pine.z, pine.scale, pine.rot, treeTints[pine.tint % treeTints.length]);
      for (const tree of eco.deciduous) pushInstance("deciduous", tree.x, tree.y, tree.z, tree.scale, tree.rot, treeTints[tree.tint % treeTints.length]);
      for (const tree of eco.birch) pushInstance("birch", tree.x, tree.y, tree.z, tree.scale, tree.rot, treeTints[tree.tint % treeTints.length]);
      for (const bush of eco.bushes) pushInstance(`bush-${bush.variant ?? 0}`, bush.x, bush.y, bush.z, bush.scale, bush.rot, 0xe8f2e0);
      for (const rock of eco.rocks) pushInstance(`rock-${rock.variant ?? 0}`, rock.x, rock.y, rock.z, rock.scale, rock.rot, 0xf0efe9);
      for (const grass of eco.grass) pushInstance("grass", grass.x, grass.y, grass.z, grass.scale * 0.55, grass.rot, 0xe9f3d6);
      for (const flower of eco.flowers) {
        pushInstance("flower-stem", flower.x, flower.y, flower.z, flower.scale, flower.rot, 0xdff0c8);
        pushInstance("flower-head", flower.x, flower.y, flower.z, flower.scale, flower.rot, flower.color);
      }
    });

    // global instanced pools (one draw call per geometry)
    const geometryFor = (key: string): any => {
      if (key.startsWith("pine-")) return vegGeos.pine[Number(key.split("-")[1])] ?? vegGeos.pine[0];
      if (key === "deciduous") return vegGeos.deciduous;
      if (key === "birch") return vegGeos.birch;
      if (key.startsWith("bush-")) return vegGeos.bush[Number(key.split("-")[1])] ?? vegGeos.bush[0];
      if (key.startsWith("rock-")) return vegGeos.rock[Number(key.split("-")[1])] ?? vegGeos.rock[0];
      if (key === "grass") return vegGeos.grass;
      if (key === "flower-stem") return vegGeos.flowerStem;
      return vegGeos.flowerHead;
    };
    const materialFor = (key: string): any => {
      if (key === "grass" || key.startsWith("flower")) {
        return new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: T.DoubleSide });
      }
      if (key.startsWith("rock")) return new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
      return new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, flatShading: true });
    };
    for (const [key, instances] of vegMatrices) {
      const mesh = new T.InstancedMesh(geometryFor(key), materialFor(key), instances.length);
      const color = new T.Color();
      instances.forEach((instance, index) => {
        mesh.setMatrixAt(index, instance.matrix);
        mesh.setColorAt(index, color.setHex(instance.color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.name = `veg:${key}`;
      const isGrass = key === "grass" || key.startsWith("flower");
      mesh.castShadow = !isGrass;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.vegetationPools.push({ mesh, kind: key, baseMatrices: instances.map((instance) => instance.matrix) });
      if (isGrass) this.grassPools.push(mesh);
    }

    this.buildSettlements();
    this.buildEdges();
  }

  private buildEmptyIsland(): void {
    const world = new GroveWorld(42);
    const geometry = this.buildIslandGeometry(world, "empty");
    const terrain = new T.Mesh(geometry, this.terrainMaterial);
    terrain.receiveShadow = true;
    this.scene.add(terrain);
    this.islands.set("(empty)", { id: "(empty)", name: "unexplored", kind: "family", center: new T.Vector3(), world, terrain, group: terrain, label: null, radius: 50 });
  }

  private placeOnIsland(island: IslandInfo, settlementId: string): { x: number; y: number; z: number } {
    const baseAngle = hash01(`${settlementId}:angle`) * Math.PI * 2;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const angle = baseAngle + attempt * 0.7;
      const radius = 1.6 + (attempt % 4) * 1.35 + hash01(`${settlementId}:r`) * 1.2;
      const lx = Math.cos(angle) * radius;
      const lz = Math.sin(angle) * radius;
      const height = island.world.heightAt(lx, lz);
      if (height > 0.28 && height < 6 && island.world.slopeAt(lx, lz) < 1.3) {
        return { x: island.center.x + lx * ISLAND_SCALE, y: height * ISLAND_SCALE, z: island.center.z + lz * ISLAND_SCALE };
      }
    }
    return { x: island.center.x, y: Math.max(0.4, island.world.heightAt(0, 0)) * ISLAND_SCALE, z: island.center.z };
  }

  private buildSettlements(): void {
    for (const settlement of this.state.world.settlements) {
      const island = this.islands.get(settlement.islandId) ?? this.islands.values().next().value;
      if (!island) continue;
      const spot = this.placeOnIsland(island, settlement.id);
      const group = new T.Group();
      group.position.set(spot.x, spot.y, spot.z);
      this.scene.add(group);

      const colorHex = settlement.kind === "agent" ? AGENT_COLORS[settlement.status] ?? AGENT_COLORS.active! : MODEL_COLORS[settlement.modelKind ?? "base"] ?? MODEL_COLORS.base!;
      const accent = new T.Color(colorHex);
      const bodyMat = new T.MeshStandardMaterial({ color: settlement.kind === "agent" ? 0xe9e2d3 : 0xdfe6f2, roughness: 0.82, metalness: 0.05 });
      const roofMat = new T.MeshStandardMaterial({ color: accent.clone().multiplyScalar(0.62), roughness: 0.7, metalness: 0.1 });
      const stoneMat = new T.MeshStandardMaterial({ color: 0x8d8b84, roughness: 0.95 });
      const beaconMat = new T.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.6, roughness: 0.4 });
      group.userData.beaconMat = beaconMat;

      let beacon: any;
      let gem: any;
      let height = 6;
      if (settlement.kind === "agent") {
        const plinth = new T.Mesh(new T.CylinderGeometry(3.1, 3.7, 0.9, 10), stoneMat);
        plinth.position.y = 0.45;
        const walls = new T.Mesh(new T.CylinderGeometry(2.1, 2.3, 3.2, 8), bodyMat);
        walls.position.y = 2.5;
        const roof = new T.Mesh(new T.ConeGeometry(3.1, 2.6, 8), roofMat);
        roof.position.y = 5.4;
        const tower = new T.Mesh(new T.CylinderGeometry(0.5, 0.65, 2.2, 6), stoneMat);
        tower.position.set(1.7, 3.6, 0.6);
        beacon = new T.Mesh(new T.IcosahedronGeometry(0.85, 1), beaconMat);
        beacon.position.set(1.7, 5.4, 0.6);
        height = 8;
        for (const mesh of [plinth, walls, roof, tower]) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          group.add(mesh);
        }
        group.add(beacon);
      } else {
        const plinth = new T.Mesh(new T.CylinderGeometry(2.6, 3.2, 0.8, 8), stoneMat);
        plinth.position.y = 0.4;
        const tiers = settlement.modelKind === "base" ? 2 : 3;
        let baseY = 0.8;
        for (let tier = 0; tier < tiers; tier += 1) {
          const size = 2.9 - tier * 0.55;
          const block = new T.Mesh(new T.BoxGeometry(size, 2.4, size), tier === tiers - 1 ? roofMat : bodyMat);
          block.position.y = baseY + 1.2;
          block.castShadow = true;
          block.receiveShadow = true;
          group.add(block);
          baseY += 2.4;
        }
        gem = new T.Mesh(new T.OctahedronGeometry(1.35, 0), beaconMat);
        gem.position.y = baseY + 1.7;
        height = baseY + 3.2;
        group.add(plinth, gem);
      }

      const hitMesh = new T.Mesh(new T.SphereGeometry(4.6, 8, 6), new T.MeshBasicMaterial({ visible: false }));
      hitMesh.position.y = height * 0.5;
      hitMesh.userData.settlementId = settlement.id;
      group.add(hitMesh);

      const subtitle =
        settlement.kind === "agent"
          ? `${settlement.status} · ${settlement.modelKey ? "bound model" : "unbound"}${settlement.simulated ? " · sandbox" : ""}`
          : `${settlement.modelKind} · ${settlement.serving ? "serving" : settlement.status}${settlement.simulated ? " · simulated" : ""}`;
      const accentCss = settlement.kind === "agent" && settlement.simulated ? "#ffc857" : `#${new T.Color(colorHex).getHexString()}`;
      const label = makeLabelSprite(settlement.name, subtitle, accentCss);
      label.position.set(spot.x, spot.y + height + 5.5, spot.z);
      this.labelGroup.add(label);

      this.settlements.set(settlement.id, { settlement, islandId: island.id, position: new T.Vector3(spot.x, spot.y, spot.z), height, hitMesh, beacon, gem, label, group });
    }
  }

  private settlementOrIslandPosition(id: string): any | null {
    const settlement = this.settlements.get(id);
    if (settlement) return settlement.position.clone().add(new T.Vector3(0, settlement.height + 2, 0));
    const island = this.islands.get(id);
    if (island) return island.center.clone().add(new T.Vector3(0, 26, 0));
    if (id.startsWith("user:") || id.startsWith("agent:")) {
      const ref = id.startsWith("agent:") ? id : [...this.settlements.keys()].find((key) => key.startsWith("model:")) ?? "";
      return this.settlementOrIslandPosition(ref);
    }
    return null;
  }

  private buildEdges(): void {
    const colors: Record<string, number> = { lineage: 0x9d8cff, binding: 0x4fd1c5, activity: 0xffb95c };
    let pulseIndex = 0;
    for (const edge of this.state.world.edges) {
      let from = this.settlementOrIslandPosition(edge.from);
      let to = this.settlementOrIslandPosition(edge.to);
      if (!from || !to) continue;
      // user-originated activity edges start from the island's coastal airspace for a nicer arc
      if (edge.from.startsWith("user:")) {
        const island = this.islands.get(this.settlements.get(edge.to)?.islandId ?? "");
        if (island) from = island.center.clone().add(new T.Vector3(0, 58, 0));
      }
      const distance = from.distanceTo(to);
      const mid = from.clone().lerp(to, 0.5);
      mid.y += distance * 0.22 + 14;
      const curve = new T.QuadraticBezierCurve3(from, mid, to);
      const points = curve.getPoints(edge.type === "lineage" ? 34 : 22);
      const geometry = new T.BufferGeometry().setFromPoints(points);
      const color = edge.type === "activity" ? (edge.simulated ? 0xffb95c : 0x5fe3b0) : colors[edge.type] ?? 0xffffff;
      const material = new T.LineBasicMaterial({
        color,
        transparent: true,
        opacity: edge.type === "activity" ? 0.42 : edge.type === "lineage" ? 0.55 : 0.3,
        depthWrite: false,
      });
      const line = new T.Line(geometry, material);
      line.visible = false;
      this.edgeGroup.add(line);

      let particle: any;
      if (pulseIndex < 64) {
        const particleMat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });
        particle = new T.Mesh(new T.SphereGeometry(edge.type === "activity" ? 1.5 : 1.1, 8, 6), particleMat);
        particle.visible = false;
        this.pulseGroup.add(particle);
        pulseIndex += 1;
      }
      this.edges.push({ edge, line, curve, type: edge.type, particle, phase: hash01(edge.id), simulated: edge.simulated });
    }
    this.applyOverlays();
  }

  /* ---------------------------------------------------------------- quality */

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.applyQuality();
  }

  private applyQuality(): void {
    const mobile = this.isMobile;
    const ratio = this.quality === "high" ? Math.min(window.devicePixelRatio || 1, mobile ? 1.4 : 1.75) : this.quality === "medium" ? Math.min(window.devicePixelRatio || 1, 1.25) : 1;
    if (!this.recording) {
      this.renderer.setPixelRatio(ratio);
      this.resize();
    }
    this.renderer.shadowMap.enabled = this.quality === "high";
    this.sun.castShadow = this.quality === "high";
    for (const island of this.islands.values()) {
      island.terrain.castShadow = this.quality !== "low";
    }
    for (const pool of this.vegetationPools) {
      if (pool.kind === "grass" || pool.kind.startsWith("flower")) {
        pool.mesh.visible = this.quality !== "low";
        if (this.quality === "medium" && pool.mesh.isInstancedMesh) pool.mesh.count = Math.floor(pool.mesh.count * 0.65);
        if (this.quality === "high" && pool.mesh.isInstancedMesh) pool.mesh.count = pool.baseMatrices.length;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  setOverlays(overlays: Partial<Overlays>): void {
    this.overlays = { ...this.overlays, ...overlays };
    this.applyOverlays();
  }

  private applyOverlays(): void {
    for (const visual of this.edges) {
      const visible =
        visual.type === "lineage" ? this.overlays.lineage || (this.timeline !== null && this.timeline >= 9 && this.timeline <= 16) :
        visual.type === "activity" ? this.overlays.flows || (this.timeline !== null && this.timeline >= 11.5 && this.timeline <= 19) :
        this.overlays.flows || (this.timeline !== null && this.timeline >= 9);
      visual.line.visible = visible;
      if (visual.particle) visual.particle.visible = visible && visual.type !== "binding";
    }
    if (this.labelGroup) this.labelGroup.visible = this.overlays.labels || this.timeline !== null;
  }

  /* ---------------------------------------------------------------- camera */

  flyToSettlement(id: string): void {
    const settlement = this.settlements.get(id);
    const island = this.islands.get(id);
    if (settlement) {
      this.timeline = null;
      this.desiredTarget.copy(settlement.position).add(new T.Vector3(0, settlement.height * 0.5, 0));
      this.desiredRadius = 36;
      this.desiredPhi = 1.08;
      // orbit the camera so the settlement sits in front of the island center
      const dx = settlement.position.x - (this.islands.get(settlement.islandId)?.center.x ?? 0);
      const dz = settlement.position.z - (this.islands.get(settlement.islandId)?.center.z ?? 0);
      this.desiredTheta = Math.atan2(dx, dz) + 0.5;
    } else if (island) {
      this.timeline = null;
      this.desiredTarget.copy(island.center).add(new T.Vector3(0, 8, 0));
      this.desiredRadius = 128;
      this.desiredPhi = 1.03;
      this.desiredTheta = 0.62;
    }
  }

  private overviewRadius(): number {
    const count = Math.max(1, this.islands.size);
    return count <= 1 ? 215 : count <= 3 ? 390 : 540;
  }

  resetView(): void {
    this.timeline = null;
    this.desiredTarget.set(0, 3, 0);
    this.desiredRadius = this.overviewRadius();
    this.desiredTheta = 0.62;
    this.desiredPhi = 1.02;
  }

  setSelection(id: string | null): void {
    this.activeSelection = id;
    for (const [key, info] of this.settlements) {
      const selected = key === id;
      info.group.scale.setScalar(selected ? 1.12 : 1);
    }
  }

  /* --------------------------------------------------------------- timeline */

  setTimeline(seconds: number | null, options: { recording?: boolean } = {}): void {
    this.timeline = seconds;
    if (seconds === null) {
      this.recording = false;
      this.applyOverlays();
      return;
    }
    this.recording = Boolean(options.recording);
    this.applyOverlays();
  }

  /** deterministic cinematic camera pose for t in [0, TIMELINE_SECONDS]. */
  private timelinePose(t: number): { target: any; radius: number; theta: number; phi: number; phase: number; stage: string } {
    const islands = [...this.islands.values()];
    const first = islands[0] ?? null;
    const focus = this.settlements.get(this.activeSelection ?? "") ??
      [...this.settlements.values()].find((item) => item.settlement.kind === "agent") ??
      [...this.settlements.values()].find((item) => item.settlement.serving) ??
      [...this.settlements.values()][0] ??
      null;
    const origin = new T.Vector3(0, 3, 0);
    const islandCenter = first ? first.center.clone().add(new T.Vector3(0, 6, 0)) : origin.clone();
    const focusPos = focus ? focus.position.clone().add(new T.Vector3(0, focus.height * 0.6, 0)) : islandCenter.clone();
    const oceanStart = new T.Vector3(islandCenter.x + 150, 7, islandCenter.z + 200);
    const oceanTarget = new T.Vector3(islandCenter.x + 20, 6, islandCenter.z + 40);
    void oceanStart;

    // keyframes: [time, target, radius, theta, phi, dayPhase]
    const keys: Array<{ t: number; target: any; radius: number; theta: number; phi: number; phase: number; stage: string }> = [
      { t: 0, target: oceanTarget.clone(), radius: 190, theta: 0.95, phi: 1.38, phase: 0.17, stage: "open water" },
      { t: 4.5, target: oceanTarget.clone().lerp(islandCenter, 0.55), radius: 118, theta: 0.75, phi: 1.3, phase: 0.22, stage: "approaching the island" },
      { t: 8, target: islandCenter.clone(), radius: 84, theta: 0.45, phi: 1.05, phase: 0.3, stage: "island settlement" },
      { t: 12, target: origin.clone(), radius: this.overviewRadius() * 1.08, theta: 0.3, phi: 0.92, phase: 0.33, stage: "the archipelago" },
      { t: 15, target: origin.clone(), radius: this.overviewRadius(), theta: 0.55, phi: 0.95, phase: 0.37, stage: "activity across the network" },
      { t: 18.6, target: focusPos.clone(), radius: 34, theta: this.theta + 0.9, phi: 1.1, phase: 0.41, stage: `inspecting ${focus?.settlement.name ?? "a settlement"}` },
      { t: 22, target: origin.clone(), radius: this.overviewRadius() * 1.2, theta: 0.3, phi: 0.84, phase: 0.74, stage: "night over the living network" },
    ];

    let a = keys[0]!;
    let b = keys[keys.length - 1]!;
    for (let index = 0; index < keys.length - 1; index += 1) {
      if (t >= keys[index]!.t && t <= keys[index + 1]!.t) {
        a = keys[index]!;
        b = keys[index + 1]!;
        break;
      }
    }
    const span = Math.max(0.0001, b.t - a.t);
    const raw = clamp((t - a.t) / span, 0, 1);
    const u = ease(raw);
    return {
      target: a.target.clone().lerp(b.target, u),
      radius: lerp(a.radius, b.radius, u),
      theta: lerp(a.theta, b.theta, u),
      phi: lerp(a.phi, b.phi, u),
      phase: lerp(a.phase, b.phase, u),
      stage: raw < 0.5 ? a.stage : b.stage,
    };
  }

  /* ---------------------------------------------------------------- daylight */

  setAutoDaylight(enabled: boolean): void {
    this.autoDay = enabled;
  }

  setDayPhase(phase: number): void {
    this.autoDay = false;
    this.dayPhase = clamp(phase, 0, 1);
  }

  private applyDaylight(phase: number): void {
    this.dayPhase = phase;
    const sunY = Math.sin(phase * Math.PI * 2);
    const day = smoothstep(-0.24, 0.24, sunY);
    const dusk = 1 - Math.min(1, Math.abs(sunY) / 0.32);
    const color = new T.Color().copy(SKY_NIGHT).lerp(SKY_DAY, day).lerp(SKY_DUSK, dusk * 0.4 * (day > 0.05 ? 1 : 0.45));
    this.scene.background.copy(color);
    this.scene.fog.color.copy(color);
    this.scene.fog.density = lerp(0.00085, 0.00068, day);
    this.waterUniforms.uNight.value = 1 - day;
    this.water.material.color.copy(WATER_NIGHT).lerp(WATER_DAY, day);
    this.water.material.opacity = lerp(0.95, 0.9, day);
    const angle = phase * Math.PI * 2;
    const elevation = Math.max(0.1, sunY) * 0.75 + 0.15;
    this.sun.position.set(Math.cos(angle) * 420, elevation * 520, Math.sin(angle) * 300 + 180);
    this.sun.intensity = lerp(0.75, 2.7, day);
    this.sun.color.setHex(day > 0.5 ? 0xfff0d4 : 0xa9c2ff);
    this.hemi.intensity = lerp(0.62, 1.15, day);
    this.hemi.color.setHex(day > 0.5 ? 0xdcecff : 0x6f84bd);
    this.hemi.groundColor.setHex(day > 0.5 ? 0x35503f : 0x232e4c);
    this.stars.material.opacity = clamp(1 - day * 1.6, 0, 0.9);
    this.renderer.toneMappingExposure = lerp(1.02, 1.06, day);
    for (const info of this.settlements.values()) {
      const material = info.group.userData.beaconMat;
      if (material) material.emissiveIntensity = lerp(3.4, 1.15, day);
    }
  }

  /* -------------------------------------------------------------- interaction */

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
  }

  private onContextMenu = (event: Event) => event.preventDefault();

  private onPointerDown = (event: PointerEvent) => {
    if (this.timeline !== null) return;
    this.pointer = {
      down: true, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
      moved: false, pan: event.button === 2 || event.shiftKey, pointerId: event.pointerId,
    };
    this.canvas.setPointerCapture?.(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.pointer.down || this.timeline !== null) return;
    const dx = event.clientX - this.pointer.x;
    const dy = event.clientY - this.pointer.y;
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;
    if (Math.hypot(event.clientX - this.pointer.startX, event.clientY - this.pointer.startY) > 5) this.pointer.moved = true;
    if (!this.pointer.moved) return;
    if (this.pointer.pan) {
      const scale = this.desiredRadius * 0.0016;
      const forward = new T.Vector3(Math.sin(this.theta), 0, Math.cos(this.theta));
      const right = new T.Vector3(forward.z, 0, -forward.x);
      this.desiredTarget.addScaledVector(right, -dx * scale).addScaledVector(forward, dy * scale);
      this.desiredTarget.y = clamp(this.desiredTarget.y, 0, 60);
    } else {
      this.desiredTheta -= dx * 0.0055;
      this.desiredPhi = clamp(this.desiredPhi - dy * 0.0045, 0.32, 1.48);
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    if (!this.pointer.down) return;
    const wasClick = !this.pointer.moved && this.timeline === null;
    this.pointer.down = false;
    if (wasClick) this.pick(event.clientX, event.clientY);
  };

  private onWheel = (event: WheelEvent) => {
    if (this.timeline !== null) return;
    event.preventDefault();
    this.desiredRadius = clamp(this.desiredRadius * (1 + Math.sign(event.deltaY) * 0.09), 26, 900);
  };

  private pick(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new T.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.settlements.values()].map((item) => item.hitMesh), false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.settlementId as string;
      this.callbacks.onSelect?.({ kind: "settlement", id });
      return;
    }
    const terrainHits = this.raycaster.intersectObjects([...this.islands.values()].map((island) => island.terrain), false);
    if (terrainHits.length > 0) {
      const islandId = terrainHits[0].object.userData.islandId as string;
      if (islandId) {
        this.callbacks.onSelect?.({ kind: "island", id: islandId });
        return;
      }
    }
    this.callbacks.onSelect?.(null);
  }

  /* ------------------------------------------------------------------ loop */

  private updateCamera(dt: number): void {
    if (this.timeline !== null) {
      const pose = this.timelinePose(clamp(this.timeline, 0, TIMELINE_SECONDS));
      this.target.copy(pose.target);
      this.radius = pose.radius;
      this.theta = pose.theta;
      this.phi = pose.phi;
      this.applyDaylight(pose.phase);
      this.callbacks.onTimeline?.(clamp(this.timeline / TIMELINE_SECONDS, 0, 1), pose.stage);
    } else {
      const k = 1 - Math.exp(-dt * 4.2);
      this.target.lerp(this.desiredTarget, k);
      this.radius = lerp(this.radius, this.desiredRadius, k);
      this.theta = lerp(this.theta, this.desiredTheta, k);
      this.phi = lerp(this.phi, this.desiredPhi, k);
      if (this.autoDay) this.dayPhase = (this.dayPhase + dt / 150) % 1;
      this.applyDaylight(this.dayPhase);
    }
    const sinPhi = Math.sin(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * sinPhi * Math.sin(this.theta),
      this.target.y + this.radius * Math.cos(this.phi),
      this.target.z + this.radius * sinPhi * Math.cos(this.theta),
    );
    this.camera.lookAt(this.target);
    this.sun.target.position.copy(this.target);
    this.sun.target.updateMatrixWorld();
  }

  private updateMotion(time: number): void {
    this.waterUniforms.uTime.value = time;
    // wind: gentle sway of vegetation pools + beacon/gem motion
    for (const pool of this.vegetationPools) {
      if (pool.kind.startsWith("grass") || pool.kind.startsWith("flower")) {
        pool.mesh.rotation.z = Math.sin(time * 0.9 + (pool.kind.length % 5)) * 0.012;
      }
    }
    for (const info of this.settlements.values()) {
      const { beacon, gem, settlement } = info;
      if (beacon) {
        beacon.position.y += Math.sin(time * 1.8 + hash01(settlement.id) * 9) * 0.0016;
        const pulse = settlement.status === "running" ? 1 + Math.sin(time * 5) * 0.25 : 1;
        beacon.scale.setScalar(pulse);
      }
      if (gem) {
        gem.rotation.y = time * 0.5;
        gem.position.y += Math.sin(time * 1.3 + hash01(settlement.id) * 6) * 0.003;
      }
    }
    // activity pulses along edges
    for (let index = 0; index < this.edges.length; index += 1) {
      const visual = this.edges[index]!;
      if (!visual.particle || !visual.particle.visible) continue;
      const speed = visual.type === "activity" ? 0.22 : visual.type === "lineage" ? 0.07 : 0.12;
      const t = (time * speed + visual.phase) % 1;
      const point = visual.curve.getPoint(t);
      visual.particle.position.copy(point);
      visual.particle.scale.setScalar(clamp(this.camera.position.distanceTo(point) * 0.0055, 0.3, 1.7));
      (visual.particle.material as any).opacity = 0.35 + 0.6 * Math.sin(Math.PI * t);
    }
    // labels keep a roughly constant screen size and fade out with distance
    if (this.labelGroup.visible) {
      for (const info of this.islands.values()) {
        if (!info.label) continue;
        const distance = this.camera.position.distanceTo(info.center);
        info.label.visible = true;
        info.label.position.y = Math.max(30, distance * 0.1);
        info.label.scale.set(distance * 0.17, distance * 0.053, 1);
      }
      for (const info of this.settlements.values()) {
        if (!info.label) continue;
        const distance = this.camera.position.distanceTo(info.position);
        info.label.visible = distance < 165;
        const width = Math.max(3.2, distance * 0.085);
        info.label.scale.set(width, width * 0.3125, 1);
      }
    } else {
      for (const info of this.settlements.values()) if (info.label) info.label.visible = false;
      for (const info of this.islands.values()) if (info.label) info.label.visible = false;
    }
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000 || 0.016);
    const frameMs = now - this.lastFrame;
    this.lastFrame = now;
    this.elapsed += dt;
    this.fps = lerp(this.fps, 1 / Math.max(dt, 0.0001), 0.06);
    this.frameMs = lerp(this.frameMs, frameMs, 0.08);
    if (this.timeline !== null && this.recording) this.timeline = Math.min(TIMELINE_SECONDS, this.timeline + dt);
    this.updateCamera(dt);
    this.updateMotion(this.timeline !== null ? this.timeline : this.elapsed);
    this.renderer.render(this.scene, this.camera);
    if (now - this.lastStatsAt > 500) {
      this.lastStatsAt = now;
      this.callbacks.onStats?.(this.getStats());
    }
  };

  /* ---------------------------------------------------------------- public */

  resize(): void {
    if (this.recording) return;
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  /** exact pixel dimensions for recording (16:9 or 9:16). */
  setRecordingSize(width: number, height: number): void {
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  clearRecordingSize(): void {
    this.recording = false;
    this.applyQuality();
    this.resize();
  }

  getStats(): SceneStats {
    const memory = this.renderer.info.memory;
    const render = this.renderer.info.render;
    const perf = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    return {
      fps: Math.round(this.fps * 10) / 10,
      frameMs: Math.round(this.frameMs * 100) / 100,
      drawCalls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
      islands: this.islands.size,
      settlements: this.settlements.size,
      vegetationInstances: this.vegetationPools.reduce((sum, pool) => sum + pool.baseMatrices.length, 0),
      edges: this.edges.length,
      jsHeapMb: perf?.usedJSHeapSize ? Math.round((perf.usedJSHeapSize / 1_048_576) * 10) / 10 : null,
    };
  }

  getTimelineSeconds(): number {
    return TIMELINE_SECONDS;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unbindEvents();
    this.scene.traverse((object: any) => {
      if (object.geometry) object.geometry.dispose?.();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          material.map?.dispose?.();
          material.dispose?.();
        }
      }
    });
    this.renderer.dispose();
  }
}

export { TIMELINE_SECONDS };
