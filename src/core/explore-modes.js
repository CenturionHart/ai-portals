// How each world is travelled in Explore (src/core/explore.js).
//
// The registry already says what kind of place each world is (its media tags in src/worlds/index.js): air, open,
// interior, tiny, water, underwater, space, snow, rail, cable. The mode follows from them:
//   rail or cable      ride    the world is built around a vehicle on a line: drive it (and hop off with E)
//   tiny and air       fly     flown at insect size: the visitor is the bee or the ladybird (V lands)
//   interior or tiny   walk    rooms and small places (even where the ride flew), if there is ground to walk on
//   air                fly     big worlds with height
//   space              float   drifting with thrusters
//   underwater         swim
//   water              fly     a voyage over open water, skimming it
//   interior, tiny, open or snow
//                      walk    on foot, with gravity, eye height taken from how high the route runs above the ground
//   (none)             fly
// A world chosen for walking that has no ground under most of its route is flown instead.
//
// OVERRIDES: a world's own entry, by id, wins over the rule. Fields, all optional:
//   mode    'fly' | 'walk' | 'swim' | 'float' | 'ride'
//   radius  metres the visitor may roam from the route
//   speed   a factor on the mode's usual speed
//   eye     a walker's eye height in metres
//   clock   'player' to keep the world's story tied to how far along its route the visitor is (the ride's way), for a world
//           whose events must not come round on their own
export const OVERRIDES = {
  // e.g. 'attic-railway': { mode: 'walk', radius: 30 },
};

export const MODE_INFO = {
  fly: { name: 'Flying', keys: 'WASD to fly · mouse to look · Space up · C down (onto the ground to land) · Shift faster · V to land', touch: 'Left stick to fly · drag to look · ▲ ▼ up and down · ✈ to land' },
  walk: { name: 'On foot', keys: 'WASD to walk · mouse to look · Space to jump · Shift to run · V to fly', touch: 'Left stick to walk · drag to look · ▲ to jump · ✈ to fly' },
  swim: { name: 'Swimming', keys: 'WASD to swim · mouse to look · Space up · C down · Shift faster', touch: 'Left stick to swim · drag to look · ▲ ▼ up and down' },
  float: { name: 'Drifting', keys: 'WASD to thrust · mouse to look · Space up · C down · you keep drifting', touch: 'Left stick to thrust · drag to look · ▲ ▼ up and down' },
  ride: { name: 'Riding', keys: 'W ahead · S back · mouse to look · E to hop off', touch: 'Stick up to go ahead, down to go back · drag to look · E to hop off' },
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// def: the registry's entry; W: the loaded world; X: what explore.js measured (clearance, groundShare, cruise)
export function modeFor(def, W, X) {
  const o = OVERRIDES[def.id] || {}, L = W.path.length;
  const m = new Set(def.media || W.media || []);
  let mode = o.mode;
  if (!mode) {
    if (m.has('rail') || m.has('cable')) mode = 'ride';
    else if (m.has('tiny') && m.has('air')) mode = 'fly';   // flown at insect size (a bee, a ladybird): the visitor is the flier, and can land with V
    else if ((m.has('interior') || m.has('tiny')) && !m.has('space') && !m.has('underwater') && !m.has('water')) mode = 'walk';   // rooms and small places, even where the ride flew through them
    else if (m.has('air')) mode = 'fly';
    else if (m.has('space')) mode = 'float';
    else if (m.has('underwater')) mode = 'swim';
    else if (m.has('water')) mode = 'fly';   // a voyage on open water: skimming over it, not walking on it
    else if (m.has('interior') || m.has('tiny') || m.has('open') || m.has('snow')) mode = 'walk';
    else mode = 'fly';
    // walking needs ground: under most of the route, and not too far below it
    if (mode === 'walk' && !(X.groundShare >= 0.6 && X.clearance != null && X.clearance < 25)) mode = 'fly';
  }
  const radius = o.radius ?? (mode === 'walk' ? clamp(L * 0.2, 14, 90) : mode === 'ride' ? clamp(L * 0.25, 20, 150) : clamp(L * 0.3, 40, 260));
  return { mode, radius, speed: o.speed ?? 1, eye: o.eye, clock: o.clock };
}
