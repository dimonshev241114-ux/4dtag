import * as THREE from 'three';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * "4D Shift" vision: the real scene is rendered to a texture and re-drawn as glowing neon wireframe on black
 * (depth creases + silhouettes), mirrored down the middle, with a slowly turning lattice of nested cubes on top.
 * Geometry is unchanged - this only changes how the local player sees it.
 */
const FRAG = `
precision highp float;
uniform sampler2D tColor; uniform sampler2D tDepth;
uniform vec2 res; uniform float time; uniform float k; uniform float near; uniform float far;
varying vec2 vUv;

float lin(vec2 uv){
  float z = texture2D(tDepth, uv).x;
  float ndc = z * 2.0 - 1.0;
  return min(far, 2.0 * near * far / (far + near - ndc * (far - near)));
}
vec3 pal(float t){ return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))); }

void main(){
  vec2 uv = vUv;
  vec4 orig = texture2D(tColor, uv);

  // mirror about the vertical centre line, with a slow liquid wobble
  vec2 m = uv; if (m.x > 0.5) m.x = 1.0 - m.x;
  m += 0.0035 * vec2(sin(time * 0.7 + uv.y * 9.0), cos(time * 0.6 + uv.x * 8.0));
  vec2 px = 1.6 / res;

  float d0 = lin(m);
  float dl = lin(m - vec2(px.x, 0.0)), dr = lin(m + vec2(px.x, 0.0));
  float du = lin(m + vec2(0.0, px.y)), dd = lin(m - vec2(0.0, px.y));
  float crease = (abs(dl + dr - 2.0 * d0) + abs(du + dd - 2.0 * d0)) / (d0 + 1.5);
  float sil = max(max(abs(dl - d0), abs(dr - d0)), max(abs(du - d0), abs(dd - d0))) / (d0 + 3.0);
  float edge = clamp(smoothstep(0.012, 0.06, crease) + smoothstep(0.03, 0.14, sil), 0.0, 1.0);
  // LED-strip look: dashed along the edge on part of the lines
  float dash = mix(1.0, step(0.35, fract((m.x + m.y) * 70.0 - time * 0.4)), step(0.5, fract(d0 * 0.37)));
  edge *= dash;

  // nested-cube tunnel lattice (Chebyshev rings + diagonal spokes), turning slowly
  vec2 p = (uv - 0.5) * vec2(res.x / res.y, 1.0) * 2.0;
  float ang = time * 0.06; float cs = cos(ang), sn = sin(ang);
  p = mat2(cs, -sn, sn, cs) * p;
  vec2 q = abs(p);
  float r = max(q.x, q.y) + 1e-4;
  float t = log(r) / log(1.5) - time * 0.12;
  float ringD = min(fract(t), 1.0 - fract(t)) * r * 0.405;
  float ring = 1.0 - smoothstep(0.0, 0.0045, ringD);
  float spoke = (1.0 - smoothstep(0.0, 0.004, abs(q.x - q.y) * 0.7)) + (1.0 - smoothstep(0.0, 0.003, min(q.x, q.y)));
  spoke *= smoothstep(0.05, 0.25, r);
  float lat = clamp(ring + spoke * 0.55, 0.0, 1.0) * (0.35 + 0.65 * smoothstep(0.0, 0.6, r));

  float hue = t * 0.11 + uv.y * 0.45 + time * 0.05;
  vec3 neon = pal(hue) * (edge * 1.7 + lat * 1.5);
  // soft glow around the lines, and a hot seam down the middle
  float glow = (edge + lat) * 0.25;
  neon += pal(hue + 0.15) * glow * 0.6;
  float seam = exp(-abs(uv.x - 0.5) * 90.0);
  neon += vec3(1.0, 0.55, 0.25) * seam * 1.2;
  neon += orig.rgb * 0.035;   // a whisper of the real colours
  neon *= 0.94 + 0.06 * sin(time * 3.0 + uv.y * 40.0);

  gl_FragColor = vec4(mix(orig.rgb, neon, k), 1.0);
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
    this.rt = new THREE.WebGLRenderTarget(2, 2, { depthTexture: depth, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
      uniforms: { tColor: { value: this.rt.texture }, tDepth: { value: depth }, res: { value: new THREE.Vector2(2, 2) }, time: { value: 0 }, k: { value: 0 }, near: { value: 0.1 }, far: { value: 600 } },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Draw `scene` through the neon filter at strength k (0..1). Call instead of the normal render. */
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, k: number, time: number) {
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    if (size.x !== this.w || size.y !== this.h) { this.w = size.x; this.h = size.y; this.rt.setSize(size.x, size.y); this.mat.uniforms.res!.value.set(size.x, size.y); }
    gl.setRenderTarget(this.rt); gl.clear(); gl.render(scene, camera); gl.setRenderTarget(null);
    const u = this.mat.uniforms; u.time!.value = time; u.k!.value = k; u.near!.value = camera.near; u.far!.value = camera.far;
    gl.render(this.scene, this.cam);
  }

  dispose() { this.rt.dispose(); this.rt.depthTexture?.dispose(); this.mat.dispose(); this.quad.geometry.dispose(); }
}
