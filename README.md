# Bambu Printer Monitor

![Printer Monitor for Bambu Lab printers](docs/banner.jpg)

**English** · [Deutsch](README.de.md)

A self-hosted dashboard for **Bambu Lab 3D printers**, built for wall-mounted tablets, spare monitors and phones.
It reads everything from the [Bambu Lab integration for Home Assistant](https://github.com/greghesp/ha-bambulab), so it works with
**any printer the integration supports**: X1C, X1E, X1, P1S, P1P, P2S, A1, A1 mini, H2D, H2S …

One small Docker container, no database, no cloud. Available in English and German.

![Dashboard](docs/screenshot.jpg)

## Features

![Features](docs/features.jpg)


- **Current print**: cover image, progress, remaining time, finish time, layer, filament used, speed profile, live cost estimate
- **Temperatures** of nozzle (also left/right on H2D), bed and chamber with targets and a history chart
- **AMS**: every unit (AMS, AMS 2 Pro, AMS HT, AMS lite) with colours, material, remaining filament, humidity and drying status; external spool
- **Fans**, printer status, Wi-Fi, firmware, HMS messages (with a link to the Bambu wiki)
- **Live camera**: straight from the printer (RTSP), via Home Assistant (HLS), as snapshots or via go2rtc
- **Controls**: chamber light, pause / resume / stop (with confirmation; can be turned off)
- **History & statistics**: every print with duration, filament, energy and cost; success rate, material usage, print time per day
- **Costs & power**: filament price per kg, electricity price, optional smart plug (power and energy)
- **Push notifications** via Home Assistant (`notify.*`) and/or Telegram: print finished/failed, almost done, HMS errors, filament low, AMS too humid, maintenance due
- **Maintenance plan** based on operating hours (editable)
- **Screensaver** (camera full screen with progress), **night mode**, optional room climate and router info
- Two designs (standard and "Liquid Glass"), performance levels for weak tablets, phone layout
- Everything optional and configurable in the browser (gear icon or key `S`); settings are shared by all screens

| Statistics | Maintenance | Settings | Phone |
|---|---|---|---|
| ![Statistics](docs/screenshot-statistics.jpg) | ![Maintenance](docs/screenshot-maintenance.jpg) | ![Settings](docs/screenshot-settings.jpg) | ![Phone](docs/screenshot-mobile.jpg) |

## Requirements

- Home Assistant with the [Bambu Lab integration](https://github.com/greghesp/ha-bambulab) set up for your printer
- A **long-lived access token** of an **admin user** (Home Assistant → your profile → Security → Long-lived access tokens).
  Admin rights are needed to read the device registry for the automatic detection. Without admin rights a fallback based on entity names is used (fewer features, no AMS).
- Docker (NAS, Raspberry Pi, any server – amd64 or arm64)

## Quick start

```bash
git clone https://github.com/samet04/bambu-printer-monitor.git
cd bambu-printer-monitor
# edit docker-compose.yml: HA_URL, HA_TOKEN and TZ
docker compose up -d --build
```

Open `http://<server-ip>:8080`. Without a token the dashboard starts in **demo mode** with sample data.

Or as a single command with the prebuilt image:

```bash
docker run -d --name printer-monitor --restart unless-stopped -p 8080:8080 \
  -e TZ=Europe/Berlin -e HA_URL=http://homeassistant.local:8123 -e HA_TOKEN=YOUR_TOKEN \
  -v printer-data:/data ghcr.io/samet04/bambu-printer-monitor:latest
```

Check the log with `docker logs printer-monitor` – it should say something like
`Home Assistant connected – printer X1C: 62 entities, 1 AMS`.

## Configuration

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `HA_URL` | – | Home Assistant address, e.g. `http://192.168.1.10:8123` |
| `HA_TOKEN` | – | Long-lived access token (admin). Empty → demo mode |
| `TZ` | `UTC` | Time zone, e.g. `Europe/Berlin`, `America/New_York` |
| `LANGUAGE` | `auto` | Default UI language: `auto` (browser), `en`, `de` |
| `PRINTER_SERIAL` | – | Pick a printer if Home Assistant has several |
| `TITLE` | printer name | Page title |
| `HOME_URL` | – | Shows a "home" button linking to this URL (e.g. your own dashboard) |
| `ALLOW_CONTROL` | `1` | `0` hides the light switch and pause/resume/stop |
| `HA_INSECURE` | `0` | `1` accepts self-signed https certificates |
| `CAMERA_URL` | – | Custom RTSP URL for the "Direct" camera source |
| `DEMO` | `0` | `1` forces demo mode |
| `PORT` | `8080` | Port inside the container |

Everything else is set in the browser (gear icon) and stored in the `/data` volume.
The language can also be forced per screen with `?lang=en` or `?lang=de`, the phone layout with `?mobile=1`.

### Camera

| Source | How it works | Printers |
|---|---|---|
| **Direct** (recommended) | The container pulls the printer's RTSP stream (port 322) with ffmpeg and passes it on without re-encoding. Only runs while someone is watching. | X1 series, H2 series, P2S |
| **HA video** | HLS stream of the camera entity from Home Assistant | all, if the stream works in HA |
| **Snapshots** | Still images from Home Assistant every 1–10 s | all (incl. P1 and A1 series) |
| **go2rtc** | Embeds a [go2rtc](https://github.com/AlexxIT/go2rtc) stream, very low latency | X1 series, H2 series, P2S |

For **Direct**: enable *LAN Only Liveview* (or LAN liveview) on the printer, note the 8-character **access code** from the printer's network settings,
then in the dashboard: gear → Camera → Source *Direct* → enter the access code → *Test*. The IP address is taken from Home Assistant automatically.
The access code stays on the server and is never sent to the browser.

If a video source fails three times in a row, the dashboard falls back to snapshots automatically.

### Embedding in other dashboards

`GET /api/summary` returns a compact JSON (status, progress, remaining time, job name, colour of the active filament …) with CORS enabled,
so other dashboards can show a progress pill. No secrets are included.

## How it works

The Python server (standard library only) keeps one WebSocket connection to Home Assistant. It reads the device and entity registry,
finds the Bambu Lab printer, its AMS units and the external spool by the integration's `translation_key` – independent of the
HA language, the printer model and renamed entities – and subscribes to state changes. The browser only talks to this server;
the Home Assistant token never leaves it.

Data stored in `/data`: `settings.json`, `jobs.json` (print history, imported from the last ~10 days of HA history on first start), `maintenance.json`.

## Troubleshooting

- **"No Bambu Lab printer found"** – is the Bambu Lab integration installed and the printer online? Is the token from an admin user?
- **Several printers** – set `PRINTER_SERIAL` (the log lists all printers found).
- **Camera "Direct" fails** – check the access code, LAN liveview on the printer, and that the container can reach the printer on port 322.
  P1/A1 printers have no RTSP stream: use *Snapshots*.
- **Wrong time** – set `TZ`.

## Disclaimer

This is an unofficial community project. It is not affiliated with, endorsed by or supported by Bambu Lab or Home Assistant.
"Bambu Lab" is a trademark of its respective owner.

## License

[CC BY-NC-SA 4.0](LICENSE) – free to use, share and adapt for **non-commercial** purposes with attribution; changes must be shared under the same license. Includes [hls.js](https://github.com/video-dev/hls.js) (Apache 2.0) and the [Inter](https://github.com/rsms/inter) font (SIL OFL 1.1).
