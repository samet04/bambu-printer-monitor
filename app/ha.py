"""Printer Monitor – Home Assistant connection.

One persistent WebSocket connection (Python standard library only):
  * reads the device and entity registry and finds the Bambu Lab printer including AMS units and the external
    spool automatically (via the integration's translation_key – independent of language, model and renamed entities),
  * fetches the integration's state texts in English and German (e.g. "Heatbed preheating"),
  * subscribes to state_changed and keeps all values live in memory.
REST is only used for images, history and service calls.
Works with every printer the Bambu Lab integration (greghesp/ha-bambulab) supports.
"""
import base64
import json
import os
import socket
import ssl
import struct
import threading
import time
import urllib.parse
import urllib.request

UA = "PrinterMonitor/1.0"
HIDE_ATTRS = {"access_token", "entity_picture", "friendly_name", "icon", "supported_features"}

# Fallback when the registry cannot be read (token of a non-admin user):
# entity_id endings (English and German entity names) → translation_key
FALLBACK = {
    "druckfortschritt": "print_progress", "print_progress": "print_progress",
    "druckstatus": "print_status", "print_status": "print_status",
    "aktueller_arbeitsschritt": "stage", "current_stage": "stage",
    "aktuelle_schicht": "current_layer", "current_layer": "current_layer",
    "gesamtzahl_der_schichten": "total_layers", "total_layer_count": "total_layers",
    "verbleibende_zeit": "remaining_time", "remaining_time": "remaining_time",
    "endzeit": "end_time", "end_time": "end_time", "startzeit": "start_time", "start_time": "start_time",
    "name_der_aufgabe": "subtask_name", "task_name": "subtask_name",
    "gcode_dateiname": "gcode_file", "gcode_filename": "gcode_file",
    "temperatur_der_duse": "nozzle_temp", "nozzle_temperature": "nozzle_temp",
    "zieltemperatur_der_duse": "target_nozzle_temp", "nozzle_target_temperature": "target_nozzle_temp",
    "druckbetttemperatur": "bed_temp", "bed_temperature": "bed_temp",
    "zieltemperatur_vom_druckbett": "target_bed_temp", "target_bed_temperature": "target_bed_temp",
    "temperatur_im_druckraum": "chamber_temp", "chamber_temperature": "chamber_temp",
    "bauteillufterdrehzahl": "aux_fan_speed", "aux_fan": "aux_fan_speed",
    "druckraumlufterdrehzahl": "chamber_fan_speed", "chamber_fan": "chamber_fan_speed",
    "druckkopflufterdrehzahl": "cooling_fan_speed", "cooling_fan": "cooling_fan_speed",
    "hotendlufterdrehzahl": "heatbreak_fan_speed", "heatbreak_fan": "heatbreak_fan_speed",
    "geschwindigkeitsprofil": "speed_profile", "speed_profile": "speed_profile",
    "luftkanalmodus": "airduct_mode", "drucktyp": "print_type", "print_type": "print_type",
    "name_des_druckers": "printer_name", "drucklange": "print_length", "print_length": "print_length",
    "druckbett_typ": "print_bed_type", "print_bed_type": "print_bed_type",
    "gewicht_des_drucks": "print_weight", "print_weight": "print_weight",
    "aktiver_slot": "active_tray", "active_tray": "active_tray",
    "dusengrosse": "nozzle_diameter", "nozzle_size": "nozzle_diameter", "dusentyp": "nozzle_type", "nozzle_type": "nozzle_type",
    "wi_fi_signalqualitat": "wifi_signal", "wi_fi_signal": "wifi_signal", "gesamtnutzung": "total_usage_hours", "total_usage": "total_usage_hours",
    "hms_fehler": "hms_errors", "hms_errors": "hms_errors", "druckfehler": "print_error", "print_error": "print_error",
    "online": "online", "gehausetur": "door_open", "door_open": "door_open",
    "druckraumbeleuchtung": "chamber_light", "chamber_light": "chamber_light",
    "titelbild": "cover_image", "cover_image": "cover_image",
    "aufnahme_von_zeitraffern": "timelapse", "timelapse": "timelapse",
    "sd_kartenstatus": "sdcard_status", "firmware_status": "firmware_update", "firmware_update": "firmware_update",
    "mqtt_verbindungsmodus": "mqtt_mode", "ip_adresse": "ip_address", "seriennummer": "serial",
    "target_nozzle_temperature": "target_nozzle_temp", "camera": "camera", "kamera": "camera",
    "pause_printing": "pause", "resume_printing": "resume", "stop_printing": "stop",
    "druck_pausieren": "pause", "druck_fortsetzen": "resume", "druck_stoppen": "stop",
}


