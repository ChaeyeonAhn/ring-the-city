import { SNOW, SPECIES, snowOpacity, type Creature } from "./creatures";

// The creatures, rendered in WebGL2 on top of the camera image. Each one is a screen-aligned quad
// whose fragment shader renders the thing itself:
//
//   fish    a ray-marched signed distance field, one of four species (sardine, angelfish,
//           goldfish, puffer): ellipsoid bodies, fins as thin plates, each with its own markings.
//           The back half sways sideways as it swims. Shiny skin is mirror-like (guanine), so it
//           reflects the street behind.
//   ball    flat: a solid disc in its colour, squashing on impact.
//   bubble  a soap film: thin-film interference per wavelength (R, G, B) over a swirling,
//           draining film thickness (thin and dark at the top, thick at the bottom), reflecting
//           the scene and two window highlights, the far wall seen through it inverted.
//   snow    a soft white dot, like a brush: solid out to SNOW.hardness of the radius, then
//           (1 − t²)² falls smoothly to nothing at the rim, no hard edge anywhere.
//
// Each one wears its own colour (palette.ts: complements of the camera's dominant colours).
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

uniform int uType;        // 0 fish, 1 ball, 2 bubble, 3 snow
uniform int uKind;        // fish species (creatures.ts SPECIES)
uniform float uR;         // radius, CSS px
uniform float uPx;        // one device pixel in r units
uniform float uDpr;
uniform vec2 uResPx;      // drawing buffer size
uniform float uTime;
uniform float uPhase;
uniform float uAlpha;
uniform float uDir;       // fish: +1 faces right, -1 left
uniform float uAngle;
uniform vec3 uColor;      // body colour, sRGB (palette.ts)
uniform float uSquash;
uniform float uSquashAng; // creature frame, y up
uniform float uSeed;
uniform sampler2D uEnv;

const vec3 LIGHT = vec3(-0.38, 0.78, 0.5);   // screen frame: upper left, in front
const float PI = 3.14159265;
const float SNOW_HARD = ${SNOW.hardness.toFixed(3)};

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
// the body colour's hue at unit brightness (white stays white): tints reflections without darkening them
vec3 hueTint(vec3 lin) { return normalize(lin + 1e-4) * 1.7320508; }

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
//
// four species (uKind): 0 sardine, 1 angelfish, 2 goldfish, 3 puffer. Frame: x toward the head,
// y up, z toward the viewer, units of r.

float gMat;

// how each species swims: tail sway amplitude, where along the body it starts, tail and fin rates
float swayAmp() { return uKind == 0 ? 0.2 : uKind == 1 ? 0.08 : uKind == 2 ? 0.3 : 0.06; }
float swayFrom() { return uKind == 0 ? 0.6 : uKind == 1 ? 0.3 : uKind == 2 ? 0.2 : -0.3; }
float wagRate() { return uKind == 0 ? 9.0 : uKind == 1 ? 5.0 : uKind == 2 ? 6.0 : 4.0; }
float flapRate() { return uKind == 3 ? 16.0 : uKind == 1 ? 4.0 : 6.0; }

float sardineMap(vec3 p, float flap) {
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
  fins = min(fins, plate(finShape(p.xy, vec2(0.7, -0.1), vec2(0.38, -0.25 + flap), 0.06, 0.012, 0.03), p.z - 0.21, 0.01)); // pectoral
  gMat = fins < body ? 1.0 : 0.0;
  return min(body, fins);
}

