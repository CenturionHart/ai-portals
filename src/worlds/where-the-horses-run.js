// WHERE THE HORSES RUN: an open steppe in the last two hours of the afternoon, walked on foot (a new world of this
// version, made for Explore: see the README). Long golden grass that the wind combs in bands, a shallow lake in a
// hollow with its waders, a herd of wild horses that runs a long loop across the plain and a second that grazes, a
// pair of eagles turning over the far ridge, and a ring of standing stones on the last rise where the portal stands.
// Everything is the shared kit's (terrain, grass, water, fauna, sky); nothing here is drawn from any one real place.
//
// THE ROUTE (for the Ride, and the line Explore's region follows): a slow walk at a person's eye height, in from the
// east over the swell, down past the lake, across the horses' run and up the long rise to the stone ring.
// THE CLOCK: the running herd keeps its own time (a route of its own, so it comes round whether or not the visitor
// moves); nothing here waits on the visitor.
import * as THREE from 'three';
import { makePath, smoothstep } from '../kit/core.js';
import * as SKY from '../kit/sky.js';
import * as T from '../kit/terrain.js';
import * as W from '../kit/water.js';
import * as flora from '../kit/flora.js';
import * as F from '../kit/fauna.js';
import * as fx from '../kit/fx.js';

const DURATION = 70, EYE = 1.8;

