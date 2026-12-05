// Explore: the visitor travels each world themselves and chooses when to go through its portal.
//
// Every world was built around a flight path (path), with its exit portal at the end of that path. Explore keeps all
// of that and changes who moves the camera:
//   - each world gets a way of travelling (a mode) that fits it: flight for big open worlds and skies, walking for
//     interiors and small worlds, swimming under water, drifting in space, and driving the vehicle on worlds built
//     around a train, tram or cable car (src/core/explore-modes.js picks it; a table there overrides it per world)
//   - the worlds are dressed most richly near their path, so the visitor roams a soft region around it: past its
//     edge they are eased back, never stopped dead
//   - solid things stop the visitor: a ray test against the world's own meshes (three-mesh-bvh, built while the
//     world loads), for the ground under a walker and for whatever lies in the way of any mode
//   - a world that tells a story along its path (most do, through the u they are handed in update) is handed the
//     furthest point of the path the visitor has reached, so its story still unfolds as they move toward the portal
//   - the portal is crossed by moving through its opening, whenever the visitor likes
// The engine (engine.js) asks step() to move the visitor each frame and pose() for the camera; everything else
// (the portal's picture, the blend of the two worlds' colours, the crossing itself) is the engine's as before.
import * as THREE from 'three';
import { MeshBVH } from '../../vendor/three-mesh-bvh/index.module.js';
import { modeFor, MODE_INFO } from './explore-modes.js';
import { PLAYER } from '../kit/player.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion();
const _sph = new THREE.Sphere(), _ray = new THREE.Ray();
const SAMPLES = 240;
// The world's own clock runs this many times slower than the ride did: unhurried, as a place goes about its day
const CLOCK_SLOW = 1.3;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- what is solid ----------
// A mesh is solid when at least one of its materials draws as an opaque surface. Glows, beams, mist, water skins and
// other see-through layers are not; nor are sky domes (seen only from inside) and anything larger than a few km.
function solidMaterial(m) {
  return m && m.visible !== false && !m.transparent && m.depthWrite !== false && m.blending !== THREE.AdditiveBlending && m.side !== THREE.BackSide && !m.isShadowMaterial;
}
function collect(W) {
  const out = [], skip = new Set([W.portal && W.portal.group, ...(W.xwarm || [])]);   // the portal, and the rides and companions that come along with the visitor (src/core/extras.js)
  W.scene.updateMatrixWorld(true);
  const walk = (o) => {
    if (skip.has(o)) return;
    if (o.isMesh && !o.isSkinnedMesh && !o.isBatchedMesh) {
      const g = o.geometry, mats = Array.isArray(o.material) ? o.material : [o.material];
      const pos = g && g.attributes && g.attributes.position;
      if (pos && pos.count >= 3 && !(g.morphAttributes && Object.keys(g.morphAttributes).length) && mats.some(solidMaterial) && !(o.isInstancedMesh && o.count > 4000)) {
        if (!g.boundingSphere) g.computeBoundingSphere();
        const r = g.boundingSphere ? g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() : Infinity;
        if (Number.isFinite(r) && r < 60000 && pos.count < 4e6) out.push(o);   // the ground of a big world can be several km across
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(W.scene);
  return out;
}

// One ray against every solid of the world. Returns the nearest hit as { d, n } (distance, world normal) or null.
class Solids {
  constructor(list) {
    this.list = list; this.rc = new THREE.Raycaster(); this.rc.firstHitOnly = true; this.hits = [];
    this.inst = new THREE.Matrix4(); this.proxy = { matrixWorld: new THREE.Matrix4(), material: null };
    this.was = new Map(); this.camWas = null; this.follow = new Map();
  }
  // Things a world carries along with the camera (the visitor's own boat, kite or cockpit, a sea that follows the eye) are
  // not obstacles: they would stand in the visitor's way wherever they went. Each frame, a solid that has moved just as
  // the camera did is counted, and after a few such frames it is set aside for good.
  watch(cam) {
    const c = cam.position;
    if (this.camWas) {
      const cx = c.x - this.camWas.x, cy = c.y - this.camWas.y, cz = c.z - this.camWas.z, cl = Math.hypot(cx, cy, cz);
      if (cl > 0.02) {
        let drop = false;
        for (const o of this.list) {
          const e = o.matrixWorld.elements, w = this.was.get(o);
          if (w) {
            const dx = e[12] - w[0] - cx, dy = e[13] - w[1] - cy, dz = e[14] - w[2] - cz;
            if (Math.hypot(dx, dy, dz) < cl * 0.1) { const n = (this.follow.get(o) || 0) + 1; this.follow.set(o, n); if (n >= 3) drop = true; }
            else this.follow.set(o, 0);
          }
        }
        if (drop) this.list = this.list.filter((o) => (this.follow.get(o) || 0) < 3);
      }
    }
    for (const o of this.list) { const e = o.matrixWorld.elements, w = this.was.get(o) || [0, 0, 0]; w[0] = e[12]; w[1] = e[13]; w[2] = e[14]; this.was.set(o, w); }
    (this.camWas || (this.camWas = new THREE.Vector3())).copy(c);
  }
  cast(origin, dir, far, out = { d: 0, n: new THREE.Vector3() }) {
    const rc = this.rc; rc.set(origin, dir); rc.near = 0; rc.far = far;
    let best = Infinity, bo = null, bm = null, bf = null;
    for (const o of this.list) {
      if (!o.visible || !o.parent) continue;
      const bt = o.geometry.boundsTree; if (!bt) continue;
      const g = o.geometry;
      if (o.isInstancedMesh) {
        // each instance in turn, first by its bounding sphere
        const P = this.proxy; P.material = o.material;
        for (let i = 0, n = o.count; i < n; i++) {
          o.getMatrixAt(i, this.inst); P.matrixWorld.multiplyMatrices(o.matrixWorld, this.inst);
          _sph.copy(g.boundingSphere).applyMatrix4(P.matrixWorld);
          if (!rc.ray.intersectsSphere(_sph) || rc.ray.distanceSqToPoint(_sph.center) > _sph.radius * _sph.radius) continue;
          if (_sph.center.distanceTo(origin) - _sph.radius > Math.min(far, best)) continue;
          this.hits.length = 0; bt.raycastObject3D(P, rc, this.hits);
          const h = this.hits[0];
          if (h && h.distance < best) { best = h.distance; bf = h.face; bm = (bm || new THREE.Matrix4()).copy(P.matrixWorld); bo = o; }
        }
      } else {
        _sph.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
        if (_sph.center.distanceTo(origin) - _sph.radius > Math.min(far, best)) continue;
        if (!rc.ray.intersectsSphere(_sph)) continue;
        this.hits.length = 0; bt.raycastObject3D(o, rc, this.hits);
        const h = this.hits[0];
        if (h && h.distance < best) { best = h.distance; bf = h.face; bm = (bm || new THREE.Matrix4()).copy(o.matrixWorld); bo = o; }
      }
    }
    if (!bo || !(best <= far)) return null;
    out.d = best;
    if (bf && bf.normal) { out.n.copy(bf.normal).transformDirection(bm); if (out.n.dot(dir) > 0) out.n.negate(); }
    else out.n.copy(dir).negate();
    return out;
  }
}

// ---------- the explorer ----------
export class Explorer {
  constructor(engine) {
    this.e = engine;
    this.W = null; this.u = 0; this.mode = 'fly';
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.yaw = 0; this.pitch = 0;
    this.input = { move: new THREE.Vector2(), up: 0, sprint: false, slow: false, look: new THREE.Vector2(), jump: false, hop: false, toggle: false };
    this.onGround = false; this.carry = null; this.resync = false; this.blocked = 0; this.toPortal = Infinity;
    this.events = { enter: () => {}, blocked: () => {}, edge: () => {} };
    this._hit = { d: 0, n: new THREE.Vector3() }; this._hit2 = { d: 0, n: new THREE.Vector3() };
    this._safe = new THREE.Vector3(); this._portalLocal = new THREE.Vector3(); this._prevLocal = new THREE.Vector3();
  }

  can(W) { return !!(W && W.explore && !W.def.antechamber); }

  // While a world loads (engine._load, before its shaders are warmed): its solids, its path's samples, its way of travelling
  // and the size of its region. Each solid's ray structure is built in its own slice of time.
  async prepare(W, slice) {
    const t0 = performance.now(), path = W.path, L = path.length, X = { samples: new Float32Array((SAMPLES + 1) * 3) };
    for (let i = 0; i <= SAMPLES; i++) { path.posAtDist((i / SAMPLES) * L, _v); X.samples[i * 3] = _v.x; X.samples[i * 3 + 1] = _v.y; X.samples[i * 3 + 2] = _v.z; }
    const list = collect(W), built = new Set();
    for (const o of list) {
      const g = o.geometry; if (built.has(g) || g.boundsTree) { built.add(g); continue; }
      const tb = performance.now();
      try { g.boundsTree = new MeshBVH(g, { indirect: true, maxLeafSize: 12 }); built.add(g); } catch (e) { /* this one is left out */ }
      X.longest = Math.max(X.longest || 0, Math.round(performance.now() - tb));
      await slice();
    }
    X.solids = new Solids(list.filter((o) => o.geometry.boundsTree));
    // what the ride's own route passes through (a painted sky in a doorway, a cloud bank, a veil, a sheet of glass, the
    // plane of a picture it dives into) is passable: the visitor goes through wherever the ride went
    {
      const one = new Solids([]), S = X.samples, a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
      const through = new Set();
      for (const o of X.solids.list) {
        await slice();
        one.list[0] = o;
        for (let i = 0; i < SAMPLES && !through.has(o); i++) {
          a.set(S[i * 3], S[i * 3 + 1], S[i * 3 + 2]); b.set(S[i * 3 + 3], S[i * 3 + 4], S[i * 3 + 5]);
          const l = d.copy(b).sub(a).length(); if (l < 1e-4) continue; d.divideScalar(l);
          if (one.cast(a, d, l, this._hit) || one.cast(b, d.negate(), l, this._hit)) through.add(o);
        }
      }
      if (through.size) X.solids.list = X.solids.list.filter((o) => !through.has(o));
      X.through = through.size;
    }
    // what the world itself carries along with the camera (its own boat, wings or cockpit): moved with a stand-in camera
    // to two places, whatever moves just as far is set aside (and Solids.watch catches any that only start later)
    try {
      const up = W.world && W.world.update, cam = this.e.camera.clone(), at = [];
      if (up) {
        const run = (p) => { path.posAtDist(L * 0.5, cam.position); cam.position.add(p); path.tangentAtDist?.(L * 0.5, _w); cam.lookAt(_v.copy(cam.position).add(_w)); cam.updateMatrixWorld(true); up.call(W.world, 0, W.time || 0, cam, 0.5); W.scene.updateMatrixWorld(true); return X.solids.list.map((o) => [o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14]]); };
        const a = run(_v.set(0, 0, 0)); await slice(); const b = run(_v2.set(17, 9, -13));
        X.solids.list = X.solids.list.filter((o, i) => Math.hypot(b[i][0] - a[i][0] - 17, b[i][1] - a[i][1] - 9, b[i][2] - a[i][2] + 13) > 2);
        // and what the world moves, opens or takes away as its story goes on (a gate that opens at one moment, a ship
        // that sails off): with the story on its own clock, such a thing would hold the visitor up until its moment came
        // round again, so it is not an obstacle either
        const snap = () => X.solids.list.map((o) => { let v = true; for (let q = o; q; q = q.parent) if (!q.visible) { v = false; break; } return [v, ...o.matrixWorld.elements]; });
        const at = (u) => { path.posAtDist(L * u, cam.position); path.tangentAtDist?.(L * u, _w); cam.lookAt(_v.copy(cam.position).add(_w)); cam.updateMatrixWorld(true); up.call(W.world, 0, W.time || 0, cam, u); W.scene.updateMatrixWorld(true); return snap(); };
        await slice();
        const ref = at(0), moved = new Set();
        for (const u of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
          await slice();
          const now = at(u);
          X.solids.list.forEach((o, i) => { const r0 = ref[i], r1 = now[i]; if (r0[0] !== r1[0]) { moved.add(o); return; } for (let k = 1; k < 17; k++) if (Math.abs(r0[k] - r1[k]) > 1e-3 * (1 + Math.abs(r0[k]))) { moved.add(o); return; } });
        }
        X.moving = moved.size;
        if (moved.size) X.solids.list = X.solids.list.filter((o) => !moved.has(o));
        run(_v.set(0, 0, 0)); up.call(W.world, 0, W.time || 0, cam, 0);
      }
    } catch (e) { /* the world would not be moved this way: Solids.watch is left to find them */ }
    // a big mesh that is over the route (a dome of sky, a cloud deck drawn as a solid) is not something to stand on or bump into
    const big = X.solids.list.filter((o) => o.geometry.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() >= 2500);
    if (big.length) {
      const over = new Map(big.map((o) => [o, 0])), one = new Solids([]);
      for (let i = 1; i < 12; i++) {
        path.posAtDist((i / 12) * L, _v);
        for (const o of big) { one.list[0] = o; if (one.cast(_v, _w.set(0, 1, 0), 1e5, this._hit)) over.set(o, over.get(o) + 1); }
      }
      X.solids.list = X.solids.list.filter((o) => !(over.get(o) > 5));
    }
    // the ground under the route: how high the route runs above it (the walker's eye height comes from it), and how much of
    // the route has ground under it at all
    const clear = []; let found = 0;
    for (let i = 1; i < 12; i++) {
      path.posAtDist((i / 12) * L, _v);
      const h = X.solids.cast(_v, _w.set(0, -1, 0), 400, this._hit);
      if (h) { found++; clear.push(h.d); }
    }
    clear.sort((a, b) => a - b);
    X.clearance = clear.length ? clear[clear.length >> 1] : null;
    X.groundShare = found / 11;
    X.cruise = clamp(L / Math.max(1, W.duration), 0.5, 120);
    const pick = modeFor(W.def, W, X);
    X.mode = pick.mode; X.radius = pick.radius; X.speed = pick.speed; X.clock = pick.clock;
    X.eye = clamp(pick.eye ?? (X.clearance != null ? X.clearance : 1.7), 0.08, 1.8);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i <= SAMPLES; i++) { const y = X.samples[i * 3 + 1]; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    X.minY = minY; X.maxY = maxY;
    X.ms = Math.round(performance.now() - t0);
    W.explore = X;
  }

  // the nearest of the path's samples to p: sets this._near (point) and returns [index, distance]
  _nearest(X, p, flat) {
    const s = X.samples; let best = Infinity, bi = 0;
    for (let i = 0; i <= SAMPLES; i++) {
      const dx = s[i * 3] - p.x, dy = flat ? 0 : s[i * 3 + 1] - p.y, dz = s[i * 3 + 2] - p.z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; bi = i; }
    }
    (this._near || (this._near = new THREE.Vector3())).set(s[bi * 3], s[bi * 3 + 1], s[bi * 3 + 2]);
    return [bi, Math.sqrt(best)];
  }

  // starting in world W: from the opening the visitor came through, or (the first world, or explore switched on) from the camera
  _enter(W, cam, camQuat) {
    const X = W.explore; this.W = W; this.mode = X.mode; this.u = 0; this.reach = 0; this.clock = 0; this.held = 0; this.told = false; this.onGround = false; this.blocked = 0;
    if (this.carry && this.carry.W !== W) this.carry = null;
    if (this.carry) {
      const c = this.carry; this.carry = null;
      // through the opening: the same place in the new world's entry, kept inside the opening and never below its foot
      const hx = c.hx;
      _v.copy(c.local); _v.z = Math.min(_v.z, 0);
      _v.x = clamp(_v.x, -hx, hx); _v.y = clamp(_v.y, -1, hx);
      this.pos.copy(_v).applyMatrix4(W.entry);
      this.vel.copy(c.vel).applyQuaternion(c.turn);
      _e.setFromQuaternion(camQuat, 'YXZ'); this.yaw = _e.y; this.pitch = _e.x;
    } else {
      if (this.resync) this.pos.copy(cam.position); else W.path.posAtDist(Math.max(0, W.dist), this.pos);
      this.vel.set(0, 0, 0);
      _e.setFromQuaternion(camQuat, 'YXZ'); this.yaw = _e.y; this.pitch = clamp(_e.x, -1.4, 1.4);
    }
    this.resync = false;
    if (this.mode === 'ride') { this.rideDist = Math.max(0, this._nearest(X, this.pos)[0] / SAMPLES * W.path.length); this.vel.set(0, 0, 0); }
    // a fast world's speed is not carried into a slow one
    const top = this._top(X); if (this.vel.length() > top) this.vel.setLength(top);
    this._safe.copy(this.pos);
    this._local(W, this.pos, this._prevLocal);
    this.events.enter(W, this.mode, X);
  }

  _top(X) {
    const s = this.input.sprint ? 2.6 : this.input.slow ? 0.35 : 1;
    switch (this.mode) {
      case 'walk': return Math.max(0.6, X.eye * 2.2, X.cruise * 0.35) * X.speed * s;
      case 'swim': return X.cruise * 0.55 * X.speed * s;
      case 'float': return X.cruise * 0.8 * X.speed * s;
      default: return X.cruise * X.speed * s;
    }
  }
  _local(W, p, out) { return out.copy(p).applyMatrix4(W.exitInv); }

  // Moves the visitor one step of dt in world A (the world on screen), B the next world (or null while it is still
  // being made). Returns 'cross' when the visitor has gone through the opening and B is ready.
  step(dt, A, B, cam, camQuat) {
    if (this.W !== A || this.resync) this._enter(A, cam, camQuat);
    A.explore.solids.watch(cam);
    const X = A.explore, I = this.input;
    // looking: the look gathered since the last frame
    this.yaw -= I.look.x; this.pitch = clamp(this.pitch - I.look.y, -1.45, 1.45); I.look.set(0, 0);
    if (dt > 0) {
      if (I.hop) { I.hop = false; this._hop(A); }
      if (I.toggle) { I.toggle = false; this._toggle(A); }
      const m = this.mode;
      if (m === 'ride') this._ride(dt, A);
      else if (m === 'walk') {
        this._walk(dt, A);
        // held up on foot (a wall too high to step, a ditch too deep to climb out of): say once how to get past it
        const pushing = I.move.lengthSq() > 0.25, slow = Math.hypot(this.vel.x, this.vel.z) < this._top(X) * 0.1;
        this.held = pushing && slow ? (this.held || 0) + dt : 0;
        if (this.held > 2 && !this.told) { this.told = true; this.events.edge('Stuck? Press V to fly over it (✈ on touch)'); }
      }
      else this._fly(dt, A);
      this._bounds(dt, A);
    }
    I.jump = false;
    // how far along the route the visitor has come (reach only ever goes forward)
    const [i] = this._nearest(X, this.pos, false), here = i / SAMPLES;
    this.reach = Math.max(this.reach, here);
    // THE WORLD'S OWN TIME. A world animates its creatures, people and events by u, the point of its route the ride had
    // reached. Here u runs on the world's own clock instead, at its own pace and over and over, whatever the visitor does,
    // so flocks cross, crowds move and events come round on their own. Two exceptions: on a vehicle the world is told where
    // the vehicle is (it draws it there), and near the portal it is told where the visitor is, so whatever a world stages
    // at its portal (a gate that opens, a light that comes up) is there as they arrive.
    if (dt > 0) { this.clock += dt * (A.pace ? A.pace(this.clock) : 1) / (Math.max(5, A.duration) * CLOCK_SLOW); if (this.clock >= 1) this.clock -= 1; }
    if (X.clock === 'player') this.u = this.reach;
    else if (this.mode === 'ride') this.u = clamp(this.rideDist / A.path.length, 0, 1);
    else { const w = smooth(0.8, 0.95, here); this.u = this.clock + (here - this.clock) * w; }
    // creatures keep their distance from the visitor (src/kit/player.js): further in a big world than in a small one
    PLAYER.pos.value.copy(this.pos);
    PLAYER.flee.value.set(this.mode === 'walk' ? Math.max(2.5, X.eye * 4) : clamp(X.cruise * 0.7, 4, 30), 0.9);
    // the opening: crossed from its front, inside its outline (a walker or swimmer below it may go in under it too, since
    // a route usually meets its portal some way above the ground)
    const P = A.portal, loc = this._local(A, this.pos, this._portalLocal), prev = this._prevLocal;
    const L = A.path.length;
    this.toPortal = this.pos.distanceTo(A.path.end);
    A.dist = clamp(L - this.toPortal, 0, L - 0.01);
    this.e.speed = this.vel.length();
    let crossed = false;
    // (or pressed up against its face: a portal set into a wall or a page has that wall right behind its opening, which
    // would otherwise stop the visitor a hand's breadth short)
    const face = P ? Math.min(1, P.hx * 0.2) : 0;
    if (P && prev.z > 0 && (loc.z <= 0 || (loc.z < face && this.input.move.lengthSq() > 0.1 && prev.z - loc.z < 0.02))) {
      const hx = P.hx * 1.08, hy = P.hy * 1.08, low = this.mode === 'walk' || this.mode === 'ride' ? -Infinity : -hy;
      const inside = P.shape === 'circle' && this.mode !== 'walk' ? Math.hypot(loc.x, loc.y) < hx : Math.abs(loc.x) < hx && loc.y < hy && loc.y > low;
      if (inside) {
        if (B) crossed = true;
        else {
          // not ready yet: the opening holds the visitor at its face
          loc.z = 0.05; this.pos.copy(loc).applyMatrix4(A.exit); this.vel.multiplyScalar(0.2);
          if (!this.blocked) this.events.blocked(); this.blocked = 1;
        }
      }
    }
    if (crossed) {
      this.carry = { local: loc.clone(), vel: this.vel.clone(), turn: new THREE.Quaternion(), hx: P.hx, W: B };
      _m.multiplyMatrices(B.entry, A.exitInv); _m.decompose(_v, this.carry.turn, _w);
      prev.set(0, 0, 1);
      return 'cross';
    }
    prev.copy(loc);
    return null;
  }

  pose(A, cam, camQuat, outPos, outQuat) {
    if (this.W !== A) this._enter(A, cam, camQuat);
    outPos.copy(this.pos);
    _e.set(this.pitch, this.yaw, 0, 'YXZ'); outQuat.setFromEuler(_e);
  }

  // where the visitor faces: forward with the pitch (fly) or flat (walk); right is always flat
  _dirs(flat) {
    _f.set(0, 0, -1).applyEuler(_e.set(flat ? 0 : this.pitch, this.yaw, 0, 'YXZ'));
    _r.set(1, 0, 0).applyEuler(_e.set(0, this.yaw, 0, 'YXZ'));
  }

  // moves by v * dt, sliding along whatever is in the way; radius: how close to a surface the visitor may come
  _move(X, v, dt, radius) {
    let len = v.length() * dt; if (len < 1e-6) return;
    _w.copy(v).normalize();
    for (let k = 0; k < 3 && len > 1e-6; k++) {
      const h = X.solids.cast(this.pos, _w, len + radius, this._hit);
      if (!h) { this.pos.addScaledVector(_w, len); return; }
      const go = Math.max(0, h.d - radius); this.pos.addScaledVector(_w, go); len -= go;
      // slide: the rest of the move and the velocity both lose their part into the surface
      const into = v.dot(h.n); if (into < 0) v.addScaledVector(h.n, -into);
      _w.addScaledVector(h.n, -_w.dot(h.n)); const l = _w.length(); if (l < 1e-4) return; _w.multiplyScalar(1 / l);
      len *= l * 0.9;
    }
  }

  _fly(dt, A) {
    const X = A.explore, I = this.input, m = this.mode, top = this._top(X);
    this._dirs(false);
    _v.set(0, 0, 0).addScaledVector(_f, I.move.y).addScaledVector(_r, I.move.x).addScaledVector(UP, I.up);
    if (_v.lengthSq() > 1) _v.normalize();
    _v.multiplyScalar(top);
    if (m === 'float') {
      // drifting: thrust adds to the drift, which dies away only slowly
      this.vel.addScaledVector(_v, dt * 0.9); this.vel.multiplyScalar(Math.exp(-dt * (_v.lengthSq() > 0 ? 0.25 : 0.6)));
      if (this.vel.length() > top * 1.2) this.vel.setLength(top * 1.2);
    } else {
      const k = m === 'swim' ? 1.6 : 2.8;
      this.vel.lerp(_v, 1 - Math.exp(-dt * k));
      if (m === 'swim') this.vel.y += Math.sin(this.e.time * 0.9) * 0.02 * X.cruise * dt;   // a slow bob
    }
    const radius = clamp(X.cruise * 0.12, 0.25, 3);
    this._move(X, this.vel, dt, radius);
    // keep clear of the ground under the visitor
    const clearance = radius * 1.6, h = X.solids.cast(this.pos, _n.set(0, -1, 0), clearance, this._hit2);
    if (h && h.d < clearance) {
      this.pos.y += clearance - h.d; if (this.vel.y < 0) this.vel.y *= 0.3;
      // flying down onto the ground (C held, nothing steep): touch down and walk
      if (m === 'fly' && I.up < -0.5 && h.n.y > 0.6) this._land(A);
    }
  }

  _walk(dt, A) {
    const X = A.explore, I = this.input, eye = X.eye, top = this._top(X);
    const g = 9.8 * clamp(eye / 1.6, 0.25, 1.2), step = eye * 0.35;
    this._dirs(true);
    _v.set(0, 0, 0).addScaledVector(_f, I.move.y).addScaledVector(_r, I.move.x);
    if (_v.lengthSq() > 1) _v.normalize();
    _v.multiplyScalar(top);
    const k = this.onGround ? 10 : 1.5;
    this.vel.x += (_v.x - this.vel.x) * (1 - Math.exp(-dt * k));
    this.vel.z += (_v.z - this.vel.z) * (1 - Math.exp(-dt * k));
    if ((I.jump || I.up > 0.5) && this.onGround) { this.vel.y = Math.sqrt(2 * g * eye * 0.7); this.onGround = false; }
    this.vel.y = Math.max(this.vel.y - g * dt, -Math.max(12, X.cruise * 1.5));   // a long drop after landing from high up stays quick but sane
    // sideways: blocked at the knee (above a step) and at the head
    const radius = clamp(eye * 0.3, 0.06, 0.45);
    _n.set(this.vel.x, 0, this.vel.z);
    if (_n.lengthSq() > 1e-8) {
      const y0 = this.pos.y, bx = this.pos.x, bz = this.pos.z;
      this.pos.y = y0 - eye + step + radius;
      this._move(X, _n, dt, radius);
      this.pos.y = y0;
      // the head must be free too
      const dx = this.pos.x - bx, dz = this.pos.z - bz, l = Math.hypot(dx, dz);
      this.pos.x = bx; this.pos.z = bz;
      if (l > 1e-6) {
        _n.set(dx / l, 0, dz / l);
        const h = X.solids.cast(this.pos, _n, l + radius, this._hit2);
        const go = h ? Math.max(0, h.d - radius) : l;
        this.pos.x += _n.x * go; this.pos.z += _n.z * go;
      }
      this.vel.x = (this.pos.x - bx) / dt; this.vel.z = (this.pos.z - bz) / dt;
    }
    // up and down: the ground under the visitor, stepped onto and followed down a slope
    this.pos.y += this.vel.y * dt;
    const reach = eye + step + Math.max(0, -this.vel.y * dt) + (this.onGround ? step : 0);
    _w.set(this.pos.x, this.pos.y + step, this.pos.z);
    const h = X.solids.cast(_w, _n.set(0, -1, 0), reach + step, this._hit);
    let floor = h ? _w.y - h.d : -Infinity;
    // where there is no ground (a world with no floor under part of its route): the route's own height, less the eye height
    // (only where there is nothing at all below: with ground further down, the visitor falls to it)
    if (!h && !X.solids.cast(_w, _n.set(0, -1, 0), 2000, this._hit2)) { this._nearest(X, this.pos, true); floor = this._near.y - (X.clearance ?? eye); if (this.pos.y - eye > floor + reach) floor = -Infinity; }
    if (this.pos.y - eye <= floor + 1e-3 && this.vel.y <= 0) { this.pos.y = floor + eye; this.vel.y = 0; this.onGround = true; }
    else if (this.onGround && this.pos.y - eye - floor < step && this.vel.y <= 0) { this.pos.y = floor + eye; this.vel.y = 0; }
    else this.onGround = false;
    // the ceiling
    if (this.vel.y > 0) { const c = X.solids.cast(this.pos, _n.set(0, 1, 0), radius + this.vel.y * dt, this._hit2); if (c) this.vel.y = 0; }
    if (this.onGround) this._safe.copy(this.pos);
    // fallen out of the world: back to the last firm ground
    if (this.pos.y < X.minY - 300) { this.pos.copy(this._safe); this.vel.set(0, 0, 0); }
  }

  // on the vehicle: the throttle moves it along its line, the visitor looks where they like
  _ride(dt, A) {
    const X = A.explore, I = this.input, L = A.path.length;
    const target = I.move.y * X.cruise * X.speed * (I.sprint ? 2.2 : 1);
    this.rideV = (this.rideV || 0) + (target - (this.rideV || 0)) * (1 - Math.exp(-dt * 1.2));
    this.rideDist = clamp(this.rideDist + this.rideV * dt, 0, L + 2);
    A.path.posAtDist(this.rideDist, _v);
    this.vel.copy(_v).sub(this.pos).divideScalar(Math.max(dt, 1e-4));
    this.pos.copy(_v);
  }

  // E: off the vehicle (on foot where there is ground under the route, else in flight), or back on where it passes close
  _hop(A) {
    const X = A.explore;
    if (this.mode === 'ride') { this.mode = X.groundShare > 0.6 && X.clearance != null && X.clearance < 25 ? 'walk' : 'fly'; this.rideV = 0; this.events.enter(A, this.mode, X); return; }
    if (X.mode !== 'ride') return;
    const [i, d] = this._nearest(X, this.pos, false);
    if (d < Math.max(4, X.cruise * 0.6)) { this.mode = 'ride'; this.rideDist = (i / SAMPLES) * A.path.length; this.rideV = 0; this.vel.set(0, 0, 0); this.events.enter(A, this.mode, X); }
    else this.events.edge('Get closer to the line to climb back on');
  }

  // V: on foot, take to the air (and back down again); a walker is never kept from a portal the route reaches only by air
  // V in a flying world: land, wherever there is ground below (the visitor drops onto it), and take off again
  _toggle(A) {
    const X = A.explore;
    if (this.mode === 'walk') this.mode = 'fly';
    else if (this.mode === 'fly' && (X.mode === 'walk' || X.mode === 'fly')) {
      if (!X.solids.cast(this.pos, _n.set(0, -1, 0), 1000, this._hit2)) { this.events.edge('No ground below to land on'); return; }
      this._land(A);
      return;
    } else return;
    this.events.enter(A, this.mode, X);
  }
  _land(A) { this.mode = 'walk'; this.onGround = false; this.vel.x *= 0.5; this.vel.z *= 0.5; this.vel.y = Math.min(this.vel.y, 0); this.events.enter(A, this.mode, A.explore); }

  // the soft edge of the region: past 85% of the radius the visitor is eased back toward the route, and never past 115%
  _bounds(dt, A) {
    if (this.mode === 'ride') return;
    const X = A.explore, R = X.radius, flat = this.mode === 'walk';
    const [, d] = this._nearest(X, this.pos, flat);
    const soft = R * 0.85;
    if (d > soft) {
      _v.copy(this._near).sub(this.pos); if (flat) _v.y = 0; _v.normalize();
      const over = d - soft;
      this.pos.addScaledVector(_v, Math.min(over, over * dt * 3 + (d > R * 1.15 ? d - R * 1.15 : 0)));
      const into = this.vel.dot(_v); if (into < 0) this.vel.addScaledVector(_v, -into * Math.min(1, dt * 4));
      if (!this._edgeSaid) { this._edgeSaid = true; this.events.edge('The world thins out here'); setTimeout(() => (this._edgeSaid = false), 8000); }
    }
    // a ceiling over flying worlds, a little above the highest point of the route plus the radius
    if (!flat) { const top = X.maxY + R * 0.7; if (this.pos.y > top) { this.pos.y += (top - this.pos.y) * Math.min(1, dt * 3); if (this.vel.y > 0) this.vel.y *= 0.5; } }
  }

  info() { return MODE_INFO[this.mode]; }
}
