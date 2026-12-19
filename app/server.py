"""Printer Monitor – dashboard for Bambu Lab printers, fed by the Bambu Lab integration of Home Assistant.

Python standard library only. Start: python app/server.py
Environment variables: see docker-compose.yml / README.md
"""
import json
import math
import os
import sys
import threading
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ha  # noqa: E402
import directcam  # noqa: E402
import features  # noqa: E402

VERSION = "1.0.0"
PORT = int(os.environ.get("PORT", "8080"))
HA_URL = os.environ.get("HA_URL", "").rstrip("/")
HA_TOKEN = os.environ.get("HA_TOKEN", "").strip()
PRINTER_SERIAL = os.environ.get("PRINTER_SERIAL", "")
LANGUAGE = os.environ.get("LANGUAGE", "auto").strip().lower() or "auto"     # default for the language setting
HA_INSECURE = os.environ.get("HA_INSECURE", "0") == "1"
CONTROL = os.environ.get("ALLOW_CONTROL", "1") != "0"
TITLE = os.environ.get("TITLE", "")
HOME_URL = os.environ.get("HOME_URL", "").strip()
DEMO = os.environ.get("DEMO", "0") == "1" or not HA_TOKEN or HA_TOKEN in ("YOUR_TOKEN", "HIER_DEIN_TOKEN")
STATIC = Path(__file__).parent / "static"
DATA_DIR = Path(os.environ.get("DATA_DIR", str(Path(__file__).parent.parent / "data")))
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8",
        ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".ico": "image/x-icon"}
UI_LANGS = ("en", "de")


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


PR = None if DEMO else ha.Printer(HA_URL, HA_TOKEN, PRINTER_SERIAL, UI_LANGS, HA_INSECURE, log)

_cache = {}
_cache_lock = threading.Lock()


def cached(key, ttl, fn):
    with _cache_lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
    val = fn()
    with _cache_lock:
        _cache[key] = (time.time(), val)
    return val


def fail(code, msg=None):
    """Error answer for the browser: the UI translates `code`, `error` is the English fallback."""
    return {"error": msg or code, "code": code}


# ───────────────────────── Settings (shared by all screens) ─────────────────────────
DEFAULTS = {
    "language": LANGUAGE if LANGUAGE in ("auto",) + UI_LANGS else "auto",
    # camera: "direct" = RTSP from the printer (IP empty = from HA), access code stays on the server
    "camera": {"mode": "hls", "place": "tile", "interval": 2, "go2rtc_url": "", "go2rtc_src": "printer", "fit": "cover",
               "ip": "", "code": "", "path": "/streaming/live/1"},
    "ams_details": True,       # tap a slot → details
    "download": True,          # model download progress when a print starts
    "drying": True,            # drying details (temperature, duration, filament)
    "tech": True,              # "More" button with technical info
    "fans": True,              # fan card (or compact list when the camera tile takes its place)
    "chart": True,             # temperature history
    "toast": True,             # "print finished" notice
    # router integration (e.g. FRITZ!Box, UniFi): internet switch + device_tracker of the printer
    "network": {"enabled": False, "switch": "", "tracker": "", "control": False},
    # costs: filament price per kg, electricity per kWh, average power while printing (estimate without a meter)
    "costs": {"enabled": True, "currency": "EUR", "kg": 20.0, "kwh": 0.30, "watts": 150},
    # power meter (e.g. smart plug): power in W, energy counter in kWh
    "power": {"enabled": False, "power": "", "energy": ""},
    # room climate next to the printer (shown below the title)
    "room": {"enabled": False, "temp": "", "hum": "", "co2": ""},
    # warning thresholds (screen and push): minutes before the end, filament left %, AMS humidity %
    "warn": {"soon": 10, "filament": 10, "humidity": 40},
    # push notifications via Home Assistant (notify.*) and/or Telegram
    "notify": {"enabled": False, "service": "", "telegram_token": "", "telegram_chat": "",
               "finish": True, "failed": True, "soon": True, "hms": True, "filament": True, "humidity": True, "maintenance": True},
    "history": True,           # "History & statistics" button
    "maintenance": True,       # "Maintenance" button
    "saver": {"minutes": 0, "only_printing": True},              # screensaver (0 = off)
    "night": {"enabled": False, "start": "22:00", "end": "07:00", "mode": "dim", "not_printing": True},
}
SECRETS = (("camera", "code"), ("notify", "telegram_token"))
RANGES = {"interval": (0.5, 60), "kg": (0, 1000), "kwh": (0, 5), "watts": (0, 3000), "soon": (0, 120), "filament": (0, 100),
          "humidity": (0, 100), "minutes": (0, 240)}
