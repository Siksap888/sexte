// Hero backdrop: a slow, cinematic dawn over a planet seen from orbit.
// One full-screen shader, no geometry: atmosphere scattering, drifting cloud
// systems, the terminator line, a low sun breaking over the limb, film grain.
import * as THREE from "three";

const canvas = document.getElementById("stage");
const ready = () => dispatchEvent(new Event("sexte:stage-ready"));

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
} catch {
  canvas.style.display = "none";
  ready();
  throw new Error("no webgl");
}
const DPR = Math.min(devicePixelRatio, 2);
renderer.setPixelRatio(DPR);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const uniforms = {
  uTime: { value: 0 },
  uRes: { value: new THREE.Vector2(1, 1) },
  uMouse: { value: new THREE.Vector2(0, 0) },
  uScroll: { value: 0 },
  uMobile: { value: 0 },
};

const frag = /* glsl */ `
precision highp float;
uniform float uTime; uniform vec2 uRes; uniform vec2 uMouse; uniform float uScroll; uniform float uMobile;
varying vec2 vUv;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v=0.0, a=0.5; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<6;i++){ v+=a*noise(p); p=m*p; a*=0.5; } return v; }

void main(){
  vec2 uv = vUv;
  float asp = uRes.x / uRes.y;
  vec2 p = (uv - 0.5) * vec2(asp, 1.0);
  p += uMouse * vec2(0.025, 0.015);

  // planet: a huge disc whose limb arcs across the lower part of the frame
  float R = mix(2.3, 1.55, uMobile);
  vec2 C = vec2(mix(-0.1, 0.0, uMobile), -R - mix(0.12, 0.2, uMobile) + uScroll * 0.18);
  vec2 d = p - C;
  float r = length(d);
  float limb = r - R;                       // <0 inside the planet

  // sun sits just above the limb, slightly left of centre
  vec2 sunP = C + normalize(vec2(0.26, 1.0)) * (R + 0.05);
  float sd = length(p - sunP);

  // ---- space and atmosphere
  vec3 space = mix(vec3(0.010,0.020,0.030), vec3(0.020,0.045,0.060), smoothstep(0.6, -0.4, p.y));
  vec2 sc = floor(uv*uRes/2.0); float stars = step(0.9985, hash(sc + 17.0)) * smoothstep(0.0, 0.5, limb) * (0.4+0.6*sin(uTime*1.5+hash(sc)*40.0));
  space += vec3(0.75,0.85,1.0) * stars * 0.8;

  float atmo = exp(-max(limb,0.0) * 9.0) * smoothstep(-0.02, 0.0, limb);
  float haze = exp(-max(limb,0.0) * 2.4);
  vec3 rayleigh = vec3(0.30,0.66,0.86);
  vec3 dawn = vec3(1.0,0.72,0.45);
  float sunSide = exp(-sd * 1.6);
  vec3 col = space;
  col += rayleigh * haze * 0.22;
  col += mix(rayleigh, dawn, sunSide*0.75) * atmo * (0.55 + sunSide * 1.6);

  // ---- surface
  if (limb < 0.0) {
    float z = sqrt(max(R*R - r*r, 0.0)) / R;           // sphere height, 0 at the limb
    vec2 s = d / R;
    vec2 q = s / (0.35 + z) * 1.6;                     // foreshortened coordinates near the limb
    q.x += uTime * 0.006;
    vec2 w = vec2(fbm(q*1.4 + uTime*0.01), fbm(q*1.4 + 7.3));
    float cloud = fbm(q*2.2 + w*1.6);
    cloud = smoothstep(0.42, 0.78, cloud);
    float band = fbm(q*0.6 - 3.0);
    vec3 ocean = mix(vec3(0.012,0.040,0.058), vec3(0.03,0.09,0.11), band);
    vec3 cl = mix(vec3(0.55,0.70,0.76), vec3(0.95,0.93,0.88), cloud);
    // light: strongest towards the sun, fading into night
    float lit = smoothstep(-0.25, 0.9, dot(normalize(vec2(s.x, z+0.2)), normalize(vec2(0.26, 1.0))));
    lit *= smoothstep(0.0, 0.25, z + 0.05);
    vec3 surf = mix(ocean, cl, cloud * 0.9) * (0.08 + lit * 0.9);
    // warm rim where the sunrise hits the clouds
    surf += dawn * pow(1.0 - z, 6.0) * sunSide * 0.9;
    // scattering on the limb
    surf += rayleigh * pow(1.0 - z, 3.0) * 0.35;
    col = mix(col, surf, smoothstep(0.0, -0.006, limb));
  }

  // ---- sun: core, bloom, anamorphic streak, soft rays
  float core = exp(-sd * 55.0);
  float bloom = exp(-sd * 7.0) * 0.55 + exp(-sd * 2.2) * 0.18;
  vec2 rel = p - sunP;
  float streak = exp(-abs(rel.y) * 90.0) * exp(-abs(rel.x) * 1.6) * 0.6;
  float ang = atan(rel.y, rel.x);
  float rays = pow(max(0.0, fbm(vec2(ang*6.0, uTime*0.05))), 3.0) * exp(-sd * 2.5) * 0.35 * step(0.0, rel.y + 0.02);
  col += vec3(1.0,0.95,0.85) * core * 2.2;
  col += mix(vec3(0.75,0.9,1.0), dawn, 0.35) * (bloom + rays);
  col += vec3(0.6,0.85,1.0) * streak;


  // ---- the comet: enters top-right and grazes down over the planet, just above the air
  {
    float period = 20.0;
    float cyc = mod(uTime + 18.6, period) / period;   // enters ~2 s after load
    float act = 0.8;
    float k = clamp(cyc / act, 0.0, 1.0);
    float on = step(cyc, act);
    float ke = k * (2.0 - k) * 0.35 + k * 0.65;               // slight deceleration as it nears the limb
    // quadratic bezier path in screen space, right side, clear of the headline
    vec2 P0 = mix(vec2(1.05, 0.50), vec2(0.40, 0.55), uMobile);
    vec2 P1 = mix(vec2(0.62, 0.26), vec2(0.18, 0.20), uMobile);
    vec2 P2 = mix(vec2(0.14, -0.03), vec2(-0.12, -0.10), uMobile);
    P2.y += uScroll * 0.18; P1.y += uScroll * 0.09;
    vec2 head = mix(mix(P0, P1, ke), mix(P1, P2, ke), ke);
    vec2 vel = normalize(2.0 * (1.0 - ke) * (P1 - P0) + 2.0 * ke * (P2 - P1));
    vec2 ax = -vel;                                           // tail axis (trails the motion)
    vec2 pr = vec2(-ax.y, ax.x);
    vec2 rel = p - head;
    float u = dot(rel, ax), v = dot(rel, pr);
    float d0 = length(rel);
    float fade = smoothstep(1.0, 0.82, k) * on;
    float heat = 0.75 + 0.5 * smoothstep(0.3, 0.95, k);       // brightens as it nears the planet

    // dust tail: wide, curved, with striae
    float L = 0.62;
    float uu = max(u, 0.0);
    float vb = v + uu * uu * 0.55;                            // curves away from the sun side
    float w = 0.005 + uu * 0.085;
    float along = smoothstep(-0.004, 0.02, u) * exp(-uu / L * 2.6);
    float gauss = exp(-vb * vb / (w * w));
    float striae = 0.55 + 0.45 * fbm(vec2(vb / w * 1.6, uu * 7.0 - uTime * 0.35));
    float synd = 0.7 + 0.3 * sin(uu * 55.0 - uTime * 2.0 + vb / w);
    float dust = along * gauss * striae * synd;
    float dustHalo = along * exp(-vb * vb / (w * w * 6.0)) * 0.25;

    // ion tail: straight, pointing away from the sun, thin blue filaments
    vec2 anti = normalize(head - sunP);
    vec2 ip = vec2(-anti.y, anti.x);
    float iu = dot(rel, anti), iv = dot(rel, ip);
    float iuu = max(iu, 0.0);
    float iw = 0.0016 + iuu * 0.022;
    float ion = smoothstep(-0.003, 0.03, iu) * exp(-iuu * 2.8) * exp(-iv * iv / (iw * iw));
    float fil = 0.45 + 0.55 * pow(abs(sin(iv / iw * 3.2 + iuu * 9.0 - uTime * 1.2)), 3.0);
    ion *= fil * (0.7 + 0.3 * noise(vec2(iuu * 18.0 - uTime * 3.0, iv / iw)));

    // debris: tiny sparks shed behind the head
    vec2 g = vec2(uu * 260.0 - uTime * 6.0, vb * 900.0);
    vec2 gi = floor(g), gf = fract(g) - 0.5;
    float hs = hash(gi + 3.1);
    float spark = step(0.86, hs) * exp(-dot(gf, gf) * 40.0) * along * exp(-vb * vb / (w * w * 1.6)) * (0.5 + 0.5 * sin(uTime * 9.0 + hs * 50.0));

    // head: pin-point nucleus, layered coma, soft bloom, faint diffraction spikes
    float nucleus = exp(-d0 * d0 * 2.2e5) * 4.0;
    float coma = exp(-d0 * 120.0) * 1.4 + exp(-d0 * 40.0) * 0.6 + exp(-d0 * 14.0) * 0.2;
    float bloom = exp(-d0 * 3.5) * 0.05;
    vec2 sr = vec2(dot(rel, normalize(vec2(1.0, 1.0))), dot(rel, normalize(vec2(-1.0, 1.0))));
    float spikes = (exp(-abs(sr.x) * 1800.0) * exp(-abs(sr.y) * 45.0) + exp(-abs(sr.y) * 1800.0) * exp(-abs(sr.x) * 45.0)) * 0.22;

    vec3 cometCol = vec3(1.0, 0.99, 0.97) * nucleus
                  + vec3(0.72, 0.97, 0.94) * coma
                  + vec3(0.55, 0.85, 1.0) * bloom
                  + vec3(0.85, 0.95, 1.0) * spikes
                  + vec3(0.98, 0.93, 0.84) * (dust * 1.5 + dustHalo) * (1.0 + 1.5 * exp(-uu * 14.0))
                  + vec3(0.36, 0.70, 1.0) * ion * 1.25
                  + vec3(1.0, 0.95, 0.85) * spark * 1.4;
    col += cometCol * fade * heat;

    // its light on the atmosphere and the cloud tops beneath it
    vec2 hd = head - C;
    vec2 below = C + normalize(hd) * R;
    float hAlt = length(hd) - R;
    float glow = exp(-length(p - below) * 7.0) * exp(-hAlt * 6.0);
    col += vec3(0.40, 0.75, 0.95) * glow * exp(-abs(limb) * 18.0) * 0.35 * fade;
    col += vec3(0.50, 0.80, 0.90) * glow * step(limb, 0.0) * 0.10 * fade;
  }

  // ---- grade: lift shadows to teal, vignette, grain
  col = col / (1.0 + col * 0.65);
  col = pow(col, vec3(0.92));
  col += vec3(0.004,0.010,0.014);
  float vig = smoothstep(1.25, 0.25, length((uv-0.5)*vec2(asp*0.9,1.0)));
  col *= mix(0.55, 1.0, vig);
  col += (hash(uv*uRes + fract(uTime)*100.0) - 0.5) * 0.035;

  gl_FragColor = vec4(col, 1.0);
}`;

