import * as THREE from 'three';

// ============================================================================
// 1. ADVANCED PHYSICS & DIFFICULTY CONSTANTS
// ============================================================================
const PHYSICS = {
  FIXED_DT: 1 / 120,      // 120 Hz deterministic physics step (no tunneling)
  MAX_FRAME_DT: 0.05,     // clamp frame delta on tab-switch
  MAX_SUBSTEPS: 6,
  GRAVITY: 29.0,          // g (m/s^2)
  LINEAR_DRAG: 0.14,      // c_1
  QUAD_DRAG: 0.018,       // c_2 (turbulent aerodynamic drag)
  JUMP_HEIGHT: 1.56,      // h_jump (m)
  TERM_VELOCITY: 17.5,
  MAX_UP_VELOCITY: 12.6,
  BASE_SPEED: 6.6,        // v_x0 (m/s)
  MAX_ADD_SPEED: 4.2,     // max speed boost at D -> 1
  PITCH_DAMPING: 11.5,
  WING_AMP: 0.96,
  WING_FREQ: 25.0,
  WING_DECAY: 4.6,
  CAM_OMEGA: 5.5,         // critically damped camera spring frequency
};
PHYSICS.FLAP_VELOCITY = Math.sqrt(2 * PHYSICS.GRAVITY * PHYSICS.JUMP_HEIGHT);

const WORLD = {
  GROUND_Y: 0,
  CEILING_Y: 11.4,
  BIRD_RADIUS: 0.43,
  BIRD_HIT_RADIUS: 0.37,  // slightly forgiving hitbox prevents unfair grazes
  PIPE_RADIUS: 0.88,
  GAP_MAX: 3.45,
  GAP_MIN: 2.30,
  PIPE_SPACING: 9.6,
  POOL_SIZE: 6,
  ROTOR_HALF_LEN: 1.48,
  ROTOR_BLADE_RADIUS: 0.13,
  WIND_WIDTH: 3.5,
  SUN_DIR: new THREE.Vector3(0.45, 0.78, 0.42).normalize(),
};

// Asymptotic difficulty D(s) in [0, 1)
function getDifficulty(score) {
  return 1 - Math.exp(-0.045 * score);
}

// ============================================================================
// 2. CUSTOM DAYLIGHT GLSL SHADERS
// ============================================================================