export default {
  id: 'where-the-horses-run',
  name: 'Where the Horses Run',
  category: 'wilderness',
  weirdness: 0.05,
  media: ['open'],
  async build(ctx) {
    const rng = ctx.rng, noise = ctx.noise, detail = ctx.quality?.detail ?? 1;
    const scene = new THREE.Scene();
    const C = (h) => new THREE.Color(h);

    // ---- the light: a warm low sun from the west, behind the stone ring
    const sunEl = rng.range(9, 16), sunAz = rng.range(255, 280);
    const sky = SKY.makeSky({ rng, preset: 'goldenHour', sunElevation: sunEl, sunAzimuth: sunAz, clouds: { coverage: rng.range(0.25, 0.45) } });
    scene.add(sky.object);
    scene.fog = new THREE.FogExp2(C('#e6c99c'), 0.00085);
    const rig = SKY.makeLightRig(sky, { intensity: 1, ambient: 1, bounce: 0.3 });
    scene.add(rig.object);
    await ctx.yield();

    // ---- the land: a broad swell, a hollow for the lake, a long rise to the ring, mountains far off
    const swell = T.hills({ noise, height: 16, scale: 360, octaves: 3 });
    const far = T.mountains({ noise, height: 420, scale: 900, base: -40 });
    const LAKE = new THREE.Vector3(-40, 0, 120), RING = new THREE.Vector3(-30, 0, -330);
    const baseH = (x, z) => {
      let h = swell(x, z);
      const r = Math.hypot(x, z + 60), out = smoothstep(800, 1800, r);
      if (out > 0) h += Math.max(0, far(x, z)) * out;
      const dl = Math.hypot(x - LAKE.x, (z - LAKE.z) * 0.8); h -= 7 * Math.exp(-(dl * dl) / (60 * 60));
      const dr = Math.hypot(x - RING.x, z - RING.z); h += 14 * Math.exp(-(dr * dr) / (90 * 90));
      return h;
    };
    const cA = C('#a8954e'), cB = C('#c9ae62'), cDry = C('#d8c48c'), cEarth = C('#6f5a36'), cShore = C('#8a7a52');
    const groundColor = (x, z, h, ny, out) => {
      const n = noise.fbm2(x * 0.004, z * 0.004, 3) * 0.5 + 0.5;
      out.copy(cA).lerp(cB, smoothstep(0.3, 0.75, n)).lerp(cDry, smoothstep(0.6, 0.9, noise.n2(x * 0.011 + 5, z * 0.004)) * 0.4);
      const dl = Math.hypot(x - LAKE.x, (z - LAKE.z) * 0.8); if (dl < 70) out.lerp(cShore, 1 - smoothstep(40, 70, dl));
      if (ny !== undefined && ny < 0.92) out.lerp(cEarth, smoothstep(0.92, 0.75, ny) * 0.6);
      return out;
    };
    // the route: knots laid on the ground at eye height (the ground is the base height here: no corridor cut)
    const knots = [[260, 300], [190, 250], [120, 205], [40, 175], [-10, 160], [-95, 140], [-120, 70], [-80, -20], [-40, -110], [-20, -200], [-28, -280], [-30, -318]];
    const path = makePath(knots.map(([x, z]) => [x, baseH(x, z) + EYE, z]));
    const landOpts = { rng: rng.fork('land'), noise, path, height: baseH, bounds: [-2600, -2600, 2600, 2600], cell: 3, near: 60, levels: 6, refine: 1, maxTriangles: 60000,
      biome: 'meadow', palette: { tufts: 1, pebbles: 0.2, cracks: 0, patchAmount: 0 }, color: groundColor, skirt: 40 };
    const land = await T.makeTerrainAsync(landOpts, () => ctx.yield());
    scene.add(land.object);
    const hAt = (x, z) => land.heightAt(x, z), sAt = (x, z) => (land.surfaceAt ? land.surfaceAt(x, z) : land.heightAt(x, z));
    await ctx.yield();

    // ---- the lake in the hollow
    const level = hAt(LAKE.x, LAKE.z) + 2.6;
    const lake = W.makeLake({ rng: rng.fork('lake'), light: W.waterLight(sky), level, center: [LAKE.x, LAKE.z], radius: 75, segments: 48,
      depthAt: (x, z) => level - hAt(x, z), deep: '#2a3a52', shallow: '#8a8058', shoreFoam: 0.15, clarity: 0.9, ripple: 0.8 });
    scene.add(lake.object);
    await ctx.yield();

    // ---- the stone ring on the last rise, the portal at its heart
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#8f877a', roughness: 0.95, flatShading: true });
    const stoneGeo = new THREE.BoxGeometry(1, 1, 1, 2, 4, 2);
    { const p = stoneGeo.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 - 0.25 * (y + 0.5))); p.setZ(i, p.getZ(i) * (1 - 0.2 * (y + 0.5))); } stoneGeo.computeVertexNormals(); }
    const end = path.end, stones = new THREE.Group();
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + 0.3, r = 15 + rng.range(-1, 1);
      const x = end.x + Math.cos(a) * r, z = end.z + Math.sin(a) * r;
      if (Math.abs(Math.sin(a)) > 0.92 && Math.cos(a) < 0.3 && Math.sin(a) > 0) continue;   // a gap on the side the route comes in
      const h = rng.range(2.8, 4.6), m = new THREE.Mesh(stoneGeo, stoneMat);
      m.scale.set(rng.range(1, 1.6), h, rng.range(0.6, 0.9)); m.position.set(x, hAt(x, z) + h / 2 - 0.3, z); m.rotation.set(rng.range(-0.06, 0.06), -a, rng.range(-0.06, 0.06));
      stones.add(m);
    }
    scene.add(stones);
    await ctx.yield();

    // ---- grass: a sea of it, combed by the wind
    const wind = flora.makeWind({ direction: [0.8, -0.6], strength: 1.4, speed: 1.0, gustScale: 0.012, gustiness: 0.9 });
    const tmpC = new THREE.Color();
    const grass = await flora.makeGrassAsync({ rng: rng.fork('grass'), path, radius: 90, bias: 1.6, count: Math.round(30000 * detail), width: [1.2, 2.2], height: [0.6, 1.2],
      heightAt: sAt, groundColor: (x, z, y) => groundColor(x, z, y, 1, tmpC), wind, flowers: 0.03, flowerColors: ['#f0cc48', '#e8e4d8', '#c8a0f0'], fade: [80, 110],
      density: (x, z) => { const dl = Math.hypot(x - LAKE.x, (z - LAKE.z) * 0.8); return dl < 62 ? 0 : 1; } }, () => ctx.yield());
    scene.add(grass.object);
    await ctx.yield();

    // ---- creatures
    const light = F.lightFrom(scene);
    const fauna = F.makeFauna(scene, { light, rng: rng.fork('fauna') });
    // the running herd: a long loop across the plain, crossing the route between the lake and the rise
    const run = [[-320, -60], [-150, -10], [60, 10], [260, -60], [320, -200], [140, -260], [-120, -230], [-300, -170]].map(([x, z]) => [x, 0, z]);
    fauna.add(F.makeHerd({ rng: rng.fork('runners'), species: 'horse', count: rng.int(14, 20), mode: 'migrate', gait: 'run', route: run, closed: true, heightAt: hAt, light, spread: [6, 30],
      coat: '#6a4a30', belly: '#5a3e28', legs: '#3a2a1c' }));
    await ctx.yield();
    fauna.add(F.makeHerd({ rng: rng.fork('grazers'), species: 'horse', count: rng.int(6, 9), heightAt: hAt, light, center: [140, 0, 60], radius: 28, path, clear: 14,
      coat: '#8a6a48', belly: '#7a5c3c', legs: '#4a3626' }));
    fauna.add(F.makeWaders({ rng: rng.fork('cranes'), species: 'crane', count: rng.int(4, 7), center: [LAKE.x - 20, level, LAKE.z - 10], radius: 18, level, heightAt: hAt, light }));
    fauna.add(F.makeFlock({ rng: rng.fork('eagles'), species: 'eagles', count: 2, center: [-200, 120, -500], radius: 90, light }));
    fauna.add(F.makeFlock({ rng: rng.fork('larks'), species: 'starlings', count: rng.int(30, 50), center: [60, 25, -120], radius: 60, light }));
    await ctx.yield();

    // ---- air: seed heads and motes drifting with the wind
    const time = { value: 0 }, set = fx.fxGroup(); scene.add(set.object);
    set.add(fx.makeParticles({ rng: rng.fork('seeds'), preset: 'dust', time, count: 260, box: [50, 8, 50], follow: 'xz', center: [0, 3, 0], colors: ['#fff0c8', '#e8d8a8'],
      additive: 0, opacity: 0.35, velocity: [1.2, 0.1, -0.9], intensity: 0.3 }));
    await sky.prewarm(ctx.renderer, null, scene);

    return {
      scene, path, duration: DURATION,
      camera: { fov: 64, near: 0.2, far: 6000, lookAhead: 16, sway: 0.4, bank: 0.1 },
      portal: { shape: 'circle', radius: 3.2, color: '#ffe8b0', glow: 0.9, revealDistance: 260 },
      post: { exposure: 1.0, bloom: { strength: 0.3, radius: 0.6, threshold: 0.92 }, grade: { saturation: 1.02, contrast: 1.04, vignette: 0.26, grain: 0.018 } },
      update(dt, t, camera, u) {
        time.value = t;
        sky.update(dt, t, camera); rig.update(dt, t, camera); land.update(dt, t);
        lake.update(dt, t, camera); grass.update(dt, t, camera); set.update(dt, t, camera);
        fauna.update(dt, t, camera, u);
      },
      dispose() { sky.dispose(); stoneGeo.dispose(); },
    };
  },
};
