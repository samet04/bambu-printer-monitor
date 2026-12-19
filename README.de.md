# Bambu Printer Monitor

![Printer Monitor for Bambu Lab printers](docs/banner.jpg)

[English](README.md) · **Deutsch**

Ein selbst gehostetes Dashboard für **Bambu-Lab-3D-Drucker** – gemacht für Tablets an der Wand, freie Monitore und Handys.
Alle Daten kommen aus der [Bambu-Lab-Integration für Home Assistant](https://github.com/greghesp/ha-bambulab), deshalb funktioniert es mit
**jedem Drucker, den die Integration unterstützt**: X1C, X1E, X1, P1S, P1P, P2S, A1, A1 mini, H2D, H2S …

Ein kleiner Docker-Container, keine Datenbank, keine Cloud. Auf Deutsch und Englisch.

![Dashboard](docs/screenshot-de.jpg)

## Funktionen

![Features](docs/features.jpg)


- **Aktueller Druck**: Titelbild, Fortschritt, Restzeit, Fertig-Uhrzeit, Schicht, Filamentverbrauch, Geschwindigkeit, Kosten live
- **Temperaturen** von Düse (beim H2D links/rechts), Druckbett und Druckraum mit Zielwerten und Verlaufskurve
- **AMS**: alle Einheiten (AMS, AMS 2 Pro, AMS HT, AMS lite) mit Farbe, Material, Restmenge, Luftfeuchte und Trocknung; externe Spule
- **Lüfter**, Druckerstatus, WLAN, Firmware, HMS-Meldungen (mit Link ins Bambu-Wiki)
- **Live-Kamera**: direkt vom Drucker (RTSP), über Home Assistant (HLS), als Einzelbilder oder über go2rtc
- **Steuerung**: Druckraumlicht, Pause / Fortsetzen / Stopp (mit Rückfrage; abschaltbar)
- **Verlauf & Statistik**: jeder Druck mit Dauer, Filament, Strom und Kosten; Erfolgsquote, Materialverbrauch, Druckzeit pro Tag
- **Kosten & Strom**: Filamentpreis pro kg, Strompreis, optional smarte Steckdose (Leistung und Zähler)
- **Push-Benachrichtigungen** über Home Assistant (`notify.*`) und/oder Telegram: Druck fertig/fehlgeschlagen, gleich fertig, HMS-Fehler, Filament fast leer, AMS zu feucht, Wartung fällig
- **Wartungsplan** nach Betriebsstunden (anpassbar)
- **Bildschirmschoner** (Kamera im Vollbild mit Fortschritt), **Nachtmodus**, optional Raumklima und Router-Infos
- Zwei Designs (Standard und „Liquid Glass"), Leistungsstufen für schwache Tablets, Handy-Ansicht
- Alles optional und im Browser einstellbar (Zahnrad oder Taste `S`); die Einstellungen gelten für alle Bildschirme

| Statistik | Wartung | Einstellungen | Handy |
|---|---|---|---|
| ![Statistik](docs/screenshot-statistics.jpg) | ![Wartung](docs/screenshot-maintenance.jpg) | ![Einstellungen](docs/screenshot-settings.jpg) | ![Handy](docs/screenshot-mobile.jpg) |

## Voraussetzungen

- Home Assistant mit eingerichteter [Bambu-Lab-Integration](https://github.com/greghesp/ha-bambulab)
- Ein **langlebiges Zugriffstoken** eines **Administrators** (Home Assistant → Profil → Sicherheit → Langlebige Zugriffstoken).
  Admin-Rechte braucht es, um das Geräteregister für die automatische Erkennung zu lesen. Ohne Admin-Rechte wird über Entitätsnamen gesucht (weniger Funktionen, kein AMS).
- Docker (NAS, Raspberry Pi, beliebiger Server – amd64 oder arm64)

## Schnellstart

```bash
git clone https://github.com/samet04/bambu-printer-monitor.git
cd bambu-printer-monitor
# docker-compose.yml anpassen: HA_URL, HA_TOKEN und TZ
docker compose up -d --build
```

Dann `http://<server-ip>:8080` öffnen. Ohne Token startet das Dashboard im **Demo-Modus** mit Beispieldaten.

Oder mit dem fertigen Image in einer Zeile:

```bash
docker run -d --name printer-monitor --restart unless-stopped -p 8080:8080 \
  -e TZ=Europe/Berlin -e LANGUAGE=de -e HA_URL=http://homeassistant.local:8123 -e HA_TOKEN=DEIN_TOKEN \
  -v printer-data:/data ghcr.io/samet04/bambu-printer-monitor:latest
```

`docker logs printer-monitor` sollte etwa `Home Assistant connected – printer X1C: 62 entities, 1 AMS` zeigen.

## Einrichtung

### Umgebungsvariablen

| Variable | Standard | Beschreibung |
|---|---|---|
| `HA_URL` | – | Adresse von Home Assistant, z. B. `http://192.168.1.10:8123` |
| `HA_TOKEN` | – | Langlebiges Zugriffstoken (Admin). Leer → Demo-Modus |
| `TZ` | `UTC` | Zeitzone, z. B. `Europe/Berlin` |
| `LANGUAGE` | `auto` | Standardsprache: `auto` (Browser), `en`, `de` |
| `PRINTER_SERIAL` | – | Drucker auswählen, wenn Home Assistant mehrere hat |
| `TITLE` | Druckername | Überschrift |
| `HOME_URL` | – | Zeigt einen Haus-Knopf, der auf diese Adresse führt (z. B. dein eigenes Dashboard) |
| `ALLOW_CONTROL` | `1` | `0` blendet Lichtschalter und Pause/Fortsetzen/Stopp aus |
| `HA_INSECURE` | `0` | `1` akzeptiert selbstsignierte https-Zertifikate |
| `CAMERA_URL` | – | Eigene RTSP-Adresse für die Kameraquelle „Direkt" |
| `DEMO` | `0` | `1` erzwingt den Demo-Modus |
| `PORT` | `8080` | Port im Container |

Alles andere wird im Browser eingestellt (Zahnrad) und im Volume `/data` gespeichert.
Die Sprache lässt sich pro Bildschirm mit `?lang=de` oder `?lang=en` festlegen, die Handy-Ansicht mit `?mobile=1`.

### Kamera

| Quelle | Funktionsweise | Drucker |
|---|---|---|
| **Direkt** (empfohlen) | Der Container holt den RTSP-Stream des Druckers (Port 322) mit ffmpeg und reicht ihn ohne Umrechnung weiter. Läuft nur, solange jemand zuschaut. | X1-Serie, H2-Serie, P2S |
| **HA-Video** | HLS-Stream der Kamera-Entität aus Home Assistant | alle, wenn der Stream in HA funktioniert |
| **Einzelbilder** | Standbilder aus Home Assistant alle 1–10 s | alle (auch P1- und A1-Serie) |
| **go2rtc** | Bindet einen [go2rtc](https://github.com/AlexxIT/go2rtc)-Stream ein, sehr geringe Verzögerung | X1-Serie, H2-Serie, P2S |

Für **Direkt**: am Drucker *LAN Only Liveview* (bzw. LAN-Liveview) einschalten, den 8-stelligen **Zugangscode** aus den Netzwerk-Einstellungen ablesen,
dann im Dashboard: Zahnrad → Kamera → Quelle *Direkt* → Zugangscode eintragen → *Testen*. Die IP-Adresse kommt automatisch aus Home Assistant.
Der Zugangscode bleibt auf dem Server und wird nie an den Browser geschickt.

Schlägt eine Videoquelle dreimal hintereinander fehl, wechselt das Dashboard automatisch auf Einzelbilder.

### In andere Dashboards einbinden

`GET /api/summary` liefert ein kompaktes JSON (Status, Fortschritt, Restzeit, Auftragsname, Farbe des aktiven Filaments …) mit CORS,
damit andere Dashboards z. B. eine Fortschritts-Pille anzeigen können. Es enthält keine Geheimnisse.

## So funktioniert es

Der Python-Server (nur Standardbibliothek) hält eine WebSocket-Verbindung zu Home Assistant. Er liest Geräte- und Entitätsregister,
findet den Bambu-Lab-Drucker, seine AMS-Einheiten und die externe Spule über die `translation_key` der Integration – unabhängig von der
HA-Sprache, dem Druckermodell und umbenannten Entitäten – und abonniert Zustandsänderungen. Der Browser spricht nur mit diesem Server;
das Home-Assistant-Token verlässt ihn nie.

Im Volume `/data` gespeichert: `settings.json`, `jobs.json` (Druckverlauf; beim ersten Start werden die letzten ~10 Tage aus dem HA-Verlauf übernommen), `maintenance.json`.

## Fehlersuche

- **„Kein Bambu-Lab-Drucker gefunden"** – ist die Bambu-Lab-Integration installiert und der Drucker online? Gehört das Token einem Administrator?
- **Mehrere Drucker** – `PRINTER_SERIAL` setzen (das Log listet alle gefundenen Drucker).
- **Kamera „Direkt" geht nicht** – Zugangscode, LAN-Liveview am Drucker und Erreichbarkeit von Port 322 aus dem Container prüfen.
  P1/A1-Drucker haben keinen RTSP-Stream: *Einzelbilder* verwenden.
- **Falsche Uhrzeit** – `TZ` setzen.

## Hinweis

Inoffizielles Community-Projekt. Es steht in keiner Verbindung zu Bambu Lab oder Home Assistant und wird von diesen weder unterstützt noch empfohlen.
„Bambu Lab" ist eine Marke des jeweiligen Inhabers.

## Lizenz

[CC BY-NC-SA 4.0](LICENSE) – frei nutzbar, teilbar und veränderbar für **nicht-kommerzielle** Zwecke mit Namensnennung; Änderungen müssen unter derselben Lizenz weitergegeben werden. Enthält [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0) und die Schrift [Inter](https://github.com/rsms/inter) (SIL OFL 1.1).