class WSError(Exception):
    pass


class Planned(Exception):
    """planned reconnect (re-read the registry) – not an error"""


class WS:
    """Minimal WebSocket client (RFC 6455, text messages only)."""

    def __init__(self, base_url, timeout=20, insecure=False):
        u = urllib.parse.urlparse(base_url)
        secure = u.scheme in ("https", "wss")
        host, port = u.hostname, u.port or (443 if secure else 80)
        path = (u.path or "").rstrip("/") + "/api/websocket"
        s = socket.create_connection((host, port), timeout)
        if secure:
            ctx = ssl.create_default_context()
            if insecure:
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
            s = ctx.wrap_socket(s, server_hostname=host)
        key = base64.b64encode(os.urandom(16)).decode()
        s.sendall((f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                   f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: {UA}\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = s.recv(4096)
            if not chunk:
                raise WSError("Connection closed during handshake")
            buf += chunk
        head, self.buf = buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise WSError("Handshake rejected: " + head.split(b"\r\n")[0].decode(errors="replace"))
        self.s = s
        self.lock = threading.Lock()

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise WSError("Connection closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _frame(self, opcode, payload):
        mask = os.urandom(4)
        n = len(payload)
        hdr = bytes([0x80 | opcode])
        if n < 126:
            hdr += bytes([0x80 | n])
        elif n < 65536:
            hdr += bytes([0x80 | 126]) + struct.pack("!H", n)
        else:
            hdr += bytes([0x80 | 127]) + struct.pack("!Q", n)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        with self.lock:
            self.s.sendall(hdr + mask + masked)

    def send(self, obj):
        self._frame(0x1, json.dumps(obj).encode("utf-8"))

    def recv(self):
        parts = []
        while True:
            b1, b2 = self._read(2)
            fin, op = b1 & 0x80, b1 & 0x0F
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack("!H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", self._read(8))[0]
            mask = self._read(4) if b2 & 0x80 else None
            data = self._read(n)
            if mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if op == 0x8:
                raise WSError("Server closed the connection")
            if op == 0x9:
                self._frame(0xA, data)
                continue
            if op == 0xA:
                continue
            parts.append(data)
            if fin:
                return json.loads(b"".join(parts).decode("utf-8"))

    def close(self):
        try:
            self._frame(0x8, b"")
        except Exception:
            pass
        try:
            self.s.close()
        except Exception:
            pass


class Printer:
    """Holds the connection, the entity mapping and the live states."""

    def __init__(self, url, token, serial="", langs=("en", "de"), insecure=False, log=print):
        self.url, self.token, self.serial, self.langs, self.insecure, self.log = url.rstrip("/"), token, serial.strip(), tuple(langs), insecure, log
        self.ha_language = ""      # language configured in Home Assistant (for notifications in "auto" mode)
        self.lock = threading.Lock()
        self.states = {}           # entity_id → {s, a, t}
        self.map = {}              # translation_key → entity_id (printer)
        self.ams = []              # [{id, name, model, map:{key:eid}, trays:[eid…]}]
        self.external = None       # entity_id of the external spool
        self.device = {}           # name/model/firmware of the printer
        self.labels = {}           # lang → state texts of the integration
        self.connected = False
        self.error, self.error_code = "Connecting …", "connecting"
        self.version = 0
        self.ws = None
        self._mid = 0
        self._idlock = threading.Lock()
        self._pending = {}
        self.extra = set()         # additional entities (router, power meter, room climate)

    # ───────── connection ─────────
    def start(self):
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        delay = 3
        while True:
            try:
                self._session()
                delay = 3
            except Planned:
                if self.ws:
                    self.ws.close()
                    self.ws = None
                continue
            except Exception as e:   # noqa: BLE001 – any failure → reconnect
                self.connected = False
                self.error = str(e) or e.__class__.__name__
                self.error_code = getattr(e, "code", "") or "no_ha"
                self.log(f"Home Assistant: {self.error} – retrying in {delay} s")
            finally:
                if self.ws:
                    self.ws.close()
                    self.ws = None
            time.sleep(delay)
            delay = min(delay * 2, 60)

    def _next_id(self):
        with self._idlock:
            self._mid += 1
            return self._mid

    def request(self, msg, timeout=15):
        """Request from another thread (e.g. an HTTP handler) – the answer arrives through the read loop."""
        if not self.connected or not self.ws:
            raise WSError("Not connected to Home Assistant")
        mid = self._next_id()
        slot = {"ev": threading.Event(), "res": None}
        self._pending[mid] = slot
        try:
            self.ws.send({"id": mid, **msg})
            if not slot["ev"].wait(timeout):
                raise WSError("Timeout on " + msg.get("type", "?"))
        finally:
            self._pending.pop(mid, None)
        m = slot["res"]
        if not m.get("success", False):
            raise WSError((m.get("error") or {}).get("message", "Request failed"))
        return m.get("result")

    def _call(self, msg):
        """Send a request and wait for its result (events in between are processed)."""
        mid = self._next_id()
        self.ws.send({"id": mid, **msg})
        while True:
            m = self.ws.recv()
            if m.get("type") == "event":
                self._event(m)
                continue
            if m.get("id") == mid:
                if not m.get("success", False):
                    raise WSError((m.get("error") or {}).get("message", "Request failed") + f" ({msg['type']})")
                return m.get("result")

    def _session(self):
        self.ws = WS(self.url, insecure=self.insecure)
        first = self.ws.recv()
        if first.get("type") != "auth_required":
            raise WSError("Unexpected answer from Home Assistant")
        self.ws.send({"type": "auth", "access_token": self.token})
        res = self.ws.recv()
        if res.get("type") != "auth_ok":
            e = WSError("Invalid token (check HA_TOKEN)")
            e.code = "token"
            raise e
        self.ws.s.settimeout(None)
        try:
            self.ha_language = (self._call({"type": "get_config"}) or {}).get("language") or ""
        except Exception:  # noqa: BLE001
            pass
        self._discover()
        labels = {}
        for lang in self.langs:
            try:
                tr = self._call({"type": "frontend/get_translations", "language": lang, "category": "entity", "integration": ["bambu_lab"]})
                labels[lang] = (tr or {}).get("resources", {})
            except Exception as e:  # noqa: BLE001
                self.log(f"Translations ({lang}) not loaded: {e}")
        self.labels = labels
        states = self._call({"type": "get_states"})
        with self.lock:
            self.states = {}
            for st in states:
                self._put(st)
            if not self.map:
                self._fallback_map()
        self._call({"type": "subscribe_events", "event_type": "state_changed"})
        self.connected = True
        if self.map:
            self.error, self.error_code = "", ""
        else:
            self.error, self.error_code = "No Bambu Lab printer found in Home Assistant", "no_printer"
        model = self.device.get("model") or "?"
        self.log(f"Home Assistant connected – printer {model}: {len(self.map)} entities, {len(self.ams)} AMS")
        last_disc = time.time()
        while True:
            m = self.ws.recv()
            if m.get("type") == "event":
                self._event(m)
            elif m.get("type") == "result" and m.get("id") in self._pending:
                slot = self._pending[m["id"]]
                slot["res"] = m
                slot["ev"].set()
            if time.time() - last_disc > 900:     # re-read the registry now and then (new entities, AMS swapped)
                raise Planned()

    def _event(self, m):
        d = (m.get("event") or {}).get("data") or {}
        eid, new = d.get("entity_id"), d.get("new_state")
        if not eid or not new or not self._ours(eid):
            return
        with self.lock:
            self._put(new)
            self.version += 1

    def _ours(self, eid):
        if eid in self._wanted or eid in self.extra:
            return True
        return bool(self._prefix) and self._prefix in eid

    def _put(self, st):
        attrs = st.get("attributes") or {}
        a = {k: v for k, v in attrs.items() if k not in HIDE_ATTRS}
        self.states[st["entity_id"]] = {"s": st.get("state"), "a": a, "t": st.get("last_changed"), "n": attrs.get("friendly_name") or ""}

    # ───────── discovery ─────────
    _wanted = set()
    _prefix = ""

    def _discover(self):
        try:
            devs = self._call({"type": "config/device_registry/list"})
            ents = self._call({"type": "config/entity_registry/list"})
        except Exception as e:  # noqa: BLE001
            self.log(f"Registry not readable ({e}) – falling back to entity name patterns (use an admin token for full support)")
            self.map, self.ams, self.external = {}, [], None
            self._prefix = "?"        # detected from the states in _fallback_map()
            return
        bambu = [d for d in devs if (d.get("manufacturer") or "") == "Bambu Lab"]
        is_aux = lambda d: "AMS" in (d.get("model") or "") or (d.get("model") or "") == "External Spool"
        printers = [d for d in bambu if not is_aux(d)]
        if self.serial:
            printers = [d for d in printers if self.serial.lower() in ((d.get("name") or "") + (d.get("serial_number") or "")).lower()] or printers
        if not printers:
            self.map, self.ams, self.external = {}, [], None
            return
        if len(printers) > 1 and not self.serial:
            names = ", ".join(f"{d.get('name_by_user') or d.get('name')} ({d.get('model')})" for d in printers)
            self.log(f"Several Bambu Lab printers found: {names} – showing the first one, set PRINTER_SERIAL to choose")
        p = printers[0]
        self.device = {"name": p.get("name_by_user") or p.get("name"), "model": p.get("model"), "sw": p.get("sw_version"), "hw": p.get("hw_version"), "serial": p.get("serial_number")}
        pname = p.get("name") or ""
        aux = [d for d in bambu if is_aux(d) and (d.get("via_device_id") == p["id"] or (pname and (d.get("name") or "").startswith(pname)))]
        by_dev = {}
        for e in ents:
            if e.get("disabled_by") or e.get("platform") != "bambu_lab":
                continue
            by_dev.setdefault(e.get("device_id"), []).append(e)
        self.map = {}
        for e in by_dev.get(p["id"], []):
            k = e.get("translation_key") or e["entity_id"].split(".", 1)[1]
            if k in self.map:      # duplicate keys (e.g. camera as switch and camera) → split by domain
                k = e["entity_id"].split(".")[0] + ":" + k
            self.map[k] = e["entity_id"]
        # camera: keep the image entity (camera.*) and the switch (switch.*) apart
        cams = {eid.split(".")[0]: eid for k, eid in list(self.map.items()) if k.split(":")[-1] == "camera"}
        for k in [k for k in self.map if k.split(":")[-1] == "camera"]:
            del self.map[k]
        if "camera" in cams:
            self.map["camera"] = cams["camera"]
        if "switch" in cams:
            self.map["camera_switch"] = cams["switch"]
        self.ams, self.external = [], None
        for d in sorted(aux, key=lambda x: x.get("name") or ""):
            lst = by_dev.get(d["id"], [])
            if (d.get("model") or "") == "External Spool":
                ext = [e["entity_id"] for e in lst if e["entity_id"].startswith("sensor.")]
                self.external = ext[0] if ext else None
                continue
            m, trays = {}, []
            for e in lst:
                k = e.get("translation_key") or ""
                if k == "tray":
                    trays.append(e["entity_id"])
                else:
                    m[k] = e["entity_id"]
            self.ams.append({"id": d["id"], "name": d.get("name_by_user") or d.get("name"), "model": d.get("model"), "map": m, "trays": sorted(trays)})
        self._wanted = set(self.map.values()) | {self.external} | {x for a in self.ams for x in list(a["map"].values()) + a["trays"]}
        self._wanted.discard(None)
        self._prefix = ""

    def _fallback_map(self):
        """Without registry access: recognise printer entities by the ending of their entity_id.
        The device prefix (e.g. "x1c_00m00a000000000_" or "p1s_") is detected from the print status / progress sensor."""
        pre = self._prefix
        if pre == "?":
            pre = ""
            anchors = ("_print_status", "_druckstatus", "_print_progress", "_druckfortschritt")
            cands = [e.split(".", 1)[1] for e in self.states if e.startswith("sensor.") and e.endswith(anchors)]
            if self.serial:
                cands = [c for c in cands if self.serial.lower() in c] or cands
            for c in sorted(cands):
                for a in anchors:
                    if c.endswith(a):
                        pre = c[: -len(a)] + "_"
                        break
                if pre:
                    break
            self._prefix = pre
            if not pre:
                return
            self.log(f"Fallback: using entities starting with '{pre}'")
        for eid in self.states:
            if pre not in eid:
                continue
            tail = eid.split(".", 1)[1]
            tail = tail.split(pre.rstrip("_"), 1)[-1].strip("_") if pre.rstrip("_") in tail else tail
            if "ams_" in tail or "external_spool" in tail:
                continue
            # exact name first, then the longest matching ending ("target_bed_temp" must not become "bed_temp")
            sufs = {**{k: k for k in set(FALLBACK.values())}, **FALLBACK}
            best = max((suf for suf in sufs if tail == suf or tail.endswith("_" + suf)), key=len, default=None)
            if best:
                key = sufs[best]
                if eid.startswith("camera."):
                    key = "camera"
                elif eid.startswith("switch.") and key == "camera":
                    key = "camera_switch"
                self.map.setdefault(key, eid)

    # ───────── output ─────────
    def _val(self, eid):
        if not eid:
            return None
        st = self.states.get(eid)
        if not st:
            return None
        a = st["a"]
        return {"s": st["s"], "u": a.get("unit_of_measurement"), "n": st.get("n", ""), "a": {k: v for k, v in a.items() if k not in ("unit_of_measurement", "device_class", "state_class", "options")}, "t": st["t"], "e": eid}

    def snapshot(self):
        with self.lock:
            v = {k: self._val(eid) for k, eid in self.map.items()}
            ams = []
            for a in self.ams:
                ams.append({"name": a["name"], "model": a["model"],
                            "v": {k: self._val(e) for k, e in a["map"].items()},
                            "trays": [self._val(e) for e in a["trays"]]})
            labels = {}
            for lang, res in self.labels.items():
                out = labels.setdefault(lang, {})
                for k, txt in res.items():
                    # component.bambu_lab.entity.sensor.stage.state.printing → stage.printing
                    parts = k.split(".")
                    if len(parts) >= 7 and parts[5] == "state":
                        out[parts[4] + "." + parts[6]] = txt
            x = {eid: self._val(eid) for eid in self.extra}
            return {"connected": self.connected, "error": self.error, "error_code": self.error_code, "device": self.device, "v": v, "ams": ams, "x": x,
                    "external": self._val(self.external), "labels": labels, "version": self.version}

    def list_entities(self, domains=("sensor", "binary_sensor", "switch", "device_tracker")):
        """All entities (for the pickers in the settings)."""
        with self.lock:
            out = []
            for eid, st in self.states.items():
                if eid.split(".")[0] in domains:
                    out.append({"id": eid, "n": st.get("n", ""), "u": st["a"].get("unit_of_measurement") or "", "s": st["s"]})
            return sorted(out, key=lambda x: x["id"])

    def entity(self, key):
        return self.map.get(key)

    def history_ids(self):
        keys = ["bed_temp", "chamber_temp", "target_bed_temp"] + [k for k in self.map if "nozzle_temp" in k]   # incl. left/right nozzles
        return [self.map[k] for k in keys if self.map.get(k)]

    # ───────── REST ─────────
    def ssl_ctx(self):
        if self.url.startswith("https") and self.insecure:
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            return ctx
        return None

    def rest(self, path, data=None, timeout=10, raw=False):
        req = urllib.request.Request(self.url + path, data=None if data is None else json.dumps(data).encode(),
                                     method="GET" if data is None else "POST",
                                     headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json", "User-Agent": UA})
        ctx = None
        if self.url.startswith("https") and self.insecure:
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            body = r.read()
            return (body, r.headers.get("Content-Type", "application/octet-stream")) if raw else json.loads(body or b"null")
