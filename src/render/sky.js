// Atmosphere: physical sky with clouds, sun with soft shadows fitted to the tile, image-based light, haze.
// Rain turns the day overcast: thicker cloud, a weaker sun and flatter light.
import * as THREE from "three/webgpu";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { scene, renderer, quality } from "./engine.js";

const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.56).normalize();   // afternoon sun from the north-west (map north is −z)
let sky, sun, hemi, pmrem, envRT, span = 960, mood = -1, envLevel = 0.3;

export function initSky() {
  sky = new SkyMesh();
  sky.scale.setScalar(15000);
  sky.turbidity.value = 3.2;
  sky.rayleigh.value = 1.4;
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.8;
  sky.sunPosition.value.copy(SUN_DIR);
  scene.add(sky);

  sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  const res = quality === "low" ? 2048 : 4096;
  sun.shadow.mapSize.set(res, res);
  sun.shadow.bias = 0;              // WebGPU: any depth bias here wipes out tree shadows; normalBias handles acne
  sun.shadow.normalBias = 0.5;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);

  hemi = new THREE.HemisphereLight(0xcfe3f5, 0x5d5a44, 0.55);
  scene.add(hemi);

  scene.fog = new THREE.Fog(0xc9dbe6, 1500, 6000);
  pmrem = new THREE.PMREMGenerator(renderer);
}

// Fit the sun's shadow camera to the terrain tile so every house and tree casts a crisp shadow.
export function fitSky(tileSpan, centre = new THREE.Vector3()) {
  span = tileSpan;
  const half = span * 0.72;          // covers the tile corners with the sun at 45° azimuth
  sun.position.copy(centre).addScaledVector(SUN_DIR, span * 1.4);
  sun.target.position.copy(centre);
  const cam = sun.shadow.camera;
  cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
  cam.near = span * 0.2; cam.far = span * 3;
  cam.updateProjectionMatrix();
  scene.fog.near = span * 1.6;
  scene.fog.far = span * 6;
}

// Environment lighting from the sky itself, so materials pick up its colour. Rebuilt when the mood changes.
function bakeEnvironment() {
  const envScene = new THREE.Scene();
  const s = new SkyMesh();
  s.scale.setScalar(1000);
  for (const k of ["turbidity", "rayleigh", "mieCoefficient", "mieDirectionalG", "cloudCoverage", "cloudDensity"]) s[k].value = sky[k].value;
  s.sunPosition.value.copy(SUN_DIR);
  envScene.add(s);
  const rt = pmrem.fromScene(envScene, 0, 1, 2000);
  envRT?.dispose();
  envRT = rt;
  scene.environment = rt.texture;
  scene.environmentIntensity = envLevel;
}

// rain in mm/h: 0 is a clear afternoon, 60+ is heavy overcast.
export function setWeather(rainMmH) {
  const t = Math.min(1, rainMmH / 60);
  const step = Math.round(t * 4) / 4;          // re-bake the environment only on coarse steps
  sky.cloudCoverage.value = 0.25 + 0.7 * t;
  sky.cloudDensity.value = 0.35 + 0.5 * t;
  sky.turbidity.value = 3.2 + 6 * t;
  // Keep the fill low on a clear day so shadows read; cloud swaps direct sun for soft sky light.
  sun.intensity = 3.6 * (1 - 0.55 * t);
  hemi.intensity = 0.18 + 0.32 * t;
  envLevel = 0.3 + 0.2 * t;
  scene.environmentIntensity = envLevel;
  scene.fog.color.setRGB(0.79 - 0.2 * t, 0.86 - 0.18 * t, 0.9 - 0.15 * t);
  if (step !== mood) { mood = step; bakeEnvironment(); }
}
