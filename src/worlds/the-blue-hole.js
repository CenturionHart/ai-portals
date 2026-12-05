// THE BLUE HOLE: a swim over a bright shallow reef to the rim of a round sinkhole in the sea floor, and down its
// blue walls into the dark (a new world of this version, made for Explore: see the README). Coral heads and sea grass
// on the shelf, reef fish in clouds over them, a turtle and a pair of mantas cruising the rim, a silver school wheeling
// in the hole's mouth, and the portal glowing deep down the shaft. All the kit's (terrain, underwater light, flora,
// fauna); the hole is no one real place.
//
// THE ROUTE (for the Ride, and the line Explore's region follows): in low over the reef, out over the rim, and down a
// slow spiral inside the hole to the portal 55 m under the surface.
// THE CLOCK: the reef's creatures keep their own time (loops of their own); nothing waits on the visitor.
import * as THREE from 'three';
import { makePath, smoothstep } from '../kit/core.js';
import * as T from '../kit/terrain.js';
import * as Water from '../kit/water.js';
import * as flora from '../kit/flora.js';
import * as F from '../kit/fauna.js';

const DURATION = 60, SHELF = -12, HOLE_R = 70, HOLE_FLOOR = -95;

export default {
  id: 'the-blue-hole',
  name: 'The Blue Hole',
  category: 'ocean',
  weirdness: 0.05,
  media: ['underwater'],
  async build(ctx) {
    const rng = ctx.rng, noise = ctx.noise, detail = ctx.quality?.detail ?? 1;
    const scene = new THREE.Scene();
    const C = (h) => new THREE.Color(h);

    // ---- the floor: a reef shelf, ridged and patched, with the round hole in it
    const baseH = (x, z) => {
      const r = Math.hypot(x, z) + noise.fbm2(x * 0.02, z * 0.02, 3) * 7;
      let h = SHELF + noise.ridged2(x * 0.03, z * 0.03, 3) * 3 + noise.fbm2(x * 0.1, z * 0.1, 2) * 0.6;
      const k = smoothstep(HOLE_R - 6, HOLE_R + 6, r);                           // the rim: a lip, then the wall straight down
      h += 1.5 * Math.exp(-Math.pow((r - HOLE_R - 6) / 6, 2));
      return h * k + (HOLE_FLOOR + (r / HOLE_R) * 12) * (1 - k);
    };
    const cSand = C('#e6dcbc'), cRock = C('#6a6c78'), cDeep = C('#2c3a52'), cWeed = C('#6a8a5a');
    const groundColor = (x, z, h, ny, out) => {
      out.copy(cSand).lerp(cWeed, smoothstep(0.1, 0.6, noise.n2(x * 0.04, z * 0.04)) * 0.35);
      if (ny !== undefined) out.lerp(cRock, smoothstep(0.85, 0.5, ny));
      return out.lerp(cDeep, smoothstep(-25, -70, h));
    };
    // the route: over the reef from the north-east, over the rim, and a spiral down the shaft
    const knots = [[220, -6, 300], [170, -7, 220], [120, -8, 150], [70, -7, 95]];
    for (let i = 1; i <= 10; i++) { const a = Math.atan2(95, 70) + i * 0.42, r = 52 - i * 2.6; knots.push([Math.cos(a) * r, -9 - i * 4.7, Math.sin(a) * r]); }
    const path = makePath(knots);
    const land = await T.makeTerrainAsync({ rng: rng.fork('land'), noise, path, height: baseH, color: groundColor, biome: 'tropical', bounds: [-900, -900, 900, 900],
      cell: 2.5, near: 50, levels: 5, refine: 1, maxTriangles: 60000, palette: { tufts: 0, pebbles: 0.4, cracks: 0, patchAmount: 0 }, skirt: 30 }, () => ctx.yield());
    scene.add(land.object);
    const hAt = (x, z) => land.heightAt(x, z);
    await ctx.yield();

    // ---- the water: noon light from above, rays, motes, the colour going deep blue with depth
    const sunDir = new THREE.Vector3(0.3, 1, 0.2).normalize();
    const water = C('#2aa6c8'), fogCol = C('#1e86ae');
    const light = Water.waterLight('noon', { sunDir, sunColor: '#fff4dc', sunIntensity: 3.2, zenith: '#8fdcec', mid: '#c4f2ee', horizon: '#e6fbf2', fogColor: water });
    const uw = Water.makeUnderwater({ rng: rng.fork('uw'), light, surfaceY: 0, floorY: HOLE_FLOOR, water, deep: '#06224a', fogDensity: 0.014, minBrightness: 0.12,
      rayIntensity: 0.7, rays: { count: 30, range: 200, width: 6, length: 30 },
      particles: { count: Math.round(320 * detail), range: 40, size: 0.05, color: '#dff6ff', glowColor: '#dff6ff', glowFraction: 0.04, glowIntensity: 1.2 },
      bubbles: { count: 80, size: 0.08, sources: [[HOLE_R + 20, SHELF + 0.5, 10], [-30, SHELF + 0.5, HOLE_R + 30]] }, caustics: { scale: 8, intensity: 2, color: '#d8fff0' } });
    scene.add(uw.object);
    // the sun through the surface and the sea's own blue fill, for the floor, the reef and the creatures
    const sun = new THREE.DirectionalLight('#e8fbff', 2.4); sun.position.copy(sunDir).multiplyScalar(200); scene.add(sun, sun.target);
    scene.add(new THREE.HemisphereLight('#9fe4f4', '#d8cfae', 1.3));
    scene.fog = new THREE.FogExp2(fogCol.clone(), 0.014);
    scene.background = fogCol.clone();
    const keepWater = () => { uw.volumeColor.copy(fogCol); uw.fog.color.copy(fogCol); uw.background.copy(fogCol); };
    uw.update(0, 0, null); keepWater();
    const deepFog = C('#06244e'), shallowFog = fogCol.clone(), tmpC = new THREE.Color(), camP = new THREE.Vector3();
    await ctx.yield();

    // ---- the reef's growth, on the shelf only
    const onShelf = (x, z) => (Math.hypot(x, z) > HOLE_R + 8 ? 1 : 0);
    const seaWind = flora.makeWind({ direction: [1, 0.3], speed: 0.4, strength: 2, gustScale: 0.03, gustiness: 0.4 });
    const corals = flora.makeCorals({ rng: rng.fork('corals'), path, heightAt: hAt, count: Math.round(420 * detail), radius: 60, corridor: 5, detail: 1, chunks: 3, cullDistance: 90, density: onShelf });
    scene.add(corals.object);
    await ctx.yield();
    const grass = await flora.makeGrassAsync({ rng: rng.fork('grass'), path, uRange: [0, 0.4], heightAt: hAt, wind: seaWind, count: Math.round(14000 * detail), radius: 40, bias: 1.4,
      flowers: 0, root: '#3e6a48', tip: '#8ad0a0', width: [0.6, 1.1], height: [0.5, 1.1], materialOptions: { caustics: 0.5 }, density: onShelf }, () => ctx.yield());
    scene.add(grass.object);
    const anem = flora.makeAnemones({ rng: rng.fork('anem'), path, heightAt: hAt, count: rng.int(40, 60), radius: 40, corridor: 4, scale: [0.4, 0.9], density: onShelf });
    scene.add(anem.object);
    await ctx.yield();

    // ---- creatures
    const fl = { sunDir, sunColor: '#fff4dc', sunIntensity: 2.4, sky: '#8fdcec', skyIntensity: 1.5, ground: '#e6dcbc', groundIntensity: 1.2 };
    const fauna = [];
    const add = (it) => { fauna.push(it); scene.add(it.object); return it; };
    const reef = [['#ffd91f', '#fff3a0'], ['#2a4cff', '#101018'], ['#ff7a1a', '#ffffff'], ['#18b8a8', '#ff6fa8']];
    for (let i = 0; i < 4; i++) {
      const p = path.pointAt(0.05 + i * 0.09), side = i % 2 ? 1 : -1;
      add(F.makeFishSchool({ rng: rng.fork('reef' + i), species: 'reef', light: fl, center: [p.x + side * rng.range(8, 14), SHELF + rng.range(3, 6), p.z + rng.range(-6, 6)], radius: rng.range(7, 10), height: 2,
        speed: 1.4, size: 0.55, vivid: 1, caustics: 0.4, count: rng.int(120, 180), varieties: [reef[i]] }));
      await ctx.yield();
    }
    add(F.makeFishSchool({ rng: rng.fork('silver'), species: 'mackerel', light: fl, lod: 'low', count: 400, center: [0, -22, 0], radius: 34, height: 6, speed: 3, size: 0.9 }));
    add(F.makeTurtle({ rng: rng.fork('turtle'), light: fl, length: 1.6, shell: '#5a6a34', skin: '#8fa06a', center: [HOLE_R + 30, SHELF + 4, -40], radius: 22, height: 2, speed: 1 }));
    add(F.makeMantaRay({ rng: rng.fork('mantas'), light: fl, count: 2, span: 5.5, spread: [8, 2, 8], center: [0, -16, 0], radius: HOLE_R + 18, height: 3, speed: 1.6 }));
    add(F.makeShark({ rng: rng.fork('shark'), light: fl, length: 2.6, center: [0, -60, 0], radius: 40, height: 6, speed: 1.6 }));
    await ctx.yield();

    return {
      scene, path, duration: DURATION,
      camera: { fov: 64, near: 0.25, far: 900, lookAhead: 18, sway: 0.8, bank: 0.4 },
      portal: { shape: 'circle', radius: 6, color: '#bff5ff', glow: 0.9, revealDistance: 200 },
      post: { exposure: 1.05, bloom: { strength: 0.35, radius: 0.6, threshold: 0.85 }, grade: { saturation: 1.05, contrast: 1.02, vignette: 0.3, grain: 0.02 } },
      update(dt, t, camera, u) {
        // the water darkens and blues with depth
        camP.setFromMatrixPosition(camera.matrixWorld);
        fogCol.copy(shallowFog).lerp(deepFog, smoothstep(-15, -70, camP.y));
        uw.update(dt, t, camera); keepWater(); uw.applyTo(scene, camera);
        land.update(dt, t); corals.update(dt, t, camera); grass.update(dt, t, camera); anem.update(dt, t, camera);
        for (const f of fauna) f.update(dt, t, camera, u);
      },
      dispose() {},
    };
  },
};
