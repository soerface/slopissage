# Slopissage

**KI-Kunst zum Fremdschämen.** Ein Wortratespiel für 2 bis viele Leute, bei dem der Hinweis ein schlechtes
KI-Bild ist: Der Slopkünstler schreibt einen Prompt, eine lokale Bild-KI malt daraus etwas Fragwürdiges,
und die anderen sehen nur das Bild und die Anzahl der gemeinten Wörter.

**▶ Direkt spielen: [slopissage.soerface.de](https://slopissage.soerface.de)**

Gespielt wird mit zwei Teams oder gemeinsam gegen die Kritikerin, jeder am eigenen Gerät oder alle
zusammen vor einem Fernseher. Die Regeln stehen auf der Startseite.

Beides lässt sich mischen: Vor der Leinwand raten alle laut, gepromptet wird am Rechner, und wer will, kommt mit
Handy oder von woanders dazu. Auch ein laufendes Spiel lässt sich mit dem Raumcode auf einen großen Bildschirm holen.
Wer erst während des Spiels dazukommt, schaut ohne Namen zu und tippt an, welche Karten er wählen würde.

*In English: a party game where a bad local image AI paints the clues, in English and German, playable at
[slopissage.soerface.de](https://slopissage.soerface.de). The language can be switched on the home page.*

Slopkünstler können schon den nächsten Prompt vorbereiten, während das andere Team noch rät, sehen einander
über die Schulter, und merken sich die schönsten Unfälle für die Galerie am Ende.

Schläft ein Slopkünstler ein, auf den alle warten, können die anderen mit Mehrheit Ersatz wählen: nach 2 Minuten ohne
Lebenszeichen, und erst nach einer Warnung.

## Selbst betreiben

Mit [Docker](https://docs.docker.com/engine/install/) unter Linux und einer Grafikkarte, die Vulkan kann
(AMD, Intel oder NVIDIA mit dem offenen Treiber, etwa 3 GB Grafikspeicher):

    curl -O https://raw.githubusercontent.com/soerface/slopissage/main/compose.yaml
    docker compose up -d

Dann <http://localhost:8765> öffnen, oder von anderen Geräten im Netzwerk die Adresse des Rechners. Beim
ersten Start wird das Modell geladen (2,3 GB), so lange „hat das Atelier geschlossen“. Fortschritt und
Fehler zeigt `docker compose logs -f painter`.

**NVIDIA mit dem Treiber von NVIDIA:** Dafür braucht es das
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
und zusätzlich `compose.cuda.yaml` (noch ungetestet, Rückmeldungen willkommen):

    docker compose -f compose.yaml -f compose.cuda.yaml up -d

**macOS und Windows:** Docker kommt dort nicht an die Grafikkarte. Deshalb läuft nur das Spiel im Container,
und der Painter direkt auf dem Rechner. Er braucht [Node](https://nodejs.org) ab 22.2, dieses Repository, das
[Modell](https://huggingface.co/gpustack/stable-diffusion-v2-1-turbo-GGUF) und `sd-server` aus den
[Releases von stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp/releases):

    PAINTER_TOKEN=geheim docker compose up -d game
    sd-server -m stable-diffusion-v2-1-turbo-Q8_0.gguf --listen-port 7861
    PAINTER_TOKEN=geheim npm run painter

### Spiel und Painter auf verschiedenen Rechnern

Der Painter fragt beim Spiel nach Arbeit, nie umgekehrt. Er kann also zu Hause hinter jedem Router stehen
und das Spiel auf einem kleinen Server ohne Grafikkarte. Auf beiden Seiten kommt dieselbe `compose.yaml`
zum Einsatz, mit demselben Schlüssel in `.env` (siehe [.env.example](.env.example)):

    # auf dem Server
    docker compose up -d game

    # auf dem Rechner mit Grafikkarte, mit GAME_URL=https://… in .env
    docker compose up -d --no-deps painter

Es dürfen auch mehrere Painter sein. Ist keiner da, sagt die Seite, dass das Atelier geschlossen hat.

Auf einem öffentlichen Server gehört ein Reverse-Proxy mit HTTPS davor, und `TRUST_PROXY=1` in `.env`, damit
die Limits pro Besucher zählen.

### Updates

    docker compose pull && docker compose up -d

Laufende Spiele überstehen das: Räume und Bilder liegen im Volume `data` und werden nach dem Neustart geladen,
angefangene Bilder weitergemalt. Offene Seiten verbinden sich neu und laden, wenn nötig, die neue Version. Räume,
die 12 Stunden lang niemand benutzt, werden samt Bildern gelöscht.

### Statistik

Mit `METRICS_PORT` liefert das Spiel auf einem eigenen Port Zahlen für [Prometheus](https://prometheus.io),
der nicht öffentlich sein darf. Zum Beispiel, wie ausgelastet der Painter ist:

    sum(rate(slopissage_painting_seconds_total[1h]))

1 heißt, dass er ununterbrochen malt. Wie lange Bilder warten, steht in `slopissage_queue_seconds`, abgewiesene
Anfragen in `slopissage_refused_total`.

## Entwickeln

    npm run mock                   # Spiel mit buntem Rauschen statt KI, ohne Abhängigkeiten
    npm test
    node scripts/bots.js ABCD      # Bots besetzen die freien Plätze eines Raums
    DEVICE=vulkan1 scripts/play.sh # alles ohne Container, mit Nix
    docker compose -f compose.yaml -f compose.build.yaml up -d --build   # Container selbst bauen

Mehrere Tabs mit `?p=2`, `?p=3`, … sind jeweils eine eigene Person.

| Datei | Inhalt |
| --- | --- |
| `game.js` | Regeln, und in `Room.view`, was eine Person sehen darf |
| `server.js` | HTTP, Live-Updates (Server-Sent Events), Räume und Bilder |
| `store.js` | Räume und Bilder über einen Neustart retten |
| `studio.js` | Warteschlange der Bilder und die Schnittstelle für Painter |
| `limits.js`, `metrics.js`, `token.js`, `png.js` | Limits, Statistik, Schlüssel der Painter, Metadaten entfernen |
| `words.js` | Wortlisten deutsch und englisch, fast nur Wörter mit mehreren Bedeutungen |
| `public/i18n.js` | Englische Übersetzung. Schlüssel sind die deutschen Texte im Code, ein Test findet vergessene |
| `public/gallery.js`, `public/zip.js` | Galerie der eigenen Favoriten, nur im Browser gespeichert |
| `public/` | Oberfläche, ohne Build-Schritt |
| `painter/` | Worker, Bild-KI und Qualitätsstufen |

**Räume älterer Versionen müssen weiter funktionieren.** `test/saved/` enthält gespeicherte Räume, die ein Test lädt und
zu Ende spielt. Ändert sich, was `Room.serialize` speichert, kommen neue Beispiele dazu (`node scripts/save-rooms.js NAME`),
die alten bleiben unverändert.

Das Modell ist für 512 px, 1 bis 4 Schritte und einen CFG-Wert von 1 gemacht. Je weiter weg davon, desto
schlechter die Bilder, und genau das nutzen die Qualitätsstufen in `painter/worker.js`. Verschiedene Werte bei
gleichem Prompt und Seed:

![Vergleich der Parameter](docs/bildparameter.jpg)

## Mitmachen

Fehler und Ideen gern als [Issue](https://github.com/soerface/slopissage/issues). Dieses Repository ist ein
Spiegel, Pull Requests werden hier nicht angenommen.

## Lizenz

[MIT](LICENSE). Die Bilder malt SD-Turbo, **Powered by Stability AI**. Das Modell steht unter der
[Stability AI Community License](LICENSES/stability-ai-community.md) und wird erst beim Start geladen. Wer
Slopissage betreibt, nutzt es unter dieser Lizenz. Einzelheiten und weitere Lizenzen stehen in [NOTICE](NOTICE).
