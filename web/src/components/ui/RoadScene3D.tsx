"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import * as THREE from "three";
import {
  buildCrewRollerMesh,
  buildSculptedCraterMesh,
  createRng,
  makeAlligatorTexture,
  makeAsphaltTextures,
  makeFreshPatchTexture,
  makeLampPoolTexture,
  makePotholeTexture,
  makeSkyWindowTexture,
  makeTransverseTexture,
  makeWarningSignTexture,
} from "./roadSceneTextures";

export type RoadHeroMode = "patrol" | "repair";

interface RoadScene3DProps {
  mode: RoadHeroMode;
  compact?: boolean;
  onScanCount?: (count: number) => void;
}

interface DefectSpec {
  id: string;
  kind: "D40" | "D20" | "D10";
  label: string;
  conf: string;
  laneX: number;
  width: number;
  length: number;
  zStart: number;
}

const DEFECT_SPECS: DefectSpec[] = [
  { id: "d1", kind: "D40", label: "D40 Pothole", conf: "84%", laneX: -1.65, width: 1.55, length: 1.55, zStart: -14 },
  { id: "d2", kind: "D20", label: "D20 Alligator", conf: "82%", laneX: 1.45, width: 2.1, length: 2.35, zStart: -30 },
  { id: "d3", kind: "D40", label: "D40 Pothole", conf: "79%", laneX: 0.95, width: 1.4, length: 1.4, zStart: -46 },
  { id: "d4", kind: "D10", label: "D10 Transverse", conf: "76%", laneX: -1.15, width: 2.65, length: 1.05, zStart: -62 },
  { id: "d5", kind: "D20", label: "D20 Alligator", conf: "86%", laneX: -1.55, width: 1.95, length: 2.15, zStart: -78 },
  { id: "d6", kind: "D40", label: "D40 Pothole", conf: "81%", laneX: 1.65, width: 1.45, length: 1.45, zStart: -94 },
];

const WRAP_DISTANCE = 96;
const ROAD_WIDTH = 8.4;
const POLE_COUNT = 6;
const POLE_SPACING = 16;
const DASH_COUNT = 16;
const DASH_SPACING = 6;
const TREE_COUNT = 24;
const POST_COUNT = 24;
const REPAIR_BEAM_Z = -16.5;