// A. Procedural Daylight Sky + FBM Clouds
const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uTime: { value: 0 },
    uSunDir: { value: WORLD.SUN_DIR.clone() },
    uZenithColor: { value: new THREE.Color('#2892e8') },
    uHorizonColor: { value: new THREE.Color('#e8f7ff') },
    uSunColor: { value: new THREE.Color('#fff9d6') },
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform vec3 uZenithColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uSunColor;
    varying vec3 vWorldPos;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p *= 2.02;
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vWorldPos);
      float h = clamp(dir.y, 0.0, 1.0);
      vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.55));

      float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
      sky += uSunColor * pow(sunAmt, 10.0) * 0.24;
      sky += uSunColor * smoothstep(0.996, 0.999, sunAmt) * 0.9;

      if (dir.y > 0.04) {
        vec2 cloudUv = dir.xz / (dir.y + 0.22) * 1.4 + vec2(uTime * 0.032, 0.0);
        float c = fbm(cloudUv);
        float cloudMask = smoothstep(0.54, 0.76, c) * smoothstep(0.04, 0.25, dir.y);
        sky = mix(sky, vec3(1.0), cloudMask * 0.85);
      }

      gl_FragColor = vec4(sky, 1.0);
    }
  `,
});

// B. Reusable Pipe Shader Factory (Blinn-Phong + Schlick Fresnel + Fog)
function createPipeShader(baseHex, shadowHex, rimHex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: WORLD.SUN_DIR.clone() },
      uBaseColor: { value: new THREE.Color(baseHex) },
      uShadowColor: { value: new THREE.Color(shadowHex) },
      uRimColor: { value: new THREE.Color(rimHex) },
      uFogColor: { value: new THREE.Color('#e8f7ff') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uBaseColor;
      uniform vec3 uShadowColor;
      uniform vec3 uRimColor;
      uniform vec3 uFogColor;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 H = normalize(L + V);

        float ndotl = dot(N, L) * 0.5 + 0.5;
        vec3 diff = mix(uShadowColor, uBaseColor, smoothstep(0.18, 0.85, ndotl));
        float spec = pow(max(dot(N, H), 0.0), 44.0) * 0.55;

        float f0 = 0.06;
        float fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);

        vec3 col = diff + vec3(1.0, 0.99, 0.92) * spec + uRimColor * fresnel * 0.35;
        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(28.0, 66.0, dist));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

const staticPipeMat = createPipeShader('#2ec456', '#19823c', '#c8ffcf');
const movingPipeMat = createPipeShader('#19a9b8', '#0d6b78', '#b8f7ff');
const breathingPipeMat = createPipeShader('#f59e0b', '#b45309', '#fef08a');

// C. Spinning Rotor Hazard Shader (Daylight Safety Stripes + Specular)
const rotorBladeMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uSunDir: { value: WORLD.SUN_DIR.clone() },
    uFogColor: { value: new THREE.Color('#e8f7ff') },
  },
  vertexShader: /* glsl */ `
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    void main() {
      vLocalPos = position;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vNormalW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uFogColor;
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;

    void main() {
      vec3 N = normalize(vNormalW);
      vec3 L = normalize(uSunDir);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 H = normalize(L + V);

      float stripe = step(0.5, fract((vLocalPos.x + vLocalPos.y) * 2.4));
      vec3 baseCol = mix(vec3(0.98, 0.34, 0.14), vec3(0.99, 0.98, 0.95), stripe);

      float ndotl = dot(N, L) * 0.5 + 0.5;
      float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.5;
      vec3 col = baseCol * (0.65 + 0.45 * ndotl) + vec3(1.0) * spec;

      float dist = length(cameraPosition - vWorldPos);
      col = mix(col, uFogColor, smoothstep(28.0, 66.0, dist));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

// D. Translucent Wind Column Shader (Updraft / Downdraft Flowing Ribbons)
function createWindShader(colorHex, directionSign) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uDir: { value: directionSign },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDir;
      varying vec2 vUv;

      void main() {
        // Horizontal edge fade
        float edgeX = sin(vUv.x * 3.14159265);
        float edgeY = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.85, vUv.y);

        // Animated flowing wind streaks
        float stream1 = sin((vUv.y * 16.0 - uTime * 7.5 * uDir) + sin(vUv.x * 12.0) * 1.2);
        float stream2 = sin((vUv.y * 28.0 - uTime * 11.0 * uDir) - vUv.x * 18.0);
        float ribbon = smoothstep(0.35, 0.95, stream1 * 0.6 + stream2 * 0.4);

        float alpha = (0.08 + ribbon * 0.28) * edgeX * edgeY;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

const updraftMat = createWindShader('#38bdf8', 1.0);
const downdraftMat = createWindShader('#fb923c', -1.0);

// E. Scrolling Daylight Meadow Ground Shader
const groundMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uOffset: { value: 0 },
    uFogColor: { value: new THREE.Color('#e8f7ff') },
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uOffset;
    uniform vec3 uFogColor;
    varying vec3 vWorldPos;

    void main() {
      vec2 p = vec2(vWorldPos.x + uOffset, vWorldPos.z);
      float stripe = step(0.5, fract(p.x * 0.35));
      float checker = step(0.5, fract(p.z * 0.25));
      vec3 col = mix(vec3(0.45, 0.82, 0.30), vec3(0.39, 0.76, 0.26), stripe * 0.65 + checker * 0.15);

      float pathMask = 1.0 - smoothstep(1.2, 2.6, abs(vWorldPos.z));
      col = mix(col, vec3(0.93, 0.87, 0.68), pathMask * 0.55);

      float dist = length(cameraPosition - vWorldPos);
      col = mix(col, uFogColor, smoothstep(24.0, 60.0, dist));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

// ============================================================================
// 3. RENDERER, SCENE, CAMERA (MOBILE & PC OPTIMIZED)
// ============================================================================
const canvas = document.getElementById('game-canvas');
const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isMobile,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 165);
const camState = { baseX: 1.5, baseY: 5.4, baseZ: 14.2, y: 5.4, vy: 0 };

function updateCameraProjection() {
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  const portrait = aspect < 0.78;
  camera.fov = portrait ? 64 : 50;
  camState.baseX = portrait ? 0.6 : 1.8;
  camState.baseZ = portrait ? 17.0 : 14.2;
  camera.position.set(camState.baseX, camState.y, camState.baseZ);
  camera.lookAt(2.4, camState.y - 0.25, 0);
  camera.updateProjectionMatrix();
}
updateCameraProjection();

const hemiLight = new THREE.HemisphereLight('#ffffff', '#8ad173', 1.15);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight('#fff6db', 1.65);
sunLight.position.copy(WORLD.SUN_DIR).multiplyScalar(25);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(isMobile ? 512 : 1024, isMobile ? 512 : 1024);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 55;
const sd = 15;
sunLight.shadow.camera.left = -sd;
sunLight.shadow.camera.right = sd;
sunLight.shadow.camera.top = sd;
sunLight.shadow.camera.bottom = -sd;
scene.add(sunLight);

scene.add(new THREE.Mesh(new THREE.SphereGeometry(95, 22, 14), skyMaterial));

const ground = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), groundMaterial);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// ============================================================================
// 4. 3D BIRD MODEL
// ============================================================================
const birdGroup = new THREE.Group();
scene.add(birdGroup);