CHOICES = {"language": ("auto",) + UI_LANGS, "mode": ("direct", "hls", "snapshot", "go2rtc", "off"), "place": ("tile", "cover", "button"),
           "fit": ("cover", "contain")}
_settings_lock = threading.Lock()


def _merge(base, patch):
    out = {}
    for k, dv in base.items():
        pv = patch.get(k, dv) if isinstance(patch, dict) else dv
        if isinstance(dv, dict):
            out[k] = _merge(dv, pv if isinstance(pv, dict) else {})
        elif isinstance(dv, bool):
            out[k] = bool(pv)
        elif isinstance(dv, (int, float)):
            lo, hi = RANGES.get(k, (0, 100000))
            try:
                out[k] = max(lo, min(hi, float(str(pv).replace(",", "."))))
            except (TypeError, ValueError):
                out[k] = dv
        else:
            val = str(pv)[:300]
            out[k] = val if k not in CHOICES or val in CHOICES[k] else dv
    return out


def get_settings():
    try:
        raw = json.loads((DATA_DIR / "settings.json").read_text("utf-8"))
    except (OSError, ValueError):
        raw = {}
    if "fritz" in raw and "network" not in raw:      # settings of early versions
        raw["network"] = raw.pop("fritz")
    return _merge(DEFAULTS, raw)


