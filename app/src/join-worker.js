// Melts all the parts into one closed solid, for resin printers and for printing in a single colour.
import Module from '../vendor/manifold/manifold.js';
self.onmessage = async (e) => {
  try {
    const M = await Module(); M.setup();
    const solids = e.data.parts.map((p) => { const mesh = new M.Mesh({ numProp: 3, vertProperties: p.positions, triVerts: p.indices }); mesh.merge(); return new M.Manifold(mesh); });
    const mesh = M.Manifold.union(solids).getMesh(), k = mesh.numProp, n = mesh.vertProperties.length / k, positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) positions[3 * i + c] = mesh.vertProperties[k * i + c];
    const indices = Uint32Array.from(mesh.triVerts);
    self.postMessage({ positions, indices }, [positions.buffer, indices.buffer]);
  } catch (err) { self.postMessage({ error: String((err && err.message) || err) }); }
};
