// 3MF and STL writers. Input: parts [{id, k, color, positions, indices}] in mm.

import { zipSync, strToU8 } from '../../vendor/fflate/browser.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f = (v) => {
  const s = v.toFixed(4);
  return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, '');
};

function concat(chunks) {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Parts of one layer that ended up the same colour become one part: one filament, one entry in the slicer. */
export function gather(parts) {
  const out = [], seen = new Map();
  for (const l of parts) {
    const key = l.id + l.color.toLowerCase(), o = seen.get(key);
    if (!o) { const c = { id: l.id, k: out.filter((x) => x.id === l.id).length, color: l.color, name: l.name, list: [l] }; seen.set(key, c); out.push(c); } else o.list.push(l);
  }
  return out.map(({ list, ...l }) => {
    if (list.length === 1) return { ...l, positions: list[0].positions, indices: list[0].indices };
    const positions = new Float32Array(list.reduce((a, x) => a + x.positions.length, 0)), indices = new Uint32Array(list.reduce((a, x) => a + x.indices.length, 0));
    let v = 0, t = 0; for (const x of list) { positions.set(x.positions, 3 * v); for (let i = 0; i < x.indices.length; i++) indices[t + i] = x.indices[i] + v; v += x.positions.length / 3; t += x.indices.length; }
    return { ...l, positions, indices };
  });
}

const P1P = { printer: 'Bambu Lab P1P 0.4 nozzle', process: '0.20mm Standard @BBL P1P', filament: 'Bambu PLA Basic @BBL P1P', bed: 256 };

const partName = (l) => l.name || (l.k > 0 ? `${l.id}-${l.k + 1}` : l.id);

/**
 * One filament per distinct colour, in the order the parts come.
 * Parts that share a colour share a filament, so picking the same colour for
 * two layers is how you save a slot in the AMS.
 */
export function filamentPlan(parts) {
  const slots = [];
  const slotOf = parts.map((l) => {
    const c = l.color.toLowerCase();
    let i = slots.findIndex((s) => s.color === c);
    if (i < 0) { slots.push({ color: c, parts: [] }); i = slots.length - 1; }
    slots[i].parts.push(partName(l));
    return i + 1;
  });
  return { slots, slotOf };
}

/**
 * A 3MF with one mesh per part, grouped in a single assembly.
 * flavor 'bambu': marked as a Bambu Studio file so that Bambu Studio and OrcaSlicer
 *   read the filament number of every part from Metadata/model_settings.config.
 * flavor 'standard': plain 3MF with core-spec colours, for other slicers.
 * opts.filamentColors (bambu only): also write the filament colours and presets.
 *   This replaces the printer and filament presets currently selected in the slicer.
 */
export function write3mf(parts, meta = {}, opts = {}) {
  const flavor = opts.flavor || 'bambu';
  const printer = opts.profile || P1P, bed = [].concat(printer.bed), half = [bed[0] / 2, (bed[1] || bed[0]) / 2];
  const { slots, slotOf } = filamentPlan(parts);
  const chunks = [];
  const push = (s) => chunks.push(strToU8(s));
  const assemblyId = parts.length + 2;
  const title = meta.title || 'Plastico';

  push('<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"' +
    (flavor === 'bambu' ? ' xmlns:BambuStudio="http://schemas.bambulab.com/package/2021"' : '') + '>\n' +
    (flavor === 'bambu'
      ? ' <metadata name="Application">BambuStudio-02.00.00.00</metadata>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n'
      : ' <metadata name="Application">Plastico</metadata>\n') +
    ` <metadata name="Title">${esc(title)}</metadata>\n` +
    ` <metadata name="Designer">Plastico</metadata>\n` +
    ` <metadata name="Description">${esc(meta.description || '')}</metadata>\n` +
    ` <metadata name="Copyright">${esc(meta.credits || '')}</metadata>\n` +
    ' <resources>\n  <basematerials id="1">\n');
  for (const sl of slots) push(`   <base name="${esc(sl.parts[0])}" displaycolor="${esc(sl.color.toUpperCase())}FF"/>\n`);
  push('  </basematerials>\n');
  parts.forEach((l, k) => {
    push(`  <object id="${k + 2}" type="model" name="${esc(partName(l))}" pid="1" pindex="${slotOf[k] - 1}">\n   <mesh>\n    <vertices>\n`);
    const p = l.positions, idx = l.indices;
    let buf = [];
    for (let i = 0; i < p.length; i += 3) {
      buf.push(`<vertex x="${f(p[i])}" y="${f(p[i + 1])}" z="${f(p[i + 2])}"/>`);
      if (buf.length === 4096) { push(buf.join('\n') + '\n'); buf = []; }
    }
    push(buf.join('\n') + '\n    </vertices>\n    <triangles>\n');
    buf = [];
    for (let i = 0; i < idx.length; i += 3) {
      buf.push(`<triangle v1="${idx[i]}" v2="${idx[i + 1]}" v3="${idx[i + 2]}"/>`);
      if (buf.length === 4096) { push(buf.join('\n') + '\n'); buf = []; }
    }
    push(buf.join('\n') + '\n    </triangles>\n   </mesh>\n  </object>\n');
  });
  push(`  <object id="${assemblyId}" type="model" name="${esc(title)}">\n   <components>\n`);
  parts.forEach((l, k) => push(`    <component objectid="${k + 2}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n`));
  push('   </components>\n  </object>\n </resources>\n' +
    ` <build>\n  <item objectid="${assemblyId}" transform="1 0 0 0 1 0 0 0 1 ${f(half[0])} ${f(half[1])} 0"${flavor === 'bambu' ? ' printable="1"' : ''}/>\n </build>\n</model>\n`);

  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
      ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
      ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
      ' <Default Extension="config" ContentType="text/xml"/>\n</Types>\n'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
      ' <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n'),
    '3D/3dmodel.model': concat(chunks),
  };

  // Per-part filament numbers, the way Bambu Studio and OrcaSlicer store them.
  let settings = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    `  <object id="${assemblyId}">\n    <metadata key="name" value="${esc(title)}"/>\n    <metadata key="extruder" value="1"/>\n`;
  parts.forEach((l, k) => {
    settings += `    <part id="${k + 2}" subtype="normal_part">\n      <metadata key="name" value="${esc(partName(l))}"/>\n` +
      '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n' +
      `      <metadata key="extruder" value="${slotOf[k]}"/>\n    </part>\n`;
  });
  settings += '  </object>\n</config>\n';
  files['Metadata/model_settings.config'] = strToU8(settings);

  if (flavor === 'bambu' && opts.filamentColors && printer.printer) {
    const n = slots.length;
    files['Metadata/project_settings.config'] = strToU8(JSON.stringify({
      from: 'project', name: 'project_settings', version: '02.00.00.00',
      printer_settings_id: printer.printer, print_settings_id: printer.process,
      filament_settings_id: Array(n).fill(printer.filament),
      filament_colour: slots.map((s) => s.color.toUpperCase()),
      filament_type: Array(n).fill('PLA'),
      nozzle_diameter: [printer.nozzle || '0.4'],
    }, null, 2));
  }
  return { bytes: zipSync(files, { level: 6 }), slots };
}

export function writeStl(layer) {
  const p = layer.positions, idx = layer.indices, n = idx.length / 3;
  const out = new Uint8Array(84 + n * 50);
  out.set(strToU8(('Plastico ' + partName(layer)).slice(0, 79)));
  const dv = new DataView(out.buffer);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    o += 12;
    for (const v of [a, b, c]) {
      dv.setFloat32(o, p[v], true); dv.setFloat32(o + 4, p[v + 1], true); dv.setFloat32(o + 8, p[v + 2], true);
      o += 12;
    }
    o += 2;
  }
  return out;
}

/** One STL per part, all in the same coordinates, zipped, with a text list of colours. */
export function writeStlZip(parts) {
  const files = {};
  const { slots, slotOf } = filamentPlan(parts);
  parts.forEach((l, k) => { files[`${String(k + 1).padStart(2, '0')}-${partName(l)}-filament${slotOf[k]}.stl`] = writeStl(l); });
  files['colours.txt'] = strToU8(slots.map((s, i) => `Filament ${i + 1}: ${s.color}  (${s.parts.join(', ')})`).join('\n') + '\n');
  return zipSync(files, { level: 6 });
}