// a tall, flat disc with swept-back sails above and below, long pelvic threads, a fan tail
float angelMap(vec3 p, float flap) {
  float body = sdEllipsoid(p, vec3(0.74, 0.72, 0.13));
  body = smin(body, sdEllipsoid(p - vec3(0.48, 0.06, 0.0), vec3(0.32, 0.24, 0.1)), 0.15); // snout
  body = smin(body, sdEllipsoid(p - vec3(-0.72, 0.0, 0.0), vec3(0.22, 0.12, 0.05)), 0.12);
  float sails = min(
    finShape(p.xy, vec2(0.12, 0.55), vec2(-0.85, 1.42), 0.3, 0.015, 0.08),
    finShape(p.xy, vec2(0.02, -0.55), vec2(-0.8, -1.34), 0.28, 0.015, 0.08));
  float tail = (length((p.xy - vec2(-0.98, 0.0)) / vec2(0.26, 0.36)) - 1.0) * 0.26;
  float fins = plate(min(sails, tail), p.z, 0.01);
  fins = min(fins, plate(finShape(p.xy, vec2(0.3, -0.45), vec2(-0.05, -1.3), 0.03, 0.008, 0.0), p.z - 0.04, 0.008)); // pelvic threads
  fins = min(fins, plate(finShape(p.xy, vec2(0.35, -0.05), vec2(0.12, -0.18 + flap), 0.05, 0.01, 0.02), p.z - 0.12, 0.01)); // pectoral
  gMat = fins < body ? 1.0 : 0.0;
  return min(body, fins);
}

// chubby body, a big rounded dorsal, and a double veil tail that billows
float goldMap(vec3 p, float flap) {
  float body = sdEllipsoid(p - vec3(0.15, 0.0, 0.0), vec3(0.82, 0.52, 0.36));
  body = smin(body, sdEllipsoid(p - vec3(0.05, -0.12, 0.0), vec3(0.62, 0.44, 0.34)), 0.2); // round belly
  body = smin(body, sdEllipsoid(p - vec3(-0.62, 0.02, 0.0), vec3(0.32, 0.17, 0.1)), 0.2);
  float tail = min(
    finShape(p.xy, vec2(-0.8, 0.04), vec2(-1.55, 0.5), 0.1, 0.22, 0.12),
    finShape(p.xy, vec2(-0.8, -0.04), vec2(-1.55, -0.5), 0.1, 0.22, 0.12));
  float fins = plate(tail, p.z, 0.012);
  fins = min(fins, plate(finShape(p.xy, vec2(0.3, 0.46), vec2(-0.3, 0.7), 0.14, 0.06, 0.04), p.z, 0.01)); // dorsal
  fins = min(fins, plate(finShape(p.xy, vec2(-0.4, -0.36), vec2(-0.75, -0.6), 0.07, 0.05, 0.0), p.z, 0.01)); // anal
  fins = min(fins, plate(finShape(p.xy, vec2(0.2, -0.44), vec2(-0.02, -0.7), 0.05, 0.03, 0.0), p.z, 0.01)); // pelvic
  fins = min(fins, plate(finShape(p.xy, vec2(0.55, -0.12), vec2(0.3, -0.3 + flap), 0.06, 0.03, 0.02), p.z - 0.33, 0.01)); // pectoral
  gMat = fins < body ? 1.0 : 0.0;
  return min(body, fins);
}

// nearly a ball: tiny fins at the back and a pair of fast-fluttering pectorals
float pufferMap(vec3 p, float flap) {
  float body = sdEllipsoid(p - vec3(0.05, 0.0, 0.0), vec3(0.72, 0.6, 0.55));
  body = smin(body, sdEllipsoid(p - vec3(-0.62, 0.0, 0.0), vec3(0.25, 0.14, 0.1)), 0.15);
  float tail = (length((p.xy - vec2(-0.92, 0.0)) / vec2(0.18, 0.24)) - 1.0) * 0.18;
  float fins = plate(tail, p.z, 0.012);
  fins = min(fins, plate(finShape(p.xy, vec2(-0.4, 0.42), vec2(-0.6, 0.62), 0.07, 0.04, 0.0), p.z, 0.01)); // dorsal
  fins = min(fins, plate(finShape(p.xy, vec2(-0.4, -0.42), vec2(-0.6, -0.6), 0.07, 0.04, 0.0), p.z, 0.01)); // anal
  fins = min(fins, plate(finShape(p.xy, vec2(0.3, 0.0), vec2(0.1, -0.1 + flap * 2.0), 0.06, 0.05, 0.02), p.z - 0.56, 0.01)); // pectoral
  gMat = fins < body ? 1.0 : 0.0;
  return min(body, fins);
}

