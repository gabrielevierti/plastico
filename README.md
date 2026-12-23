# Plastico

Mappe in rilievo a colori da stampare in 3D. Scegli una zona sulla mappa, Plastico la ricostruisce (edifici con i loro tetti, strade, marciapiedi, binari, alberi, veicoli, acqua, rilievo) e ti dà un 3MF con un pezzo per colore.

*Multicolour relief maps for 3D printing: pick an area, get a 3MF with one part per colour.*

![Plastico](landing/shots/og.jpg)

Sito statico: nessuna installazione, nessun account, nessun passaggio di build. Tutto il calcolo avviene nel browser.

## Provarlo

```
python3 -m http.server 8080
```

- `http://localhost:8080/` è la pagina di presentazione, `http://localhost:8080/app/` è l'app.
- `http://localhost:8080/app/?demo` apre una città inventata che non usa la rete. Parametri utili: `size=380` (lato in metri), `center=120,40`, `vehicles`, `step=3`.
- Non funziona aprendo i file con doppio clic: moduli e worker richiedono un server, anche locale.

## Pubblicarlo su GitHub Pages

1. Crea la repo e pubblica questa cartella così com'è (con GitHub Desktop: *Add existing repository*, poi *Publish*).
2. Su GitHub: *Settings → Pages → Deploy from a branch → `main`, cartella `/`*.
3. Il link GitHub nella pagina di presentazione punta a `github.com/gabrielevierti/plastico`: se la repo ha un altro nome, cambialo in `index.html`.

## Com'è fatto

```
index.html            pagina di presentazione
landing/              stile, script, modello 3D e immagini della presentazione
app/index.html        l'app
app/src/core/         la geometria: nessuna dipendenza dal browser, si prova con node
app/src/              interfaccia, download dei dati, anteprima 3D, worker
app/vendor/           librerie incluse (three, MapLibre, manifold-3d, fflate)
assets/               font, icona, stile condiviso
test/run.mjs          controlli automatici
tools/                script per rifare il modello e le immagini della presentazione
```

### I cinque passi

1. **Area**: rettangolo, cerchio, esagono oppure un contorno disegnato a mano. La dimensione decide cosa viene chiesto alla mappa: fino a 5 km scala urbana, fino a 30 km territorio, fino a 80 km solo rilievo, strade maggiori e acqua.
2. **Dimensioni**: larghezza di stampa fino a 256 mm, base, esagerazione del rilievo, altezza degli edifici, tetti. Da qui in poi il modello si genera e si aggiorna da solo.
3. **Livelli**: dodici livelli, ciascuno con uno o più colori. Tavolozze pronte da 4 e 8 filamenti.
4. **Scena**: tappetino da taglio, cielo o studio; direzione e altezza del sole; ombre.
5. **Esporta**: 3MF per Bambu Studio e OrcaSlicer, 3MF standard, STL per pezzo.

### Geometria (`app/src/core/build.js`)

Ogni colore è un solido chiuso calcolato con [Manifold](https://github.com/elalish/manifold). I livelli vengono scavati l'uno nell'altro, quindi due pezzi non occupano mai lo stesso volume.

| Livello | Come viene costruito |
| --- | --- |
| Terreno | Griglia di quote chiusa con base e pareti. Con più colori viene tagliato in fasce di quota. |
| Muri | Impronte OSM esatte, cortili compresi. Altezza da `height`, poi `building:levels`, poi dal tipo. Colore da `building:colour` o `building:material`, altrimenti una tinta d'intonaco scelta per edificio. Ogni edificio va al colore più vicino tra quelli della tavolozza. |
| Tetti | Forma da `roof:shape`. Dove manca, e l'opzione è accesa, un tetto a padiglione stimato. Per le piante irregolari il tetto è fatto di lastre rientranti, una per strato di stampa. I tetti piani hanno comunque il loro colore. |
| Strade | Larghezza reale per classe o da `width`/`lanes`, con un minimo stampabile. Parcheggi compresi. |
| Marciapiedi e piazze | Marciapiedi ai lati delle strade urbane, aree pedonali, vialetti, moli, banchine. |
| Binari | Tram e ferrovie. Da 1:1250 in su le due rotaie sono separate. |
| Verde | Prati e parchi in un colore, boschi in un altro. |
| Alberi | Alberi mappati, filari, e boschi riempiti in modo irregolare. Da 1:5000 in su. |
| Laghi, fiumi, mare | Laghi piani alla quota mediana della sponda. Fiumi incassati. Mare dalla linea di costa. |
| Veicoli | Auto in sosta e in strada, parcheggi, tram sui binari. Da 1:2200 in su, spenti all'inizio. |

Niente che in stampa sarebbe più sottile di 1 mm viene generato.

### Esportazione e Bambu Studio

- **Bambu Studio e OrcaSlicer**: un solo oggetto con un pezzo per colore. Il file è marcato come file Bambu e `Metadata/model_settings.config` assegna a ogni pezzo il numero del filamento. Pezzi con lo stesso colore condividono il filamento.
- **Colori dei filamenti** (opzione): scrive anche `Metadata/project_settings.config` con colori, stampante e filamenti. Sostituisce i preset selezionati nello slicer.
- **3MF standard**: colori nel formato base del 3MF.
- **STL**: uno per pezzo, con `colours.txt`.

Il formato Bambu è stato scritto seguendo la documentazione disponibile e i file prodotti da altri progetti; **non è ancora stato aperto in Bambu Studio**. Se qualcosa non torna, lo zip di STL funziona con qualunque slicer.

### Dati

- Mappa e geometrie: © OpenStreetMap contributors, licenza ODbL, tramite Overpass API.
- Altimetria: Mapzen/Tilezen terrain tiles (AWS Open Data), circa 30 m fuori dagli Stati Uniti. [Attribuzioni](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- Mappa di base: OpenFreeMap. Ricerca dei luoghi: Photon (komoot).

## Test

```
node test/run.mjs
```

Sei scene, dalla città intera all'angolo di strada: ogni pezzo è un solido chiuso, nessuna sovrapposizione, modello in un pezzo solo, cornice rotonda, fasce di quota, rotaie separate, file 3MF e STL coerenti. Non serve `npm install`.

## Limiti noti

- Altimetria a circa 30 m: i rilievi sono fedeli, i dettagli fini no.
- I ponti seguono il terreno. Le gallerie sono escluse.
- I fiumi seguono il terreno; la discesa continua verso valle non è imposta.
- I tetti stimati sono una stima: si spengono dal passo 2.
- Tracce GPX, curve di livello ed etichette non ci sono.

## Strumenti

- `node tools/bake-hero.mjs` rifà il modello della pagina di presentazione.
- `node tools/shots.mjs` rifà le immagini (serve `npm i puppeteer-core`, Chrome e un server locale su `PORT`).

## Librerie incluse

three.js (MIT), MapLibre GL JS (BSD-3-Clause), manifold-3d (Apache-2.0), fflate (MIT), font Archivo (OFL). Le licenze sono nelle rispettive cartelle.

## Licenza

MIT, vedi `LICENSE`.
