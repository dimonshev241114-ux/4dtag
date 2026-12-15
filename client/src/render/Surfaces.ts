import * as THREE from 'three';
import type { SurfaceKind } from '@4dtag/shared';

/** Deterministic value noise so every client generates identical textures. */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const N = 256;
type G = CanvasRenderingContext2D;

function grain(g: G, r: () => number, amount: number, size = 1) {
  const img = g.getImageData(0, 0, N, N); const d = img.data;
  for (let y = 0; y < N; y += size) for (let x = 0; x < N; x += size) {
    const n = (r() - 0.5) * amount;
    for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
      const i = ((y + yy) * N + x + xx) * 4; d[i] = Math.max(0, Math.min(255, d[i]! + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1]! + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2]! + n));
    }
  }
  g.putImageData(img, 0, 0);
}
function blotches(g: G, r: () => number, count: number, rad: number, dark: number) {
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N, rr = rad * (0.4 + r());
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
      gr.addColorStop(0, `rgba(0,0,0,${dark * r()})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x + ox - rr, y + oy - rr, rr * 2, rr * 2);
    }
  }
}

/** Light-grey base textures: the box colour multiplies them, so they only carry pattern. Seamless (tile every `tile` metres). */
function paint(kind: SurfaceKind): { c: HTMLCanvasElement; tile: number; rough: number; metal: number } {
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!;
  const r = rng(kind.split('').reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
  let tile = 4, rough = 0.8, metal = 0.05;
  switch (kind) {
    case 'concrete': {
      g.fillStyle = '#c9c9c6'; g.fillRect(0, 0, N, N);
      grain(g, r, 34, 1); blotches(g, r, 26, 60, 0.16);
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.1})`; g.fillRect(r() * N, r() * N, 1 + r() * 2, 1 + r() * 2); }
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2; g.strokeRect(0, 0, N, N);            // panel seams every tile
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1; g.strokeRect(3, 3, N - 6, N - 6);
      g.fillStyle = 'rgba(0,0,0,0.35)'; for (const [x, y] of [[14, 14], [N - 14, 14], [14, N - 14], [N - 14, N - 14]]) { g.beginPath(); g.arc(x!, y!, 3, 0, 7); g.fill(); } // tie-rod holes
      rough = 0.92; tile = 4; break;
    }
    case 'metal': {
      g.fillStyle = '#b8bcc4'; g.fillRect(0, 0, N, N);
      for (let y = 0; y < N; y++) { g.fillStyle = `rgba(${r() > 0.5 ? 255 : 0},${r() > 0.5 ? 255 : 0},255,${r() * 0.07})`; g.fillRect(0, y, N, 1); }   // brushed streaks
      grain(g, r, 14, 1);
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 3; g.strokeRect(1, 1, N - 2, N - 2);
      g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1; g.strokeRect(5, 5, N - 10, N - 10);
      g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 2; g.beginPath(); g.moveTo(N / 2, 0); g.lineTo(N / 2, N); g.stroke();
      for (const x of [14, N - 14, N / 2 - 10, N / 2 + 10]) for (const y of [14, N / 2, N - 14]) { // rivets
        g.fillStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill();
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.arc(x + 1, y + 1, 1.8, 0, 7); g.fill();
      }
      blotches(g, r, 10, 50, 0.1);
      rough = 0.38; metal = 0.85; tile = 2; break;
    }
    case 'brick': {
      g.fillStyle = '#7d6a5e'; g.fillRect(0, 0, N, N);
      const bh = 16, bw = 42;
      for (let row = 0; row < N / bh; row++) for (let col = -1; col < N / bw + 1; col++) {
        const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
        const v = 150 + r() * 70; g.fillStyle = `rgb(${v | 0},${(v * 0.62) | 0},${(v * 0.5) | 0})`; g.fillRect(x + 1.5, y + 1.5, bw - 3, bh - 3);
        for (const ox of [-N, 0]) g.fillRect(x + 1.5 + ox, y + 1.5, bw - 3, bh - 3);
      }
      grain(g, r, 26, 1); blotches(g, r, 14, 50, 0.18); rough = 0.95; tile = 3; break;
    }
    case 'asphalt': {
      g.fillStyle = '#5a5a5e'; g.fillRect(0, 0, N, N); grain(g, r, 60, 1); blotches(g, r, 30, 40, 0.25);
      for (let i = 0; i < 12; i++) { g.strokeStyle = `rgba(0,0,0,${0.2 + r() * 0.2})`; g.lineWidth = 1; g.beginPath(); let x = r() * N, y = r() * N; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); }
      rough = 0.97; tile = 6; break;
    }
    case 'tile': {
      g.fillStyle = '#d6dadd'; g.fillRect(0, 0, N, N);
      const t = N / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const v = 215 + r() * 30; g.fillStyle = `rgb(${v | 0},${(v + 2) | 0},${(v + 5) | 0})`; g.fillRect(i * t + 2, j * t + 2, t - 4, t - 4); }
      grain(g, r, 10, 1); blotches(g, r, 8, 40, 0.08); rough = 0.3; tile = 2; break;
    }
    case 'wood': {
      g.fillStyle = '#b0885a'; g.fillRect(0, 0, N, N);
      const pw = N / 4; for (let i = 0; i < 4; i++) {
        const v = 0.85 + r() * 0.3; g.fillStyle = `rgba(${(170 * v) | 0},${(125 * v) | 0},${(80 * v) | 0},1)`; g.fillRect(i * pw + 1, 0, pw - 2, N);
        for (let k = 0; k < 24; k++) { g.strokeStyle = `rgba(60,30,10,${0.08 + r() * 0.12})`; g.lineWidth = 1; g.beginPath(); const x = i * pw + 4 + r() * (pw - 8); g.moveTo(x, 0); g.bezierCurveTo(x + (r() - 0.5) * 8, N / 3, x + (r() - 0.5) * 8, N * 2 / 3, x, N); g.stroke(); }
      }
      grain(g, r, 12, 1); rough = 0.7; tile = 2; break;
    }
    case 'grass': {
      g.fillStyle = '#7f9a62'; g.fillRect(0, 0, N, N);
      for (let i = 0; i < 2600; i++) { const v = 0.7 + r() * 0.6; g.strokeStyle = `rgb(${(110 * v) | 0},${(155 * v) | 0},${(70 * v) | 0})`; g.lineWidth = 1; const x = r() * N, y = r() * N; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y - 3 - r() * 5); g.stroke(); }
      blotches(g, r, 30, 50, 0.2); rough = 1; tile = 3; break;
    }
    case 'rock': {
      g.fillStyle = '#9a9690'; g.fillRect(0, 0, N, N); grain(g, r, 46, 2); blotches(g, r, 40, 45, 0.28);
      for (let i = 0; i < 16; i++) { g.strokeStyle = `rgba(0,0,0,${0.15 + r() * 0.2})`; g.lineWidth = 1 + r() * 2; g.beginPath(); let x = r() * N, y = r() * N; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 70; y += (r() - 0.5) * 70; g.lineTo(x, y); } g.stroke(); }
      rough = 1; tile = 5; break;
    }
    case 'sand': {
      g.fillStyle = '#d8c79c'; g.fillRect(0, 0, N, N); grain(g, r, 22, 1); blotches(g, r, 20, 60, 0.1);
      for (let i = 0; i < 22; i++) { g.strokeStyle = `rgba(120,95,50,${0.05 + r() * 0.06})`; g.lineWidth = 2; g.beginPath(); const y = r() * N; g.moveTo(0, y); g.bezierCurveTo(N / 3, y + (r() - 0.5) * 12, N * 2 / 3, y + (r() - 0.5) * 12, N, y); g.stroke(); }
      rough = 1; tile = 6; break;
    }
    case 'rubber': {
      g.fillStyle = '#3a3a3d'; g.fillRect(0, 0, N, N); grain(g, r, 24, 1);
      g.fillStyle = 'rgba(255,255,255,0.08)'; for (let i = 0; i < N; i += 16) for (let j = 0; j < N; j += 16) { g.beginPath(); g.arc(i + 8, j + 8, 4, 0, 7); g.fill(); }
      rough = 0.9; tile = 2; break;
    }
    case 'glass': { g.fillStyle = '#cfe9f2'; g.fillRect(0, 0, N, N); grain(g, r, 6, 1); g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 3; g.strokeRect(2, 2, N - 4, N - 4); rough = 0.06; metal = 0.1; tile = 3; break; }
    case 'neon': { g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N); rough = 0.4; tile = 4; break; }
    case 'panel': default: {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N);
      const gr = g.createLinearGradient(0, 0, N, N); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.14)'); g.fillStyle = gr; g.fillRect(0, 0, N, N);
      g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 6; g.strokeRect(3, 3, 250, 250);
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2; g.strokeRect(9, 9, 238, 238);
      rough = 0.62; metal = 0.12; tile = 2; break;
    }
  }
  return { c, tile, rough, metal };
}

