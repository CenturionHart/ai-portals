// Explore's controls and its few words on screen (src/core/explore.js moves the visitor).
// Desktop: WASD or the arrows to move, the mouse to look (click the picture to hold the pointer, Esc to let it go),
// Space up or jump, C down, Shift faster, E on or off a vehicle, T between Explore and the hands-off Ride.
// Touch: a stick under the left thumb wherever it lands, a drag anywhere else to look, and buttons for up, down and E.
import * as THREE from 'three';
import { MODE_INFO } from '../core/explore-modes.js';

const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyC', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyV', 'KeyQ', 'ControlLeft', 'ControlRight']);
const _v = new THREE.Vector3();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function setupExplore(engine, { toast, coarse, blocked }) {
  const X = engine.explorer, I = X.input, canvas = engine.renderer.domElement;
  const live = () => engine.settings.explore && engine.cur && X.can(engine.cur) && !engine.settings.paused;
  document.body.classList.toggle('explore', !!engine.settings.explore);

  // ---------- the words on screen ----------
  const hud = document.createElement('div'); hud.id = 'xhud';
  hud.innerHTML = '<div id="x-mode"><b></b><span></span></div><div id="x-portal"><div class="x-arrow"></div><span></span></div><div id="x-hint"></div>';
  document.body.appendChild(hud);
  const modeEl = hud.querySelector('#x-mode'), portalEl = hud.querySelector('#x-portal'), arrow = portalEl.querySelector('.x-arrow'), distEl = portalEl.querySelector('span'), hint = hud.querySelector('#x-hint');
  let helpTimer = 0;
  const showHelp = (ms = 7000) => {
    const info = MODE_INFO[X.mode] || MODE_INFO.fly;
    modeEl.querySelector('b').textContent = info.name;
    const land = X.mode === 'fly' && engine.cur?.explore?.mode === 'walk' ? (coarse ? ' · ✈ to walk' : ' · V to walk') : '';
    modeEl.querySelector('span').textContent = (coarse ? info.touch : info.keys) + land;
    modeEl.classList.add('show'); clearTimeout(helpTimer); helpTimer = setTimeout(() => modeEl.classList.remove('show'), ms);
    if (pad) pad.classList.toggle('flying', X.mode !== 'walk' && X.mode !== 'ride');
    if (pad) pad.classList.toggle('vehicle', engine.cur?.explore?.mode === 'ride');
    if (pad) pad.classList.toggle('walker', engine.cur?.explore?.mode === 'walk');
  };
  X.events.enter = () => showHelp();
  X.events.blocked = () => toast('The portal is still opening onto the next world…', 2600);
  X.events.edge = (msg) => toast(msg, 2200);

  // the way to the portal: a marker where it stands in the picture, or at the edge of the picture pointing toward it
  const tick = () => {
    requestAnimationFrame(tick);
    const A = engine.cur, on = live() || (engine.settings.explore && engine.settings.paused && A && X.can(A));
    hud.classList.toggle('on', !!on);
    if (!on) return;
    const cam = engine.camera, d = X.toPortal;
    _v.copy(A.path.end).project(cam);
    const behind = _v.z > 1;
    let x = behind ? -_v.x : _v.x, y = behind ? -_v.y : _v.y;
    const inView = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.88;
    if (!inView) { const k = 0.9 / Math.max(Math.abs(x), Math.abs(y) / 0.95, 1e-3); x *= k; y *= k; if (behind && Math.abs(y) < 0.2) y = -0.85; }
    const w = window.innerWidth, h = window.innerHeight;
    const mx = portalEl.offsetWidth / 2 + 10; portalEl.style.left = clamp((x * 0.5 + 0.5) * w, mx, w - mx) + 'px'; portalEl.style.top = clamp((-y * 0.5 + 0.5) * h, 40, h - 70) + 'px';
    portalEl.classList.toggle('edge', !inView);
    arrow.style.transform = inView ? '' : `rotate(${Math.atan2(x, y)}rad)`;
    const ready = engine.next && engine.next.ready;
    distEl.textContent = (ready ? 'Portal' : 'Portal opening') + ' · ' + (d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1) + ' km');
    // close by, the portal speaks for itself
    portalEl.classList.toggle('near', inView && d < Math.max(12, (A.portal?.boundR || 8) * 2.2));
  };
  requestAnimationFrame(tick);

  // ---------- keyboard ----------
  const down = new Set();
  const typing = (t) => t && (t.tagName === 'INPUT' && t.type !== 'range' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
  const apply = () => {
    const k = (c) => down.has(c);
    I.move.set((k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0), (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0));
    I.up = (k('Space') ? 1 : 0) - (k('KeyC') || k('KeyQ') || k('ControlLeft') || k('ControlRight') ? 1 : 0);
    I.sprint = k('ShiftLeft') || k('ShiftRight');
    if (touchMove) { I.move.copy(touchMove); I.up = touchUp; }
  };
  // the page's own keys (main.js) ask this first: a key Explore uses is Explore's while it is on
  const owns = (e) => live() && MOVE_CODES.has(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target);
  window.addEventListener('keydown', (e) => {
    if (!owns(e)) return;
    e.preventDefault();
    if (e.code === 'Space' && !e.repeat) I.jump = true;
    if (e.code === 'KeyE' && !e.repeat) I.hop = true;
    if (e.code === 'KeyV' && !e.repeat) I.toggle = true;
    down.add(e.code); apply();
  });
  window.addEventListener('keyup', (e) => { down.delete(e.code); apply(); });
  window.addEventListener('blur', () => { down.clear(); apply(); });

  // ---------- mouse ----------
  const SENS = 0.0022;
  if (!coarse) {
    canvas.addEventListener('click', () => { if (live() && document.pointerLockElement !== canvas) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* drag to look instead */ } } });
    let drag = null;
    canvas.addEventListener('mousedown', (e) => { if (document.pointerLockElement !== canvas) drag = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('mouseup', () => { drag = null; });
    window.addEventListener('mousemove', (e) => {
      if (!live()) return;
      if (document.pointerLockElement === canvas) I.look.x += e.movementX * SENS, I.look.y += e.movementY * SENS;
      else if (drag) { I.look.x += (e.clientX - drag.x) * SENS; I.look.y += (e.clientY - drag.y) * SENS; drag.x = e.clientX; drag.y = e.clientY; }
    });
    document.addEventListener('pointerlockchange', () => document.body.classList.toggle('locked', document.pointerLockElement === canvas));
  }

  // ---------- touch ----------
  let pad = null, touchMove = null, touchUp = 0;
  if (coarse) {
    pad = document.createElement('div'); pad.id = 'xpad';
    pad.innerHTML = '<div class="stick"><div class="knob"></div></div><button class="b-up" aria-label="Up">▲</button><button class="b-down" aria-label="Down">▼</button><button class="b-hop" aria-label="Hop on or off">E</button><button class="b-fast" aria-label="Faster">»</button><button class="b-air" aria-label="Fly or walk">✈</button>';
    document.body.appendChild(pad);
    const stick = pad.querySelector('.stick'), knob = pad.querySelector('.knob');
    const R = 56; let stickId = null, lookId = null, sx = 0, sy = 0, lx = 0, ly = 0, moved = 0;
    canvas.addEventListener('touchstart', (e) => {
      if (!live()) return;
      for (const t of e.changedTouches) {
        if (stickId == null && t.clientX < window.innerWidth * 0.4) { stickId = t.identifier; sx = t.clientX; sy = t.clientY; stick.style.left = sx + 'px'; stick.style.top = sy + 'px'; stick.classList.add('on'); knob.style.transform = ''; touchMove = new THREE.Vector2(); moved = 0; }
        else if (lookId == null) { lookId = t.identifier; lx = t.clientX; ly = t.clientY; moved = 0; }
      }
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (!live()) return;
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          let dx = t.clientX - sx, dy = t.clientY - sy; const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; }
          knob.style.transform = `translate(${dx}px, ${dy}px)`; touchMove.set(dx / R, -dy / R); moved += l; apply();
        } else if (t.identifier === lookId) {
          I.look.x += (t.clientX - lx) * 0.005; I.look.y += (t.clientY - ly) * 0.005; moved += Math.abs(t.clientX - lx) + Math.abs(t.clientY - ly); lx = t.clientX; ly = t.clientY;
        }
      }
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) { stickId = null; stick.classList.remove('on'); touchMove = null; apply(); }
        if (t.identifier === lookId) lookId = null;
      }
      // a stick or a look is not a tap: the page's own tap (show or hide the bar) waits for one that did not move
      if (moved > 12) e.stopImmediatePropagation?.();
    };
    canvas.addEventListener('touchend', end); canvas.addEventListener('touchcancel', end);
    const hold = (sel, on, off) => { const b = pad.querySelector(sel); b.addEventListener('touchstart', (e) => { e.preventDefault(); on(); }, { passive: false }); b.addEventListener('touchend', (e) => { e.preventDefault(); off(); }); };
    hold('.b-up', () => { touchUp = 1; I.jump = true; I.up = 1; }, () => { touchUp = 0; I.up = 0; });
    hold('.b-down', () => { touchUp = -1; I.up = -1; }, () => { touchUp = 0; I.up = 0; });
    hold('.b-hop', () => { I.hop = true; }, () => {});
    hold('.b-air', () => { I.toggle = true; }, () => {});
    hold('.b-fast', () => { I.sprint = !I.sprint; pad.querySelector('.b-fast').classList.toggle('on', I.sprint); }, () => {});
  }

  return {
    owns,
    help: () => showHelp(9000),
    set(on) {
      engine.setExplore(on); document.body.classList.toggle('explore', !!on);
      if (!on && document.pointerLockElement) document.exitPointerLock();
      down.clear(); apply();
      if (on) setTimeout(() => showHelp(), 50);
    },
  };
}
