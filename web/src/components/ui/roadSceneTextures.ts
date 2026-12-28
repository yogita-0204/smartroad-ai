import * as THREE from "three";

export function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function makeAsphaltTextures() {
  const rng = createRng(42026);
  const w = 512;
  const h = 512;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const ctx = colorCanvas.getContext("2d")!;

  ctx.fillStyle = "#565c67";
  ctx.fillRect(0, 0, w, h);

  // Dark polished tire wheel paths
  for (const lx of [0.22, 0.39, 0.61, 0.78]) {
    const grad = ctx.createLinearGradient((lx - 0.08) * w, 0, (lx + 0.08) * w, 0);
    grad.addColorStop(0, "rgba(22,25,31,0)");
    grad.addColorStop(0.5, "rgba(22,25,31,0.28)");
    grad.addColorStop(1, "rgba(22,25,31,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Coarse mineral aggregate grain
  for (let i = 0; i < 20000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.6 + rng() * 1.6;
    const light = rng() > 0.48;
    const v = light ? 128 + Math.floor(rng() * 58) : 30 + Math.floor(rng() * 26);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},${0.18 + rng() * 0.25})`;
    ctx.fillRect(x, y, r, r);
  }

  // Subtle bitumen tar seal veins
  ctx.strokeStyle = "rgba(18, 20, 24, 0.2)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 42; i++) {
    let x = rng() * w;
    let y = rng() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (rng() - 0.5) * 26;
      y += 10 + rng() * 16;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext("2d")!;
  bctx.fillStyle = "#808080";
  bctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 16000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.8 + rng() * 1.8;
    const v = rng() > 0.5 ? 220 : 38;
    bctx.fillStyle = `rgba(${v},${v},${v},0.42)`;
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

export function makePotholeTexture() {
  const rng = createRng(9137);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const cx = s / 2;
  const cy = s / 2;

  ctx.save();
  ctx.beginPath();
  for (let a = 0; a <= Math.PI * 2 + 0.1; a += 0.18) {
    const rad = 88 + Math.sin(a * 3.3) * 11 + (rng() - 0.5) * 16;
    const x = cx + Math.cos(a) * rad * 1.06;
    const y = cy + Math.sin(a) * rad * 0.86;
    if (a === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const rimGrad = ctx.createRadialGradient(cx, cy, 34, cx, cy, 114);
  rimGrad.addColorStop(0, "rgba(10, 11, 13, 0.98)");
  rimGrad.addColorStop(0.5, "rgba(28, 25, 23, 0.96)");
  rimGrad.addColorStop(0.74, "rgba(136, 128, 118, 0.94)");
  rimGrad.addColorStop(0.9, "rgba(82, 78, 72, 0.65)");
  rimGrad.addColorStop(1, "rgba(45, 48, 54, 0)");
  ctx.fillStyle = rimGrad;
  ctx.fill();
  ctx.clip();

  // Puddle sheen + crushed stones inside cavity
  for (let i = 0; i < 480; i++) {
    const a = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * 94;
    const x = cx + Math.cos(a) * dist;
    const y = cy + Math.sin(a) * dist * 0.85;
    const tone = dist > 54 ? 155 + Math.floor(rng() * 55) : 24 + Math.floor(rng() * 34);
    ctx.fillStyle = `rgba(${tone},${tone - 3},${tone - 7},0.72)`;
    ctx.fillRect(x, y, 2 + rng() * 3.2, 2 + rng() * 3.2);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeAlligatorTexture() {
  const rng = createRng(7411);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;

  const bg = ctx.createRadialGradient(128, 128, 16, 128, 128, 120);
  bg.addColorStop(0, "rgba(24, 26, 30, 0.72)");
  bg.addColorStop(0.74, "rgba(40, 42, 48, 0.42)");
  bg.addColorStop(1, "rgba(40, 42, 48, 0)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 32; i++) {
    const a = rng() * Math.PI * 2;
    const r = 16 + rng() * 90;
    pts.push([128 + Math.cos(a) * r, 128 + Math.sin(a) * r]);
  }
  ctx.strokeStyle = "rgba(8, 9, 11, 0.94)";
  ctx.lineWidth = 2.8;
  ctx.lineCap = "round";
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
      if (d < 56) {
        ctx.beginPath();
        ctx.moveTo(pts[i][0], pts[i][1]);
        ctx.quadraticCurveTo(
          (pts[i][0] + pts[j][0]) / 2 + (rng() - 0.5) * 8,
          (pts[i][1] + pts[j][1]) / 2 + (rng() - 0.5) * 8,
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

export function makeTransverseTexture() {
  const rng = createRng(5521);
  const w = 256;
  const h = 128;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;

  ctx.strokeStyle = "rgba(8, 9, 12, 0.96)";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(10, 64);
  for (let x = 24; x <= 246; x += 16) {
    ctx.lineTo(x, 64 + (rng() - 0.5) * 20);
  }
  ctx.stroke();

  ctx.strokeStyle = "rgba(128, 126, 120, 0.55)";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(16, 68);
  for (let x = 32; x <= 238; x += 18) {
    ctx.lineTo(x, 68 + (rng() - 0.5) * 14);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeFreshPatchTexture() {
  const rng = createRng(8841);
  const s = 256;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(20, 20, 216, 216, 20);
  ctx.clip();

  ctx.fillStyle = "#16181d";
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 3600; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const tone = 16 + Math.floor(rng() * 24);
    ctx.fillStyle = `rgba(${tone},${tone + 2},${tone + 4},0.52)`;
    ctx.fillRect(x, y, 1.6, 1.6);
  }
  ctx.strokeStyle = "rgba(16, 185, 129, 0.65)";
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, 212, 212);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeLampPoolTexture() {
  const s = 128;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, "rgba(251, 191, 36, 0.78)");
  g.addColorStop(0.45, "rgba(245, 158, 11, 0.28)");
  g.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeWarningSignTexture() {
  const s = 128;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;

  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = "#111317";
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, s - 16, s - 16);

  // Road hump/pothole icon
  ctx.fillStyle = "#111317";
  ctx.beginPath();
  ctx.moveTo(22, 86);
  ctx.lineTo(48, 86);
  ctx.quadraticCurveTo(64, 102, 80, 86);
  ctx.lineTo(106, 86);
  ctx.lineTo(106, 98);
  ctx.lineTo(22, 98);
  ctx.closePath();
  ctx.fill();

  ctx.font = "bold 20px monospace";
  ctx.textAlign = "center";
  ctx.fillText("POTHOLE", 64, 52);
  ctx.font = "bold 15px monospace";
  ctx.fillText("AHEAD", 64, 72);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeSkyWindowTexture() {
  const rng = createRng(3319);
  const w = 128;
  const h = 256;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#111827";
  ctx.fillRect(0, 0, w, h);
  for (let row = 10; row < h - 10; row += 16) {
    for (let col = 10; col < w - 10; col += 14) {
      const lit = rng() > 0.45;
      ctx.fillStyle = lit
        ? rng() > 0.35
          ? "rgba(251, 191, 36, 0.85)"
          : "rgba(226, 232, 240, 0.72)"
        : "rgba(30, 41, 59, 0.65)";
      ctx.fillRect(col, row, 8, 9);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a true 3D jagged crater rim + displaced broken asphalt chunks so potholes have vertical relief.
 */
export function buildSculptedCraterMesh(
  width: number,
  length: number,
  seed: number,
  disposables: Array<{ dispose: () => void }>
) {
  const rng = createRng(seed);
  const group = new THREE.Group();

  // Outer jagged asphalt fracture collar (extruded upward slightly so directional light catches the rim)
  const outer = new THREE.Shape();
  const hole = new THREE.Path();
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble = 0.86 + rng() * 0.24;
    const ox = Math.cos(a) * width * 0.44 * wobble;
    const oy = Math.sin(a) * length * 0.44 * wobble;
    if (i === 0) outer.moveTo(ox, oy);
    else outer.lineTo(ox, oy);

    const hx = Math.cos(a) * width * 0.31 * wobble;
    const hy = Math.sin(a) * length * 0.31 * wobble;
    if (i === 0) hole.moveTo(hx, hy);
    else hole.lineTo(hx, hy);
  }
  outer.holes.push(hole);

  const collarGeo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.025,
    bevelSegments: 1,
  });
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x6f6c66,
    roughness: 0.94,
    metalness: 0.05,
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.rotation.x = -Math.PI / 2;
  collar.position.y = -0.015;
  collar.castShadow = true;
  collar.receiveShadow = true;
  group.add(collar);
  disposables.push(collarGeo, collarMat);

  // Scattered 3D broken asphalt rubble chunks around the rim & pit
  const chunkGeo = new THREE.DodecahedronGeometry(0.065, 0);
  const chunkMat = new THREE.MeshStandardMaterial({
    color: 0x3b3f47,
    roughness: 0.92,
  });
  disposables.push(chunkGeo, chunkMat);

  for (let i = 0; i < 9; i++) {
    const a = rng() * Math.PI * 2;
    const r = (0.28 + rng() * 0.24) * Math.max(width, length);
    const chunk = new THREE.Mesh(chunkGeo, chunkMat);
    chunk.position.set(Math.cos(a) * r, 0.022, Math.sin(a) * r * 0.85);
    chunk.scale.set(0.8 + rng() * 1.1, 0.42 + rng() * 0.4, 0.8 + rng() * 1.1);
    chunk.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    chunk.castShadow = true;
    group.add(chunk);
  }

  return group;
}

/**
 * Builds an articulated miniature 3D Municipal Road Roller / Patching Vehicle for Crew Repair mode.
 */
export function buildCrewRollerMesh(disposables: Array<{ dispose: () => void }>) {
  const group = new THREE.Group();

  const yellowPaint = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.35,
    metalness: 0.35,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.45,
    metalness: 0.72,
  });
  const cabGlass = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.15,
    metalness: 0.85,
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  disposables.push(yellowPaint, steelMat, cabGlass, beaconMat);

  // Heavy front steel compacting drum
  const drumGeo = new THREE.CylinderGeometry(0.46, 0.46, 1.45, 18);
  const drum = new THREE.Mesh(drumGeo, steelMat);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, 0.46, -0.78);
  drum.castShadow = true;
  group.add(drum);
  disposables.push(drumGeo);

  // Rear heavy rubber tires
  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 16);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.88 });
  disposables.push(tireGeo, tireMat);
  for (const sx of [-0.62, 0.62]) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(sx, 0.42, 0.68);
    tire.castShadow = true;
    group.add(tire);
  }

  // Chassis body + operator canopy
  const bodyGeo = new THREE.BoxGeometry(1.18, 0.56, 1.85);
  const body = new THREE.Mesh(bodyGeo, yellowPaint);
  body.position.set(0, 0.82, 0.1);
  body.castShadow = true;
  group.add(body);
  disposables.push(bodyGeo);

  const cabGeo = new THREE.BoxGeometry(0.95, 0.72, 0.92);
  const cab = new THREE.Mesh(cabGeo, cabGlass);
  cab.position.set(0, 1.45, 0.25);
  cab.castShadow = true;
  group.add(cab);
  disposables.push(cabGeo);

  const roofGeo = new THREE.BoxGeometry(1.06, 0.09, 1.04);
  const roof = new THREE.Mesh(roofGeo, yellowPaint);
  roof.position.set(0, 1.85, 0.25);
  group.add(roof);
  disposables.push(roofGeo);

  const beaconGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.14, 10);
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0, 1.96, 0.25);
  group.add(beacon);
  disposables.push(beaconGeo);

  return { group, drum, beacon };
}