const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffb703', roughness: 0.35, metalness: 0.05 });
const bellyMat = new THREE.MeshStandardMaterial({ color: '#fff3cc', roughness: 0.5 });
const beakMat = new THREE.MeshStandardMaterial({ color: '#fb5607', roughness: 0.3 });
const wingMat = new THREE.MeshStandardMaterial({ color: '#ff9500', roughness: 0.4 });
const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 });
const pupilMat = new THREE.MeshStandardMaterial({ color: '#1b263b', roughness: 0.1 });

const body = new THREE.Mesh(new THREE.SphereGeometry(WORLD.BIRD_RADIUS, 16, 12), bodyMat);
body.scale.set(1.12, 0.96, 0.94);
body.castShadow = true;
birdGroup.add(body);

const belly = new THREE.Mesh(new THREE.SphereGeometry(WORLD.BIRD_RADIUS * 0.78, 12, 10), bellyMat);
belly.position.set(0.08, -0.14, 0);
birdGroup.add(belly);

const beak = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.40, 10), beakMat);
beak.rotation.z = -Math.PI / 2;
beak.position.set(0.55, -0.02, 0);
birdGroup.add(beak);

for (const side of [-1, 1]) {
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 10), eyeWhiteMat);
  eye.position.set(0.28, 0.15, side * 0.23);
  birdGroup.add(eye);

  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), pupilMat);
  pupil.position.set(0.36, 0.15, side * 0.26);
  birdGroup.add(pupil);
}

const leftWingPivot = new THREE.Group();
leftWingPivot.position.set(-0.04, 0.04, 0.37);
const rightWingPivot = new THREE.Group();
rightWingPivot.position.set(-0.04, 0.04, -0.37);

const wingGeo = new THREE.BoxGeometry(0.40, 0.08, 0.35);
const leftWing = new THREE.Mesh(wingGeo, wingMat);
leftWing.position.z = 0.15;
leftWingPivot.add(leftWing);

const rightWing = new THREE.Mesh(wingGeo, wingMat);
rightWing.position.z = -0.15;
rightWingPivot.add(rightWing);

birdGroup.add(leftWingPivot, rightWingPivot);

// ============================================================================
// 5. POOLED HURDLE SEGMENTS (PIPES + ROTORS + WIND GUSTS, ZERO RUNTIME GC)
// ============================================================================
const unitCylGeo = new THREE.CylinderGeometry(WORLD.PIPE_RADIUS, WORLD.PIPE_RADIUS, 1, 18);
const collarGeo = new THREE.CylinderGeometry(WORLD.PIPE_RADIUS * 1.13, WORLD.PIPE_RADIUS * 1.13, 0.52, 18);
const hubGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.45, 14);
const bladeGeo = new THREE.BoxGeometry(WORLD.ROTOR_HALF_LEN * 2, WORLD.ROTOR_BLADE_RADIUS * 2, 0.18);
const windPlaneGeo = new THREE.PlaneGeometry(WORLD.WIND_WIDTH, WORLD.CEILING_Y);
const hubMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.5 });

const segments = [];
let lastSpawnedCenterY = 5.5;
let spawnedCount = 0;

