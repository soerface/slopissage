# Slopissage

Ein Wortratespiel, bei dem der Hinweis ein schlechtes KI-Bild ist: Der Slopkünstler schreibt einen
Prompt, eine lokale Bild-KI malt daraus etwas Fragwürdiges, und das Team sieht nur das Bild und die
Anzahl der gemeinten Wörter.

Zu zweit geht es auch: Einer promptet, einer rät, und nach jedem Zug deckt eine Kritikerin Karten auf.
Sind ihre alle offen, bevor die eigenen gefunden sind, ist die Ausstellung geplatzt.

## Starten

    DEVICE=vulkan1 scripts/play.sh                # Spiel auf http://localhost:8765 und Bild-KI
    HOST=0.0.0.0 DEVICE=vulkan1 scripts/play.sh   # auch für andere im Netzwerk

Braucht Node ab 22 und Nix. Beim ersten Mal wird das Modell geladen (2,3 GB, nach
`~/.cache/slopissage`). Ohne Modell, mit Gekritzel statt KI: `npm run mock`.

Allein ausprobieren: Raum öffnen, dann besetzen Bots die freien Plätze:

    node scripts/bots.js ABCD

Oder `http://localhost:8765/#debug` öffnen: ein laufendes Spiel, in dem man alle Rollen in einem Tab
spielt, mit einer Leiste zum Wechseln. Alle Einstellungen lassen sich dort im Spiel ändern. Dort gibt es auch das „Bildlabor“, um Optionen des Bildmodells
auszuprobieren.

Oder mehrere Tabs mit `?p=2`, `?p=3`, … öffnen, jeder ist dann eine eigene Person.

Tests: `npm test`.

## An einem Rechner spielen

„An einem Rechner spielen“ auf der Startseite öffnet einen Raum für zwei Fenster desselben Browsers: das
Ratefenster für den großen Bildschirm, und eins mit den Farben, vor dem beide Slopkünstler sitzen. Das
Ratefenster zeigt nur an, die Slopkünstler klicken auch für ihr Team. Solange sie überlegen, laufen dort
die bisherigen Bilder als Diashow.

## Regeln

Ausführlich auf der Startseite. Kurz: 25 Wörter, 9 für das Team, das anfängt, 8 für das andere, 7 neutrale, 1 schwarze
Karte. Geraten werden darf bis zur Anzahl (1 bis 9) plus eins. Außerdem:

- Offene Wörter dürfen im Prompt stehen. In der Lobby lässt sich das verbieten, dann deutsch und englisch.
- Die Prompts bleiben geheim und werden am Ende bei allen Bildern aufgelöst.
- Einstellbar: wie schlecht die Bilder sind, wie viele es pro Prompt gibt (der Slopkünstler sucht eins
  aus), und wie oft man neu prompten darf (normalerweise einmal).
- Niemand kann ein laufendes Spiel abbrechen (außer beim Spielen an einem Rechner). Wer rausfliegt, kommt über den Link zurück auf den
  eigenen Platz, auch auf einem anderen Gerät mit demselben Namen.
- Verschwindet ein Slopkünstler, kann jemand aus dem Team übernehmen. Wer die Farben gesehen hat,
  darf in der Runde nicht mehr raten.

## Aufbau

| Datei | Inhalt |
| --- | --- |
| `game.js` | Regeln, und in `Room.view`, was eine Person sehen darf |
| `server.js` | HTTP, Live-Updates (Server-Sent Events), Räume im Speicher |
| `painter.js` | Prompt → Bild, Qualitätsstufen |
| `words.js` | Wortliste deutsch/englisch |
| `public/sounds.js` | Soundeffekte, im Browser erzeugt |
| `public/lab.js` | Bildlabor des Debug-Modus |
| `public/` | Oberfläche, ohne Build-Schritt (`vendor/qrcode.mjs`: qrcode-generator 2.0.4, MIT) |

Keine Abhängigkeiten. Räume überleben keinen Neustart des Servers.

## Bildgenerierung

Der Spielserver spricht die AUTOMATIC1111-API (`/sdapi/v1/txt2img`) unter `SD_URL`. Dahinter läuft
SD-Turbo (8 Bit) auf [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp).

Gemessen am 30.12.2026 auf dem Laptop (i7-12700H), ein Schritt, ohne Laden des Modells:

| Gerät | 256 px | 512 px |
| --- | --- | --- |
| RTX 3050 Ti, offener Treiber (`vulkan1`) | 0,4 s | 2,3 s (erster Lauf) |
| Intel Iris Xe (`vulkan0`) | 2,3 s (erster Lauf) | 8 s (erster Lauf) |
| CPU | 35 s | 158 s |

Die Qualitätsstufen stehen in `painter.js`: „Gut“ 512 px und 4 Schritte, „Mies“ (Standard) 448 px und
2 Schritte, „Unterirdisch“ 384 px, 1 Schritt und CFG 2. Was die Parameter bewirken, bei gleichem Prompt
und Seed:

![Vergleich der Parameter](docs/bildparameter.jpg)

Die Server schreiben den Prompt in die Metadaten der PNGs; `painter.js` entfernt sie.

Lizenz: SD-Turbo steht unter Stability AIs eigener Lizenz, siehe
[Modellseite](https://huggingface.co/stabilityai/sd-turbo). Vor einem öffentlichen Betrieb prüfen.
