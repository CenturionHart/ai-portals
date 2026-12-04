// The visitor, as the shared kit sees them (Explore, src/core/explore.js, keeps these up to date each frame).
// Every creature of the fauna kit reads them in its shader and keeps its distance from the visitor: a bird, fish, insect
// or grazing animal that the visitor comes close to moves off, and drifts back once they have passed. The two uniform
// objects are shared by every creature material, so one write a frame reaches them all.
//   pos:  the visitor's position (the camera), in the coordinates of the world on screen
//   flee: x the radius (metres) inside which a creature gives way, y how strongly (0 turns it off, as in the hands-off ride)
import * as THREE from 'three';
export const PLAYER = {
  pos: { value: new THREE.Vector3(0, -1e9, 0) },
  flee: { value: new THREE.Vector2(1, 0) },
};