function createSegment() {
  const root = new THREE.Group();

  // Pipe meshes
  const bottomShaft = new THREE.Mesh(unitCylGeo, staticPipeMat);
  const bottomCollar = new THREE.Mesh(collarGeo, staticPipeMat);
  const topShaft = new THREE.Mesh(unitCylGeo, staticPipeMat);
  const topCollar = new THREE.Mesh(collarGeo, staticPipeMat);
  bottomShaft.castShadow = true;
  topShaft.castShadow = true;
  root.add(bottomShaft, bottomCollar, topShaft, topCollar);

  // Spinning rotor hurdle (positioned at x + spacing/2 relative to root)
  const rotorGroup = new THREE.Group();
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.rotation.x = Math.PI / 2;
  const blade = new THREE.Mesh(bladeGeo, rotorBladeMaterial);
  blade.castShadow = true;
  rotorGroup.add(hub, blade);
  rotorGroup.visible = false;
  root.add(rotorGroup);

  // Wind gust ribbon column (positioned at x + spacing/2 relative to root)
  const windMesh = new THREE.Mesh(windPlaneGeo, updraftMat);
  windMesh.position.y = WORLD.CEILING_Y * 0.5;
  windMesh.visible = false;
  root.add(windMesh);

  scene.add(root);

  return {
    root,
    bottomShaft,
    bottomCollar,
    topShaft,
    topCollar,
    rotorGroup,
    windMesh,
    x: 0,
    baseCenterY: 5.5,
    currentCenterY: 5.5,
    baseGap: WORLD.GAP_MAX,
    currentGap: WORLD.GAP_MAX,
    pipeType: 'static', // 'static' | 'oscillating' | 'breathing'
    amp: 0,
    omega: 0,
    phase: 0,
    hasRotor: false,
    rotorLocalX: WORLD.PIPE_SPACING * 0.5,
    rotorY: 5.5,
    rotorAngle: 0,
    rotorOmega: 0,
    hasWind: false,
    windLocalX: WORLD.PIPE_SPACING * 0.5,
    windAccel: 0,
    scored: false,
  };
}

function updatePipeGeometry(seg) {
  const bottomH = Math.max(0.4, seg.currentCenterY - seg.currentGap * 0.5);
  const topStart = seg.currentCenterY + seg.currentGap * 0.5;
  const topH = Math.max(0.4, WORLD.CEILING_Y + 8 - topStart);

  seg.bottomShaft.scale.set(1, bottomH, 1);
  seg.bottomShaft.position.y = bottomH * 0.5;
  seg.bottomCollar.position.y = bottomH - 0.26;

  seg.topShaft.scale.set(1, topH, 1);
  seg.topShaft.position.y = topStart + topH * 0.5;
  seg.topCollar.position.y = topStart + 0.26;
}

function setSegmentPipeMaterial(seg, mat) {
  seg.bottomShaft.material = mat;
  seg.bottomCollar.material = mat;
  seg.topShaft.material = mat;
  seg.topCollar.material = mat;
}

