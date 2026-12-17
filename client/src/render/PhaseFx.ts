import * as THREE from 'three';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * "Phase Shift" vision - the local player perceives the SAME world through another dimension.
 * The real scene is rendered to a texture + depth; every pixel is rebuilt in world space and redrawn as:
 *  - neon zones:   layered cube lattices that look like glass cubes receding into the surface (blue/cyan/purple/pink/green)
 *  - chrome zones: layered hexagonal frameworks of reflective tubes with bright joints (silver/steel)
 *  - the air itself is full of huge lattices of glowing beams; open sky is an endless lattice at two scales
 * Layout, collisions and other players' view are untouched - this is purely a post-process on the local screen.
 */
const FRAG = `
precision highp float;
uniform sampler2D tColor; uniform sampler2D tDepth;
uniform vec2 res; uniform float time; uniform float k; uniform float near; uniform float far;
uniform mat4 camMat; uniform mat4 projInv; uniform float pxAngle;
varying vec2 vUv;

#define PI 3.14159265
float hash11(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec3 neonPal(float h){
  vec3 blue = vec3(0.05, 0.28, 1.0), cyan = vec3(0.0, 0.92, 1.0), purple = vec3(0.62, 0.12, 1.0), pink = vec3(1.0, 0.1, 0.62);
  float x = fract(h) * 4.0;
  vec3 c = mix(blue, cyan, smoothstep(0.0, 1.0, x));
  c = mix(c, purple, smoothstep(1.0, 2.0, x));
  c = mix(c, pink, smoothstep(2.0, 3.0, x));
  c = mix(c, blue, smoothstep(3.0, 4.0, x));
  return c;
}
const vec3 GREEN = vec3(0.1, 1.0, 0.35);

// bright core plus a soft halo, d and w in world units
float lineP(float d, float w){ return (1.0 - smoothstep(w * 0.6, w * 1.4, d)) + 0.35 * exp(-d / (w * 3.5)); }

float lin(vec2 uv){
  float z = texture2D(tDepth, uv).x;
  float ndc = z * 2.0 - 1.0;
  return min(far, 2.0 * near * far / (far + near - ndc * (far - near)));
}

// ---------- endless lattice of glowing beams in the air (ray vs. lattice planes, exact thickness) ----------
vec3 planes(vec3 ro, vec3 rd, float tmax, float cell, float gain, float fogK, float seed){
  vec3 acc = vec3(0.0);
  for (int ax = 0; ax < 3; ax++){
    float roA = ro[ax], rdA = rd[ax];
    if (abs(rdA) < 1e-4) continue;
    float s = sign(rdA);
    float k0 = s > 0.0 ? ceil(roA / cell) : floor(roA / cell);
    for (int i = 0; i < 10; i++){
      float kk = k0 + s * float(i);
      float t = (kk * cell - roA) / rdA;
      if (t > tmax) break;
      if (t < 0.05) continue;
      vec3 H = ro + rd * t;
      vec2 uv = ax == 0 ? H.yz : (ax == 1 ? H.xz : H.xy);
      vec2 g = abs(fract(uv / cell + 0.5) - 0.5) * cell;
      float w = 0.012 + t * pxAngle * 1.1;
      float l = lineP(g.x, w) + lineP(g.y, w);
      float vert = (1.0 - smoothstep(w * 1.5, w * 5.0, length(g))) * 1.3;
      float hs = hash11(float(ax) * 17.0 + kk * 3.31 + seed);
      vec3 col = neonPal(hs * 0.9 + 0.02 * time);
      if (hs > 0.9) col = GREEN;
      float pulse = 0.65 + 0.35 * sin(t * 0.35 - time * 1.8 + hs * 20.0);
      float fade = exp(-t * fogK) * smoothstep(0.2, 2.5, t);
      acc += (col * l * pulse + mix(col, vec3(1.0), 0.6) * vert) * fade * gain;
    }
  }
  return acc;
}

// ---------- style 1: neon cube lattice, 5 layers receding into the surface ----------
vec3 neonSurface(vec3 P, vec3 N, vec3 T, vec3 B, vec3 ro, vec3 rd){
  vec3 acc = vec3(0.0);
  float dn = min(dot(rd, N), -0.04);
  float base = dot(P - ro, N);
  for (int j = 0; j < 5; j++){
    float fj = float(j);
    float tj = (base - fj * 1.1) / dn;
    vec3 H = ro + rd * tj;
    vec2 uv = vec2(dot(H, T), dot(H, B));
    float cell = 1.6;
    float pw = tj * pxAngle / abs(dn);
    float w = 0.012 + pw * 0.8 + fj * 0.004;
    vec2 g = abs(fract(uv / cell + 0.5) - 0.5) * cell;
    float fa = 1.0 - smoothstep(cell * 0.05, cell * 0.18, pw);
    float l = lineP(g.x, w) + lineP(g.y, w);
    float cell2 = cell * 0.25;
    vec2 g2 = abs(fract(uv / cell2 + 0.5) - 0.5) * cell2;
    float l2 = (lineP(g2.x, w * 0.5) + lineP(g2.y, w * 0.5)) * 0.22 * (1.0 - smoothstep(cell2 * 0.05, cell2 * 0.18, pw));
    float vert = (1.0 - smoothstep(w * 1.5, w * 4.5, length(g))) * 1.6;
    float att = pow(0.68, fj);
    float hue = 0.5 + 0.5 * sin(H.x * 0.05 + H.z * 0.037 + fj * 0.9 + time * 0.08);
    vec3 col = neonPal(hue * 0.95);
    float gz = sin(H.y * 0.21 + H.x * 0.11 + fj * 2.3);
    col = mix(col, GREEN, smoothstep(0.9, 0.97, gz));
    float pulse = 0.7 + 0.3 * sin(dot(H, vec3(0.31, 0.17, 0.23)) * 1.3 - time * 2.2 + fj);
    acc += ((col * (l * fa + l2) * pulse) + mix(col, vec3(1.0), 0.3) * vert * fa + col * 0.1 * (1.0 - fa)) * att;
  }
  return acc;
}

// ---------- style 2: chrome hexagonal framework of reflective tubes ----------
const vec2 HS = vec2(1.7320508, 1.0);
vec4 hexCell(vec2 p){
  vec4 hC = floor(vec4(p, p - vec2(1.0, 0.5)) / HS.xyxy) + 0.5;
  vec4 h = vec4(p - hC.xy * HS, p - (hC.zw + 0.5) * HS);
  return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 9.43);
}
vec3 chromeEnv(vec3 R){
  float up = R.y;
  vec3 c = mix(vec3(0.015, 0.02, 0.035), vec3(0.34, 0.42, 0.62), smoothstep(-0.3, 0.9, up));
  float band = exp(-pow((up - 0.12) * 5.0, 2.0));
  float az = atan(R.z, R.x);
  float strips = pow(max(0.0, sin(az * 3.0 + 0.6 + time * 0.05)), 10.0);
  c += vec3(0.85, 0.92, 1.0) * band * (0.5 + 1.1 * strips);
  c += vec3(0.0, 0.55, 1.0) * exp(-pow((up + 0.3) * 4.0, 2.0)) * 0.35 + vec3(0.5, 0.1, 1.0) * pow(max(0.0, -up), 2.0) * 0.25;
  return c;
}
vec3 chromeSurface(vec3 P, vec3 N, vec3 T, vec3 B, vec3 ro, vec3 rd){
  vec3 acc = vec3(0.0);
  float dn = min(dot(rd, N), -0.04);
  float base = dot(P - ro, N);
  float cell = 2.6;
  for (int j = 0; j < 4; j++){
    float fj = float(j);
    float tj = (base - fj * 1.5) / dn;
    vec3 H = ro + rd * tj;
    vec2 p = vec2(dot(H, T), dot(H, B)) / cell + vec2(fj * 0.37, fj * 0.21);
    vec4 hc = hexCell(p);
    vec2 q = hc.xy;
    vec2 a = abs(q);
    float hn = max(dot(a, HS * 0.5), a.y);
    float e = 0.5 - hn;                                   // distance to the nearest hexagon edge (cell units)
    vec2 outward = dot(a, HS * 0.5) > a.y ? sign(q) * HS * 0.5 : vec2(0.0, sign(q.y));
    float pw = tj * pxAngle / abs(dn) / cell;
    float wt = 0.065 * (1.0 + 1.3 * smoothstep(0.5, 0.575, length(q))) * (1.0 + 0.15 * fj);   // thicker at the joints
    float cov = 1.0 - smoothstep(wt - pw, wt + pw, e);
    float s = clamp(e / wt, 0.0, 1.0);
    vec3 nt = normalize(N * sqrt(1.0 - s * s) - (T * outward.x + B * outward.y) * s);
    vec3 R = reflect(rd, nt);
    float fres = 0.3 + 0.7 * pow(1.0 - clamp(dot(nt, -rd), 0.0, 1.0), 3.0);
    vec3 c = chromeEnv(R) * (0.4 + fres) * vec3(0.85, 0.92, 1.0) * 0.8;
    float att = pow(0.6, fj);
    acc += c * cov * att * (1.0 - smoothstep(0.35, 0.6, pw));
    acc += vec3(0.3, 0.5, 0.9) * 0.05 * (1.0 - cov) * att * exp(-e * 9.0);   // faint blue spill into the gaps
  }
  return acc;
}

void main(){
  vec2 uv = vUv;
  vec4 orig = texture2D(tColor, uv);
  float z = texture2D(tDepth, uv).x;
  bool sky = z > 0.99999;

  vec3 ro = camMat[3].xyz;
  vec4 vf = projInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vf /= vf.w;
  vec3 rd = normalize((camMat * vec4(vf.xyz, 0.0)).xyz);
  vec4 vs = projInv * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vs /= vs.w;
  vec3 P = sky ? ro + rd * 400.0 : (camMat * vec4(vs.xyz, 1.0)).xyz;
  float dist = length(P - ro);

  // surface normal from screen-space derivatives (snapped to the axis for flat walls/floors)
  vec3 Nr = normalize(cross(dFdx(P), dFdy(P)));
  if (dot(Nr, rd) > 0.0) Nr = -Nr;
  vec3 an = abs(Nr); float mx = max(an.x, max(an.y, an.z));
  vec3 N = mx > 0.88 ? sign(Nr) * step(mx - 1e-4, an) : Nr;
  float creaseN = length(fwidth(Nr));

  // outlines: creases and silhouettes keep the real layout readable
  vec2 px = 1.6 / res;
  float d0 = lin(uv);
  float dl = lin(uv - vec2(px.x, 0.0)), dr = lin(uv + vec2(px.x, 0.0)), du = lin(uv + vec2(0.0, px.y)), dd = lin(uv - vec2(0.0, px.y));
  float crease = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / (d0 + 1.5);
  float sil = max(max(abs(dl - d0), abs(dr - d0)), max(abs(du - d0), abs(dd - d0))) / (d0 + 3.0);
  float edge = clamp(smoothstep(0.012, 0.06, crease) + smoothstep(0.03, 0.14, sil) + smoothstep(0.35, 0.9, creaseN), 0.0, 1.0);

  vec3 T = normalize(cross(N, abs(N.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 B = cross(N, T);

  // which dimension-style this part of the world belongs to (large soft regions, stable in world space)
  float zone = sin(P.x * 0.1 + 0.7) + sin(P.z * 0.11 + 1.9) + sin(P.y * 0.2 + P.x * 0.03);
  float ws = smoothstep(-0.35, 0.35, zone);

  vec3 col = vec3(0.0);
  float fogF = exp(-dist * 0.02);
  if (!sky){
    vec3 s = vec3(0.0);
    if (ws < 0.98) s += (1.0 - ws) * 1.8 * neonSurface(P, N, T, B, ro, rd);
    if (ws > 0.02) s += ws * chromeSurface(P, N, T, B, ro, rd);
    vec3 ec = mix(neonPal(0.5 + 0.5 * sin(P.x * 0.05 + P.z * 0.04 + P.y * 0.1)) * 1.3, vec3(0.7, 0.8, 1.0), ws);
    col = (s + ec * edge * 1.3) * fogF;
    col += planes(ro, rd, min(dist, 90.0), 8.0, 0.5, 0.02, 3.0);
  } else {
    vec3 bg = mix(vec3(0.0, 0.0, 0.012), vec3(0.05, 0.012, 0.09), smoothstep(-0.3, 0.5, rd.y));
    col = bg;
    col += planes(ro, rd, 90.0, 7.0, 0.4, 0.02, 1.0);
    col += planes(ro, rd, 450.0, 45.0, 0.9, 0.004, 9.0);
  }
  col *= 0.24;   // exposure: lines glow against an almost black world
  col += orig.rgb * 0.01;
  col *= 0.97 + 0.03 * sin(time * 3.0 + uv.y * 40.0);

  // transition: the other dimension spreads from the centre of the screen
  vec2 pc = (uv - 0.5) * vec2(res.x / res.y, 1.0);
  float rr = length(pc);
  float front = k * 1.5;
  float mask = 1.0 - smoothstep(front - 0.12, front, rr);
  float ring = exp(-pow((rr - front + 0.04) * 16.0, 2.0)) * (1.0 - smoothstep(0.85, 1.0, k)) * step(0.001, k);
  vec3 outc = mix(orig.rgb, col, mask) + vec3(0.35, 0.75, 1.0) * ring * 1.4;

  gl_FragColor = vec4(outc, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class PhaseFx {
  private rt: THREE.WebGLRenderTarget;
  private mat: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private w = 2; private h = 2;

  constructor() {
    const depth = new THREE.DepthTexture(2, 2); depth.type = THREE.UnsignedIntType;
    depth.minFilter = THREE.NearestFilter; depth.magFilter = THREE.NearestFilter;
    this.rt = new THREE.WebGLRenderTarget(2, 2, { depthTexture: depth, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: this.rt.texture }, tDepth: { value: depth }, res: { value: new THREE.Vector2(2, 2) },
        time: { value: 0 }, k: { value: 0 }, near: { value: 0.1 }, far: { value: 600 },
        camMat: { value: new THREE.Matrix4() }, projInv: { value: new THREE.Matrix4() }, pxAngle: { value: 0.002 },
      },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Draw `scene` through the Phase Shift filter at strength k (0..1). Call instead of the normal render. */
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, k: number, time: number) {
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    if (size.x !== this.w || size.y !== this.h) { this.w = size.x; this.h = size.y; this.rt.setSize(size.x, size.y); this.mat.uniforms.res!.value.set(size.x, size.y); }
    gl.setRenderTarget(this.rt); gl.clear(); gl.render(scene, camera); gl.setRenderTarget(null);
    camera.updateMatrixWorld();
    const u = this.mat.uniforms; u.time!.value = time; u.k!.value = k; u.near!.value = camera.near; u.far!.value = camera.far;
    (u.camMat!.value as THREE.Matrix4).copy(camera.matrixWorld);
    (u.projInv!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    u.pxAngle!.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / size.y;
    gl.render(this.scene, this.cam);
  }

  dispose() { this.rt.dispose(); this.rt.depthTexture?.dispose(); this.mat.dispose(); this.quad.geometry.dispose(); }
}
