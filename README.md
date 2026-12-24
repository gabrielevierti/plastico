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
ios/                  progetto Xcode dell'app per iPhone e iPad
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

### I miei plastici e la vista dal vivo

«Salva ed esplora dal vivo» mette il plastico nello scaffale (`app/src/shelf.js`, IndexedDB: resta sul dispositivo) e lo apre nella vista dal vivo (`app/src/live.js`). Dallo scaffale ogni plastico si riapre, si rinomina, si elimina, si stampa o si appoggia sul tavolo in realtà aumentata.

| Cosa | Da dove viene | Etichetta |
|---|---|---|
| Luce | Posizione del sole calcolata per luogo e ora; di notte le finestre si accendono. L'ora si può spostare | calcolata |
| Meteo | Nuvole, pioggia, neve e vento di adesso, da [Open-Meteo](https://open-meteo.com) | dal vivo |
| Aerei | [adsb.lol](https://adsb.lol), ogni 6 secondi, portati avanti lungo la rotta tra un dato e l'altro. Sopra il plastico sono al loro posto (la quota è compressa); oltre il bordo è vera solo la direzione | dal vivo |
| Bus e tram | Le posizioni GTFS Realtime di Roma Mobilità e GTT Torino, dove il plastico è in quelle città | dal vivo |
| Tram e treni altrove | Sui binari veri di OpenStreetMap, alla velocità in scala | simulati |
| Battelli | Lungo le rotte `route=ferry`; navi vere collegando AISStream (sotto) | simulati, oppure dal vivo |
| Auto | Sulle strade vere, a destra, alla velocità in scala, rispettando i sensi unici. Nessuno pubblica dove sono le auto vere | simulate |

Toccando un mezzo compaiono volo, tipo, quota e velocità, oppure linea e vettura, e sempre da dove viene il dato. Ogni voce si spegne da «Cosa si muove». Niente di ciò che si muove finisce nel file di stampa.

**Navi vere.** AISStream chiede una chiave e non accetta collegamenti diretti da una pagina. `tools/ais-relay` è un piccolo Worker di Cloudflare (piano gratuito) che custodisce la chiave: `npx wrangler secret put AIS_KEY`, `npx wrangler deploy`, poi si incolla l'indirizzo `wss://…` nelle impostazioni della vista dal vivo. Non è ancora stato provato con una chiave vera.

**Realtà aumentata.** `app/src/core/usdz.js` scrive un USDZ a grandezza reale, alleggerito a circa 260.000 triangoli. Si apre con AR Quick Look: dall'app, o da Safari su iPhone e iPad. In AR il modello è fermo.

### App per iPhone e iPad

`ios/Plastico.xcodeproj` (Xcode 16 o successivo, iOS 17). L'app contiene le cartelle `app/` e `assets/` così come sono e le mostra da un indirizzo interno (`plastico://local/`): non carica nulla da un sito. Il codice Swift (`ios/Plastico/WebScreen.swift`) aggiunge ciò che una pagina non può fare: foglio di condivisione per i file esportati, AR Quick Look, e le richieste alle fonti dal vivo che non rispondono alle pagine web (adsb.lol, i feed di Roma e Torino).

Per provarla: apri il progetto, scegli il tuo iPhone e premi Esegui. Squadra e identificativo (`it.gabrielevierti.plastico`) sono già impostati. **Il progetto è stato scritto senza poterlo compilare**: il file di progetto è stato controllato solo nella forma.

### Livello di dettaglio e stampante

Il cursore **Livello di dettaglio** sposta la scala da cui compaiono le cose (da metà a circa il doppio); «automatico» è ciò che la scala consiglia. Contano anche il tipo di stampante e l'ugello: con 0,2 mm o con la resina i dettagli minimi si dimezzano. Sotto ai controlli l'app segnala ciò che può dare problemi (`app/src/core/advice.js`): modello più grande del piano, edifici troppo piccoli, linee da una sola passata, pali fragili, modelli a resina da svuotare. Dove esiste un rimedio c'è il pulsante per applicarlo.

### Richieste ai server della mappa

I server pubblici di Overpass sono gratuiti e spesso occupati, quindi l'app li interroga il meno possibile (`app/src/store.js`): ogni scaricamento copre il 15% in più per lato, resta nel browser per 30 giorni (fino a 180 MB) e serve anche le zone contenute al suo interno. Cambiare dimensioni, colori o dettaglio non fa richieste. Le altimetrie restano salvate. Si riparte dal server che ha risposto l'ultima volta. «Riscarica i dati della mappa», in fondo al passo 2, forza l'aggiornamento.

### La foto aerea (`app/src/core/aerial.js`)

Fino a 5 km di lato l'app legge Esri World Imagery nel browser e ne ricava quattro cose: colore di ogni tetto, tegole sì o no, prati e alberi, auto. La foto è ripresa un po' di lato, quindi i tetti alti vi appaiono spostati: `leanOf` stima lo spostamento per metro di altezza e lo corregge. I termini di Esri consentono di tracciare elementi vettoriali dall'immagine e chiedono l'attribuzione; la foto non viene salvata, mostrata né esportata. Prima di un uso commerciale o molto trafficato conviene rileggere quei termini. L'indirizzo è in un solo punto (`AERIAL` in `data.js`), così si può sostituire, e l'opzione si spegne dal passo 2.

Con lo stile **Realistico** anche la tavolozza viene dalla foto (`placeTones`): tetti raggruppati in sei colori al massimo, verde, terreno, asfalto e acqua. I colori si leggono e si schiariscono, la foto non finisce mai sul modello.

### Geometria (`app/src/core/build.js`)

Ogni colore è un solido chiuso calcolato con [Manifold](https://github.com/elalish/manifold). I livelli vengono scavati l'uno nell'altro, quindi due pezzi non occupano mai lo stesso volume.

| Livello | Come viene costruito |
| --- | --- |
| Terreno | Griglia di quote chiusa con base e pareti. Con più colori viene tagliato in fasce di quota. |
| Muri | Impronte OSM esatte, cortili compresi. Mura, portici e corpi più sottili di 1 mm vengono ingrossati quanto basta invece di sparire; dove un edificio è descritto a parti, ciò che le parti non coprono resta. |
| Centri abitati | Dove gli edifici sono troppo piccoli da stampare, le aree edificate della mappa diventano macchie in leggero rilievo. |
| Muri (altezze e colori) | Altezza da `height`, poi `building:levels`, poi dal tipo. Colore da `building:colour` o `building:material`, altrimenti una tinta d'intonaco scelta per edificio. Ogni edificio va al colore più vicino tra quelli della tavolozza. |
| Tetti | Forma da `roof:shape`; altrimenti dalla foto aerea: dove si vedono tegole il tetto è a falde (circa 21 gradi, col colmo a metà dell'ala), altrove piano. Il colore è quello visto nella foto, portato al filamento più vicino. |
| Facciate | Lisce, con un solco a ogni piano (predefinito: dal numero di piani o dall'altezza) oppure con finestre **inventate**. Nessuna mappa pubblica descrive finestre e balconi, quindi non vengono finti. |
| Strade | Larghezza reale per classe o da `width`/`lanes`, con un minimo stampabile che si assottiglia alle scale ampie. Tracciati smussati, incroci raccordati, spartitraffico lasciati liberi tra le carreggiate. Sui pendii il terreno viene spianato sotto la strada, così la carreggiata non è inclinata di lato. Parcheggi compresi. |
| Segnaletica | Da 1:3000 (`roadMarkings` in `detail.js`), per la guida a destra: mezzeria tratteggiata sui rettilinei e continua in curva sulle strade principali, corsie dove sono più di due, linee di margine da 1:2000, linea di arresto sulla strada che dà la precedenza, strisce pedonali parallele alla strada. Niente linee dentro gli incroci né a ridosso delle strisce. È un pezzo a filo della strada; con lo stesso colore della strada viene incisa. |
| Marciapiedi e piazze | Marciapiedi ai lati delle strade urbane, aree pedonali, vialetti, moli, banchine. |
| Binari | Tram e ferrovie. Da 1:3300 in su le due rotaie sono separate (lo scartamento viene allargato quanto serve) e poggiano sulla loro sede, che ha un colore suo. |
| Verde | Prati e parchi in un colore, boschi in un altro. |
| Alberi e prati | Dalla foto aerea e dalla mappa. Il tronco è un pezzo a sé, bruno. |
| Laghi, fiumi, mare | Laghi in piano alla quota bassa della sponda, oppure con un'onda leggera in stampa. Il terreno sotto l'acqua viene livellato, quindi pontili e moli restano bassi sull'acqua. Fontane con vasca e bordo. Fiumi incassati. Mare dalla linea di costa. |
| Arredo urbano | Da 1:1100 e per zone fino a 1,6 km: lampioni, paletti, semafori, cartelli, fermate e ingressi della metro con la scala che scende. Solo dove OpenStreetMap li riporta; spento all'inizio, perché un palo stampabile è più grosso di quello vero. |
| Sosta e corsie | `streets.js` ricava la strada com'è usata: larghezza dell'asfalto dalla foto, tipo di sosta per ogni lato (in linea, a spina, a pettine) dalle auto viste o dai tag `parking:*`, stalli disegnati. Le corsie restano sempre libere. |
| Auto | Quelle visibili nella foto aerea, col loro colore: ognuna entra nello stallo libero più vicino o, se è in marcia, al centro della sua corsia; le altre si scartano. Servono pixel da 40 cm: zone fino a circa 800 m, scala da 1:2200 in su. Mancano quelle sotto gli alberi o in ombra. Una casella riempie i posti vuoti e aggiunge traffico, **inventati**. |
| Recinzioni | Recinzioni con i paletti, muretti, siepi e cancelli, dove OpenStreetMap li riporta (`barrier=*`), da 1:2500 in su. |
| Rotte dei battelli | Le linee `route=ferry` di OpenStreetMap, tratteggiate a filo dell'acqua. Dove più linee corrono affiancate se ne disegna una. |
| Barche | **Inventate**: ormeggiate ai pontili e al largo. Da 1:10000 in su, spente all'inizio. Le posizioni reali (AIS) richiedono servizi a pagamento o con chiave. |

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
node test/live.mjs
```

Sette scene, dalla città intera all'angolo di strada: ogni pezzo è un solido chiuso, nessuna sovrapposizione, modello in un pezzo solo, cornice rotonda, fasce di quota, rotaie separate, laghi e fontane in piano, fianchi puliti, mura sottili conservate, modello a un filamento, file 3MF e STL coerenti. `detail.mjs` prova segnaletica, finestre e tetti su forme piccole (un incrocio a T, un muro, un edificio a L con cortile); `stencil.mjs` prova lo stencil su immagini sintetiche. `live.mjs` controlla posizione del sole, lettura dei feed, rete stradale e file per l'AR; `shape.mjs` controlla scalini, rotte, stampanti e file per ciascuna. Non serve `npm install`.

## Limiti noti

- Altimetria a circa 30 m, con quote al metro: da vicino viene ammorbidita per non stampare terrazze, quindi muretti e scarpate veri non ci sono.
- I colori dei muri sono quelli di OpenStreetMap dove ci sono (`building:colour`, `building:material`); altrove sono tinte verosimili, e vengono ricondotti ai filamenti scelti.
- La foto può essere di qualche anno fa: edifici, alberi e auto sono quelli di quel giorno. Le auto riconosciute per sbaglio sono possibili, per esempio su strisce non segnate sulla mappa.
- Con l'opzione «Finestre» le finestre seguono una griglia regolare: non sono quelle vere dell'edificio. Oltre 26.000 aperture il resto degli edifici resta senza.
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