function configureSegment(seg, xPos, currentScore) {
  const D = getDifficulty(currentScore);
  const gap = WORLD.GAP_MAX - (WORLD.GAP_MAX - WORLD.GAP_MIN) * D;

  const minC = WORLD.GROUND_Y + gap * 0.5 + 1.55;
  const maxC = WORLD.CEILING_Y - gap * 0.5 - 1.55;

  // Reachability constraint: keep consecutive gap delta physically solvable
  const maxReachDelta = 3.1;
  const low = Math.max(minC, lastSpawnedCenterY - maxReachDelta);
  const high = Math.min(maxC, lastSpawnedCenterY + maxReachDelta);
  const baseCenterY = low + Math.random() * (high - low);
  lastSpawnedCenterY = baseCenterY;

  seg.x = xPos;
  seg.root.position.x = xPos;
  seg.baseCenterY = baseCenterY;
  seg.currentCenterY = baseCenterY;
  seg.baseGap = gap;
  seg.currentGap = gap;
  seg.scored = false;
  seg.phase = Math.random() * Math.PI * 2;

  // Progressive pipe type selection
  const roll = Math.random();
  const breathingChance = currentScore >= 12 ? 0.14 + 0.22 * D : 0;
  const oscChance = currentScore >= 3 ? 0.20 + 0.38 * D : 0;

  if (spawnedCount > 1 && roll < breathingChance) {
    seg.pipeType = 'breathing';
    seg.amp = 0.28 + 0.25 * D;
    seg.omega = 2.0 + 1.6 * D;
    setSegmentPipeMaterial(seg, breathingPipeMat);
  } else if (spawnedCount > 1 && roll < breathingChance + oscChance) {
    seg.pipeType = 'oscillating';
    const maxSafeAmp = Math.min(1.45, baseCenterY - minC + 0.35, maxC - baseCenterY + 0.35);
    seg.amp = Math.max(0.45, Math.min(maxSafeAmp, 0.55 + 0.9 * D));
    seg.omega = 1.45 + 1.45 * D;
    setSegmentPipeMaterial(seg, movingPipeMat);
  } else {
    seg.pipeType = 'static';
    seg.amp = 0;
    seg.omega = 0;
    setSegmentPipeMaterial(seg, staticPipeMat);
  }

  // Mid-gap hurdles: Spinning Rotor (score 6+) or Wind Gust (score 10+)
  seg.hasRotor = false;
  seg.hasWind = false;
  seg.rotorGroup.visible = false;
  seg.windMesh.visible = false;

  const midX = WORLD.PIPE_SPACING * 0.5;
  const hurdleRoll = Math.random();
  const rotorChance = currentScore >= 6 ? 0.22 + 0.32 * D : 0;
  const windChance = currentScore >= 10 ? 0.20 + 0.22 * D : 0;

  if (spawnedCount > 2 && hurdleRoll < rotorChance) {
    seg.hasRotor = true;
    seg.rotorLocalX = midX;
    seg.rotorY = 3.2 + Math.random() * 4.8;
    seg.rotorAngle = Math.random() * Math.PI * 2;
    const dir = Math.random() < 0.5 ? 1 : -1;
    seg.rotorOmega = dir * (1.7 + 2.3 * D);
    seg.rotorGroup.position.set(midX, seg.rotorY, 0);
    seg.rotorGroup.rotation.z = seg.rotorAngle;
    seg.rotorGroup.visible = true;
  } else if (spawnedCount > 2 && hurdleRoll < rotorChance + windChance) {
    seg.hasWind = true;
    seg.windLocalX = midX;
    const isUpdraft = Math.random() < 0.5;
    const strength = 11.5 + 10.5 * D;
    seg.windAccel = isUpdraft ? strength : -strength;
    seg.windMesh.material = isUpdraft ? updraftMat : downdraftMat;
    seg.windMesh.position.x = midX;
    seg.windMesh.visible = true;
  }

  spawnedCount += 1;
  updatePipeGeometry(seg);
}

for (let i = 0; i < WORLD.POOL_SIZE; i++) {
  const seg = createSegment();
  configureSegment(seg, 13 + i * WORLD.PIPE_SPACING, 0);
  segments.push(seg);
}

// ============================================================================
// 6. EXACT 3D COLLISION MATH
// ============================================================================

// Sphere vs Vertical Cylinder
function sphereHitsCylinder(bx, by, bz, br, px, pz, pr, yMin, yMax) {
  const yc = Math.max(yMin, Math.min(by, yMax));
  const dXZ = Math.hypot(bx - px, bz - pz);
  const deltaR = Math.max(0, dXZ - pr);
  const deltaY = Math.abs(by - yc);
  return deltaR * deltaR + deltaY * deltaY < br * br;
}

// Sphere vs Oriented 3D Capsule (Spinning Rotor Blade in Z=0 plane)
function sphereHitsRotorBlade(bx, by, br, cx, cy, angle, halfLen, bladeR) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const dx = bx - cx;
  const dy = by - cy;
  const t = Math.max(-halfLen, Math.min(halfLen, dx * ux + dy * uy));
  const qx = cx + t * ux;
  const qy = cy + t * uy;
  const distSq = (bx - qx) * (bx - qx) + (by - qy) * (by - qy);
  const radSum = br + bladeR;
  return distSq < radSum * radSum;
}

// ============================================================================
// 7. WEB AUDIO SYNTH (ZERO EXTERNAL ASSETS)
// ============================================================================
let audioCtx = null;
function playTone(f0, f1, dur, type = 'sine', vol = 0.07) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    const t = audioCtx.currentTime;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur);
  } catch {
    // Ignore if autoplay blocked
  }
}