float fishMap(vec3 p) {
  // swimming: the rear sways sideways (toward and away from us), more toward the tail
  float tw = smoothstep(swayFrom(), swayFrom() - 2.3, p.x);
  p.z -= swayAmp() * tw * tw * sin(p.x * 2.2 - uPhase * wagRate());
  float flap = sin(uPhase * flapRate()) * 0.05;
  if (uKind == 1) return angelMap(p, flap);
  if (uKind == 2) return goldMap(p, flap);
  if (uKind == 3) return pufferMap(p, flap);
  return sardineMap(p, flap);
}

vec3 fishNormal(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.004;
  return normalize(e.xyy * fishMap(p + e.xyy) + e.yyx * fishMap(p + e.yyx) + e.yxy * fishMap(p + e.yxy) + e.xxx * fishMap(p + e.xxx));
}

// angelfish: three dark vertical bars (through the eye, mid-body, tail root), on fins too
float angelBars(vec2 p) {
  float bx = p.x + 0.08 * p.y * p.y;
  return clamp(smoothstep(0.07, 0.04, abs(bx - 0.55)) + smoothstep(0.08, 0.05, abs(bx - 0.02))
    + smoothstep(0.07, 0.04, abs(bx + 0.55)), 0.0, 1.0);
}

// offset rows of scallops at a given density
float scales(vec2 p, vec2 dens) {
  vec2 su = p * dens;
  su.x += mod(floor(su.y), 2.0) * 0.5;
  vec2 sf = fract(su) - 0.5;
  return smoothstep(0.36, 0.52, length(sf * vec2(1.0, 1.2) + vec2(0.3, 0.0)));
}

// a thin dark arc: the edge of the gill cover
float gillArc(vec2 p, vec2 c, float r, float xMax, float yMax) {
  return smoothstep(0.016, 0.004, abs(length((p - c) * vec2(1.0, 0.78)) - r)) * step(p.x, xMax)
    * smoothstep(yMax, yMax - 0.12, abs(p.y));
}