const mat = new THREE.ShaderMaterial({
  uniforms,
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: frag,
  depthTest: false,
  depthWrite: false,
});
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

const resize = () => {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  uniforms.uRes.value.set(w * DPR, h * DPR);
  uniforms.uMobile.value = w < 820 ? 1 : 0;
};
new ResizeObserver(resize).observe(canvas);
resize();

const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
addEventListener("pointermove", (e) => {
  mouse.tx = (e.clientX / innerWidth) * 2 - 1;
  mouse.ty = -((e.clientY / innerHeight) * 2 - 1);
}, { passive: true });

let visible = true, onHome = true;
new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(canvas);
addEventListener("sexte:page", (e) => (onHome = e.detail === "home"));

const clock = new THREE.Clock();
const T_OFF = +(new URLSearchParams(location.search).get("t") || 0);
let first = true;
const frame = () => {
  requestAnimationFrame(frame);
  if (!visible || !onHome) return;
  mouse.x += (mouse.tx - mouse.x) * 0.03;
  mouse.y += (mouse.ty - mouse.y) * 0.03;
  const hero = canvas.parentElement.getBoundingClientRect();
  uniforms.uScroll.value = Math.min(1, Math.max(0, -hero.top / hero.height));
  uniforms.uTime.value = clock.getElapsedTime() + T_OFF;
  uniforms.uMouse.value.set(mouse.x, mouse.y);
  renderer.render(scene, camera);
  if (first) {
    first = false;
    ready();
  }
};
frame();
