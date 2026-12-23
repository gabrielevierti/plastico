// Runs the geometry pipeline off the main thread. One worker per build:
// it is thrown away afterwards, which also frees all the WASM memory.

import Module from '../vendor/manifold/manifold.js';
import { buildModel } from './core/build.js';

self.onmessage = async (e) => {
  try {
    const { bbox, shape, dem, osmText, elements, params } = e.data;
    const M = await Module();
    M.setup();
    self.postMessage({ type: 'progress', key: 'parse' });
    const els = elements || (osmText ? JSON.parse(osmText).elements : []);
    const res = buildModel(M, { bbox, shape, dem, elements: els, params }, (key) => self.postMessage({ type: 'progress', key }));
    const transfer = [];
    for (const l of res.layers) transfer.push(l.positions.buffer, l.indices.buffer);
    self.postMessage({ type: 'done', layers: res.layers, info: res.info, warnings: res.warnings }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
