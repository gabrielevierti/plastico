# Plastico

Mappe in rilievo a colori da stampare in 3D. Scegli una zona sulla mappa, Plastico la ricostruisce (edifici con i loro tetti, strade con la segnaletica, marciapiedi, binari, alberi, fontane, acqua, rilievo) e ti dà un 3MF con un pezzo per colore, oppure un modello a un filamento solo.

*Multicolour relief maps for 3D printing: pick an area, get a 3MF with one part per colour.*

![Plastico](landing/shots/og.jpg)


| ![Lago](landing/shots/real-lago.webp) | ![Valle](landing/shots/scale-c.webp) |
| --- | --- |

Due schermate dell'app con dati reali.

Sito statico: nessuna installazione, nessun account, nessun passaggio di build. Tutto il calcolo avviene nel browser.

## Provarlo

```
python3 -m http.server 8080
```

- `http://localhost:8080/` è la pagina di presentazione, `http://localhost:8080/app/` è l'app.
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
2. **Modello**: dimensioni (larghezza fino a 400 mm, stampante, base, esagerazione del rilievo, altezza degli edifici, tetti, facciate, foto aerea), livelli e colori (diciotto livelli, tavolozze pronte da 1, 4 e 8 filamenti) e luce (direzione e altezza del sole, ombre, trame leggere). Il modello si genera e si aggiorna da solo, con una barra che dice a che punto è. Cambiare colori o stile non lo rifà: i colori sono un vestito messo sopra le forme, e cambiano in pochi millesimi di secondo. Gli ultimi cinque modelli restano in memoria, quindi tornare a un'impostazione già provata è immediato. Quando cambia l'area l'anteprima resta coperta finché il nuovo modello non è pronto: al suo posto c'è un tavolo su cui la zona scelta prende forma, dalla mappa inquadrata al rilievo, all'acqua, alle strade, agli edifici (`app/src/sketch.js`). Mostra solo ciò che nella zona c'è davvero. Passando sopra un edificio, un lago o un parco che ha un nome sulla mappa, il nome compare.
3. **Esporta**: 3MF per Bambu Studio e OrcaSlicer, 3MF standard, STL in un solo pezzo (resina), STL per pezzo.

Lo stencil (`app/src/stencil.js`) accetta un contorno su fondo uniforme, una figura piena o un ritaglio su fondo trasparente: separa il tratto dal fondo, riempie ciò che il tratto racchiude e ne segue il bordo esterno. Un contorno aperto viene rifiutato con un messaggio.

### Stampanti

`app/src/core/printers.js` contiene 33 stampanti a filamento (Bambu Lab, Prusa, Creality, Elegoo, Anycubic, Flashforge, Qidi, Sovol, Snapmaker) e 10 a resina (Elegoo, Anycubic, Phrozen, Creality, Formlabs), più una voce con misure proprie, ricordata nel browser. Piano, altezza e nomi dei profili a filamento vengono dai profili pubblici di [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer); i volumi di stampa delle resine sono quelli dichiarati dai produttori. Scegliere una stampante:

- riduce il modello se non entra nel piano, e avvisa se è troppo alto;
- decide quanto possono essere sottili i dettagli (ugello da 0,2, 0,4 o 0,6 mm, oppure resina);
- prepara il formato giusto: 3MF con stampante, processo e filamento già scelti, oppure un STL unico e chiuso per la resina. Il G-code resta da fare nello slicer («Affetta»).

### Livello di dettaglio e stampante

Il cursore **Livello di dettaglio** sposta la scala da cui compaiono le cose (da metà a circa il doppio); «automatico» è ciò che la scala consiglia. Contano anche il tipo di stampante e l'ugello: con 0,2 mm o con la resina i dettagli minimi si dimezzano. Sotto ai controlli l'app segnala ciò che può dare problemi (`app/src/core/advice.js`): modello più grande del piano, edifici troppo piccoli, linee da una sola passata, pali fragili, modelli a resina da svuotare. Dove esiste un rimedio c'è il pulsante per applicarlo.

### Richieste ai server della mappa

