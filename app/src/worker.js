// Runs the geometry pipeline off the main thread. One worker per build:
// it is thrown away afterwards, which also frees all the WASM memory.

import Module from '../vendor/manifold/manifold.js';
import { buildModel } from './core/build.js';

self.onmessage = async (e) => {
  try {
    const { bbox, shape, dem, aerial, osmText, elements, params } = e.data;
    const M = await Module();
    M.setup();
    self.postMessage({ type: 'progress', key: 'parse' });
    // the stored data may cover more than this zone: leave the rest out
    const near = (el) => {
      const mx = (bbox.e - bbox.w) * 0.02, my = (bbox.n - bbox.s) * 0.02;
      if (el.type === 'node') return el.lon >= bbox.w - mx && el.lon <= bbox.e + mx && el.lat >= bbox.s - my && el.lat <= bbox.n + my;
      const b = el.bounds;
      return !b || (b.maxlon >= bbox.w - mx && b.minlon <= bbox.e + mx && b.maxlat >= bbox.s - my && b.minlat <= bbox.n + my);
    };
    const els = elements || (osmText ? JSON.parse(osmText).elements.filter(near) : []);
    const res = buildModel(M, { bbox, shape, dem, aerial, elements: els, params, sketch: e.data.sketch }, (key, data) => self.postMessage(data ? { type: 'sketch', data } : { type: 'progress', key }));
    const transfer = [];
    for (const l of res.layers) transfer.push(l.positions.buffer, l.indices.buffer);
    self.postMessage({ type: 'done', layers: res.layers, info: res.info, warnings: res.warnings }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