vec4 fish(vec2 q0) {
  vec2 q = vec2(q0.x * uDir, q0.y);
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
  float nh = max(dot(ns, H), 0.0);
  vec3 sky = vec3(1.0) * smoothstep(-0.3, 0.9, R.y);
  vec3 env = mix(scene(R.xy * uR * 1.6) * 1.15, sky, 0.35);

  vec3 col = toLin(uColor), tint = hueTint(col);
  if (mat > 0.5) {
    // fins: thin, translucent, with rays
    float rays = 0.5 + 0.5 * sin((p.y * 1.0 - p.x * 0.55) * 120.0);
    vec3 c = mix(vec3(0.32), col * 0.8, 0.75) * (0.45 + 0.55 * ndl) + env * 0.12 + pow(nh, 30.0) * 0.25;
    c *= 0.8 + 0.25 * rays;
    float a = 0.42 + 0.14 * rays;
    if (uKind == 1) c *= 1.0 - 0.8 * angelBars(p.xy);
    if (uKind == 2) a = 0.5 + 0.12 * rays; // goldfish veils are a little denser
    if (uKind == 3) a = 0.3 + 0.1 * rays; // puffer fins are nearly clear
    a *= cov * uAlpha;
    return vec4(toSrgb(c) * a, a);
  }

  vec3 alb;
  float silver, marks;
  vec3 eye; // xy centre, z radius
  if (uKind == 1) {
    // angelfish: pale, satin body in its colour, crossed by three dark bars
    float back = smoothstep(-0.1, 0.5, p.y);
    alb = mix(mix(vec3(0.8), col, 0.45), col * 0.5, back * 0.4);
    float bars = angelBars(p.xy);
    alb = mix(alb, col * 0.06 + 0.004, bars * 0.9);
    silver = 0.5 * (1.0 - bars);
    marks = gillArc(p.xy, vec2(0.78, 0.0), 0.32, 0.62, 0.42);
    eye = vec3(0.6, 0.12, 0.085);
  } else if (uKind == 2) {
    // goldfish: saturated, metallic, big scales, a paler belly
    float belly = smoothstep(0.0, -0.4, p.y);
    alb = mix(col, mix(vec3(0.9), col, 0.5), belly * 0.7);
    float trunk = smoothstep(0.75, 0.5, p.x) * smoothstep(-0.8, -0.5, p.x);
    silver = 0.45 * (1.0 - 0.4 * scales(p.xy, vec2(8.0, 9.0)) * trunk);
    marks = gillArc(p.xy, vec2(1.05, -0.02), 0.42, 0.82, 0.4)
      + smoothstep(0.012, 0.0, abs(p.y + 0.06)) * step(0.93, p.x);
    eye = vec3(0.72, 0.14, 0.11);
  } else if (uKind == 3) {
    // puffer: its colour on the back with dark spots, a white belly, matte skin
    float back = smoothstep(-0.25, 0.2, p.y);
    alb = mix(vec3(0.85), col * 0.8, back);
    vec2 sp = p.xy * 5.0, cell = floor(sp);
    vec2 jit = vec2(hash12(cell + 3.1), hash12(cell + 7.7)) - 0.5;
    float spot = smoothstep(0.26, 0.18, length(fract(sp) - 0.5 + jit * 0.4)) * step(0.35, hash12(cell)) * back;
    alb = mix(alb, col * 0.08, spot * 0.85);
    silver = 0.12;
    marks = smoothstep(0.03, 0.015, length((p.xy - vec2(0.76, -0.06)) * vec2(1.6, 1.0))); // little round mouth
    eye = vec3(0.42, 0.22, 0.13);
  } else {
    // sardine: counter-shading in its colour (deep back, coloured flank, pale belly), a row of spots
    float back = smoothstep(-0.02, 0.26, p.y + 0.06 * p.x);
    float belly = smoothstep(-0.05, -0.3, p.y);
    alb = mix(mix(vec3(0.4), col, 0.8), col * 0.08 + 0.004, back);
    alb = mix(alb, mix(vec3(0.7), col, 0.3), belly * 0.6);
    float sx = p.x * 4.4;
    float spot = smoothstep(0.05, 0.03, length(vec2((fract(sx) - 0.5) / 4.4, p.y - 0.13)))
      * step(-0.45, p.x) * step(p.x, 0.72);
    alb *= 1.0 - 0.75 * spot;
    float trunk = smoothstep(0.92, 0.72, p.x) * smoothstep(-1.2, -0.9, p.x);
    float lateral = smoothstep(0.012, 0.0, abs(p.y - 0.01 - 0.05 * p.x)) * trunk;
    silver = (1.0 - back * 0.75) * (1.0 - 0.3 * scales(p.xy, vec2(15.0, 17.0)) * trunk);
    marks = gillArc(p.xy, vec2(1.2, -0.03), 0.45, 1.08, 0.32)
      + smoothstep(0.012, 0.0, abs(p.y + 0.07 - 0.25 * (p.x - 1.3))) * step(1.16, p.x) + lateral * 0.5;
    eye = vec3(0.98, 0.07, 0.1);
  }

  float fres = mix(0.35, 0.95, pow(1.0 - max(ns.z, 0.0), 2.0));
  float refl = silver * fres;
  vec3 c = alb * (0.28 + 0.15 * ns.y + 0.72 * ndl) * (1.0 - refl * 0.55);
  c += env * mix(vec3(1.0), tint, 0.5) * refl * 0.75; // iridescent: the mirror-like skin takes the hue
  c += pow(nh, 70.0) * 0.9 * max(silver, 0.3) + pow(nh, 12.0) * 0.08; // every fish looks wet
  c *= 1.0 - 0.45 * clamp(marks, 0.0, 1.0);

  // eye: silver iris, black pupil, a wet catch-light
  float e = length(p.xy - eye.xy);
  if (e < eye.z) {
    float k = eye.z / 0.1;
    float iris = smoothstep(eye.z, eye.z - 0.01, e);
    vec3 ey = mix(vec3(0.35), vec3(0.004), smoothstep(0.058 * k, 0.05 * k, e));
    ey += smoothstep(0.022 * k, 0.012 * k, length(p.xy - eye.xy - vec2(-0.02, 0.03) * k)) * 1.4;
    c = mix(c * 0.4, ey, iris);
  }
  float a = cov * uAlpha;
  return vec4(toSrgb(c) * a, a);
}

