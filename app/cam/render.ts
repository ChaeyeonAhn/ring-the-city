import type { Creature } from "./creatures";

// The creatures, rendered in WebGL2 on top of the camera image. Each one is a screen-aligned quad
// whose fragment shader renders the thing itself:
//
//   fish    a ray-marched signed distance field: ellipsoid body + peduncle, forked caudal fin,
//           dorsal/anal/pelvic/pectoral fins as thin plates. The back half sways sideways as it
//           swims. Silver flanks are mirror-like (guanine), so they reflect the street behind.
//   ball    an analytic sphere in solid silicone: wrapped diffuse, a broad satin highlight plus a
//           sharp clear one, Fresnel reflection of the scene, a moulding seam that rolls with it,
//           a squash on impact and a soft contact shadow on the world.
//   bubble  a soap film: thin-film interference per wavelength (R, G, B) over a swirling,
//           draining film thickness (thin and dark at the top, thick at the bottom), reflecting
//           the scene and two window highlights, the far wall seen through it inverted.
//
// The environment is the camera image itself (the small analysis canvas, already cropped to the
// screen), so the reflections pick up the real street.

const VERT = /* glsl */ `#version 300 es
in vec2 aCorner;
uniform vec2 uRes;     // CSS px
uniform vec2 uCenter;  // CSS px, y down
uniform vec2 uHalf;    // quad half size in the creature's frame, CSS px
uniform float uAngle;  // frame rotation, counter-clockwise on screen
uniform float uR;
out vec2 vLocal;       // creature frame in units of r, y up
void main() {
  vec2 l = aCorner * uHalf;
  float c = cos(uAngle), s = sin(uAngle);
  vec2 r = vec2(c * l.x - s * l.y, s * l.x + c * l.y);
  vec2 p = uCenter + vec2(r.x, -r.y);
  vLocal = l / uR;
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
out vec4 outColor;

uniform int uType;        // 0 fish, 1 ball, 2 bubble
uniform float uR;         // radius, CSS px
uniform float uPx;        // one device pixel in r units
uniform float uDpr;
uniform vec2 uResPx;      // drawing buffer size
uniform float uTime;
uniform float uPhase;
uniform float uAlpha;
uniform float uDir;       // fish: +1 faces right, -1 left
uniform float uAngle;
uniform float uTint;
uniform float uSpin;
uniform float uSquash;
uniform float uSquashAng; // creature frame, y up
uniform float uSeed;
uniform sampler2D uEnv;

const vec3 LIGHT = vec3(-0.38, 0.78, 0.5);   // screen frame: upper left, in front
const float PI = 3.14159265;

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }

// the camera image around this pixel, offset by a screen-frame vector (CSS px, y up)
vec3 scene(vec2 off) {
  vec2 uv = gl_FragCoord.xy / uResPx;
  uv.y = 1.0 - uv.y;
  uv += vec2(off.x, -off.y) * uDpr / uResPx;
  return toLin(texture(uEnv, clamp(uv, 0.0, 1.0)).rgb);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r), k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / k1;
}
// a fin outline: a tapered capsule from a (root) to b (tip), radius ra at the root, rb at the tip,
// bulging by bulge in the middle
float finShape(vec2 q, vec2 a, vec2 b, float ra, float rb, float bulge) {
  vec2 pa = q - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - (mix(ra, rb, h) + bulge * sin(PI * h));
}
// extrude a 2D outline into a thin plate of half thickness t around z = z0
float plate(float d2, float z, float t) {
  vec2 w = vec2(d2, abs(z) - t);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
}

// ---------------------------------------------------------------- fish

float gMat;
float fishMap(vec3 p) {
  // swimming: the rear sways sideways (toward and away from us), more toward the tail
  float tw = smoothstep(0.6, -1.7, p.x);
  float sway = 0.2 * tw * tw * sin(p.x * 2.2 - uPhase * 9.0);
  p.z -= sway;

  float body = sdEllipsoid(p - vec3(0.12, -0.02, 0.0), vec3(1.24, 0.43, 0.23));
  body = smin(body, sdEllipsoid(p - vec3(0.35, 0.06, 0.0), vec3(0.8, 0.36, 0.2)), 0.2); // a fuller back
  float ped = sdEllipsoid(p - vec3(-0.92, 0.0, 0.0), vec3(0.5, 0.1, 0.06));
  body = smin(body, ped, 0.24);

  float tail = min(
    finShape(p.xy, vec2(-1.25, 0.02), vec2(-1.82, 0.44), 0.05, 0.012, 0.07),
    finShape(p.xy, vec2(-1.25, -0.02), vec2(-1.82, -0.44), 0.05, 0.012, 0.07));
  float fins = plate(tail, p.z, 0.012);
  fins = min(fins, plate(finShape(p.xy, vec2(0.28, 0.33), vec2(-0.12, 0.66), 0.13, 0.012, 0.02), p.z, 0.01)); // dorsal
  fins = min(fins, plate(finShape(p.xy, vec2(-0.48, -0.24), vec2(-0.78, -0.4), 0.08, 0.012, 0.0), p.z, 0.01)); // anal
  fins = min(fins, plate(finShape(p.xy, vec2(0.08, -0.34), vec2(-0.16, -0.5), 0.05, 0.01, 0.0), p.z, 0.01)); // pelvic
  float flap = sin(uPhase * 6.0) * 0.05;
  fins = min(fins, plate(finShape(p.xy, vec2(0.7, -0.1), vec2(0.38, -0.25 + flap), 0.06, 0.012, 0.03), p.z - 0.21, 0.01)); // pectoral

  gMat = fins < body ? 1.0 : 0.0;
  return min(body, fins);
}

vec3 fishNormal(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.004;
  return normalize(e.xyy * fishMap(p + e.xyy) + e.yyx * fishMap(p + e.yyx) + e.yxy * fishMap(p + e.yxy) + e.xxx * fishMap(p + e.xxx));
}

vec4 fish(vec2 q0) {
  vec2 q = vec2(q0.x * uDir, q0.y);
  if (q.x < -1.95 || q.x > 1.45 || abs(q.y) > 0.78) return vec4(0.0);
  float t = 0.0, minD = 1e3;
  vec3 pMin = vec3(q, 0.7);
  bool hit = false;
  for (int i = 0; i < 44; i++) {
    vec3 p = vec3(q, 0.7 - t);
    float d = fishMap(p);
    if (d < minD) { minD = d; pMin = p; }
    if (d < 0.002) { hit = true; break; }
    t += max(d * 0.85, 0.004);
    if (t > 1.4) break;
  }
  float cov = hit ? 1.0 : 1.0 - smoothstep(0.0, uPx * 1.2, minD);
  if (cov <= 0.0) return vec4(0.0);
  vec3 p = pMin;
  fishMap(p);
  float mat = gMat;
  vec3 n = fishNormal(p);
  vec3 ns = vec3(rot2(vec2(n.x * uDir, n.y), uAngle), n.z);
  vec3 L = normalize(LIGHT), V = vec3(0.0, 0.0, 1.0), H = normalize(L + V);
  vec3 R = reflect(-V, ns);
  float ndl = max(dot(ns, L), 0.0);
  vec3 sky = vec3(1.0) * smoothstep(-0.3, 0.9, R.y);
  vec3 env = mix(scene(R.xy * uR * 1.6) * 1.15, sky, 0.35);

  if (mat > 0.5) {
    // fins: thin, translucent, with rays
    float rays = 0.5 + 0.5 * sin((p.y * 1.0 - p.x * 0.55) * 120.0);
    vec3 c = vec3(0.32) * (0.45 + 0.55 * ndl) + env * 0.12 + pow(max(dot(ns, H), 0.0), 30.0) * 0.25;
    c *= 0.8 + 0.25 * rays;
    float a = (0.42 + 0.14 * rays) * cov * uAlpha;
    return vec4(toSrgb(c) * a, a);
  }

  // counter-shading: dark back, silver flank, white belly
  float back = smoothstep(-0.02, 0.26, p.y + 0.06 * p.x);
  float belly = smoothstep(-0.05, -0.3, p.y);
  float alb = mix(0.4, 0.012, back);
  alb = mix(alb, 0.7, belly * 0.6);
  // a row of dark spots along the upper flank (sardine)
  float sx = p.x * 4.4;
  float spot = smoothstep(0.05, 0.03, length(vec2((fract(sx) - 0.5) / 4.4, p.y - 0.13)))
    * step(-0.45, p.x) * step(p.x, 0.72);
  alb *= 1.0 - 0.75 * spot;
  // scales: offset rows of scallops, only on the trunk
  vec2 su = p.xy * vec2(15.0, 17.0);
  su.x += mod(floor(su.y), 2.0) * 0.5;
  vec2 sf = fract(su) - 0.5;
  float scallop = smoothstep(0.36, 0.52, length(sf * vec2(1.0, 1.2) + vec2(0.3, 0.0)));
  float trunk = smoothstep(0.92, 0.72, p.x) * smoothstep(-1.2, -0.9, p.x);
  float lateral = smoothstep(0.012, 0.0, abs(p.y - 0.01 - 0.05 * p.x)) * trunk;
  // gill cover and mouth
  float gill = smoothstep(0.016, 0.004, abs(length((p.xy - vec2(1.2, -0.03)) * vec2(1.0, 0.78)) - 0.45))
    * step(p.x, 1.08) * smoothstep(0.32, 0.2, abs(p.y));
  float mouth = smoothstep(0.012, 0.0, abs(p.y + 0.07 - 0.25 * (p.x - 1.3))) * step(1.16, p.x);

  float silver = (1.0 - back * 0.75) * (1.0 - 0.3 * scallop * trunk);
  float fres = mix(0.35, 0.95, pow(1.0 - max(ns.z, 0.0), 2.0));
  float refl = silver * fres;
  vec3 c = vec3(alb) * (0.28 + 0.15 * ns.y + 0.72 * ndl) * (1.0 - refl * 0.55);
  c += env * refl * 0.75;
  c += pow(max(dot(ns, H), 0.0), 70.0) * 0.9 * silver + pow(max(dot(ns, H), 0.0), 12.0) * 0.08;
  c *= 1.0 - 0.45 * (gill + mouth + lateral * 0.5);

  // eye: silver iris, black pupil, a wet catch-light
  float e = length(p.xy - vec2(0.98, 0.07));
  if (e < 0.1) {
    float iris = smoothstep(0.1, 0.09, e);
    vec3 eye = mix(vec3(0.35), vec3(0.004), smoothstep(0.058, 0.05, e));
    eye += smoothstep(0.022, 0.012, length(p.xy - vec2(0.96, 0.1))) * 1.4;
    c = mix(c * 0.4, eye, iris);
  }
  float a = cov * uAlpha;
  return vec4(toSrgb(c) * a, a);
}

// ---------------------------------------------------------------- silicone ball

vec4 ball(vec2 q) {
  vec2 u = rot2(q, -uSquashAng);
  u.x /= 1.0 - 0.22 * uSquash;
  u.y /= 1.0 + 0.12 * uSquash;
  float rr = length(u);
  float cov = clamp(0.5 - (rr - 1.0) / uPx, 0.0, 1.0);

  // soft contact shadow on the world, down and to the right of the light
  float sd = length((q - vec2(0.32, -0.55)) / vec2(1.0, 0.82));
  float sh = (1.0 - smoothstep(0.45, 1.4, sd)) * 0.42;

  vec3 c = vec3(0.0);
  if (cov > 0.0) {
    vec2 uc = u / max(rr, 1.0);
    vec3 n = normalize(vec3(rot2(uc, uSquashAng), sqrt(max(0.0, 1.0 - dot(uc, uc)))));
    vec3 L = normalize(LIGHT), V = vec3(0.0, 0.0, 1.0), H = normalize(L + V);
    vec3 R = reflect(-V, n);
    // the moulding seam, a great circle that rolls with the ball
    vec3 m = vec3(rot2(n.xy, -uSpin), n.z);
    float seam = smoothstep(0.045, 0.015, abs(dot(m, normalize(vec3(0.0, 0.5, 0.86)))));
    float alb = mix(0.012, 0.8, uTint * uTint);
    float wrap = max(0.0, (dot(n, L) + 0.3) / 1.3);
    float ao = 0.5 + 0.5 * smoothstep(-1.0, 0.5, n.y);
    vec3 bounce = scene(n.xy * uR * 1.4) * 0.3;               // light bounced off the street
    vec3 diff = vec3(alb) * (wrap * 0.95 + 0.12 + bounce) * ao;
    diff += vec3(alb) * 0.18 * pow(1.0 - max(n.z, 0.0), 2.0) * uTint; // light scattering through the rim
    float nh = max(dot(n, H), 0.0);
    float spec = pow(nh, 28.0) * 0.32 + pow(nh, 380.0) * 1.6;  // satin sheen + a clear glint
    float fres = 0.04 + 0.96 * pow(1.0 - max(n.z, 0.0), 5.0);
    vec3 env = mix(scene(R.xy * uR * 2.0), vec3(1.0) * smoothstep(-0.2, 1.0, R.y), 0.4);
    c = diff * (1.0 - 0.4 * seam) + spec * (1.0 - 0.6 * seam) + env * fres * 0.7;
  }
  float a = (cov + sh * (1.0 - cov)) * uAlpha;
  return vec4(toSrgb(c) * cov * uAlpha, a);
}

// ---------------------------------------------------------------- soap bubble

float filmThickness(vec2 q, float t) {
  // gravity drains the film: thin (and dark) at the top, thick at the bottom; the bands it makes
  // are bent by a slow, low-frequency swirl
  vec2 sp = rot2(q, t * 0.12 + uSeed) * 0.9 + vec2(sin(t * 0.21 + uSeed), cos(t * 0.17 + uSeed * 1.7)) * 0.5;
  vec2 warp = vec2(vnoise(sp * 1.6), vnoise(sp * 1.6 + 7.3)) - 0.5;
  float y = q.y + warp.y * 0.55 + 0.08 * sin(q.x * 3.0 + t * 0.4 + uSeed);
  return clamp(470.0 - 300.0 * y + 90.0 * warp.x, 40.0, 1000.0);
}

vec3 film(float thick, float cosi) {
  float sint = sqrt(max(0.0, 1.0 - cosi * cosi)) / 1.33;
  float cost = sqrt(max(0.0, 1.0 - sint * sint));
  float F = 0.02 + 0.98 * pow(1.0 - cosi, 5.0);
  vec3 lambda = vec3(640.0, 540.0, 460.0);
  vec3 cd = cos(4.0 * PI * 1.33 * thick * cost / lambda);
  return 2.0 * F * (1.0 - cd) / (1.0 + F * F - 2.0 * F * cd);
}

vec4 bubble(vec2 q) {
  float w = sin(uTime * 2.6 + uSeed * 6.0) * 0.035;
  q = vec2(q.x * (1.0 + w), q.y * (1.0 - w));
  float rr = length(q);
  float cov = clamp(0.5 - (rr - 1.0) / uPx, 0.0, 1.0);
  if (cov <= 0.0) return vec4(0.0);
  vec2 qc = q / max(rr, 1.0);
  vec3 n = vec3(qc, sqrt(max(0.0, 1.0 - dot(qc, qc))));
  float cosi = max(n.z, 0.02);
  float t = uTime;

  // front wall: the film reflects the street (mirrored, squeezed by the curvature) and the sky
  vec3 Rf = film(filmThickness(qc, t), cosi);
  vec3 envF = scene(-n.xy * uR * 1.2) * 1.1 + vec3(0.75) * smoothstep(-0.2, 0.9, n.y);
  // back wall, seen through the bubble: inverted, and a bit dimmer
  vec3 Rb = film(filmThickness(-qc + 0.17, t), cosi);
  vec3 envB = scene(n.xy * uR * 0.6) * 0.8 + vec3(0.45) * smoothstep(-0.9, 0.2, -n.y);

  vec3 c = Rf * envF * 1.15 + Rb * envB * 0.5;
  c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.75); // soap colours are pastel, not neon
  // window highlights: one up-left on the front wall, its smaller twin low-right on the back wall
  vec2 h1 = n.xy - vec2(-0.43, 0.45);
  float win = smoothstep(0.2, 0.1, abs(h1.x + 0.25 * h1.y)) * smoothstep(0.15, 0.07, abs(h1.y));
  win *= 1.0 - 0.6 * smoothstep(0.02, 0.0, abs(h1.x + 0.25 * h1.y)); // a mullion across it
  vec2 h2 = n.xy - vec2(0.36, -0.4);
  float win2 = smoothstep(0.09, 0.03, length(h2 * vec2(1.0, 1.4)));
  c += vec3(win) * (0.9 + 4.0 * Rf) + vec3(win2) * 0.35;

  float veil = (0.015 + 0.3 * (0.02 + 0.98 * pow(1.0 - cosi, 5.0))) * cov * uAlpha;
  return vec4(toSrgb(c) * cov * uAlpha, veil);
}

void main() {
  vec4 c;
  if (uType == 0) c = fish(vLocal);
  else if (uType == 1) c = ball(vLocal);
  else c = bubble(vLocal);
  if (c.a <= 0.0 && dot(c.rgb, c.rgb) <= 0.0) discard;
  outColor = c;
}
`;