// ============================================================================
// 8. GAME STATE & UI
// ============================================================================
const scoreEl = document.getElementById('score-value');
const bestEl = document.getElementById('best-value');
const tierEl = document.getElementById('tier-value');
const windBadge = document.getElementById('wind-badge');
const windIcon = document.getElementById('wind-icon');
const windText = document.getElementById('wind-text');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlaySubtitle = document.getElementById('overlay-subtitle');
const finalStats = document.getElementById('final-stats');
const finalScoreEl = document.getElementById('final-score');
const finalBestEl = document.getElementById('final-best');
const startBtn = document.getElementById('start-btn');

const state = {
  mode: 'ready', // 'ready' | 'playing' | 'gameover'
  birdY: 5.4,
  prevBirdY: 5.4,
  birdVy: 0,
  birdPitch: 0,
  timeSinceFlap: 10,
  scrollOffset: 0,
  simTime: 0,
  activeWindAccel: 0,
  score: 0,
  best: Number(localStorage.getItem('flappy3d_adv_best') || 0),
};
bestEl.textContent = state.best;

function updateTierBadge() {
  const tier = 1 + Math.floor(state.score / 5);
  tierEl.textContent = String(tier);
}

function resetGame() {
  state.mode = 'playing';
  state.birdY = 5.4;
  state.prevBirdY = 5.4;
  state.birdVy = 0;
  state.birdPitch = 0;
  state.timeSinceFlap = 10;
  state.activeWindAccel = 0;
  state.score = 0;
  lastSpawnedCenterY = 5.5;
  spawnedCount = 0;

  scoreEl.textContent = '0';
  updateTierBadge();
  windBadge.classList.add('hidden');

  for (let i = 0; i < segments.length; i++) {
    configureSegment(segments[i], 13 + i * WORLD.PIPE_SPACING, 0);
  }

  overlay.classList.remove('visible');
  flap();
}

function triggerGameOver() {
  state.mode = 'gameover';
  windBadge.classList.add('hidden');
  playTone(210, 82, 0.24, 'triangle', 0.12);

  if (state.score > state.best) {
    state.best = state.score;
    localStorage.setItem('flappy3d_adv_best', String(state.best));
    bestEl.textContent = state.best;
  }

  overlayTitle.textContent = 'Game Over';
  overlaySubtitle.textContent = 'Tap Play or press Space to try again';
  finalScoreEl.textContent = state.score;
  finalBestEl.textContent = state.best;
  finalStats.classList.remove('hidden');
  startBtn.textContent = 'Play Again';
  overlay.classList.add('visible');
}

function flap() {
  if (state.mode !== 'playing') return;
  state.birdVy = PHYSICS.FLAP_VELOCITY;
  state.timeSinceFlap = 0;
  playTone(390, 640, 0.085, 'sine', 0.06);
}

// ============================================================================
// 9. RK4 VERTICAL INTEGRATOR & FIXED PHYSICS STEP
// ============================================================================
function evalWindAcceleration() {
  let totalWind = 0;
  const halfW = WORLD.WIND_WIDTH * 0.5;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.hasWind) continue;
    const windCenterX = seg.x + seg.windLocalX;
    const dist = Math.abs(windCenterX); // bird is at x = 0
    if (dist < halfW) {
      const c = Math.cos((Math.PI * dist) / WORLD.WIND_WIDTH);
      totalWind += seg.windAccel * c * c;
    }
  }
  return totalWind;
}

function verticalAccel(vy, windAccel) {
  return (
    -PHYSICS.GRAVITY -
    PHYSICS.LINEAR_DRAG * vy -
    PHYSICS.QUAD_DRAG * vy * Math.abs(vy) +
    windAccel
  );
}

