// Network backdrop: light trails racing along a dark plane toward a glowing horizon.
// "The fast lane": every streak is a block landing, 100 ms apart.
import * as THREE from "three";

const cv = document.getElementById("lanes");
if (cv) {
  let r;
  try {
    r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: true, powerPreference: "high-performance" });
  } catch {
    cv.remove();
  }
  if (r) {
    const DPR = Math.min(devicePixelRatio, 1.5);
    r.setPixelRatio(DPR);
    const u = { uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uMouse: { value: new THREE.Vector2() } };
    const m = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthTest: false,
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }",
      fragmentShader: `
        precision highp float;
        uniform float uTime; uniform vec2 uRes; uniform vec2 uMouse; varying vec2 vUv;
        float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        void main(){
          float asp = uRes.x/uRes.y;
          vec2 p = (vUv-0.5)*vec2(asp,1.0);
          p.x += uMouse.x*0.04;
          float horizon = 0.02 + uMouse.y*0.015;
          vec3 col = vec3(0.0);
          float a = 0.0;
          // horizon glow
          float hg = exp(-abs(p.y-horizon)*9.0);
          col += vec3(0.30,0.62,0.78)*hg*0.35 + vec3(1.0,0.82,0.62)*exp(-length(vec2(p.x*0.6, p.y-horizon))*6.0)*0.25;
          a += hg*0.6;
          if (p.y < horizon) {
            float y = horizon - p.y;
            float z = 0.35/y;                       // depth along the plane
            float x = p.x*z;                        // lateral position on the plane
            float fog = exp(-z*0.14);
            // faint grid
            float gx = abs(fract(x*0.5)-0.5);
            float gz = abs(fract(z*0.25 - uTime*0.6)-0.5);
            float grid = (smoothstep(0.02*z, 0.0, gx*2.0)*0.25 + smoothstep(0.03*z,0.0,gz*2.0)*0.12) * fog;
            col += vec3(0.35,0.62,0.72)*grid*0.6;
            a += grid*0.5;
            // lanes with streaks
            float lane = floor(x*2.2);
            float lx = fract(x*2.2)-0.5;
            float seed = h1(lane+11.0);
            float speed = 5.0 + seed*9.0;
            float phase = fract((z + uTime*speed*0.5)*0.11 + seed*7.0);
            float head = smoothstep(0.0, 0.003, phase) * smoothstep(0.3, 0.0, phase);
            float tail = pow(1.0-phase, 5.0);
            float width = smoothstep(0.035 + 0.012*z, 0.0, abs(lx)) * step(0.2, seed);
            float streak = (head*0.8 + tail*0.9) * width * fog;
            vec3 tint = mix(vec3(0.62,0.86,0.94), vec3(1.0,0.88,0.70), step(0.82, seed));
            col += tint*streak*2.2;
            a += streak;
            // wet reflection of the horizon
            col += vec3(0.25,0.5,0.62)*exp(-y*14.0)*0.25*(0.6+0.4*h2(vec2(floor(x*8.0), floor(z*2.0))));
          }
          col += (h2(vUv*uRes + fract(uTime)*50.0)-0.5)*0.03;
          gl_FragColor = vec4(col, clamp(a,0.0,1.0)*0.95 + 0.0);
        }`,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m));
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const size = () => {
      const w = cv.clientWidth, h = cv.clientHeight;
      r.setSize(w, h, false);
      u.uRes.value.set(w * DPR, h * DPR);
    };
    new ResizeObserver(size).observe(cv);
    size();
    let vis = false, home = true;
    new IntersectionObserver(([e]) => (vis = e.isIntersecting)).observe(cv);
    addEventListener("sexte:page", (e) => (home = e.detail === "home"));
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    addEventListener("pointermove", (e) => { mouse.tx = (e.clientX / innerWidth) * 2 - 1; mouse.ty = -((e.clientY / innerHeight) * 2 - 1); }, { passive: true });
    const clock = new THREE.Clock();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!vis || !home) return;
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      u.uMouse.value.set(mouse.x, mouse.y);
      u.uTime.value = clock.getElapsedTime();
      r.render(scene, cam);
    };
    loop();
  }
}