def save_settings(patch):
    with _settings_lock:
        cur = get_settings()
        for grp, key in SECRETS:     # an empty secret means "unchanged" (the browser only sees a mask)
            if isinstance((patch or {}).get(grp), dict) and patch[grp].get(key, None) == "":
                patch[grp].pop(key)
        for k, val in (patch or {}).items():
            if k in cur and isinstance(cur[k], dict) and isinstance(val, dict):
                cur[k].update(val)
            elif k in cur:
                cur[k] = val
        cur = _merge(DEFAULTS, cur)
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp = DATA_DIR / "settings.json.tmp"
        tmp.write_text(json.dumps(cur, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(DATA_DIR / "settings.json")
    apply_settings(cur)
    return cur


def public_settings():
    """Settings for the browser – secrets never leave the server."""
    st = get_settings()
    st["camera"]["code_set"] = bool(st["camera"]["code"])
    st["camera"]["code"] = ""
    st["notify"]["telegram_set"] = bool(st["notify"]["telegram_token"])
    st["notify"]["telegram_token"] = ""
    return st


def server_language():
    """Language of push notifications: the setting, otherwise Home Assistant's language, otherwise English."""
    lang = get_settings()["language"]
    if lang in UI_LANGS:
        return lang
    ha_lang = (PR.ha_language if PR else "") or ""
    return ha_lang[:2] if ha_lang[:2] in UI_LANGS else "en"


def apply_settings(st=None):
    st = st or get_settings()
    if PR:
        nw, pw, rm = st["network"], st["power"], st["room"]
        ex = set()
        if nw["enabled"]:
            ex |= {nw["switch"], nw["tracker"]}
        if pw["enabled"]:
            ex |= {pw["power"], pw["energy"]}
        if rm["enabled"]:
            ex |= {rm["temp"], rm["hum"], rm["co2"]}
        PR.extra = {e for e in ex if e}


# ───────────────────────── Demo (without Home Assistant) ─────────────────────────
DEMO_T0 = time.time()
DEMO_LIGHT = [True]
DEMO_NET = [True]


def _dv(s, u=None, a=None):
    return {"s": s, "u": u, "a": a or {}, "t": None, "e": "demo", "n": "Demo"}


def demo_state():
    # 40-minute cycle: 1 min preparing, 36 min printing, 3 min finished
    cyc = (time.time() - DEMO_T0 + 60 * 26) % 2400
    total = 120
    if cyc < 60:
        status, stage, prog = "prepare", "heatbed_preheating", 0
    elif cyc < 2220:
        status, stage, prog = "running", "printing", (cyc - 60) / 2160 * 100
    else:
        status, stage, prog = "finish", "idle", 100
    printing = status == "running"
    layer = max(1, round(prog / 100 * total)) if status != "prepare" else 0
    rem_h = max(0.0, (2160 - (cyc - 60)) / 2160 * 3.8) if printing else 0
    now = datetime.now(timezone.utc)
    start = now - timedelta(hours=3.8 * prog / 100 + 0.1)
    end = now + timedelta(hours=rem_h)
    w = math.sin(time.time() / 9)
    nozzle_t = 220 if status != "finish" else 46
    bed_t = 55 if status != "finish" else 33
    trays = [("#E8483B", "Bambu PLA Basic", "PLA", 72), ("#F5F5F5", "Bambu PLA Matte", "PLA", 46), ("#2E7D32", "Generic PETG", "PETG", -1), ("#3B6FE8", "Generic PLA", "PLA", 8)]
    active_slot = 0 if printing else -1
    tv = []
    for i, (c, n, t, r) in enumerate(trays):
        tv.append(_dv(n, None, {"slot": i + 1, "active": printing and i == active_slot, "color": c + "FF", "cols": [c + "FF"], "empty": False,
                                "name": n, "type": t, "remain": r, "filament_id": "GFA00", "remain_enabled": True, "nozzle_temp_min": "190", "nozzle_temp_max": "230"}))
    v = {
        "print_status": _dv(status), "stage": _dv(stage), "print_progress": _dv(str(round(prog)), "%"),
        "current_layer": _dv(str(layer)), "total_layers": _dv(str(total)),
        "remaining_time": _dv(str(rem_h), "h"), "end_time": _dv(end.isoformat()), "start_time": _dv(start.isoformat()),
        "subtask_name": _dv("3DBenchy_Multicolor"), "gcode_file": _dv("/data/Metadata/plate_1.gcode"),
        "nozzle_temp": _dv(f"{nozzle_t + w * 0.6:.0f}", "°C"), "target_nozzle_temp": _dv(str(nozzle_t if status != "finish" else 0), "°C"),
        "bed_temp": _dv(f"{bed_t + w * 0.3:.0f}", "°C"), "target_bed_temp": _dv(str(bed_t if status != "finish" else 0), "°C"),
        "chamber_temp": _dv("34" if status != "finish" else "27", "°C"),
        "aux_fan_speed": _dv("40" if printing else "0", "%"), "chamber_fan_speed": _dv("30" if printing else "10", "%"),
        "cooling_fan_speed": _dv("100" if printing else "0", "%"), "heatbreak_fan_speed": _dv("100" if status != "finish" else "0", "%"),
        "speed_profile": _dv("standard"), "airduct_mode": _dv("cooling"), "print_type": _dv("local"),
        "printer_name": _dv("Demo Printer"),
        "print_length": _dv("28.40", "m", {"AMS 1 Tray 1": 12.1, "AMS 1 Tray 2": 9.4, "AMS 1 Tray 4": 6.9}),
        "print_weight": _dv("84.6", "g", {"AMS 1 Tray 1": 36.2, "AMS 1 Tray 2": 27.9, "AMS 1 Tray 4": 20.5}),
        "print_bed_type": _dv("textured_plate"),
        "active_tray": _dv("Bambu PLA Basic", None, {"color": "#E8483BFF", "type": "PLA", "tray_index": 0, "ams_index": 0}) if printing else _dv("none"),
        "nozzle_diameter": _dv("0.4", "mm"), "nozzle_type": _dv("hardened_steel"), "ip_address": _dv("192.168.1.50"),
        "serial": _dv("00M00A000000000"), "wifi_signal": _dv("-52", "dBm"), "total_usage_hours": _dv("412.3", "h"),
        "mqtt_mode": _dv("local"), "sdcard_status": _dv("present"), "printable_objects": _dv("1"), "skipped_objects": _dv("0"),
        "model_download_percentage": _dv(str(min(100, round(cyc / 50 * 100))) if cyc < 50 else "0", "%"),
        "gcode_file_downloaded": _dv("3DBenchy_Multicolor.gcode.3mf"), "mqtt_encryption": _dv("off"), "developer_lan_mode": _dv("off"),
        "hybrid_mode_blocks_control": _dv("off"), "camera_switch": _dv("on"),
        "online": _dv("on"), "door_open": _dv("off"), "print_error": _dv("off"), "firmware_update": _dv("off"), "timelapse": _dv("on"),
        "hms_errors": _dv("off", None, {"Count": 0}),
        "extruder_filament_state": _dv("on"), "chamber_light": _dv("on" if DEMO_LIGHT[0] else "off"), "cover_image": _dv("demo"),
    }
    ams = [{"name": "AMS 1", "model": "AMS", "trays": tv, "v": {
        "humidity": _dv("31", "%"), "humidity_index": _dv("2"), "ams_temp": _dv("27.4", "°C"),
        "active_ams": _dv("on" if printing else "off")}}]
    ext = _dv("?", None, {"empty": True, "name": "?", "type": "?", "color": "#00000000", "active": False, "remain": -1})
    stt = get_settings()
    nw, pwc, rmc = stt["network"], stt["power"], stt["room"]
    x = {}
    if pwc["enabled"]:
        if pwc["power"]:
            x[pwc["power"]] = _dv(f"{(142 if printing else 9) + w * 6:.1f}", "W")
        if pwc["energy"]:
            x[pwc["energy"]] = _dv(f"{41.2 + (time.time() - DEMO_T0) / 3600 * 0.14:.3f}", "kWh")
    if rmc["enabled"]:
        if rmc["temp"]:
            x[rmc["temp"]] = _dv("21.6", "°C")
        if rmc["hum"]:
            x[rmc["hum"]] = _dv("45", "%")
        if rmc["co2"]:
            x[rmc["co2"]] = _dv("690", "ppm")
    if nw["enabled"]:
        if nw["switch"]:
            x[nw["switch"]] = _dv("on" if DEMO_NET[0] else "off")
        if nw["tracker"]:
            x[nw["tracker"]] = _dv("home", None, {"ip": "192.168.1.50", "mac": "00:00:00:00:00:00", "connection_type": "WLAN", "ssid": "Demo-WiFi",
                                                  "connected_to": "router", "host_name": "bambu-printer", "last_time_reachable": datetime.now(timezone.utc).isoformat()})
    return {"connected": True, "error": "", "error_code": "", "demo": True, "x": x, "device": {"name": "Demo Printer", "model": "X1C", "sw": "01.08.00.00"},
            "v": v, "ams": ams, "external": ext, "labels": {}, "version": int(time.time())}


def demo_history(hours):
    now = time.time()
    pts = {"nozzle_temp": [], "bed_temp": [], "chamber_temp": []}
    t = now - hours * 3600
    while t <= now:
        age = now - t
        warm = 1 - math.exp(-max(0, hours * 3600 - age - 300) / 400) if age < hours * 3600 - 300 else 0
        iso = datetime.fromtimestamp(t, timezone.utc).isoformat()
        pts["nozzle_temp"].append([iso, round(25 + (195 * warm) + math.sin(t / 50) * 0.8, 1)])
        pts["bed_temp"].append([iso, round(24 + 31 * min(1, warm * 1.2), 1)])
        pts["chamber_temp"].append([iso, round(24 + 10 * (1 - math.exp(-max(0, hours * 3600 - age - 300) / 2400)), 1)])
        t += 120
    return {"series": pts, "hours": hours}


# ───────────────────────── Home Assistant ─────────────────────────
def ha_history(hours):
    ids = PR.history_ids()
    if not ids:
        return {"series": {}, "hours": hours}
    start = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%S%z")
    q = urllib.parse.urlencode({"filter_entity_id": ",".join(ids), "minimal_response": "", "no_attributes": ""})
    raw = PR.rest(f"/api/history/period/{urllib.parse.quote(start)}?{q}", timeout=20)
    rev = {eid: k for k, eid in PR.map.items()}
    out = {}
    for lst in raw or []:
        if not lst:
            continue
        key = rev.get(lst[0].get("entity_id"))
        if not key:
            continue
        pts = []
        for p in lst:
            try:
                pts.append([p.get("last_changed") or p.get("last_updated"), float(p["state"])])
            except (TypeError, ValueError, KeyError):
                pass
        out[key] = pts
    return {"series": out, "hours": hours}


def current_state():
    return demo_state() if DEMO else PR.snapshot()


CAM = directcam.DirectCam(log)
FEAT = features.Features(DATA_DIR, current_state, get_settings, server_language, log, ha_rest=(PR.rest if PR else None), demo=DEMO)


def config():
    return {"title": TITLE, "home": HOME_URL, "live": FEAT.live(), "control": CONTROL, "demo": DEMO, "version": VERSION,
            "settings": public_settings(), "ffmpeg": CAM.available}


def summary():
    """Short summary for other dashboards (CORS enabled) – no secrets."""
    st = current_state()
    v = st.get("v") or {}
    s = lambda k: (v.get(k) or {}).get("s")

    def num(k):
        try:
            return float(s(k))
        except (TypeError, ValueError):
            return None
    tray = (v.get("active_tray") or {}).get("a") or {}
    return {"connected": st.get("connected"), "online": s("online") != "off", "status": s("print_status"), "stage": s("stage"),
            "name": (s("subtask_name") or "").replace("_", " "), "progress": num("print_progress"), "remaining_h": num("remaining_time"),
            "end": s("end_time"), "layer": num("current_layer"), "layers": num("total_layers"), "color": (tray.get("color") or "")[:7],
            "nozzle": num("nozzle_temp"), "bed": num("bed_temp"), "hms": (v.get("hms_errors") or {}).get("s") == "on",
            "maintenance_due": FEAT.due_count(), "model": (st.get("device") or {}).get("model")}


def direct_url():
    """RTSP address of the printer from the settings (IP empty → from the integration's sensor)."""
    if os.environ.get("CAMERA_URL"):          # optional: your own RTSP address (e.g. another camera)
        return os.environ["CAMERA_URL"]
    c = get_settings()["camera"]
    ip = c["ip"].strip()
    if not ip and PR:
        eid = PR.entity("ip_address")
        st = PR.states.get(eid) if eid else None
        ip = st["s"] if st and st["s"] not in ("unknown", "unavailable") else ""
    if not ip:
        raise directcam.CamError("no_ip")
    if not c["code"]:
        raise directcam.CamError("no_code")
    path = "/" + c["path"].strip().lstrip("/")
    return f"rtsps://bblp:{urllib.parse.quote(c['code'], safe='')}@{ip}:322{path}"


_hls = {"url": None, "t": 0}
_hls_lock = threading.Lock()


def hls_url(refresh=False):
    """HLS address of the printer camera from Home Assistant (WebSocket camera/stream)."""
    cam = PR.entity("camera")
    if not cam:
        raise directcam.CamError("no_camera")
    with _hls_lock:
        if refresh or not _hls["url"] or time.time() - _hls["t"] > 600:
            res = PR.request({"type": "camera/stream", "entity_id": cam, "format": "hls"}, timeout=25)
            _hls["url"], _hls["t"] = res["url"], time.time()
        return _hls["url"]


# ───────────────────────── HTTP ─────────────────────────
class Handler(BaseHTTPRequestHandler):
    server_version = "PrinterMonitor/" + VERSION

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype, cache="no-store", cors=False):
        self.send_response(code)
        if cors:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        p = u.path
        try:
            if p == "/healthz":
                return self._send(200, b"ok", "text/plain")
            if p == "/api/state":
                return self._json({**current_state(), "config": config()})
            if p == "/api/history":
                h = max(1, min(24, float((q.get("h") or ["3"])[0])))
                h = round(h * 4) / 4
                return self._json(cached(f"hist{h}", 60, lambda: demo_history(h) if DEMO else ha_history(h)))
            if p in ("/api/cover", "/api/camera"):
                return self._image(p == "/api/camera")
            if p == "/api/settings":
                return self._json(public_settings())
            if p == "/api/summary":
                return self._send(200, json.dumps(summary(), ensure_ascii=False).encode(), "application/json; charset=utf-8", cors=True)
            if p == "/api/jobs":
                return self._json(FEAT.jobs_report())
            if p == "/api/maintenance":
                return self._json(FEAT.maintenance())
            if p == "/api/ha/entities":
                if DEMO:
                    st = demo_state()
                    return self._json({"entities": [{"id": e, "n": "Demo", "u": val.get("u") or "", "s": val["s"]} for e, val in (st.get("x") or {}).items()]})
                return self._json({"entities": PR.list_entities()})
            if p == "/api/ha/notify":
                if DEMO:
                    return self._json({"services": ["notify.mobile_app_demo"]})
                try:
                    res = PR.request({"type": "get_services"}, timeout=10)
                    return self._json({"services": sorted("notify." + k for k in (res or {}).get("notify", {}))})
                except Exception as e:  # noqa: BLE001
                    return self._json({"services": [], "error": str(e)})
            if p.startswith("/cam/"):
                f = CAM.file(p[5:])
                if not f:
                    return self._send(404, b"", "text/plain")
                CAM.touch()
                ctype = "application/vnd.apple.mpegurl" if f.suffix == ".m3u8" else "video/mp4"
                try:
                    data = f.read_bytes()
                except OSError:
                    return self._send(404, b"", "text/plain")
                return self._send(200, data, ctype, "no-cache")
            if p == "/api/camera/hls":
                return self._camera_hls(q)
            if p.startswith("/hls/") and not DEMO:
                return self._hls_proxy(u)
            return self._static(p)
        except Exception as e:  # noqa: BLE001
            log(f"Error on {p}: {e}")
            return self._json({"error": str(e)}, 502)

    def _camera_hls(self, q):
        if get_settings()["camera"]["mode"] == "direct":
            try:
                return self._json({"url": CAM.ensure(direct_url())})
            except directcam.CamError as e:
                return self._json(fail(e.code, e.detail), 502)
            except Exception as e:  # noqa: BLE001
                return self._json({"error": str(e)}, 502)
        if DEMO:
            return self._json(fail("demo_cam"), 404)
        try:
            url = hls_url("refresh" in q)
        except directcam.CamError as e:
            return self._json(fail(e.code), 502)
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            return self._json(fail("ha_video", msg) if "unknown" in msg.lower() else {"error": msg}, 502)
        return self._json({"url": url.replace("/api/hls/", "/hls/", 1)})

    def _hls_proxy(self, u):
        """Pass HLS playlists and segments through from Home Assistant (same origin → no CORS issues).
        Home Assistant gzips its playlists – they are decompressed here so every browser can read them."""
        import gzip
        import zlib
        import urllib.request
        import urllib.error
        target = HA_URL + "/api" + u.path + ("?" + u.query if u.query else "")
        req = urllib.request.Request(target, headers={"User-Agent": ha.UA, "Accept-Encoding": "identity"})
        try:
            r = urllib.request.urlopen(req, timeout=35, context=PR.ssl_ctx())
        except urllib.error.HTTPError as e:
            return self._send(e.code, b"", "text/plain")
        with r:
            ctype = r.headers.get("Content-Type", "application/octet-stream")
            enc = (r.headers.get("Content-Encoding") or "").lower()
            length = r.headers.get("Content-Length")
            if enc or not length:
                body = r.read()
                if enc == "gzip":
                    body = gzip.decompress(body)
                elif enc == "deflate":
                    try:
                        body = zlib.decompress(body)
                    except zlib.error:
                        body = zlib.decompress(body, -zlib.MAX_WBITS)
                elif enc == "br":
                    return self._send(502, b"brotli not supported", "text/plain")
                return self._send(200, body, ctype, "no-cache")
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", length)
            self.end_headers()
            while True:
                chunk = r.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def _image(self, camera):
        if DEMO:
            return self._send(404, b"", "text/plain")
        key = "camera" if camera else "cover_image"
        eid = PR.entity(key)
        if not eid:
            return self._send(404, b"", "text/plain")
        path = f"/api/camera_proxy/{eid}" if camera else f"/api/image_proxy/{eid}"
        body, ctype = PR.rest(path, timeout=10, raw=True)
        return self._send(200, body, ctype, "no-cache")

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        try:
            data = json.loads(self.rfile.read(n) or b"{}") if n else {}
        except ValueError:
            data = {}
        if not isinstance(data, dict):
            data = {}
        if u.path == "/api/settings":
            save_settings(data)
            return self._json(public_settings())
        if u.path == "/api/maintenance":
            return self._json(FEAT.maintenance_action(data))
        if u.path == "/api/notify/test":
            if DEMO:
                return self._json({"ok": False, "errors": [{"code": "demo_push", "text": "No messages are sent in demo mode"}]})
            errs = FEAT.send_test()
            return self._json({"ok": not errs, "errors": errs})
        if u.path != "/api/control":
            return self._json({"error": "unknown"}, 404)
        if not CONTROL:
            return self._json(fail("control_off"), 403)
        act = str(data.get("action", ""))
        if DEMO:
            if act == "light":
                DEMO_LIGHT[0] = not DEMO_LIGHT[0]
            if act == "internet":
                DEMO_NET[0] = not DEMO_NET[0]
            return self._json({"ok": True})
        calls = {"light": ("light", "toggle", "chamber_light"), "pause": ("button", "press", "pause"),
                 "resume": ("button", "press", "resume"), "stop": ("button", "press", "stop"),
                 "camera_switch": ("switch", "toggle", "camera_switch")}
        if act == "internet":
            nw = get_settings()["network"]
            if not (nw["enabled"] and nw["control"] and nw["switch"].startswith("switch.")):
                return self._json(fail("not_allowed"), 403)
            dom, srv, eid = "switch", "toggle", nw["switch"]
        elif act not in calls:
            return self._json({"error": "unknown action"}, 400)
        else:
            dom, srv, key = calls[act]
            eid = PR.entity(key)
        if not eid:
            return self._json(fail("no_entity"), 404)
        try:
            PR.rest(f"/api/services/{dom}/{srv}", {"entity_id": eid})
        except Exception as e:  # noqa: BLE001
            return self._json({"error": str(e)}, 502)
        log(f"Action: {act} ({eid})")
        return self._json({"ok": True})

    def _static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        rel = path.lstrip("/")
        if rel.startswith("static/"):
            rel = rel[7:]
        f = (STATIC / rel).resolve()
        if STATIC.resolve() not in f.parents or not f.is_file():
            return self._send(404, b"not found", "text/plain")
        long = f.suffix == ".woff2"
        return self._send(200, f.read_bytes(), MIME.get(f.suffix.lower(), "application/octet-stream"), "public, max-age=86400" if long else "no-cache")


def main():
    class Srv(ThreadingHTTPServer):
        daemon_threads = True

        def handle_error(self, request, client_address):
            if isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError)):
                return
            super().handle_error(request, client_address)

    if PR:
        apply_settings()
        PR.start()
    FEAT.start()
    log(f"Printer Monitor {VERSION} on port {PORT}" + (" (DEMO – no HA_TOKEN set)" if DEMO else f" – Home Assistant: {HA_URL}"))
    Srv(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