I server pubblici di Overpass sono gratuiti e spesso occupati, quindi l'app li interroga il meno possibile (`app/src/store.js`): ogni scaricamento copre il 15% in più per lato, resta nel browser per 30 giorni (fino a 180 MB) e serve anche le zone contenute al suo interno. Cambiare dimensioni, colori o dettaglio non fa richieste. Le altimetrie restano salvate. Si riparte dal server che ha risposto l'ultima volta. «Riscarica i dati della mappa», in fondo al passo 2, forza l'aggiornamento.

### La foto aerea (`app/src/core/aerial.js`)

Fino a 5 km di lato l'app legge Esri World Imagery nel browser e ne ricava tre cose: colore di ogni tetto, tegole sì o no, prati e alberi. La foto è ripresa un po' di lato, quindi i tetti alti vi appaiono spostati: `leanOf` stima lo spostamento per metro di altezza e lo corregge. I termini di Esri consentono di tracciare elementi vettoriali dall'immagine e chiedono l'attribuzione; la foto non viene salvata, mostrata né esportata. Prima di un uso commerciale o molto trafficato conviene rileggere quei termini. L'indirizzo è in un solo punto (`AERIAL` in `data.js`), così si può sostituire, e l'opzione si spegne dal passo 2.

Con lo stile **Realistico** anche la tavolozza viene dalla foto (`placeTones`): tetti raggruppati in sei colori al massimo, verde, terreno, asfalto e acqua. I colori si leggono e si schiariscono, la foto non finisce mai sul modello.

### Geometria (`app/src/core/build.js`)