const texCache = new Map<SurfaceKind, { tex: THREE.CanvasTexture; tile: number; rough: number; metal: number }>();
function texFor(kind: SurfaceKind) {
  let t = texCache.get(kind);
  if (!t) {
    const p = paint(kind);
    const tex = new THREE.CanvasTexture(p.c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace;
    t = { tex, tile: p.tile, rough: p.rough, metal: p.metal }; texCache.set(kind, t);
  }
  return t;
}

/**
 * Material whose texture is projected from the WORLD (triplanar), so every box, whatever its size or rotation, shows the pattern at a
 * constant real-world scale with no UV work, and instanced meshes share one material.
 */
export function surfaceMaterial(kind: SurfaceKind, emissive = 0): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
  const t = texFor(kind);
  const glass = kind === 'glass';
  const m = glass
    ? new THREE.MeshPhysicalMaterial({ roughness: t.rough, metalness: t.metal, transparent: true, opacity: 0.32, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1 })
    : new THREE.MeshStandardMaterial({ roughness: t.rough, metalness: t.metal });
  m.emissive = new THREE.Color(emissive); m.emissiveIntensity = emissive ? (kind === 'neon' ? 2.2 : 1.1) : 0;
  const tex = t.tex, inv = 1 / t.tile;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTri = { value: tex };
    sh.uniforms.uInv = { value: inv };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWp; varying vec3 vTWn;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        mat4 tM = modelMatrix;
        #ifdef USE_INSTANCING
          tM = modelMatrix * instanceMatrix;
        #endif
        vTWp = (tM * vec4(transformed, 1.0)).xyz;
        vTWn = normalize(mat3(tM) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWp; varying vec3 vTWn; uniform sampler2D uTri; uniform float uInv;')
      .replace('#include <map_fragment>', `
        vec3 tw = pow(abs(normalize(vTWn)), vec3(10.0)); tw /= (tw.x + tw.y + tw.z);
        vec4 triS = texture2D(uTri, vTWp.zy * uInv) * tw.x + texture2D(uTri, vTWp.xz * uInv) * tw.y + texture2D(uTri, vTWp.xy * uInv) * tw.z;
        diffuseColor.rgb *= triS.rgb;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n        roughnessFactor = clamp(roughnessFactor * (0.8 + 0.5 * (1.0 - triS.g)), 0.04, 1.0);');
  };
  m.customProgramCacheKey = () => 'tri-' + kind;
  return m;
}

export function disposeSurfaces() { for (const t of texCache.values()) t.tex.dispose(); texCache.clear(); }
