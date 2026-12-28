"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import * as THREE from "three";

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
  { id: "d1", kind: "D40", label: "D40 Pothole", conf: "84%", laneX: -1.65, width: 1.55, length: 1.55, zStart: -15 },
  { id: "d2", kind: "D20", label: "D20 Alligator", conf: "82%", laneX: 1.45, width: 2.15, length: 2.4, zStart: -31 },
  { id: "d3", kind: "D40", label: "D40 Pothole", conf: "79%", laneX: 0.95, width: 1.35, length: 1.35, zStart: -47 },
  { id: "d4", kind: "D10", label: "D10 Transverse", conf: "76%", laneX: -1.2, width: 2.6, length: 1.05, zStart: -63 },
  { id: "d5", kind: "D20", label: "D20 Alligator", conf: "86%", laneX: -1.55, width: 1.95, length: 2.15, zStart: -79 },
  { id: "d6", kind: "D40", label: "D40 Pothole", conf: "81%", laneX: 1.6, width: 1.45, length: 1.45, zStart: -95 },
];

const WRAP_DISTANCE = 96;
const ROAD_WIDTH = 8.4;
const POLE_COUNT = 6;
const POLE_SPACING = 16;
const DASH_COUNT = 16;
const DASH_SPACING = 6;
const REPAIR_BEAM_Z = -16.5;

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeAsphaltTextures() {
  const rng = createRng(42026);
  const w = 512;
  const h = 512;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const ctx = colorCanvas.getContext("2d")!;

  ctx.fillStyle = "#5b616c";
  ctx.fillRect(0, 0, w, h);

  // Subtle dark wheel paths in left & right lanes
  const lanePositions = [0.24, 0.4, 0.6, 0.76];
  for (const lx of lanePositions) {
    const grad = ctx.createLinearGradient((lx - 0.07) * w, 0, (lx + 0.07) * w, 0);
    grad.addColorStop(0, "rgba(25,28,34,0)");
    grad.addColorStop(0.5, "rgba(25,28,34,0.22)");
    grad.addColorStop(1, "rgba(25,28,34,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Fine mineral aggregate stone speckles
  for (let i = 0; i < 16000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.6 + rng() * 1.4;
    const light = rng() > 0.48;
    const v = light ? 120 + Math.floor(rng() * 55) : 34 + Math.floor(rng() * 24);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},${0.16 + rng() * 0.24})`;
    ctx.fillRect(x, y, r, r);
  }

  // Micro longitudinal wear streaks
  ctx.strokeStyle = "rgba(20, 22, 27, 0.14)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const len = 18 + rng() * 48;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 2, y + len);
    ctx.stroke();
  }

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext("2d")!;
  bctx.fillStyle = "#808080";
  bctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 14000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.8 + rng() * 1.6;
    const v = rng() > 0.5 ? 205 : 48;
    bctx.fillStyle = `rgba(${v},${v},${v},0.34)`;
    bctx.fillRect(x, y, r, r);
  }

  const colorTex = new THREE.CanvasTexture(colorCanvas);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.repeat.set(1, 14);
  colorTex.anisotropy = 4;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(1, 14);

  return { colorTex, bumpTex };
}

function makePotholeTexture() {
  const rng = createRng(9137);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const cx = s / 2;
  const cy = s / 2;

  // Jagged spalled aggregate rim
  ctx.save();
  ctx.beginPath();
  for (let a = 0; a <= Math.PI * 2 + 0.1; a += 0.22) {
    const rad = 84 + Math.sin(a * 3.1) * 10 + (rng() - 0.5) * 14;
    const x = cx + Math.cos(a) * rad * 1.05;
    const y = cy + Math.sin(a) * rad * 0.86;
    if (a === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const rimGrad = ctx.createRadialGradient(cx, cy, 42, cx, cy, 108);
  rimGrad.addColorStop(0, "rgba(18, 16, 15, 0.96)");
  rimGrad.addColorStop(0.55, "rgba(38, 35, 33, 0.95)");
  rimGrad.addColorStop(0.76, "rgba(128, 122, 114, 0.92)");
  rimGrad.addColorStop(0.92, "rgba(86, 82, 78, 0.55)");
  rimGrad.addColorStop(1, "rgba(50, 52, 58, 0)");
  ctx.fillStyle = rimGrad;
  ctx.fill();
  ctx.clip();

  // Crushed gravel bits inside crater
  for (let i = 0; i < 420; i++) {
    const a = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * 88;
    const x = cx + Math.cos(a) * dist;
    const y = cy + Math.sin(a) * dist * 0.85;
    const tone = dist > 56 ? 150 + Math.floor(rng() * 55) : 32 + Math.floor(rng() * 35);
    ctx.fillStyle = `rgba(${tone},${tone - 4},${tone - 8},0.65)`;
    ctx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 3);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAlligatorTexture() {
  const rng = createRng(7411);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;

  // Discolored weathered fatigue background
  const bg = ctx.createRadialGradient(128, 128, 18, 128, 128, 118);
  bg.addColorStop(0, "rgba(30, 32, 36, 0.62)");
  bg.addColorStop(0.72, "rgba(44, 46, 52, 0.35)");
  bg.addColorStop(1, "rgba(44, 46, 52, 0)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // Interconnected fatigue crack polygon mesh
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 28; i++) {
    const a = rng() * Math.PI * 2;
    const r = 18 + rng() * 88;
    pts.push([128 + Math.cos(a) * r, 128 + Math.sin(a) * r]);
  }
  ctx.strokeStyle = "rgba(10, 11, 13, 0.9)";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i][0] - pts[j][0];
      const dy = pts[i][1] - pts[j][1];
      const d = Math.hypot(dx, dy);
      if (d < 56) {
        ctx.beginPath();
        ctx.moveTo(pts[i][0], pts[i][1]);
        ctx.quadraticCurveTo(
          (pts[i][0] + pts[j][0]) / 2 + (rng() - 0.5) * 9,
          (pts[i][1] + pts[j][1]) / 2 + (rng() - 0.5) * 9,
          pts[j][0],
          pts[j][1]
        );
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTransverseTexture() {
  const rng = createRng(5521);
  const w = 256;
  const h = 128;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;

  ctx.strokeStyle = "rgba(12, 13, 16, 0.92)";
  ctx.lineWidth = 4.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(14, 64);
  for (let x = 28; x <= 242; x += 18) {
    ctx.lineTo(x, 64 + (rng() - 0.5) * 18);
  }
  ctx.stroke();

  // Secondary micro split
  ctx.strokeStyle = "rgba(92, 96, 104, 0.55)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(30, 68);
  for (let x = 44; x <= 225; x += 22) {
    ctx.lineTo(x, 68 + (rng() - 0.5) * 12);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFreshPatchTexture() {
  const rng = createRng(8841);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;

  // Smooth jet-black fresh HMA compacted seal patch with slightly soft outer edge
  const r = 104;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(22, 22, r * 2 + 4, r * 2 + 4, 24);
  ctx.clip();

  ctx.fillStyle = "#17191e";
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 3200; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const tone = 16 + Math.floor(rng() * 24);
    ctx.fillStyle = `rgba(${tone},${tone + 2},${tone + 4},0.48)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }
  // Subtle tack-coat border sheen
  ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, r * 2, r * 2);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLampPoolTexture() {
  const s = 128;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, "rgba(251, 191, 36, 0.72)");
  g.addColorStop(0.45, "rgba(245, 158, 11, 0.25)");
  g.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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
    renderer.shadowMap.enabled = false;
    renderer.domElement.className = "block h-full w-full";
    canvasHost.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.4, 130);
    camera.position.set(0.35, 2.35, 5.2);
    camera.lookAt(0, 0.35, -24);

    // Dual-theme reactive lighting
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3b424d, 1.15);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.0);
    sunLight.position.set(14, 18, 12);
    scene.add(sunLight);

    // Vehicle forward headlight pair (especially vivid in Dark Mode)
    const headLight = new THREE.SpotLight(0xfff1d6, 0, 56, Math.PI / 4.4, 0.58, 1.35);
    headLight.position.set(0, 1.45, 4.4);
    headLight.target.position.set(0, 0, -24);
    scene.add(headLight);
    scene.add(headLight.target);

    const fog = new THREE.FogExp2(0xe2e8f0, 0.017);
    scene.fog = fog;

    // Textures
    const { colorTex: asphaltTex, bumpTex: asphaltBump } = makeAsphaltTextures();
    const potholeTex = makePotholeTexture();
    const alligatorTex = makeAlligatorTexture();
    const transverseTex = makeTransverseTexture();
    const patchTex = makeFreshPatchTexture();
    const lampPoolTex = makeLampPoolTexture();
    disposables.push(asphaltTex, asphaltBump, potholeTex, alligatorTex, transverseTex, patchTex, lampPoolTex);

    // Ground shoulders & terrain aprons
    const shoulderGeo = new THREE.PlaneGeometry(58, 120);
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x333942,
      roughness: 0.96,
      metalness: 0.02,
    });
    const shoulder = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulder.rotation.x = -Math.PI / 2;
    shoulder.position.set(0, -0.04, -44);
    scene.add(shoulder);
    disposables.push(shoulderGeo, shoulderMat);

    // Main asphalt road surface
    const roadGeo = new THREE.PlaneGeometry(ROAD_WIDTH, 120);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      bumpMap: asphaltBump,
      bumpScale: 0.045,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.06,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -44);
    scene.add(road);
    disposables.push(roadGeo, roadMat);

    // Solid white shoulder edge stripes
    const edgeGeo = new THREE.PlaneGeometry(0.14, 120);
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xe5e7eb, transparent: true, opacity: 0.85 });
    const leftEdge = new THREE.Mesh(edgeGeo, edgeMat);
    leftEdge.rotation.x = -Math.PI / 2;
    leftEdge.position.set(-ROAD_WIDTH / 2 + 0.34, 0.005, -44);
    const rightEdge = new THREE.Mesh(edgeGeo, edgeMat);
    rightEdge.rotation.x = -Math.PI / 2;
    rightEdge.position.set(ROAD_WIDTH / 2 - 0.34, 0.005, -44);
    scene.add(leftEdge, rightEdge);
    disposables.push(edgeGeo, edgeMat);

    // Concrete kerbs
    const kerbGeo = new THREE.BoxGeometry(0.42, 0.22, 120);
    const kerbMat = new THREE.MeshStandardMaterial({ color: 0x949ba8, roughness: 0.85 });
    const leftKerb = new THREE.Mesh(kerbGeo, kerbMat);
    leftKerb.position.set(-ROAD_WIDTH / 2 - 0.21, 0.08, -44);
    const rightKerb = new THREE.Mesh(kerbGeo, kerbMat);
    rightKerb.position.set(ROAD_WIDTH / 2 + 0.21, 0.08, -44);
    scene.add(leftKerb, rightKerb);
    disposables.push(kerbGeo, kerbMat);

    // Moving dashed yellow center markers + reflective cat's-eye road studs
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

    interface LampUnit {
      group: THREE.Group;
      z: number;
    }
    const lamps: LampUnit[] = [];
    for (let i = 0; i < POLE_COUNT; i++) {
      for (const side of [-1, 1] as const) {
        const g = new THREE.Group();
        const mast = new THREE.Mesh(poleGeo, poleMat);
        mast.position.set(side * (ROAD_WIDTH / 2 + 0.55), 2.7, 0);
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
      opacity: 0.42,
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
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const scanCurtain = new THREE.Mesh(curtainGeo, curtainMat);
    scanCurtain.position.set(0, 1.18, -13);
    scanCurtain.rotation.x = 0.34;
    scene.add(scanCurtain);
    disposables.push(scanBeamGeo, scanBeamMat, curtainGeo, curtainMat);

    // Repair Resurfacing Beam + Safety Cones Geometry
    const coneGeo = new THREE.ConeGeometry(0.16, 0.46, 10);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
    const collarGeo = new THREE.CylinderGeometry(0.085, 0.115, 0.11, 10);
    const collarMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    disposables.push(coneGeo, coneMat, collarGeo, collarMat);

    // Pooled 3D Distress Entities (Damage mesh + Repaired HMA Patch + Cones)
    const rimRingGeo = new THREE.RingGeometry(0.36, 0.54, 22);
    const rimRingMat = new THREE.MeshBasicMaterial({
      color: 0x9ca3af,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    disposables.push(rimRingGeo, rimRingMat);

    interface DefectUnit {
      spec: DefectSpec;
      z: number;
      damageGroup: THREE.Group;
      patchGroup: THREE.Group;
      scanHalo: THREE.Mesh;
      wasCounted: boolean;
    }

    const haloGeo = new THREE.RingGeometry(0.68, 0.78, 24);
    disposables.push(haloGeo);

    const defects: DefectUnit[] = DEFECT_SPECS.map((spec) => {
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
        // Raised gravel shoulder halo around recessed pothole
        const rim = new THREE.Mesh(rimRingGeo, rimRingMat);
        rim.rotation.x = -Math.PI / 2;
        rim.scale.set(spec.width * 0.85, spec.length * 0.85, 1);
        rim.position.y = 0.009;
        damageGroup.add(rim);
      }

      damageGroup.position.set(spec.laneX, 0, spec.zStart);
      scene.add(damageGroup);

      // Sealed HMA Patch + Safety Cones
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
      pMesh.position.y = 0.014;
      patchGroup.add(pMesh);

      // Pair of crisp 3D traffic cones beside repaired patch
      for (const offset of [-1, 1] as const) {
        const coneHolder = new THREE.Group();
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.position.y = 0.23;
        const collar = new THREE.Mesh(collarGeo, collarMat);
        collar.position.y = 0.26;
        coneHolder.add(cone, collar);
        coneHolder.position.set(
          Math.sign(spec.laneX || 1) * (spec.width * 0.52),
          0,
          offset * (spec.length * 0.45)
        );
        patchGroup.add(coneHolder);
      }
      patchGroup.position.set(spec.laneX, 0, spec.zStart);
      patchGroup.visible = false;
      scene.add(patchGroup);

      // Ground scan highlight ring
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
      scanHalo.position.set(spec.laneX, 0.016, spec.zStart);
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

    // Apply Light vs Dark theme look to Three.js lights, fog & materials
    function syncTheme() {
      const dark = document.documentElement.classList.contains("dark");
      if (dark) {
        fog.color.setHex(0x0f141d);
        fog.density = 0.021;
        hemiLight.color.setHex(0x3b4d70);
        hemiLight.groundColor.setHex(0x0c0e12);
        hemiLight.intensity = 0.62;
        sunLight.color.setHex(0x88a8d8);
        sunLight.intensity = 0.42;
        headLight.intensity = 18;
        roadMat.color.setHex(0x9ea5b2);
        shoulderMat.color.setHex(0x16191f);
        kerbMat.color.setHex(0x474e59);
        poolMat.opacity = 0.68;
        bulbMat.color.setHex(0xfbbf24);
        renderer!.toneMappingExposure = 1.08;
      } else {
        fog.color.setHex(0xe5ecf4);
        fog.density = 0.014;
        hemiLight.color.setHex(0xe0eeff);
        hemiLight.groundColor.setHex(0x5b6069);
        hemiLight.intensity = 1.25;
        sunLight.color.setHex(0xfff5e4);
        sunLight.intensity = 2.05;
        headLight.intensity = 0;
        roadMat.color.setHex(0xffffff);
        shoulderMat.color.setHex(0x525864);
        kerbMat.color.setHex(0xcbd2dc);
        poolMat.opacity = 0.05;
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

    // ResizeObserver for crisp responsive viewport
    let viewW = container.clientWidth || 640;
    let viewH = container.clientHeight || 260;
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

    // Subtle interactive pointer camera tilt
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

    // Scratch vectors for zero-allocation 60 FPS 3D->2D bounding reticle projection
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
      const speed = reduceMotion ? 0 : isRepair ? 6.4 : 9.4;

      // Smooth camera gimbal
      const lerpAlpha = 1 - Math.exp(-dt * 6);
      curPtrX += (targetPtrX - curPtrX) * lerpAlpha;
      curPtrY += (targetPtrY - curPtrY) * lerpAlpha;
      camera.position.x = 0.35 + curPtrX * 0.95;
      camera.position.y = 2.35 - curPtrY * 0.32;
      camera.lookAt(curPtrX * 0.45, 0.32 - curPtrY * 0.4, -24);

      // Scroll asphalt grain UV seamlessly
      asphaltTex.offset.y = (asphaltTex.offset.y - (speed * dt) / 8.57) % 1;
      asphaltBump.offset.y = asphaltTex.offset.y;

      // Move dashes, studs & poles
      for (const d of dashes) {
        d.position.z += speed * dt;
        if (d.position.z > 8) d.position.z -= WRAP_DISTANCE;
      }
      for (const s of studs) {
        s.position.z += speed * dt;
        if (s.position.z > 8) s.position.z -= WRAP_DISTANCE;
      }
      for (const l of lamps) {
        l.z += speed * dt;
        if (l.z > 8) l.z -= WRAP_DISTANCE;
        l.group.position.z = l.z;
      }

      // Sweep optical LiDAR curtain or anchor Hot-Mix Resurfacing beam
      const sweepZ = isRepair
        ? REPAIR_BEAM_Z
        : -12.8 + Math.sin(now * 0.0019) * 5.2;
      scanBeam.position.z = sweepZ;
      scanCurtain.position.z = sweepZ;
      scanBeamMat.color.setHex(isRepair ? 0x10b981 : 0xf59e0b);
      curtainMat.color.setHex(isRepair ? 0x34d399 : 0xfbbf24);
      scanBeamMat.opacity = isRepair ? 0.56 : 0.42;

      // Move & project defects
      camera.updateMatrixWorld();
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
          ? THREE.MathUtils.clamp((def.z - (REPAIR_BEAM_Z - 1.2)) / 2.4, 0, 1)
          : 0;

        if (patchedProgress > 0.02) {
          def.patchGroup.visible = true;
          def.patchGroup.scale.set(
            0.35 + patchedProgress * 0.65,
            1,
            0.35 + patchedProgress * 0.65
          );
          def.damageGroup.visible = patchedProgress < 0.85;
          def.damageGroup.scale.setScalar(1 - patchedProgress * 0.7);
        } else {
          def.patchGroup.visible = false;
          def.damageGroup.visible = true;
          def.damageGroup.scale.setScalar(1);
        }

        // Glow halo when inside optical scan zone
        const distToBeam = Math.abs(def.z - sweepZ);
        const haloMat = def.scanHalo.material as THREE.MeshBasicMaterial;
        const inScanZone = def.z < -2.2 && def.z > -32;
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

        // Screen-projected 2D lock-on reticle (direct GPU transform, zero React overhead)
        const boxEl = boxRefs.current[idx];
        const tagEl = tagRefs.current[idx];
        if (!boxEl || !tagEl) return;

        if (def.z > -2.6 || def.z < -36) {
          boxEl.style.opacity = "0";
          return;
        }

        vCenter.set(def.spec.laneX, 0.05, def.z).project(camera);
        vCorner
          .set(
            def.spec.laneX + def.spec.width * 0.56,
            0.42,
            def.z - def.spec.length * 0.42
          )
          .project(camera);

        if (vCenter.z > 1 || vCenter.z < -1) {
          boxEl.style.opacity = "0";
          return;
        }

        const sx = (vCenter.x * 0.5 + 0.5) * viewW;
        const sy = (-vCenter.y * 0.5 + 0.5) * viewH;
        const ex = (vCorner.x * 0.5 + 0.5) * viewW;
        const ey = (-vCorner.y * 0.5 + 0.5) * viewH;

        const bw = THREE.MathUtils.clamp(Math.abs(ex - sx) * 2.05, 44, 180);
        const bh = THREE.MathUtils.clamp(Math.abs(sy - ey) * 1.65, 24, 96);

        if (sx < -40 || sx > viewW + 40 || sy < 14 || sy > viewH + 20) {
          boxEl.style.opacity = "0";
          return;
        }

        const fadeNear = THREE.MathUtils.clamp((-def.z - 2.6) / 3.5, 0, 1);
        const fadeFar = THREE.MathUtils.clamp((def.z + 36) / 7.5, 0, 1);
        boxEl.style.opacity = (fadeNear * fadeFar).toFixed(2);
        boxEl.style.width = `${bw.toFixed(1)}px`;
        boxEl.style.height = `${bh.toFixed(1)}px`;
        boxEl.style.transform = `translate3d(${(sx - bw / 2).toFixed(1)}px, ${(sy - bh / 2).toFixed(1)}px, 0)`;

        const isSealed = patchedProgress > 0.55;
        const accentColor = isSealed
          ? "#10b981"
          : def.spec.kind === "D40"
            ? "#f97316"
            : "#f59e0b";
        boxEl.style.borderColor = accentColor;
        tagEl.style.backgroundColor = accentColor;
        tagEl.textContent = isSealed
          ? "Patched · Audited"
          : `${def.spec.label} · ${def.spec.conf}`;
      });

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
          compact ? "h-52 sm:h-56" : "h-60 sm:h-72"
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
        compact ? "h-52 sm:h-56" : "h-60 sm:h-72"
      } bg-gradient-to-b from-[#c7dcf6] via-[#e5ecf4] to-[#525864] dark:from-[#070a11] dark:via-[#111724] dark:to-[#181c24]`}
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