// ---------------------------------------------------------------- flat ball

vec4 ball(vec2 q) {
  // squashed along the last impact normal, springing back
  vec2 u = rot2(q, -uSquashAng);
  u.x /= 1.0 - 0.22 * uSquash;
  u.y /= 1.0 + 0.12 * uSquash;
  float rr = length(u);
  float cov = clamp(0.5 - (rr - 1.0) / uPx, 0.0, 1.0);
  if (cov <= 0.0) return vec4(0.0);
  // one flat colour, nothing else
  float a = cov * uAlpha;
  return vec4(uColor * a, a);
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
  c *= mix(vec3(1.0), hueTint(toLin(uColor)), 0.55);       // tinted soap: the bubble's own hue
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

vec4 snow(vec2 p) {
  float t = clamp((length(p) - SNOW_HARD) / (1.0 - SNOW_HARD), 0.0, 1.0);
  float a = 1.0 - t * t;
  a = a * a * uAlpha;
  return vec4(vec3(a), a); // premultiplied white
}

void main() {
  vec4 c;
  if (uType == 0) c = fish(vLocal);
  else if (uType == 1) c = ball(vLocal);
  else if (uType == 3) c = snow(vLocal);
  else c = bubble(vLocal);
  if (c.a <= 0.0 && dot(c.rgb, c.rgb) <= 0.0) discard;
  outColor = c;
}
`;

const NAMES = [
  "uRes", "uCenter", "uHalf", "uAngle", "uR", "uType", "uKind", "uPx", "uDpr", "uResPx", "uTime", "uPhase", "uAlpha",
  "uDir", "uColor", "uSquash", "uSquashAng", "uSeed", "uEnv",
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
      const type = c.mode === "swim" ? 0 : c.mode === "rain" ? 1 : c.mode === "snow" ? 3 : 2;
      let hx = c.r * 1.25, hy = c.r * 1.25, angle = 0, dir = 1, alpha = c.alpha;
      if (type === 0) {
        dir = c.vx >= 0 ? 1 : -1;
        [hx, hy] = SPECIES[c.kind].quad.map((k) => k * c.r);
        angle = Math.atan2(-c.vy, Math.abs(c.vx) + 1e-3) * dir;
      } else if (type === 1) {
        hx = hy = c.r * 1.35; // room for the squash
      } else if (type === 3) {
        hx = hy = c.r;
        alpha *= snowOpacity(c);
      } else {
        hx = hy = c.r * 1.1;
      }
      gl.uniform1i(u.uType, type);
      gl.uniform1i(u.uKind, c.kind);
      gl.uniform2f(u.uCenter, c.x, c.y);
      gl.uniform2f(u.uHalf, hx, hy);
      gl.uniform1f(u.uAngle, angle);
      gl.uniform1f(u.uR, c.r);
      gl.uniform1f(u.uPx, 1 / (c.r * (cw / Math.max(1, W))));
      gl.uniform1f(u.uPhase, c.phase);
      gl.uniform1f(u.uAlpha, alpha);
      gl.uniform1f(u.uDir, dir);
      gl.uniform3f(u.uColor, c.color[0], c.color[1], c.color[2]);
      gl.uniform1f(u.uSquash, c.squash);
      gl.uniform1f(u.uSquashAng, -c.squashAng);
      gl.uniform1f(u.uSeed, (c.id * 0.6180339) % 1 * 10);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}