function integrateBirdRK4(dt, windAccel) {
  const y0 = state.birdY;
  const v0 = state.birdVy;

  const k1y = v0;
  const k1v = verticalAccel(v0, windAccel);

  const v2 = v0 + 0.5 * dt * k1v;
  const k2y = v2;
  const k2v = verticalAccel(v2, windAccel);

  const v3 = v0 + 0.5 * dt * k2v;
  const k3y = v3;
  const k3v = verticalAccel(v3, windAccel);

  const v4 = v0 + dt * k3v;
  const k4y = v4;
  const k4v = verticalAccel(v4, windAccel);

  const nextV = v0 + (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  state.birdVy = Math.max(-PHYSICS.TERM_VELOCITY, Math.min(PHYSICS.MAX_UP_VELOCITY, nextV));
  state.birdY = y0 + (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
}

function stepPhysics(dt) {
  state.simTime += dt;
  const D = getDifficulty(state.score);
  const forwardSpeed = PHYSICS.BASE_SPEED + PHYSICS.MAX_ADD_SPEED * D;

  if (state.mode !== 'playing') {
    state.scrollOffset += PHYSICS.BASE_SPEED * 0.4 * dt;
    return;
  }

  state.prevBirdY = state.birdY;

  // 1. Evaluate smooth wind gust & integrate bird with RK4
  const windAccel = evalWindAcceleration();
  state.activeWindAccel = windAccel;
  integrateBirdRK4(dt, windAccel);

  // 2. Pitch & Wing Kinematics
  const targetPitch = Math.max(
    -Math.PI / 2.25,
    Math.min(Math.PI / 4.8, Math.atan2(state.birdVy, forwardSpeed))
  );
  state.birdPitch += (targetPitch - state.birdPitch) * (1 - Math.exp(-PHYSICS.PITCH_DAMPING * dt));
  state.timeSinceFlap += dt;

  // 3. Critically Damped Camera Spring
  const targetCamY = 5.3 + (state.birdY - 5.3) * 0.14;
  const w = PHYSICS.CAM_OMEGA;
  const camAcc = w * w * (targetCamY - camState.y) - 2 * w * camState.vy;
  camState.vy += camAcc * dt;
  camState.y += camState.vy * dt;

  // 4. Advance World, SHM Pipes & Spinning Rotors
  const dx = forwardSpeed * dt;
  state.scrollOffset += dx;

  let maxSegX = -Infinity;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    seg.x -= dx;
    if (seg.x > maxSegX) maxSegX = seg.x;
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];

    // Recycle passed segments
    if (seg.x < -12.5) {
      configureSegment(seg, maxSegX + WORLD.PIPE_SPACING, state.score);
      maxSegX = seg.x;
    }

    seg.root.position.x = seg.x;

    // Update SHM / Breathing Pipes
    if (seg.pipeType === 'oscillating') {
      seg.currentCenterY = seg.baseCenterY + seg.amp * Math.sin(seg.omega * state.simTime + seg.phase);
      updatePipeGeometry(seg);
    } else if (seg.pipeType === 'breathing') {
      seg.currentGap = Math.max(2.15, seg.baseGap + seg.amp * Math.sin(seg.omega * state.simTime + seg.phase));
      updatePipeGeometry(seg);
    }

    // Update Spinning Rotor
    if (seg.hasRotor) {
      seg.rotorAngle += seg.rotorOmega * dt;
      seg.rotorGroup.rotation.z = seg.rotorAngle;
    }

    // Score trigger
    if (!seg.scored && seg.x < 0) {
      seg.scored = true;
      state.score += 1;
      scoreEl.textContent = String(state.score);
      updateTierBadge();
      playTone(660, 920, 0.09, 'sine', 0.065);
    }

    // Broad-phase & Exact Pipe Collision
    if (Math.abs(seg.x) < WORLD.PIPE_RADIUS * 1.14 + WORLD.BIRD_HIT_RADIUS) {
      const bottomTopY = seg.currentCenterY - seg.currentGap * 0.5;
      const topBottomY = seg.currentCenterY + seg.currentGap * 0.5;

      const hitBottom = sphereHitsCylinder(
        0, state.birdY, 0, WORLD.BIRD_HIT_RADIUS,
        seg.x, 0, WORLD.PIPE_RADIUS,
        WORLD.GROUND_Y, bottomTopY
      );
      const hitTop = sphereHitsCylinder(
        0, state.birdY, 0, WORLD.BIRD_HIT_RADIUS,
        seg.x, 0, WORLD.PIPE_RADIUS,
        topBottomY, WORLD.CEILING_Y + 8
      );

      if (hitBottom || hitTop) {
        triggerGameOver();
        return;
      }
    }

    // Broad-phase & Exact Spinning Rotor Collision
    if (seg.hasRotor) {
      const rx = seg.x + seg.rotorLocalX;
      if (Math.abs(rx) < WORLD.ROTOR_HALF_LEN + WORLD.ROTOR_BLADE_RADIUS + WORLD.BIRD_HIT_RADIUS) {
        if (
          sphereHitsRotorBlade(
            0, state.birdY, WORLD.BIRD_HIT_RADIUS,
            rx, seg.rotorY, seg.rotorAngle,
            WORLD.ROTOR_HALF_LEN, WORLD.ROTOR_BLADE_RADIUS
          )
        ) {
          triggerGameOver();
          return;
        }
      }
    }
  }

  // 5. Ground & Ceiling Bounds
  if (state.birdY - WORLD.BIRD_HIT_RADIUS <= WORLD.GROUND_Y) {
    state.birdY = WORLD.GROUND_Y + WORLD.BIRD_HIT_RADIUS;
    triggerGameOver();
  } else if (state.birdY + WORLD.BIRD_HIT_RADIUS >= WORLD.CEILING_Y) {
    state.birdY = WORLD.CEILING_Y - WORLD.BIRD_HIT_RADIUS;
    state.birdVy = Math.min(0, state.birdVy);
  }
}

