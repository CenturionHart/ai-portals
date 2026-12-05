// THE GORGE OF A HUNDRED FALLS: a flight up a deep green gorge whose walls pour with waterfalls, to the tallest of
// them at its head (a new world of this version, made for Explore: see the README). A river runs white along the
// floor, forest stands on both rims, swifts race the walls and mist hangs at every plunge. The kit makes everything
// (terrain, forest, water, fauna, sky); the gorge is no one real place.
//
// THE ROUTE (for the Ride, and the line Explore's region follows): up the middle of the gorge, about 35 m over the
// river, rising to meet the great fall at the head, where the portal hangs in its spray.
// THE CLOCK: falls, river, mist and birds all run on their own; nothing waits on the visitor.
import * as THREE from 'three';
import { makePath, smoothstep, clamp } from '../kit/core.js';
import * as SKY from '../kit/sky.js';
import * as T from '../kit/terrain.js';
import * as W from '../kit/water.js';
import * as flora from '../kit/flora.js';
import * as F from '../kit/fauna.js';
import * as fx from '../kit/fx.js';

const DURATION = 55, RIM = 120, HEAD = -700;

export default {
  id: 'gorge-of-a-hundred-falls',
  name: 'The Gorge of a Hundred Falls',
  category: 'wilderness',
  weirdness: 0.1,
  media: ['air'],
  async build(ctx) {
    const rng = ctx.rng, noise = ctx.noise, detail = ctx.quality?.detail ?? 1;
    const scene = new THREE.Scene();
    const C = (h) => new THREE.Color(h);

    // ---- the light: a high, soft late-morning sun, a little haze in the gorge
    const sky = SKY.makeSky({ rng, preset: 'day', sunElevation: rng.range(38, 52), sunAzimuth: rng.range(150, 210), clouds: { coverage: rng.range(0.3, 0.5) } });
    scene.add(sky.object);
    scene.fog = new THREE.FogExp2(C('#b9d0d8'), 0.0011);
    const rig = SKY.makeLightRig(sky, { intensity: 1, ambient: 1.1, bounce: 0.35 });
    scene.add(rig.object);
    await ctx.yield();

    // ---- the gorge: a plateau cut by a winding gorge that closes at its head in one high wall
    const ph = rng.range(0, 6.28);
    const course = (z) => 55 * Math.sin(z / 300 + ph) + 22 * Math.sin(z / 110 + ph * 2);
    const hills = T.hills({ noise, height: 40, scale: 420, octaves: 4 });
    const far = T.mountains({ noise, height: 380, scale: 800 });
    const wallAt = (x, z) => Math.abs(x - course(z)) + Math.max(0, HEAD - z) * 2.2;   // distance into the gorge's walls (the head closes it)
    const baseH = (x, z) => {
      const d = wallAt(x, z), rough = noise.fbm2(x * 0.03, z * 0.03, 3) * 9;
      let h = (RIM + hills(x, z)) * smoothstep(30, 60, d + rough * 0.6) + rough * smoothstep(20, 50, d);
      if (d < 12) h -= 2.5 * (1 - d / 12);                                   // the river's channel
      const r = Math.hypot(x, z), out = smoothstep(900, 1900, r); if (out > 0) h += Math.max(0, far(x, z)) * out;
      return h;
    };
    const cMoss = C('#4f6f3a'), cGrass = C('#6a8a44'), cRock = C('#6c6a62'), cWet = C('#3c4440'), cSand = C('#a09a80');
    const groundColor = (x, z, h, ny, out) => {
      out.copy(cGrass).lerp(cMoss, smoothstep(-0.2, 0.5, noise.n2(x * 0.01, z * 0.01)));
      if (ny !== undefined) out.lerp(cRock, smoothstep(0.8, 0.55, ny)).lerp(cWet, smoothstep(0.55, 0.3, ny) * 0.5);
      if (h < 3) out.lerp(cSand, 1 - smoothstep(0.5, 3, h));
      return out;
    };
    const knots = [];
    for (let z = 720; z >= HEAD + 60; z -= 90) knots.push([course(z), 34 + 18 * smoothstep(-300, HEAD + 60, z), z]);
    const path = makePath(knots);
    const land = await T.makeTerrainAsync({ rng: rng.fork('land'), noise, path, height: baseH, bounds: [-2400, -2600, 2400, 2400], cell: 4, near: 90, levels: 6, refine: 1, maxTriangles: 70000,
      biome: 'alpine', palette: { tufts: 0.6, pebbles: 0.3, cracks: 0.2, patchAmount: 0 }, color: groundColor, skirt: 40 }, () => ctx.yield());
    scene.add(land.object);
    const hAt = (x, z) => land.heightAt(x, z), sAt = (x, z) => (land.surfaceAt ? land.surfaceAt(x, z) : land.heightAt(x, z));
    await ctx.yield();

    // ---- the river and the falls
    const wl = W.waterLight(sky);
    const rpts = []; for (let z = 900; z >= HEAD - 10; z -= 30) rpts.push([course(z), 0.4, z]);
    const river = W.makeRiver({ rng: rng.fork('river'), light: wl, points: rpts, width: 20, speed: 4.6, foam: 0.6, bankFoam: 0.8, ripple: 1.2, opacity: 0.85, deep: '#1d3a3c', shallow: '#5a8a80' });
    scene.add(river.object);
    const falls = [];
    // a fall leaves the rim where the wall's top is: walked out from the gorge's middle along dir's opposite until the
    // ground is nearly the plateau's own height
    const fall = (x0, z0, dir, width, o = {}) => {
      let x = x0, z = z0;
      for (let k = 0; k < 120; k++) { const h = baseH(x, z), h2 = baseH(x - dir[0] * 12, z - dir[2] * 12); if (h > 0.93 * h2 && h > RIM * 0.7) break; x -= dir[0]; z -= dir[2]; }
      const top = baseH(x, z) + 0.5;
      const f = W.makeWaterfall({ rng: rng.fork('fall' + falls.length), light: wl, top: [x, top, z], height: Math.max(10, top - 0.5), width, dir, launch: 1.6, layers: 4,
        mistCount: Math.round(120 * detail), mistOpacity: 0.26, rainbow: 0.2, poolSize: 1, tint: '#3a6a68', ...o });
      falls.push(f); scene.add(f.object); return f;
    };
    // falls down both walls, off the rim where a side stream would come in
    for (let z = 560; z > HEAD + 120; z -= rng.range(95, 150)) {
      const side = rng.sign();
      fall(course(z), z, [-side, 0, 0], rng.range(6, 12), { pool: false, mist: rng.chance(0.6) });
      await ctx.yield();
    }
    // the great fall at the head, straight ahead of the route's end
    const hx = course(HEAD - 40);
    fall(hx, HEAD, [0, 0, 1], 26, { mistCount: Math.round(260 * detail), mistOpacity: 0.34, rainbow: 0.45, poolSize: 1.6, launch: 2.4 });
    await ctx.yield();

    // ---- the forest on both rims
    const forest = flora.makeForest({ rng: rng.fork('forest'), path, count: Math.round(420 * detail), radius: 260, corridor: 70, spacing: 5, scale: [0.9, 1.6], heightAt: sAt,
      density: (x, z) => (wallAt(x, z) > 78 ? 1 : 0) });
    scene.add(forest.object);
    await ctx.yield();
    const wind = flora.makeWind({ direction: [0.2, 1], strength: 0.8, speed: 0.8 });
    const tmpC = new THREE.Color();
    const ferns = await flora.makeGrassAsync({ rng: rng.fork('banks'), path, radius: 40, bias: 1.2, count: Math.round(12000 * detail), width: [0.8, 1.4], height: [0.5, 1],
      heightAt: sAt, yRange: [0.6, 8], groundColor: (x, z, y) => groundColor(x, z, y, 1, tmpC), wind, flowers: 0.02 }, () => ctx.yield());
    scene.add(ferns.object);
    await ctx.yield();

    // ---- creatures
    const light = F.lightFrom(scene);
    const fauna = F.makeFauna(scene, { light, rng: rng.fork('fauna') });
    fauna.add(F.makeFlock({ rng: rng.fork('swifts'), species: 'swifts', count: rng.int(18, 28), light, along: { path, side: 10, up: 3, lead: 30, from: 0, to: 1, drift: 10 } }));
    fauna.add(F.makeFlock({ rng: rng.fork('swifts2'), species: 'swifts', count: rng.int(20, 30), center: [course(-200), 60, -200], radius: 50, light }));
    fauna.add(F.makeFlock({ rng: rng.fork('eagle'), species: 'eagles', count: 2, center: [course(0) + 120, RIM + 70, 0], radius: 110, light }));
    fauna.add(F.makeWaders({ rng: rng.fork('herons'), species: 'egret', count: rng.int(3, 5), center: [course(300) + 9, 0.4, 300], radius: 10, level: 0.4, heightAt: hAt, light }));
    await ctx.yield();

    // ---- spray in the air
    const time = { value: 0 }, set = fx.fxGroup(); scene.add(set.object);
    set.add(fx.makeParticles({ rng: rng.fork('spray'), preset: 'dust', time, count: 220, box: [60, 20, 60], follow: 'xz', center: [0, 20, 0], colors: ['#ffffff', '#e0f0f0'],
      additive: 0, opacity: 0.25, velocity: [0, -0.4, 0], intensity: 0.3 }));
    await sky.prewarm(ctx.renderer, null, scene);
    const fallSpot = new THREE.Vector3(hx, 60, HEAD - 40);

    return {
      scene, path, duration: DURATION,
      camera: { fov: 64, near: 0.3, far: 6000, lookAhead: 30, sway: 0.6, bank: 0.5 },
      pois: [{ at: [fallSpot.x, fallSpot.y, fallSpot.z], from: 0.7, to: 1, weight: 0.5, fade: 0.3 }],
      portal: { shape: 'circle', radius: 8, color: '#e8fff8', glow: 0.9, revealDistance: 360 },
      post: { exposure: 1.0, bloom: { strength: 0.35, radius: 0.6, threshold: 0.9 }, grade: { saturation: 1.05, contrast: 1.04, vignette: 0.24, grain: 0.016 } },
      update(dt, t, camera, u) {
        time.value = t;
        sky.update(dt, t, camera); rig.update(dt, t, camera); land.update(dt, t);
        river.update(dt, t, camera); for (const f of falls) f.update(dt, t, camera);
        forest.update(dt, t, camera); ferns.update(dt, t, camera); set.update(dt, t, camera);
        fauna.update(dt, t, camera, u);
      },
      dispose() { sky.dispose(); },
    };
  },
};
