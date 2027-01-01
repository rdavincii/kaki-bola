// Throwaway: the one-cap cylinder keeps its top, and car wheels keep the cap that faces out.
import * as THREE from 'three';
import { Batcher } from '../../src/world/batch';
function faces(put: (b: Batcher) => void): string {
  const b = new Batcher();
  put(b);
  const g = new THREE.Group();
  b.build(g);
  const geo = (g.children[0] as THREE.Mesh).geometry;
  const nrm = geo.getAttribute('normal');
  const idx = geo.index!;
  const c: Record<string, number> = { '+x': 0, '-x': 0, '+y': 0, '-y': 0, '+z': 0, '-z': 0 };
  for (let i = 0; i < idx.count; i += 3) {
    const v = idx.getX(i);
    const n = [nrm.getX(v), nrm.getY(v), nrm.getZ(v)];
    n.forEach((a, k) => {
      if (Math.abs(a) > 0.99) c[(a > 0 ? '+' : '-') + 'xyz'[k]]++;
    });
  }
  return `${idx.count / 3} tris ${JSON.stringify(c)}`;
}
const H = Math.PI / 2;
console.log('box on ground     ', faces((b) => b.boxB(1, 0, 0, 0, 1, 1, 1)));
console.log('box raised        ', faces((b) => b.boxB(1, 0, 1, 0, 1, 1, 1)));
console.log('drum on ground    ', faces((b) => b.cyl(1, 0, 0, 0, 1, 1, 1, 8)));
console.log('wheel, +z side    ', faces((b) => b.cyl(1, 0, 1, 0, 1, 1, 1, 8, { rx: H, oneCap: true })));
console.log('wheel, -z side    ', faces((b) => b.cyl(1, 0, 1, 0, 1, 1, 1, 8, { rx: -H, oneCap: true })));
console.log('wheel, +x side    ', faces((b) => b.cyl(1, 0, 1, 0, 1, 1, 1, 8, { rz: -H, oneCap: true })));
console.log('wheel, -x side    ', faces((b) => b.cyl(1, 0, 1, 0, 1, 1, 1, 8, { rz: H, oneCap: true })));