// ============================================================================
// 10. CONTROLS (PC + MOBILE)
// ============================================================================
startBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  resetGame();
});

window.addEventListener('pointerdown', (e) => {
  if (e.target === startBtn) return;
  if (state.mode === 'playing') {
    flap();
  } else if (state.mode === 'ready') {
    resetGame();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    e.preventDefault();
    if (state.mode === 'playing') {
      flap();
    } else {
      resetGame();
    }
  }
});

window.addEventListener('resize', () => {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateCameraProjection();
});

// ============================================================================
// 11. MAIN FIXED-TIMESTEP + INTERPOLATED RENDER LOOP
// ============================================================================
let lastFrameTime = performance.now();
let accumulator = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const frameDt = Math.min((now - lastFrameTime) / 1000, PHYSICS.MAX_FRAME_DT);
  lastFrameTime = now;
  accumulator += frameDt;

  let steps = 0;
  while (accumulator >= PHYSICS.FIXED_DT && steps < PHYSICS.MAX_SUBSTEPS) {
    stepPhysics(PHYSICS.FIXED_DT);
    accumulator -= PHYSICS.FIXED_DT;
    steps += 1;
  }

  // Shader uniforms
  skyMaterial.uniforms.uTime.value = state.simTime;
  updraftMat.uniforms.uTime.value = state.simTime;
  downdraftMat.uniforms.uTime.value = state.simTime;
  groundMaterial.uniforms.uOffset.value = state.scrollOffset;

  if (state.mode === 'ready') {
    const hoverY = 5.4 + Math.sin(state.simTime * 3.2) * 0.34;
    birdGroup.position.set(0, hoverY, 0);
    birdGroup.rotation.z = Math.cos(state.simTime * 3.2) * 0.1;
    const idleWing = Math.sin(state.simTime * 10) * 0.34;
    leftWingPivot.rotation.x = idleWing;
    rightWingPivot.rotation.x = -idleWing;
  } else if (state.mode === 'playing') {
    // Interpolated render height for silky smoothness across 60Hz–144Hz
    const alpha = accumulator / PHYSICS.FIXED_DT;
    const renderY = state.prevBirdY + (state.birdY - state.prevBirdY) * alpha;

    birdGroup.position.set(0, renderY, 0);
    birdGroup.rotation.z = state.birdPitch;

    const wingAngle =
      PHYSICS.WING_AMP *
      Math.sin(PHYSICS.WING_FREQ * state.timeSinceFlap) *
      Math.exp(-PHYSICS.WING_DECAY * state.timeSinceFlap);
    leftWingPivot.rotation.x = wingAngle;
    rightWingPivot.rotation.x = -wingAngle;

    // Wind indicator HUD
    if (Math.abs(state.activeWindAccel) > 1.2) {
      const up = state.activeWindAccel > 0;
      windBadge.classList.remove('hidden');
      windBadge.classList.toggle('downdraft', !up);
      windIcon.textContent = up ? '▲' : '▼';
      windText.textContent = up ? 'UPDRAFT' : 'DOWNDRAFT';
    } else {
      windBadge.classList.add('hidden');
    }

    camera.position.set(camState.baseX, camState.y, camState.baseZ);
    camera.lookAt(2.4, camState.y - 0.25, 0);
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);