export function RoadScene3D({
  mode,
  compact = false,
  onScanCount,
}: RoadScene3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const boxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tagRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const modeRef = useRef<RoadHeroMode>(mode);
  const onScanCountRef = useRef(onScanCount);
  const reduceMotion = useReducedMotion();
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    onScanCountRef.current = onScanCount;
  }, [onScanCount]);

  useEffect(() => {
    const container = hostRef.current;
    const canvasHost = canvasHostRef.current;
    if (!container || !canvasHost) return;

    const disposables: Array<{ dispose: () => void }> = [];
    let renderer: THREE.WebGLRenderer | null = null;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = "block h-full w-full";
    canvasHost.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.4, 145);
    camera.position.set(0.35, 2.45, 5.4);
    camera.lookAt(0, 0.45, -24);

    // Dual-theme reactive lighting + lightweight crisp ground shadows
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3b424d, 1.15);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
    sunLight.position.set(16, 18, 8);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 75;
    sunLight.shadow.camera.left = -18;
    sunLight.shadow.camera.right = 18;
    sunLight.shadow.camera.top = 26;
    sunLight.shadow.camera.bottom = -26;
    sunLight.shadow.bias = -0.0006;
    scene.add(sunLight);

    const headLight = new THREE.SpotLight(0xfff1d6, 0, 56, Math.PI / 4.4, 0.58, 1.35);
    headLight.position.set(0, 1.5, 4.4);
    headLight.target.position.set(0, 0, -24);
    scene.add(headLight);
    scene.add(headLight.target);

    const fog = new THREE.FogExp2(0xe2e8f0, 0.013);
    scene.fog = fog;

    // Procedural textures
    const { colorTex: asphaltTex, bumpTex: asphaltBump } = makeAsphaltTextures();
    const potholeTex = makePotholeTexture();
    const alligatorTex = makeAlligatorTexture();
    const transverseTex = makeTransverseTexture();
    const patchTex = makeFreshPatchTexture();
    const lampPoolTex = makeLampPoolTexture();
    const warningTex = makeWarningSignTexture();
    const skylineTex = makeSkyWindowTexture();
    disposables.push(
      asphaltTex,
      asphaltBump,
      potholeTex,
      alligatorTex,
      transverseTex,
      patchTex,
      lampPoolTex,
      warningTex,
      skylineTex
    );

    // Sculpted green/earth embankment terrain flanking both sides of highway
    const rngEnv = createRng(20260);
    const terrainGeo = new THREE.PlaneGeometry(88, 125, 34, 24);
    const tPos = terrainGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const vx = tPos.getX(i);
      const vy = tPos.getY(i); // maps to -Z after X rotation
      const distRoad = Math.max(0, Math.abs(vx) - ROAD_WIDTH * 0.58);
      if (distRoad > 0.2) {
        const hill =
          Math.sin(vx * 0.14 + vy * 0.09) * 1.1 +
          Math.cos(vx * 0.08 - vy * 0.12) * 0.85 +
          Math.min(5.5, distRoad * 0.14);
        tPos.setZ(i, Math.max(0.02, hill));
      } else {
        tPos.setZ(i, -0.05);
      }
    }
    terrainGeo.computeVertexNormals();
    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0x4b5b3e,
      roughness: 0.95,
      metalness: 0.02,
      flatShading: true,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.rotation.x = -Math.PI / 2;
    terrain.position.set(0, -0.06, -46);
    terrain.receiveShadow = true;
    scene.add(terrain);
    disposables.push(terrainGeo, terrainMat);

    // Main asphalt road surface
    const roadGeo = new THREE.PlaneGeometry(ROAD_WIDTH, 124);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      bumpMap: asphaltBump,
      bumpScale: 0.055,
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.08,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -46);
    road.receiveShadow = true;
    scene.add(road);
    disposables.push(roadGeo, roadMat);

    // Solid white shoulder stripes
    const edgeGeo = new THREE.PlaneGeometry(0.14, 124);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xe5e7eb, transparent: true, opacity: 0.88 });
    const leftEdge = new THREE.Mesh(edgeGeo, edgeMat);
    leftEdge.rotation.x = -Math.PI / 2;
    leftEdge.position.set(-ROAD_WIDTH / 2 + 0.34, 0.005, -46);
    const rightEdge = new THREE.Mesh(edgeGeo, edgeMat);
    rightEdge.rotation.x = -Math.PI / 2;
    rightEdge.position.set(ROAD_WIDTH / 2 - 0.34, 0.005, -46);
    scene.add(leftEdge, rightEdge);
    disposables.push(edgeGeo, edgeMat);

    // Concrete kerbs + metallic highway W-beam guardrails
    const kerbGeo = new THREE.BoxGeometry(0.42, 0.22, 124);
    const kerbMat = new THREE.MeshStandardMaterial({ color: 0x9aa2af, roughness: 0.84 });
    const leftKerb = new THREE.Mesh(kerbGeo, kerbMat);
    leftKerb.position.set(-ROAD_WIDTH / 2 - 0.21, 0.08, -46);
    leftKerb.receiveShadow = true;
    const rightKerb = new THREE.Mesh(kerbGeo, kerbMat);
    rightKerb.position.set(ROAD_WIDTH / 2 + 0.21, 0.08, -46);
    rightKerb.receiveShadow = true;

    const railGeo = new THREE.BoxGeometry(0.1, 0.22, 124);
    const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.72 });
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-ROAD_WIDTH / 2 - 0.56, 0.62, -46);
    leftRail.castShadow = true;
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(ROAD_WIDTH / 2 + 0.56, 0.62, -46);
    rightRail.castShadow = true;
    scene.add(leftKerb, rightKerb, leftRail, rightRail);
    disposables.push(kerbGeo, kerbMat, railGeo, railMat);

    // Scrolling steel guardrail posts
    const postGeo = new THREE.BoxGeometry(0.1, 0.72, 0.1);
    const posts: THREE.Mesh[] = [];
    for (let i = 0; i < POST_COUNT; i++) {
      const z = 4 - Math.floor(i / 2) * 8;
      const side = i % 2 === 0 ? -1 : 1;
      const p = new THREE.Mesh(postGeo, railMat);
      p.position.set(side * (ROAD_WIDTH / 2 + 0.62), 0.36, z);
      p.castShadow = true;
      scene.add(p);
      posts.push(p);
    }
    disposables.push(postGeo);

    // Far Horizon Mountain Silhouettes + City Skyline
    const mtnGeo = new THREE.ConeGeometry(18, 13, 5);
    const mtnMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.96,
      flatShading: true,
    });
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(mtnGeo, mtnMat);
      m.position.set(-64 + i * 16 + (rngEnv() - 0.5) * 6, 4.5 + rngEnv() * 3.5, -104 - rngEnv() * 14);
      m.scale.set(0.9 + rngEnv() * 0.8, 0.8 + rngEnv() * 0.9, 0.7);
      scene.add(m);
    }
    disposables.push(mtnGeo, mtnMat);

    const bldgGeo = new THREE.BoxGeometry(3.4, 10, 3.4);
    const bldgMat = new THREE.MeshStandardMaterial({
      map: skylineTex,
      emissiveMap: skylineTex,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      color: 0x334155,
      roughness: 0.8,
    });
    for (let i = 0; i < 16; i++) {
      const b = new THREE.Mesh(bldgGeo, bldgMat);
      const xOff = (i - 7.5) * 4.4 + (rngEnv() - 0.5) * 1.4;
      const hScale = 0.65 + rngEnv() * 1.45;
      b.position.set(xOff, hScale * 4.2, -92 - rngEnv() * 10);
      b.scale.set(0.75 + rngEnv() * 0.55, hScale, 0.85);
      scene.add(b);
    }
    disposables.push(bldgGeo, bldgMat);

    // Moving Roadside Lush Trees (tapered trunks + dual canopy cones)
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.5, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
    const leafGeo = new THREE.ConeGeometry(1.15, 2.5, 7);
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x3f6e3a,
      roughness: 0.88,
      flatShading: true,
    });
    interface TreeUnit {
      group: THREE.Group;
      z: number;
    }
    const trees: TreeUnit[] = [];
    for (let i = 0; i < TREE_COUNT; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = 4 - Math.floor(i / 2) * 8 - (side === 1 ? 4 : 0);
      const x = side * (ROAD_WIDTH / 2 + 2.4 + rngEnv() * 4.8);
      const tg = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 0.75;
      trunk.castShadow = true;
      const c1 = new THREE.Mesh(leafGeo, leafMat);
      c1.position.y = 2.15;
      c1.castShadow = true;
      const c2 = new THREE.Mesh(leafGeo, leafMat);
      c2.position.y = 3.15;
      c2.scale.setScalar(0.72);
      c2.castShadow = true;
      tg.add(trunk, c1, c2);
      const treeScale = 0.82 + rngEnv() * 0.55;
      tg.scale.setScalar(treeScale);
      tg.position.set(x, 0.25, z);
      scene.add(tg);
      trees.push({ group: tg, z });
    }
    disposables.push(trunkGeo, trunkMat, leafGeo, leafMat);

    // Yellow Diamond Highway "POTHOLE AHEAD" Warning Signs
    const signBoardGeo = new THREE.BoxGeometry(0.95, 0.95, 0.06);
    const signBoardMat = new THREE.MeshStandardMaterial({ map: warningTex, roughness: 0.45 });
    const signPostGeo = new THREE.CylinderGeometry(0.045, 0.045, 2.35, 8);
    const signPostMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.6 });
    const signs: Array<{ group: THREE.Group; z: number }> = [];
    for (const startZ of [-22, -70]) {
      const sg = new THREE.Group();
      const sp = new THREE.Mesh(signPostGeo, signPostMat);
      sp.position.y = 1.15;
      sp.castShadow = true;
      const sb = new THREE.Mesh(signBoardGeo, signBoardMat);
      sb.position.set(0, 2.25, 0);
      sb.rotation.z = Math.PI / 4;
      sb.castShadow = true;
      sg.add(sp, sb);
      sg.position.set(ROAD_WIDTH / 2 + 1.05, 0, startZ);
      scene.add(sg);
      signs.push({ group: sg, z: startZ });
    }
    disposables.push(signBoardGeo, signBoardMat, signPostGeo, signPostMat);

    // Moving dashed yellow center markers + reflective cat's-eye studs
    const dashGeo = new THREE.PlaneGeometry(0.16, 2.2);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const studGeo = new THREE.BoxGeometry(0.16, 0.035, 0.16);
    const studMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const dashes: THREE.Mesh[] = [];
    const studs: THREE.Mesh[] = [];
    for (let i = 0; i < DASH_COUNT; i++) {
      const z = 4 - i * DASH_SPACING;
      const d = new THREE.Mesh(dashGeo, dashMat);
      d.rotation.x = -Math.PI / 2;
      d.position.set(0, 0.006, z);
      scene.add(d);
      dashes.push(d);

      const s = new THREE.Mesh(studGeo, studMat);
      s.position.set(0, 0.018, z + 2.8);
      scene.add(s);
      studs.push(s);
    }
    disposables.push(dashGeo, dashMat, studGeo, studMat);

    // Overhead streetlamp poles + light pools
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.09, 5.4, 8);
    const armGeo = new THREE.BoxGeometry(1.5, 0.07, 0.07);
    const bulbGeo = new THREE.BoxGeometry(0.42, 0.08, 0.22);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x525866, roughness: 0.45, metalness: 0.65 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
    const poolGeo = new THREE.PlaneGeometry(7.2, 7.2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: lampPoolTex,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
    });
    const lamps: Array<{ group: THREE.Group; z: number }> = [];
    for (let i = 0; i < POLE_COUNT; i++) {
      for (const side of [-1, 1] as const) {
        const g = new THREE.Group();
        const mast = new THREE.Mesh(poleGeo, poleMat);
        mast.position.set(side * (ROAD_WIDTH / 2 + 0.55), 2.7, 0);
        mast.castShadow = true;
        const arm = new THREE.Mesh(armGeo, poleMat);
        arm.position.set(side * (ROAD_WIDTH / 2 - 0.12), 5.35, 0);
        const bulb = new THREE.Mesh(bulbGeo, bulbMat);
        bulb.position.set(side * (ROAD_WIDTH / 2 - 0.72), 5.29, 0);
        const pool = new THREE.Mesh(poolGeo, poolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(side * (ROAD_WIDTH / 2 - 1.35), 0.004, 0);
        g.add(mast, arm, bulb, pool);
        const z = 4 - i * POLE_SPACING - (side === 1 ? POLE_SPACING / 2 : 0);
        g.position.z = z;
        scene.add(g);
        lamps.push({ group: g, z });
      }
    }
    disposables.push(poleGeo, armGeo, bulbGeo, poleMat, bulbMat, poolGeo, poolMat);

    // 3D Optical / LiDAR Scan Curtain + Ground Beam
    const scanBeamGeo = new THREE.PlaneGeometry(ROAD_WIDTH - 0.4, 0.34);
    const scanBeamMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const scanBeam = new THREE.Mesh(scanBeamGeo, scanBeamMat);
    scanBeam.rotation.x = -Math.PI / 2;
    scanBeam.position.set(0, 0.015, -13);
    scene.add(scanBeam);

    const curtainGeo = new THREE.PlaneGeometry(ROAD_WIDTH - 0.4, 2.35);
    const curtainMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const scanCurtain = new THREE.Mesh(curtainGeo, curtainMat);
    scanCurtain.position.set(0, 1.18, -13);
    scanCurtain.rotation.x = 0.34;
    scene.add(scanCurtain);
    disposables.push(scanBeamGeo, scanBeamMat, curtainGeo, curtainMat);

    // Articulated 3D Municipal Road Roller / Patching Vehicle (Crew Repair Mode)
    const crewRoller = buildCrewRollerMesh(disposables);
    crewRoller.group.position.set(0.6, 0, REPAIR_BEAM_Z - 1.1);
    crewRoller.group.visible = false;
    scene.add(crewRoller.group);

    // Safety Cone Geometry
    const coneGeo = new THREE.ConeGeometry(0.16, 0.46, 10);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
    const collarGeo = new THREE.CylinderGeometry(0.085, 0.115, 0.11, 10);
    const collarMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    disposables.push(coneGeo, coneMat, collarGeo, collarMat);

    // Pooled Sculpted 3D Distress Entities
    interface DefectUnit {
      spec: DefectSpec;
      z: number;
      damageGroup: THREE.Group;
      patchGroup: THREE.Group;
      scanHalo: THREE.Mesh;
      wasCounted: boolean;
    }

    const haloGeo = new THREE.RingGeometry(0.72, 0.84, 24);
    disposables.push(haloGeo);

    const defects: DefectUnit[] = DEFECT_SPECS.map((spec, idx) => {
      const tex =
        spec.kind === "D40"
          ? potholeTex
          : spec.kind === "D20"
            ? alligatorTex
            : transverseTex;

      const dmgGeo = new THREE.PlaneGeometry(spec.width, spec.length);
      const dmgMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      disposables.push(dmgGeo, dmgMat);

      const damageGroup = new THREE.Group();
      const dmgMesh = new THREE.Mesh(dmgGeo, dmgMat);
      dmgMesh.rotation.x = -Math.PI / 2;
      dmgMesh.position.y = 0.011;
      damageGroup.add(dmgMesh);

      if (spec.kind === "D40") {
        // Real extruded 3D crater lip + broken asphalt chunks with cast shadows
        const sculpted = buildSculptedCraterMesh(spec.width, spec.length, 400 + idx * 97, disposables);
        damageGroup.add(sculpted);
      }

      damageGroup.position.set(spec.laneX, 0, spec.zStart);
      scene.add(damageGroup);

      // Sealed Fresh HMA Patch + Safety Cones
      const patchGroup = new THREE.Group();
      const pGeo = new THREE.PlaneGeometry(spec.width * 1.18, spec.length * 1.18);
      const pMat = new THREE.MeshBasicMaterial({
        map: patchTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      disposables.push(pGeo, pMat);
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.rotation.x = -Math.PI / 2;
      pMesh.position.y = 0.015;
      patchGroup.add(pMesh);

      for (const offset of [-1, 1] as const) {
        const coneHolder = new THREE.Group();
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.position.y = 0.23;
        cone.castShadow = true;
        const collar = new THREE.Mesh(collarGeo, collarMat);
        collar.position.y = 0.26;
        coneHolder.add(cone, collar);
        coneHolder.position.set(
          Math.sign(spec.laneX || 1) * (spec.width * 0.54),
          0,
          offset * (spec.length * 0.45)
        );
        patchGroup.add(coneHolder);
      }
      patchGroup.position.set(spec.laneX, 0, spec.zStart);
      patchGroup.visible = false;
      scene.add(patchGroup);

      const haloMat = new THREE.MeshBasicMaterial({
        color: spec.kind === "D40" ? 0xf97316 : 0xf59e0b,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      disposables.push(haloMat);
      const scanHalo = new THREE.Mesh(haloGeo, haloMat);
      scanHalo.rotation.x = -Math.PI / 2;
      scanHalo.scale.set(spec.width * 0.9, spec.length * 0.9, 1);
      scanHalo.position.set(spec.laneX, 0.017, spec.zStart);
      scene.add(scanHalo);

      return {
        spec,
        z: spec.zStart,
        damageGroup,
        patchGroup,
        scanHalo,
        wasCounted: false,
      };
    });

    function syncTheme() {
      const dark = document.documentElement.classList.contains("dark");
      if (dark) {
        fog.color.setHex(0x0c111b);
        fog.density = 0.0125;
        hemiLight.color.setHex(0x3b4d70);
        hemiLight.groundColor.setHex(0x0c0e12);
        hemiLight.intensity = 0.62;
        sunLight.color.setHex(0x88a8d8);
        sunLight.intensity = 0.45;
        sunLight.castShadow = false;
        headLight.intensity = 20;
        roadMat.color.setHex(0x9ea5b2);
        terrainMat.color.setHex(0x18211b);
        leafMat.color.setHex(0x1e3824);
        mtnMat.color.setHex(0x18202c);
        bldgMat.color.setHex(0x0f172a);
        bldgMat.emissive.setHex(0xfbbf24);
        bldgMat.emissiveIntensity = 0.95;
        kerbMat.color.setHex(0x474e59);
        poolMat.opacity = 0.68;
        bulbMat.color.setHex(0xfbbf24);
        renderer!.toneMappingExposure = 1.08;
      } else {
        fog.color.setHex(0xdce8f5);
        fog.density = 0.011;
        hemiLight.color.setHex(0xe0eeff);
        hemiLight.groundColor.setHex(0x5b6458);
        hemiLight.intensity = 1.25;
        sunLight.color.setHex(0xfff4df);
        sunLight.intensity = 2.25;
        sunLight.castShadow = true;
        headLight.intensity = 0;
        roadMat.color.setHex(0xffffff);
        terrainMat.color.setHex(0x526b46);
        leafMat.color.setHex(0x3d7337);
        mtnMat.color.setHex(0x64748b);
        bldgMat.color.setHex(0x94a3b8);
        bldgMat.emissive.setHex(0x000000);
        bldgMat.emissiveIntensity = 0;
        kerbMat.color.setHex(0xcbd2dc);
        poolMat.opacity = 0.04;
        bulbMat.color.setHex(0xe2e8f0);
        renderer!.toneMappingExposure = 0.96;
      }
    }
    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    let viewW = container.clientWidth || 640;
    let viewH = container.clientHeight || 280;
    function handleResize() {
      if (!container || !renderer) return;
      viewW = Math.max(240, container.clientWidth);
      viewH = Math.max(160, container.clientHeight);
      camera.aspect = viewW / viewH;
      camera.updateProjectionMatrix();
      renderer.setSize(viewW, viewH, false);
    }
    handleResize();
    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    let targetPtrX = 0;
    let targetPtrY = 0;
    let curPtrX = 0;
    let curPtrY = 0;
    function onPointerMove(e: PointerEvent) {
      const rect = container!.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      targetPtrX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      targetPtrY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    }
    function onPointerLeave() {
      targetPtrX = 0;
      targetPtrY = 0;
    }
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerleave", onPointerLeave);

    const vCenter = new THREE.Vector3();
    const vCorner = new THREE.Vector3();

    let rafId = 0;
    let lastTime = performance.now();
    let scannedTotal = 142;

    const animate = (now: number) => {
      if (document.visibilityState === "hidden") {
        lastTime = now;
        rafId = requestAnimationFrame(animate);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const isRepair = modeRef.current === "repair";
      const speed = reduceMotion ? 0 : isRepair ? 6.2 : 9.4;

      const lerpAlpha = 1 - Math.exp(-dt * 6);
      curPtrX += (targetPtrX - curPtrX) * lerpAlpha;
      curPtrY += (targetPtrY - curPtrY) * lerpAlpha;
      camera.position.x = 0.35 + curPtrX * 0.95;
      camera.position.y = 2.45 - curPtrY * 0.32;
      camera.lookAt(curPtrX * 0.45, 0.42 - curPtrY * 0.4, -24);

      asphaltTex.offset.y = (asphaltTex.offset.y - (speed * dt) / 8.85) % 1;
      asphaltBump.offset.y = asphaltTex.offset.y;

      for (const d of dashes) {
        d.position.z += speed * dt;
        if (d.position.z > 8) d.position.z -= WRAP_DISTANCE;
      }
      for (const s of studs) {
        s.position.z += speed * dt;
        if (s.position.z > 8) s.position.z -= WRAP_DISTANCE;
      }
      for (const p of posts) {
        p.position.z += speed * dt;
        if (p.position.z > 8) p.position.z -= WRAP_DISTANCE;
      }
      for (const l of lamps) {
        l.z += speed * dt;
        if (l.z > 8) l.z -= WRAP_DISTANCE;
        l.group.position.z = l.z;
      }
      for (const t of trees) {
        t.z += speed * dt;
        if (t.z > 8) t.z -= WRAP_DISTANCE;
        t.group.position.z = t.z;
      }
      for (const sg of signs) {
        sg.z += speed * dt;
        if (sg.z > 8) sg.z -= WRAP_DISTANCE;
        sg.group.position.z = sg.z;
      }

      const sweepZ = isRepair
        ? REPAIR_BEAM_Z
        : -12.6 + Math.sin(now * 0.0019) * 5.2;
      scanBeam.position.z = sweepZ;
      scanCurtain.position.z = sweepZ;
      scanBeamMat.color.setHex(isRepair ? 0x10b981 : 0xf59e0b);
      curtainMat.color.setHex(isRepair ? 0x34d399 : 0xfbbf24);
      scanBeamMat.opacity = isRepair ? 0.56 : 0.44;

      // Animate 3D Municipal Roller in Crew Repair mode
      crewRoller.group.visible = isRepair;
      if (isRepair) {
        // Find next approaching defect ahead of roller so roller steers across lane smoothly
        let nextTargetX = 0;
        let minAheadDist = 999;
        for (const d of defects) {
          const distAhead = REPAIR_BEAM_Z - d.z;
          if (distAhead > -2.5 && distAhead < minAheadDist) {
            minAheadDist = distAhead;
            nextTargetX = d.spec.laneX;
          }
        }
        crewRoller.group.position.x += (nextTargetX - crewRoller.group.position.x) * Math.min(1, dt * 2.8);
        crewRoller.drum.rotation.x += dt * 4.5;
        const beaconMat = crewRoller.beacon.material as THREE.MeshBasicMaterial;
        beaconMat.color.setHex(Math.sin(now * 0.012) > 0 ? 0xf97316 : 0xfef08a);
      }

      camera.updateMatrixWorld();

      interface ProjectedCandidate {
        idx: number;
        z: number;
        sx: number;
        sy: number;
        bw: number;
        bh: number;
        fade: number;
        isSealed: boolean;
      }
      const candidates: ProjectedCandidate[] = [];

      defects.forEach((def, idx) => {
        def.z += speed * dt;
        if (def.z > 6) {
          def.z -= WRAP_DISTANCE;
          def.wasCounted = false;
        }
        def.damageGroup.position.z = def.z;
        def.patchGroup.position.z = def.z;
        def.scanHalo.position.z = def.z;

        const patchedProgress = isRepair
          ? THREE.MathUtils.clamp((def.z - (REPAIR_BEAM_Z - 1.0)) / 2.2, 0, 1)
          : 0;

        if (patchedProgress > 0.02) {
          def.patchGroup.visible = true;
          def.patchGroup.scale.set(
            0.35 + patchedProgress * 0.65,
            1,
            0.35 + patchedProgress * 0.65
          );
          def.damageGroup.visible = patchedProgress < 0.85;
          def.damageGroup.scale.setScalar(1 - patchedProgress * 0.72);
        } else {
          def.patchGroup.visible = false;
          def.damageGroup.visible = true;
          def.damageGroup.scale.setScalar(1);
        }

        const distToBeam = Math.abs(def.z - sweepZ);
        const haloMat = def.scanHalo.material as THREE.MeshBasicMaterial;
        const inScanZone = def.z < -2.4 && def.z > -26;
        if (inScanZone && distToBeam < 4.5) {
          haloMat.opacity = (1 - distToBeam / 4.5) * 0.65;
          haloMat.color.setHex(
            patchedProgress > 0.6
              ? 0x10b981
              : def.spec.kind === "D40"
                ? 0xf97316
                : 0xf59e0b
          );
          if (!def.wasCounted) {
            def.wasCounted = true;
            scannedTotal += 1;
            onScanCountRef.current?.(scannedTotal);
          }
        } else {
          haloMat.opacity = 0;
        }

        if (def.z > -2.8 || def.z < -25.5) return;

        vCenter.set(def.spec.laneX, 0.05, def.z).project(camera);
        vCorner
          .set(
            def.spec.laneX + def.spec.width * 0.56,
            0.44,
            def.z - def.spec.length * 0.42
          )
          .project(camera);

        if (vCenter.z > 1 || vCenter.z < -1) return;

        const sx = (vCenter.x * 0.5 + 0.5) * viewW;
        const sy = (-vCenter.y * 0.5 + 0.5) * viewH;
        const ex = (vCorner.x * 0.5 + 0.5) * viewW;
        const ey = (-vCorner.y * 0.5 + 0.5) * viewH;
        const bw = THREE.MathUtils.clamp(Math.abs(ex - sx) * 2.05, 48, 175);
        const bh = THREE.MathUtils.clamp(Math.abs(sy - ey) * 1.65, 26, 94);

        if (sx < -30 || sx > viewW + 30 || sy < 24 || sy > viewH + 15) return;

        const fadeNear = THREE.MathUtils.clamp((-def.z - 2.8) / 3.2, 0, 1);
        const fadeFar = THREE.MathUtils.clamp((def.z + 25.5) / 5.5, 0, 1);
        candidates.push({
          idx,
          z: def.z,
          sx,
          sy,
          bw,
          bh,
          fade: fadeNear * fadeFar,
          isSealed: patchedProgress > 0.55,
        });
      });

      // Front-to-back sort & anti-overlap label suppression
      candidates.sort((a, b) => b.z - a.z);
      const shown = new Set<number>();
      const placedCenters: Array<{ sx: number; sy: number }> = [];

      for (const c of candidates) {
        const overlapsCloser = placedCenters.some(
          (p) => Math.abs(p.sx - c.sx) < 88 && Math.abs(p.sy - c.sy) < 38
        );
        if (overlapsCloser) continue;
        placedCenters.push({ sx: c.sx, sy: c.sy });
        shown.add(c.idx);

        const boxEl = boxRefs.current[c.idx];
        const tagEl = tagRefs.current[c.idx];
        if (!boxEl || !tagEl) continue;

        const spec = DEFECT_SPECS[c.idx];
        boxEl.style.opacity = c.fade.toFixed(2);
        boxEl.style.width = `${c.bw.toFixed(1)}px`;
        boxEl.style.height = `${c.bh.toFixed(1)}px`;
        boxEl.style.transform = `translate3d(${(c.sx - c.bw / 2).toFixed(1)}px, ${(c.sy - c.bh / 2).toFixed(1)}px, 0)`;

        const accentColor = c.isSealed
          ? "#10b981"
          : spec.kind === "D40"
            ? "#f97316"
            : "#f59e0b";
        boxEl.style.borderColor = accentColor;
        tagEl.style.backgroundColor = accentColor;
        tagEl.textContent = c.isSealed
          ? "Patched · Audited"
          : `${spec.label} · ${spec.conf}`;
      }

      for (let idx = 0; idx < DEFECT_SPECS.length; idx++) {
        if (!shown.has(idx)) {
          const boxEl = boxRefs.current[idx];
          if (boxEl) boxEl.style.opacity = "0";
        }
      }

      renderer!.render(scene, camera);
      if (!reduceMotion) {
        rafId = requestAnimationFrame(animate);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      ro.disconnect();
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      disposables.forEach((d) => d.dispose());
      if (renderer) {
        renderer.dispose();
        if (renderer.domElement.parentNode === canvasHost) {
          canvasHost.removeChild(renderer.domElement);
        }
      }
    };
  }, [reduceMotion]);

  if (webglFailed) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] ${
          compact ? "h-52 sm:h-56" : "h-64 sm:h-72"
        }`}
      >
        3D WebGL preview unavailable on this browser profile — CV detection studio remains active.
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      className={`relative w-full cursor-grab overflow-hidden rounded-lg border border-black/15 active:cursor-grabbing dark:border-white/10 ${
        compact ? "h-52 sm:h-56" : "h-64 sm:h-72"
      } bg-gradient-to-b from-[#9dc5ef] via-[#dce8f5] to-[#525864] dark:from-[#060912] dark:via-[#111927] dark:to-[#181c24]`}
    >
      <div ref={canvasHostRef} className="absolute inset-0" />

      {/* Projected 3D->2D Live Lock-On Bounding Reticles */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {DEFECT_SPECS.map((spec, idx) => (
          <div
            key={spec.id}
            ref={(el) => {
              boxRefs.current[idx] = el;
            }}
            style={{ opacity: 0, willChange: "transform, opacity" }}
            className="absolute top-0 left-0 rounded-xs border-2 bg-black/10 transition-colors duration-150"
          >
            <span
              ref={(el) => {
                tagRefs.current[idx] = el;
              }}
              className="absolute -top-4.5 left-0 whitespace-nowrap rounded-xs px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#0c0d0f] shadow-xs"
            >
              {spec.label} · {spec.conf}
            </span>
          </div>
        ))}
      </div>

      {/* HUD Status Corners */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-md border border-black/15 bg-white/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-900 backdrop-blur-xs dark:border-white/15 dark:bg-black/70 dark:text-[#fbbf24]">
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            mode === "repair" ? "bg-emerald-500 animate-pulse" : "bg-[#f59e0b] animate-pulse"
          }`}
        />
        {mode === "repair" ? "3D HMA CREW PATCHING" : "LIVE 3D LIDAR PATROL"}
      </div>

      <div className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-md border border-black/15 bg-white/80 px-2 py-0.5 font-mono text-[9px] text-slate-700 backdrop-blur-xs dark:border-white/15 dark:bg-black/70 dark:text-zinc-300">
        Move cursor to steer camera
      </div>
    </div>
  );
}
