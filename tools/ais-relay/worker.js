// A small relay for real ships: it keeps your AISStream key out of the app and passes on only the positions
// inside the frame that was asked for. It runs on the free plan of Cloudflare Workers.
//
//   npx wrangler secret put AIS_KEY      (the key from aisstream.io)
//   npx wrangler deploy
//
// Then paste the address it prints, with wss:// in front, in Plastico: "Cosa si muove" > "Navi vere con AISStream".
export default {
  async fetch(request, env) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Plastico AIS relay', { status: 200 });
    if (!env.AIS_KEY) return new Response('AIS_KEY is not set', { status: 500 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    let up = null;
    const close = () => { try { server.close(); } catch { /* closed */ } try { if (up) up.close(); } catch { /* closed */ } };
    server.addEventListener('message', (e) => {
      if (up) return;                                   // one frame per connection
      let box; try { box = JSON.parse(e.data).bbox; } catch { return close(); }
      const ok = Array.isArray(box) && box.length === 2 && box.flat().every(Number.isFinite) && Math.abs(box[1][0] - box[0][0]) <= 1.5 && Math.abs(box[1][1] - box[0][1]) <= 1.5;
      if (!ok) return close();
      up = new WebSocket('wss://stream.aisstream.io/v0/stream');
      up.addEventListener('open', () => up.send(JSON.stringify({ APIKey: env.AIS_KEY, BoundingBoxes: [box], FilterMessageTypes: ['PositionReport'] })));
      up.addEventListener('message', async (m) => {
        try {
          const text = typeof m.data === 'string' ? m.data : new TextDecoder().decode(m.data instanceof ArrayBuffer ? m.data : await m.data.arrayBuffer());
          const j = JSON.parse(text), meta = j.MetaData || {}, p = (j.Message || {}).PositionReport || {};
          if (!meta.MMSI) return;
          server.send(JSON.stringify({ mmsi: meta.MMSI, name: (meta.ShipName || '').trim(), lat: meta.latitude, lon: meta.longitude, cog: p.Cog || 0, sog: p.Sog || 0 }));
        } catch { /* a message that cannot be read is skipped */ }
      });
      up.addEventListener('close', close); up.addEventListener('error', close);
    });
    server.addEventListener('close', close);
    return new Response(null, { status: 101, webSocket: client });
  },
};
