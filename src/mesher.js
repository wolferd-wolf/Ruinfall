// Greedy mesher emitting separate corner AO so shader applies crisp AO on structures/props without slope corduroy.
import { PALETTE } from './biomes.js';
const AO_BYTE = [150, 188, 224, 255];

export function mesh({ data, sx, sy, sz }) {
  const dim = [sx, sy, sz], stride = [1, sx * sz, sx];
  const pos = [], nor = [], col = [], aoBuf = [], ind = [];
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3, nu = dim[u] - 2, nv = dim[v] - 2;
    const sd = stride[d], su = stride[u], sv = stride[v];
    const mask = new Int32Array(nu * nv);
    for (const dir of [1, -1]) for (let slice = 1; slice < dim[d] - 1; slice++) {
      let any = false;
      for (let b = 0; b < nv; b++) for (let a = 0; a < nu; a++) {
        const c = slice * sd + (a + 1) * su + (b + 1) * sv;
        let key = 0;
        if (data[c] && !data[c + dir * sd]) {
          const f = c + dir * sd;
          key = data[c];
          for (let q = 0; q < 4; q++) {
            const du = q === 1 || q === 2 ? su : -su, dv = q >= 2 ? sv : -sv;
            const s1 = data[f + du] ? 1 : 0, s2 = data[f + dv] ? 1 : 0;
            const ao = s1 && s2 ? 0 : 3 - s1 - s2 - (data[f + du + dv] ? 1 : 0);
            key |= ao << (8 + q * 2);
          }
          any = true;
        }
        mask[a + b * nu] = key;
      }
      if (!any) continue;
      for (let b = 0; b < nv; b++) for (let a = 0; a < nu; a++) {
        const key = mask[a + b * nu];
        if (!key) continue;
        const ao = [0, 1, 2, 3].map(q => (key >> (8 + q * 2)) & 3);
        let w = 1, h = 1;
        if (ao[0] === ao[1] && ao[1] === ao[2] && ao[2] === ao[3]) {
          while (a + w < nu && mask[a + w + b * nu] === key) w++;
          grow: for (; b + h < nv; h++) for (let k = 0; k < w; k++) if (mask[a + k + (b + h) * nu] !== key) break grow;
        }
        for (let j = 0; j < h; j++) mask.fill(0, a + (b + j) * nu, a + (b + j) * nu + w);
        const base = pos.length / 3, c = PALETTE[key & 255];
        [[0, 0], [w, 0], [w, h], [0, h]].forEach(([du, dv], q) => {
          const p = [0, 0, 0];
          p[d] = slice + (dir > 0 ? 1 : 0); p[u] = a + 1 + du; p[v] = b + 1 + dv;
          pos.push(p[0] - 1, p[1], p[2] - 1);
          nor.push(d === 0 ? dir * 127 : 0, d === 1 ? dir * 127 : 0, d === 2 ? dir * 127 : 0);
          col.push(c[0], c[1], c[2]);
          aoBuf.push(AO_BYTE[ao[q]]);
        });
        const flip = ao[0] + ao[2] < ao[1] + ao[3];
        const t = flip ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
        if (dir < 0) t.reverse();
        for (const k of t) ind.push(base + k);
      }
    }
  }
  // whole cell coordinates fit in 16 bits, and most tiles have few enough corners for 16-bit indices
  const Index = pos.length / 3 <= 65535 ? Uint16Array : Uint32Array;
  return {
    positions: new Int16Array(pos),
    normals: new Int8Array(nor),
    colors: new Uint8Array(col),
    ao: new Uint8Array(aoBuf),
    indices: new Index(ind),
  };
}
