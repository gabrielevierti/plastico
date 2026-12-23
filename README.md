# Plastico

Mappe in rilievo a colori da stampare in 3D. Scegli una zona sulla mappa, Plastico la ricostruisce (edifici con i loro tetti, strade con la segnaletica, marciapiedi, binari, alberi, fontane, acqua, rilievo) e ti dà un 3MF con un pezzo per colore, oppure un modello a un filamento solo.

*Multicolour relief maps for 3D printing: pick an area, get a 3MF with one part per colour.*

![Plastico](landing/shots/og.jpg)

Sito statico: nessuna installazione, nessun account, nessun passaggio di build. Tutto il calcolo avviene nel browser.

## Provarlo

```
python3 -m http.server 8080
```

- `http://localhost:8080/` è la pagina di presentazione, `http://localhost:8080/app/` è l'app.
- `http://localhost:8080/app/?demo` apre una città inventata che non usa la rete. Parametri utili: `size=380` (lato in metri), `center=120,40`, `vehicles`, `step=2`, `tilt=0.3` (la città su un versante ripido), `z=2.5` (esagerazione del rilievo), `preset=one`.
- `http://localhost:8080/app/?map=blank` apre l'app con una mappa vuota, per provare il disegno dell'area senza rete.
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

### I tre passi

1. **Area**: rettangolo, cerchio, esagono, una sagoma presa da un'immagine (stencil) oppure un contorno disegnato. Il disegno si fa a mano libera (tieni premuto e trascina: al rilascio la forma si chiude) o un punto alla volta; a forma chiusa i punti si trascinano, se ne aggiungono dai punti a metà lato e si tolgono con un doppio clic. Ogni forma pronta si può trasformare in punti da ritoccare. La dimensione decide cosa viene chiesto alla mappa: fino a 5 km scala urbana, fino a 30 km territorio, fino a 80 km rilievo, centri abitati, strade maggiori e acqua.
2. **Modello**: dimensioni (larghezza fino a 256 mm, base, esagerazione del rilievo, altezza degli edifici, tetti), livelli e colori (quattordici livelli, tavolozze pronte da 1, 4 e 8 filamenti) e luce (direzione e altezza del sole, ombre, trame leggere). Il modello si genera e si aggiorna da solo. Quando cambia l'area l'anteprima resta coperta finché il nuovo modello non è pronto. Passando sopra un edificio, un lago o un parco che ha un nome sulla mappa, il nome compare.
3. **Esporta**: 3MF per Bambu Studio e OrcaSlicer, 3MF standard, STL per pezzo.

Lo stencil (`app/src/stencil.js`) accetta un contorno su fondo uniforme, una figura piena o un ritaglio su fondo trasparente: separa il tratto dal fondo, riempie ciò che il tratto racchiude e ne segue il bordo esterno. Un contorno aperto viene rifiutato con un messaggio.

### Geometria (`app/src/core/build.js`)

Ogni colore è un solido chiuso calcolato con [Manifold](https://github.com/elalish/manifold). I livelli vengono scavati l'uno nell'altro, quindi due pezzi non occupano mai lo stesso volume.

| Livello | Come viene costruito |
| --- | --- |
| Terreno | Griglia di quote chiusa con base e pareti. Con più colori viene tagliato in fasce di quota. |
| Muri | Impronte OSM esatte, cortili compresi. Mura, portici e corpi più sottili di 1 mm vengono ingrossati quanto basta invece di sparire; dove un edificio è descritto a parti, ciò che le parti non coprono resta. |
| Centri abitati | Dove gli edifici sono troppo piccoli da stampare, le aree edificate della mappa diventano macchie in leggero rilievo. |
| Muri (altezze e colori) | Altezza da `height`, poi `building:levels`, poi dal tipo. Colore da `building:colour` o `building:material`, altrimenti una tinta d'intonaco scelta per edificio. Ogni edificio va al colore più vicino tra quelli della tavolozza. |
| Tetti | Forma da `roof:shape`. Dove manca il tetto è piano; un'opzione, spenta all'inizio, stima un tetto a padiglione solo sulle case basse. Per le piante irregolari il tetto è fatto di lastre rientranti. I tetti piani hanno il loro colore e, da 1:3300 in su, parapetto e volumi tecnici. |
| Strade | Larghezza reale per classe o da `width`/`lanes`, con un minimo stampabile che si assottiglia alle scale ampie. Tracciati smussati, incroci raccordati, spartitraffico lasciati liberi tra le carreggiate. Sui pendii il terreno viene spianato sotto la strada, così la carreggiata non è inclinata di lato. Parcheggi compresi. |
| Segnaletica | Da 1:2850 in su: linee di corsia tratteggiate e attraversamenti pedonali, a filo della strada, come pezzo a sé. |
| Marciapiedi e piazze | Marciapiedi ai lati delle strade urbane, aree pedonali, vialetti, moli, banchine. |
| Binari | Tram e ferrovie. Da 1:3300 in su le due rotaie sono separate (lo scartamento viene allargato quanto serve) e poggiano sulla loro sede, che ha un colore suo. |
| Verde | Prati e parchi in un colore, boschi in un altro. |
| Alberi | Alberi mappati, filari, e boschi riempiti in modo irregolare. Da 1:5000 in su. |
| Laghi, fiumi, mare | Laghi sempre in piano, alla quota bassa della sponda: non sporgono mai dal terreno. Fontane con vasca e bordo. Fiumi incassati. Mare dalla linea di costa. |
| Veicoli | Auto in sosta e in strada, parcheggi, tram sui binari. Da 1:2200 in su, spenti all'inizio. |

Tutti i livelli tranne il terreno si fermano a 1 mm dal bordo: i fianchi della base sono una parete unica, di un solo colore. Niente che in stampa sarebbe più sottile di 1 mm viene generato così com'è.

L'anteprima (`app/src/preview.js`) mostra le stesse mesh che vengono esportate, su un tappetino da taglio, con ombre e con trame leggere (finestre sui muri, grana su strade, verde, acqua e tetti) che servono solo a leggere meglio il modello: non finiscono nel file.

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
node test/stencil.mjs
```

Sette scene, dalla città intera all'angolo di strada: ogni pezzo è un solido chiuso, nessuna sovrapposizione, modello in un pezzo solo, cornice rotonda, fasce di quota, rotaie separate, laghi e fontane in piano, fianchi puliti, mura sottili conservate, modello a un filamento, file 3MF e STL coerenti. Il secondo file prova lo stencil su immagini sintetiche. Non serve `npm install`.

## Limiti noti

- Altimetria a circa 30 m: i rilievi sono fedeli, i dettagli fini no.
- I ponti seguono il terreno. Le gallerie sono escluse.
- I fiumi seguono il terreno; la discesa continua verso valle non è imposta.
- La mappa di base e i dati reali non si possono provare in automatico senza rete: i controlli girano sulla città inventata. Le zone reali vanno guardate a occhio.
- Sui versanti molto ripidi con esagerazione alta gli edifici hanno muri a valle molto alti: è geometria corretta, ma conviene abbassare l'esagerazione.
- Tracce GPX, curve di livello ed etichette non ci sono.

## Strumenti

- `node tools/bake-hero.mjs` rifà il modello della pagina di presentazione.
- `node tools/shots.mjs` rifà le immagini (serve `npm i puppeteer-core`, Chrome e un server locale su `PORT`).

## Librerie incluse

three.js (MIT), MapLibre GL JS (BSD-3-Clause), manifold-3d (Apache-2.0), fflate (MIT), font Archivo (OFL). Le licenze sono nelle rispettive cartelle.

## Licenza

MIT, vedi `LICENSE`.