const NAMES = [
  "uRes", "uCenter", "uHalf", "uAngle", "uR", "uType", "uPx", "uDpr", "uResPx", "uTime", "uPhase", "uAlpha",
  "uDir", "uTint", "uSpin", "uSquash", "uSquashAng", "uSeed", "uEnv",
] as const;

export class CreatureRenderer {
  private gl: WebGL2RenderingContext;
  private u: Record<(typeof NAMES)[number], WebGLUniformLocation | null>;
  private env: WebGLTexture;

  private constructor(gl: WebGL2RenderingContext, prog: WebGLProgram) {
    this.gl = gl;
    gl.useProgram(prog);
    this.u = Object.fromEntries(NAMES.map((n) => [n, gl.getUniformLocation(prog, n)])) as typeof this.u;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aCorner");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.env = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.env);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.uniform1i(this.u.uEnv, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied
  }

  /** null when WebGL2 or the shader is unavailable (the caller falls back to 2D drawing) */
  static create(canvas: HTMLCanvasElement): CreatureRenderer | null {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return null;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn("[ring-the-city] shader:", gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return null;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[ring-the-city] link:", gl.getProgramInfoLog(prog));
      return null;
    }
    return new CreatureRenderer(gl, prog);
  }

  /** the camera image the creatures reflect; same crop as the screen */
  setEnv(src: TexImageSource) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.env);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  draw(creatures: Creature[], W: number, H: number, time: number) {
    const gl = this.gl, u = this.u;
    const cw = gl.canvas.width, ch = gl.canvas.height;
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uRes, W, H);
    gl.uniform2f(u.uResPx, cw, ch);
    gl.uniform1f(u.uDpr, cw / Math.max(1, W));
    gl.uniform1f(u.uTime, time);
    for (const c of creatures) {
      if (c.alpha <= 0.01) continue;
      const type = c.mode === "swim" ? 0 : c.mode === "rain" ? 1 : 2;
      let hx = c.r * 1.25, hy = c.r * 1.25, angle = 0, dir = 1;
      if (type === 0) {
        dir = c.vx >= 0 ? 1 : -1;
        hx = c.r * 2.0;
        hy = c.r * 0.85;
        angle = Math.atan2(-c.vy, Math.abs(c.vx) + 1e-3) * dir;
      } else if (type === 1) {
        hx = hy = c.r * 2.0; // room for the shadow and the squash
      } else {
        hx = hy = c.r * 1.1;
      }
      gl.uniform1i(u.uType, type);
      gl.uniform2f(u.uCenter, c.x, c.y);
      gl.uniform2f(u.uHalf, hx, hy);
      gl.uniform1f(u.uAngle, angle);
      gl.uniform1f(u.uR, c.r);
      gl.uniform1f(u.uPx, 1 / (c.r * (cw / Math.max(1, W))));
      gl.uniform1f(u.uPhase, c.phase);
      gl.uniform1f(u.uAlpha, c.alpha);
      gl.uniform1f(u.uDir, dir);
      gl.uniform1f(u.uTint, c.tint);
      gl.uniform1f(u.uSpin, c.spin);
      gl.uniform1f(u.uSquash, c.squash);
      gl.uniform1f(u.uSquashAng, -c.squashAng);
      gl.uniform1f(u.uSeed, (c.id * 0.6180339) % 1 * 10);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}
