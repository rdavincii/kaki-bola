/** Throwaway: prints, per stride phase, the hips height that would pin the lower foot to the ground. */
import { groundedHipsY, poseState, POSE_PY, POSE_SIZE } from '../../src/art/poses';
const o = new Float32Array(POSE_SIZE);
for (const [state, lean] of [['walk', 0], ['run', 0.1], ['sprint', 0.17]] as const) {
  const pinned: string[] = [], used: string[] = [];
  for (let i = 0; i < 24; i++) {
    const p = (i / 24) * Math.PI * 2;
    poseState(state, o, 0, p);
    pinned.push(groundedHipsY(o, lean).toFixed(3));
    used.push((o[POSE_PY] - groundedHipsY(o, lean)).toFixed(3));
  }
  console.log(state, 'pinned', pinned.join(' '));
  console.log(state, 'air   ', used.join(' '));
}