Ogni colore è un solido chiuso calcolato con [Manifold](https://github.com/elalish/manifold). I livelli vengono scavati l'uno nell'altro, quindi due pezzi non occupano mai lo stesso volume.

| Livello | Come viene costruito |
| --- | --- |
| Terreno | Griglia di quote chiusa con base e pareti. Con più colori viene tagliato in fasce di quota. I rilievi pubblici vedono i tetti, non il suolo: dove il terreno aperto è in piano (meno di 26 m di dislivello), il suolo entro 90 m dagli edifici viene ricavato da quello libero più lontano (il radar del rilievo non arriva a terra nemmeno nelle strade tra le case) e l'increspatura del rilievo viene spianata, così una cattedrale non diventa una collina. Una città in collina tiene la sua collina. |
| Muri | Impronte OSM esatte, cortili compresi. Mura, portici e corpi più sottili di 1 mm vengono ingrossati quanto basta invece di sparire; dove un edificio è descritto a parti, ciò che le parti non coprono resta. |
| Centri abitati | Dove gli edifici sono troppo piccoli da stampare, le aree edificate della mappa diventano macchie in leggero rilievo. |
| Muri (altezze e colori) | Altezza da `height`, poi `building:levels`, poi dal tipo. Colore da `building:colour` o `building:material`, altrimenti una tinta d'intonaco scelta per edificio. Ogni edificio va al colore più vicino tra quelli della tavolozza. |
| Tetti | Forma da `roof:shape`; altrimenti dalla foto aerea: dove si vedono tegole il tetto è a falde (circa 21 gradi), altrove piano. Sulle piante semplici le falde salgono fino al colmo; su quelle irregolari c'è una falda lungo la gronda e un piano in cima, perché un padiglione intero sarebbe un groviglio di colmi e compluvi. Il colore è quello visto nella foto, portato al filamento più vicino. |
| Facciate | Lisce, oppure con un solco sottile a ogni piano: il numero di piani è quello della mappa o, dove manca, una stima dall'altezza. Finestre, balconi e garage non vengono disegnati: nessuna fonte pubblica dice quanti sono e dove stanno, e non si inventano. Chiese, castelli, torri e monumenti (`historic`, `heritage`, `amenity=place_of_worship`, `tourism=attraction` e i tipi di edificio corrispondenti, comprese le loro parti) restano lisci in ogni caso. Una parte che la mappa fa cominciare in alto senza nulla sotto viene portata giù fino a ciò che c'è, o fino a terra: niente resta sospeso. |
| Castelli | Castelli, forti e porte di città (`building=castle`, `historic=castle` e simili, comprese le parti) hanno la merlatura lungo ogni muro con tetto piano. I merli sono larghi quanto si riesce a stampare: il loro numero è un'approssimazione, non un rilievo. |
| Marciapiedi | Lungo le strade di città, larghi 2,2 m; dove ci sono case entro 7 m dal cordolo il marciapiede arriva fino ai muri, senza lasciare una striscia di terreno nudo. I prati segnati sulla mappa restano prati. |
| Arredo urbano | Lampioni, paletti, semafori, cartelli, fermate e ingressi della metro, solo dove OpenStreetMap li riporta. Compaiono quando un palo non è troppo più grosso del vero: a 1:2500 con ugello da 0,4 serve il dettaglio massimo, con ugello da 0,2 basta quello normale. |
| Strade | Larghezza reale per classe o da `width`/`lanes`, con un minimo stampabile che si assottiglia alle scale ampie. Tracciati smussati, incroci raccordati, spartitraffico lasciati liberi tra le carreggiate. Sui pendii il terreno viene spianato sotto la strada, così la carreggiata non è inclinata di lato. Parcheggi compresi. |
| Segnaletica | Da 1:3000 (`roadMarkings` in `detail.js`), per la guida a destra: mezzeria tratteggiata sui rettilinei e continua in curva sulle strade principali, corsie dove sono più di due, linee di margine da 1:2000, linea di arresto sulla strada che dà la precedenza, strisce pedonali parallele alla strada. Niente linee dentro gli incroci né a ridosso delle strisce. È un pezzo a filo della strada; con lo stesso colore della strada viene incisa. |
| Marciapiedi e piazze | Marciapiedi ai lati delle strade urbane, aree pedonali, vialetti, moli, banchine. |
| Binari | Tram e ferrovie. Da 1:3300 in su le due rotaie sono separate (lo scartamento viene allargato quanto serve) e poggiano sulla loro sede, che ha un colore suo. Il tram fuori dalla carreggiata ha la sua striscia pavimentata: non corre sull'erba. |
| Verde | Prati e parchi in un colore, boschi in un altro. |
| Alberi e prati | Dalla foto aerea e dalla mappa. Il tronco è un pezzo a sé, bruno. |
| Laghi, fiumi, mare | Laghi in piano alla quota bassa della sponda, oppure con un'onda leggera in stampa. Il terreno sotto l'acqua viene livellato, quindi pontili e moli restano bassi sull'acqua. Fontane con vasca e bordo. Fiumi incassati. Mare dalla linea di costa. |
| Recinzioni | Recinzioni con i paletti, muretti, siepi e cancelli, dove OpenStreetMap li riporta (`barrier=*`), da 1:2500 in su. |
| Rotte dei battelli | Le linee `route=ferry` di OpenStreetMap, tratteggiate a filo dell'acqua. Dove più linee corrono affiancate se ne disegna una. |

**Scalini in scala.** I dislivelli tra terreno, strade, prati e acqua non sono fissi: si abbassano insieme alla scala, fino a 0,05 mm con la resina e 0,08 con il filamento. A 1:40.000 una riva sta 0,08 mm sopra l'acqua, che nel vero sono circa 3 m. Sotto 1:7.000 le case più piccole di quanto si possa stampare diventano isolati con l'altezza media di quelle che contengono, e prati e boschi diventano macchie senza fori.

**Filamento o resina.** Con la stampante a filamento niente scende sotto il millimetro. Con la resina le misure minime si dimezzano (0,4 mm per le sagome, 0,2 mm per le linee) e ogni dettaglio compare a una scala due volte più piccola.

Tutti i livelli tranne il terreno si fermano a 1 mm dal bordo: i fianchi della base sono una parete unica, di un solo colore. Niente che in stampa sarebbe più sottile di 1 mm viene generato così com'è.

L'anteprima (`app/src/preview.js`) mostra le stesse mesh che vengono esportate, su un tappetino da taglio, con ombre, curve ombreggiate in modo morbido, vetri scuri nelle finestre, un'acqua con un'onda leggera e trame appena accennate su erba, asfalto e tegole. Tutto questo serve solo a leggere meglio il modello: nel file finisce la geometria.

### Esportazione e Bambu Studio

- **Bambu Studio e OrcaSlicer**: un solo oggetto con un pezzo per colore. Il file è marcato come file Bambu e `Metadata/model_settings.config` assegna a ogni pezzo il numero del filamento. Pezzi con lo stesso colore condividono il filamento.
- **Colori dei filamenti** (opzione): scrive anche `Metadata/project_settings.config` con colori, stampante, processo e filamenti. Sostituisce i preset selezionati nello slicer. Acceso all'inizio per le stampanti in elenco, assente per quelle con misure proprie.
- **3MF standard**: colori nel formato base del 3MF.
- **STL, un solo pezzo**: tutto fuso in un unico solido chiuso, per la resina o per un colore solo.
- **STL, uno per pezzo**: con `colours.txt`.

Il formato Bambu è stato scritto seguendo la documentazione disponibile e i file prodotti da altri progetti; **non è ancora stato aperto in Bambu Studio né in OrcaSlicer**, e nemmeno i nomi dei profili sono stati provati lì dentro. Se qualcosa non torna, lo zip di STL funziona con qualunque slicer.

### Dati

- Mappa e geometrie: © OpenStreetMap contributors, licenza ODbL, tramite Overpass API.
- Altimetria: Mapzen/Tilezen terrain tiles (AWS Open Data), circa 30 m fuori dagli Stati Uniti. [Attribuzioni](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- Mappa di base: OpenFreeMap. Ricerca dei luoghi: Photon (komoot).

## Test

```
node test/run.mjs
node test/detail.mjs
node test/stencil.mjs
node test/advice.mjs
node test/store.mjs
node test/shape.mjs
node test/town.mjs
```

Sette scene, dalla città intera all'angolo di strada: ogni pezzo è un solido chiuso, nessuna sovrapposizione, modello in un pezzo solo, cornice rotonda, fasce di quota, rotaie separate, laghi e fontane in piano, fianchi puliti, mura sottili conservate, modello a un filamento, file 3MF e STL coerenti. `detail.mjs` prova segnaletica, finestre e tetti su forme piccole (un incrocio a T, un muro, un edificio a L con cortile); `stencil.mjs` prova lo stencil su immagini sintetiche. `live.mjs` controlla posizione del sole, lettura dei feed, rete stradale e file per l'AR; `shape.mjs` controlla scalini, rotte, stampanti e file per ciascuna. Non serve `npm install`.

## Limiti noti

- Altimetria a circa 30 m, con quote al metro: da vicino viene ammorbidita per non stampare terrazze, quindi muretti e scarpate veri non ci sono.
- I colori dei muri sono quelli di OpenStreetMap dove ci sono (`building:colour`, `building:material`); altrove sono tinte verosimili, e vengono ricondotti ai filamenti scelti.
- La foto può essere di qualche anno fa: edifici e alberi sono quelli di quel giorno.
- Auto e barche non fanno parte del modello. Nemmeno i volumi sui tetti piani: dove stanno non lo dice nessuna mappa.
- Il suolo sotto gli edifici è ricavato da quello intorno solo in pianura; in un centro fitto senza spazi aperti a più di 90 m dalle case viene preso il decimo più basso del rilievo, in piano. Un modello del terreno vero per l'Italia esiste (TINITALY, 10 m, CC BY 4.0) ma non è ancora collegato.
- Le forme degli edifici sono quelle di OpenStreetMap. Foto oblique e modelli 3D fotografici (Google) non si possono usare per ricostruire: le condizioni d'uso vietano analisi dell'immagine ed estrazione di dati.
- Se i server della mappa non rispondono dopo tre tentativi il modello ha solo il terreno, con un avviso e un pulsante per riprovare.
- I ponti seguono il terreno. Le gallerie sono escluse.
- I fiumi seguono il terreno; la discesa continua verso valle non è imposta.
- I controlli automatici usano due scene: una geometrica costruita apposta (`test/scene.js`, solo per i test) e il centro di Helsinki da un estratto OpenStreetMap (`test/data`, ODbL), senza altimetria né foto aerea. Le altre zone vanno guardate a occhio.
- Sui versanti molto ripidi con esagerazione alta gli edifici hanno muri a valle molto alti: è geometria corretta, ma conviene abbassare l'esagerazione.
- Tracce GPX, curve di livello ed etichette non ci sono.

## Strumenti

- `node tools/bake-hero.mjs` rifà il modello della pagina di presentazione.
- `node tools/shots.mjs` rifà le immagini di Helsinki (serve `npm i puppeteer-core`, Chrome e un server locale su `PORT`).

## Librerie incluse

three.js (MIT), MapLibre GL JS (BSD-3-Clause), manifold-3d (Apache-2.0), fflate (MIT), font Archivo (OFL). Le licenze sono nelle rispettive cartelle.

## Licenza

MIT, vedi `LICENSE`.
