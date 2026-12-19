"""Printer Monitor – extra features that run on the server (even when no browser is open):

  * Print history: every print is recorded with name, duration, result, filament (g/m per slot) and energy
    (/data/jobs.json). On first start the last days are imported from the Home Assistant history.
  * Statistics & costs (filament per kg, electricity per kWh – measured or estimated)
  * Push notifications (Home Assistant notify.* and/or Telegram), in English or German
  * Maintenance plan based on operating hours (/data/maintenance.json)
"""
import json
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ACTIVE = ("running", "pause")
# default tasks: the name is translated in the browser (mt.<key>) – a user-entered name replaces it
DEFAULT_TASKS = [
    {"id": "plate", "key": "plate", "name": "", "every": 20},
    {"id": "nozzle", "key": "nozzle", "name": "", "every": 50},
    {"id": "rods", "key": "rods", "name": "", "every": 100},
    {"id": "zlube", "key": "zlube", "name": "", "every": 150},
    {"id": "belts", "key": "belts", "name": "", "every": 200},
    {"id": "wiper", "key": "wiper", "name": "", "every": 200},
    {"id": "filter", "key": "filter", "name": "", "every": 500},
]

# texts of push notifications
TEXTS = {
    "en": {
        "job": "Print job", "duration": "Duration {d}",
        "finish_t": "✅ Print finished", "finish": "{n} is done and ready to be removed.",
        "failed_t": "❌ Print failed", "failed": "{n} ended with an error ({p:.0f} %).",
        "cancel_t": "⏹ Print cancelled", "cancel": "{n} was cancelled at {p:.0f} %.",
        "soon_t": "⏳ Almost done", "soon": "{n}: about {m} minutes left.",
        "hms_t": "⚠️ Printer message",
        "fil_t": "🧵 Filament running low", "fil": "Slot {s} ({x}): only {r} % left.",
        "hum_t": "💧 AMS too humid", "hum": "{u}: {h:.0f} % humidity – drying recommended.",
        "mt_t": "🔧 Maintenance due", "mt": "{n} (every {e:.0f} operating hours).",
        "test_t": "🖨 Printer Monitor", "test": "Test message – notifications are working.",
        "no_target": "No target configured (Home Assistant service or Telegram)",
        "tasks": {"plate": "Clean build plate (dish soap / warm water)", "nozzle": "Check and clean nozzle", "rods": "Clean linear rails / rods",
                  "zlube": "Lubricate Z lead screws", "belts": "Check belt tension", "wiper": "Check nozzle wiper and purge chute",
                  "filter": "Replace activated carbon filter"},
    },
    "de": {
        "job": "Druckauftrag", "duration": "Dauer {d}",
        "finish_t": "✅ Druck fertig", "finish": "{n} ist fertig und kann entnommen werden.",
        "failed_t": "❌ Druck fehlgeschlagen", "failed": "{n} wurde mit einem Fehler beendet ({p:.0f} %).",
        "cancel_t": "⏹ Druck abgebrochen", "cancel": "{n} wurde bei {p:.0f} % abgebrochen.",
        "soon_t": "⏳ Gleich fertig", "soon": "{n}: noch etwa {m} Minuten.",
        "hms_t": "⚠️ Druckermeldung",
        "fil_t": "🧵 Filament fast leer", "fil": "Slot {s} ({x}): nur noch {r} %.",
        "hum_t": "💧 AMS zu feucht", "hum": "{u}: {h:.0f} % Luftfeuchte – Trocknen empfohlen.",
        "mt_t": "🔧 Wartung fällig", "mt": "{n} (alle {e:.0f} Betriebsstunden).",
        "test_t": "🖨 Druckermonitor", "test": "Testnachricht – Benachrichtigungen funktionieren.",
        "no_target": "Kein Ziel eingerichtet (Home-Assistant-Dienst oder Telegram)",
        "tasks": {"plate": "Druckplatte reinigen (Spülmittel/warmes Wasser)", "nozzle": "Düse prüfen und reinigen", "rods": "Linearschienen/Stangen reinigen",
                  "zlube": "Z-Gewindestangen schmieren", "belts": "Riemenspannung prüfen", "wiper": "Düsenabstreifer und Abfallrutsche prüfen",
                  "filter": "Aktivkohlefilter wechseln"},
    },
}


def _num(x):
    try:
        f = float(x)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def _iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def _parse(s):
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def _hm(h):
    m = max(0, round((h or 0) * 60))
    return f"{m // 60}:{m % 60:02d} h"


def _num_txt(x, digits, lang):
    txt = f"{x:,.{digits}f}"
    return txt.replace(",", "\u202f").replace(".", ",") if lang == "de" else txt


def _money(x, cur, lang):
    sym = {"EUR": "€", "USD": "$", "GBP": "£", "CHF": "CHF", "JPY": "¥"}.get(cur, cur)
    val = _num_txt(x, 2, lang)
    return f"{val} {sym}" if lang == "de" or len(sym) > 1 else f"{sym}{val}"


class Features:
    def __init__(self, data_dir, state_fn, settings_fn, lang_fn, log, ha_rest=None, demo=False):
        self.dir = data_dir
        self.state_fn, self.settings_fn, self.lang_fn, self.log, self.ha_rest, self.demo = state_fn, settings_fn, lang_fn, log, ha_rest, demo
        self.lock = threading.Lock()
        self.jobs = self._load("jobs.json", [])
        self.cur = self._load("job_current.json", None)
        self.maint = self._load("maintenance.json", None)
        self.prev_status = None
        self.sent = {"hms": set(), "soon": None, "filament": {}, "humidity": 0}
        self.usage = None
        self._last_save = 0
        self.backfilled = bool(self.jobs) or (self.dir / "jobs.json").exists()
        if demo and not self.jobs:
            self.jobs = self._demo_jobs()

    @staticmethod
    def _demo_jobs():
        """Sample history for demo mode (not saved)."""
        names = ["3DBenchy", "Cable_Clip_x12", "Planter_Hex", "Phone_Stand", "Gridfinity_Bin_2x3", "Desk_Organizer", "Spool_Holder", "Keychain_Set"]
        cols = [("#E8483B", "PLA"), ("#F5F5F5", "PLA"), ("#2E7D32", "PETG"), ("#3B6FE8", "PLA"), ("#222222", "PETG")]
        out, now = [], time.time()
        for i in range(26):
            t0 = now - (26 - i) * 86400 * 1.1 - (i % 5) * 3600
            h = 0.6 + (i * 37 % 50) / 10
            res = "failed" if i % 11 == 7 else "cancel" if i % 13 == 5 else "finish"
            c = cols[i % len(cols)]
            g = round(h * 14.5, 1)
            out.append({"name": names[i % len(names)], "start": _iso(t0), "end": _iso(t0 + h * 3600), "hours": round(h, 2), "result": res,
                        "progress": 100 if res == "finish" else 20 + i * 3 % 70, "g": g, "m": round(g / 3, 2), "fil": [
                            {"slot": "A" + str(i % 4 + 1), "type": c[1], "name": "Bambu " + c[1] + " Basic", "color": c[0], "g": g}],
                        "kwh": round(h * 0.14, 3), "kwh_measured": i % 2 == 0})
        return out

    def _t(self):
        return TEXTS.get(self.lang_fn(), TEXTS["en"])

    def _task_name(self, t):
        return t.get("name") or self._t()["tasks"].get(t.get("key") or "", t.get("id"))

    # ───────── files ─────────
    def _load(self, name, default):
        try:
            return json.loads((self.dir / name).read_text("utf-8"))
        except (OSError, ValueError):
            return default

    def _save(self, name, data):
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            tmp = self.dir / (name + ".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
            tmp.replace(self.dir / name)
        except OSError as e:
            self.log(f"Saving {name} failed: {e}")

    # ───────── main loop ─────────
    def start(self):
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                st = self.state_fn()
                if st.get("connected") and st.get("v"):
                    self._tick(st)
                    if not self.backfilled and not self.demo and self.ha_rest:
                        self.backfilled = True
                        threading.Thread(target=self._backfill, args=(st,), daemon=True).start()
            except Exception as e:  # noqa: BLE001
                self.log(f"Features: {e}")
            time.sleep(3)

    def _tick(self, st):
        v, cfg = st["v"], self.settings_fn()
        s = lambda k: (v.get(k) or {}).get("s")
        n = lambda k: _num(s(k))
        status = s("print_status")
        if s("online") == "off" or status in (None, "unknown", "unavailable", "offline"):
            return
        now = time.time()
        self.usage = n("total_usage_hours")
        pw, en = self._power(st, cfg)

        with self.lock:
            # ── print starts
            if status in ACTIVE and not self.cur:
                start = _parse(s("start_time")) or now
                if start > now + 60 or now - start > 3 * 86400:
                    start = now
                self.cur = {"start": start, "name": "", "energy0": en, "kwh": 0.0, "last": now, "watts_max": 0}
                self.sent["soon"] = None
                self.sent["filament"] = {}
                self.log("History: print started")
            # ── printing: update values
            if self.cur and status in ACTIVE:
                c = self.cur
                name = s("subtask_name")
                if name and name not in ("unknown", "unavailable"):
                    c["name"] = name
                gf = s("gcode_file") or ""
                if "plate_" in gf:
                    c["plate"] = gf.split("plate_")[-1].split(".")[0]
                for key, dst in (("print_weight", "g"), ("print_length", "m"), ("current_layer", "layer"), ("total_layers", "layers"), ("print_progress", "progress")):
                    val = n(key)
                    if val is not None:
                        c[dst] = val
                c["fil"] = self._filaments(st)
                if pw is not None:
                    c["kwh"] += pw * min(60, now - c["last"]) / 3600000
                    c["watts_max"] = max(c.get("watts_max", 0), pw)
                if en is not None and c.get("energy0") is None:
                    c["energy0"] = en
                c["energy1"] = en
                c["last"] = now
                c["bed"] = s("print_bed_type")
                if now - self._last_save > 30:
                    self._save("job_current.json", self.cur)
                    self._last_save = now
            # ── print ends
            if self.cur and status not in ACTIVE and status not in ("prepare", "slicing", "init"):
                c = self.cur
                if status in ("finish", "failed", "idle"):
                    res = "finish" if status == "finish" else "failed" if status == "failed" else ("finish" if (c.get("progress") or 0) >= 99 else "cancel")
                    end = _parse(s("end_time")) if status == "finish" else None
                    if not end or abs(end - now) > 3600:
                        end = now
                    kwh, measured = None, False
                    if c.get("energy0") is not None and c.get("energy1") is not None and c["energy1"] >= c["energy0"]:
                        kwh, measured = round(c["energy1"] - c["energy0"], 3), True
                    elif c.get("kwh"):
                        kwh, measured = round(c["kwh"], 3), True
                    job = {"name": c.get("name") or "", "start": _iso(c["start"]), "end": _iso(end),
                           "hours": round(max(0, end - c["start"]) / 3600, 3), "result": res, "progress": c.get("progress"),
                           "g": c.get("g"), "m": c.get("m"), "layers": c.get("layers"), "plate": c.get("plate"), "bed": c.get("bed"),
                           "fil": c.get("fil") or [], "kwh": kwh, "kwh_measured": measured}
                    self.jobs.append(job)
                    self.jobs = self.jobs[-1000:]
                    self._save("jobs.json", self.jobs)
                    self.log(f"History: {job['name'] or 'job'} – {res}, {_hm(job['hours'])}")
                    self.cur = None
                    try:
                        (self.dir / "job_current.json").unlink()
                    except OSError:
                        pass
                    self._notify_end(job, cfg)

        self._notify_live(st, cfg, status)
        self.prev_status = status

    # ───────── helpers ─────────
    def _power(self, st, cfg):
        p = cfg["power"]
        if not p["enabled"]:
            return None, None
        x = st.get("x") or {}
        pw = _num((x.get(p["power"]) or {}).get("s")) if p["power"] else None
        en = _num((x.get(p["energy"]) or {}).get("s")) if p["energy"] else None
        if en is not None and ((x.get(p["energy"]) or {}).get("u") or "").lower() == "wh":
            en /= 1000
        return pw, en

    def _filaments(self, st):
        """Usage per slot with colour/material (from the print_weight attributes and the AMS slots)."""
        v = st["v"]
        w = ((v.get("print_weight") or {}).get("a")) or {}
        ln = ((v.get("print_length") or {}).get("a")) or {}
        out = []
        for ui, unit in enumerate(st.get("ams") or []):
            for i, t in enumerate(unit.get("trays") or []):
                if not t:
                    continue
                a = t.get("a") or {}
                slot = a.get("slot") or i + 1
                key = f"AMS {ui + 1} Tray {slot}"
                g = _num(w.get(key))
                if g:
                    out.append({"slot": "ABCDEFGH"[ui] + str(slot), "type": a.get("type"), "name": a.get("name"),
                                "color": (a.get("color") or "")[:7], "g": round(g, 2), "m": _num(ln.get(key))})
        if not out:
            ext = st.get("external") or {}
            g = _num((v.get("print_weight") or {}).get("s"))
            if g and ext.get("a", {}).get("active"):
                a = ext["a"]
                out.append({"slot": "Ext", "type": a.get("type"), "name": a.get("name"), "color": (a.get("color") or "")[:7], "g": g})
        return out

    # ───────── live values for the page ─────────
    def live(self):
        cfg = self.settings_fn()
        c = self.cur
        out = {"maintenance_due": self.due_count()}
        if c:
            hours = (time.time() - c["start"]) / 3600
            kwh = None
            if c.get("energy0") is not None and c.get("energy1") is not None:
                kwh = max(0, c["energy1"] - c["energy0"])
            elif c.get("kwh"):
                kwh = c["kwh"]
            out["job"] = {"kwh": kwh, "hours": hours, **self.cost(c.get("g"), kwh, hours, cfg)}
        return out

    @staticmethod
    def cost(g, kwh, hours, cfg):
        co = cfg["costs"]
        fil = (g or 0) / 1000 * co["kg"] if g else None
        if kwh is not None:
            e, est = kwh * co["kwh"], False
        else:
            e, est = (hours or 0) * co["watts"] / 1000 * co["kwh"], True
        total = (fil or 0) + (e or 0)
        return {"cost_fil": fil, "cost_energy": e, "energy_est": est, "cost": total}

    # ───────── history & statistics ─────────
    def jobs_report(self):
        cfg = self.settings_fn()
        jobs = []
        for j in reversed(self.jobs):
            jobs.append({**j, **self.cost(j.get("g"), j.get("kwh"), j.get("hours"), cfg)})
        now = datetime.now().astimezone()
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        week0 = today - timedelta(days=today.weekday())
        month0 = today.replace(day=1)

        def agg(since):
            sel = [j for j in jobs if (_parse(j["start"]) or 0) >= since.timestamp()] if since else jobs
            ok = [j for j in sel if j["result"] == "finish"]
            return {"prints": len(sel), "ok": len(ok), "hours": round(sum(j.get("hours") or 0 for j in sel), 2),
                    "g": round(sum(j.get("g") or 0 for j in sel), 1), "kwh": round(sum(j.get("kwh") or 0 for j in sel), 2),
                    "cost": round(sum(j.get("cost") or 0 for j in sel), 2),
                    "rate": round(len(ok) / len(sel) * 100) if sel else None}
        days = []
        for d in range(29, -1, -1):
            d0 = today - timedelta(days=d)
            d1 = d0 + timedelta(days=1)
            sel = [j for j in jobs if d0.timestamp() <= (_parse(j["start"]) or 0) < d1.timestamp()]
            days.append({"d": d0.strftime("%Y-%m-%d"), "hours": round(sum(j.get("hours") or 0 for j in sel), 2),
                         "prints": len(sel), "g": round(sum(j.get("g") or 0 for j in sel), 1)})
        mats = {}
        for j in jobs:
            for f in j.get("fil") or []:
                k = (f.get("type") or "?")
                mats[k] = round(mats.get(k, 0) + (f.get("g") or 0), 1)
        return {"jobs": jobs[:300], "stats": {"week": agg(week0), "month": agg(month0), "all": agg(None)}, "days": days,
                "materials": mats, "costs": cfg["costs"], "usage": self.usage}

    def _backfill(self, st):
        """First start: import the prints of the last days from the Home Assistant history."""
        try:
            ids = {k: (st["v"].get(k) or {}).get("e") for k in ("print_status", "subtask_name", "print_weight", "print_length", "print_progress")}
            if not ids.get("print_status"):
                return
            start = (datetime.now(timezone.utc) - timedelta(days=10)).strftime("%Y-%m-%dT%H:%M:%S%z")
            q = urllib.parse.urlencode({"filter_entity_id": ",".join(e for e in ids.values() if e), "minimal_response": "", "no_attributes": ""})
            raw = self.ha_rest(f"/api/history/period/{urllib.parse.quote(start)}?{q}", timeout=60) or []
            ser = {}
            for lst in raw:
                if not lst:
                    continue
                eid = lst[0].get("entity_id")
                ser[eid] = [(_parse(p.get("last_changed")), p.get("state")) for p in lst if _parse(p.get("last_changed"))]

            def at(key, ts):
                pts = ser.get(ids.get(key)) or []
                val = None
                for t, sv in pts:
                    if t > ts:
                        break
                    if sv not in ("unknown", "unavailable", None, ""):
                        val = sv
                return val
            jobs, t0 = [], None
            for t, sv in ser.get(ids["print_status"], []):
                if sv in ACTIVE and t0 is None:
                    t0 = t
                elif sv in ("finish", "failed", "idle") and t0 is not None:
                    prog = _num(at("print_progress", t - 1)) or 0
                    res = "finish" if sv == "finish" else "failed" if sv == "failed" else ("finish" if prog >= 99 else "cancel")
                    if t - t0 > 120:
                        jobs.append({"name": at("subtask_name", t - 1) or "", "start": _iso(t0), "end": _iso(t),
                                     "hours": round((t - t0) / 3600, 3), "result": res, "progress": prog,
                                     "g": _num(at("print_weight", t - 1)), "m": _num(at("print_length", t - 1)),
                                     "fil": [], "kwh": None, "kwh_measured": False, "imported": True})
                    t0 = None
            with self.lock:
                known = {j["start"][:16] for j in self.jobs}
                new = [j for j in jobs if j["start"][:16] not in known]
                self.jobs = sorted(self.jobs + new, key=lambda j: j["start"])
                self._save("jobs.json", self.jobs)
            self.log(f"History: imported {len(new)} earlier prints from Home Assistant")
        except Exception as e:  # noqa: BLE001
            self.log(f"History import from Home Assistant failed: {e}")
            self._save("jobs.json", self.jobs)

    # ───────── maintenance ─────────
    def _maint(self):
        if self.maint is None:
            base = self.usage or 0
            self.maint = {"tasks": [dict(t, last=base) for t in DEFAULT_TASKS], "notified": []}
            if self.demo:
                self.maint["tasks"][3]["last"] = base - 152       # one task due in the demo
            self._save("maintenance.json", self.maint)
        return self.maint

    def due_count(self):
        if self.usage is None:
            return 0
        return sum(1 for t in self._maint()["tasks"] if self.usage - (t.get("last") or 0) >= t["every"])

    def maintenance(self):
        m = self._maint()
        u = self.usage
        tasks = []
        for t in m["tasks"]:
            left = None if u is None else round(t["every"] - (u - (t.get("last") or 0)), 1)
            tasks.append({**t, "left": left, "due": left is not None and left <= 0, "done_at": t.get("done_at")})
        tasks.sort(key=lambda t: (t["left"] is None, t["left"] if t["left"] is not None else 0))
        return {"usage": u, "tasks": tasks}

    def maintenance_action(self, data):
        m = self._maint()
        act, tid = data.get("action"), str(data.get("id") or "")
        with self.lock:
            if act == "done":
                for t in m["tasks"]:
                    if t["id"] == tid:
                        t["last"] = self.usage or t.get("last") or 0
                        t["done_at"] = _iso(time.time())
                m["notified"] = [x for x in m.get("notified", []) if x != tid]
            elif act == "save":
                t = data.get("task") or {}
                name = str(t.get("name") or "").strip()[:120]
                every = _num(t.get("every"))
                ex = next((x for x in m["tasks"] if x["id"] == tid), None)
                if not every or every <= 0 or not (name or (ex and ex.get("key"))):
                    return {"error": "Enter a name and an interval (hours)", "code": "task"}
                if ex:
                    # unchanged default name stays translatable
                    if ex.get("key") and name in [TEXTS[lg]["tasks"].get(ex["key"]) for lg in TEXTS]:
                        name = ""
                    ex.update(name=name, every=every)
                else:
                    m["tasks"].append({"id": "t%d" % int(time.time() * 1000), "name": name, "every": every, "last": self.usage or 0})
            elif act == "delete":
                m["tasks"] = [t for t in m["tasks"] if t["id"] != tid]
            elif act == "reset":
                m["tasks"] = [dict(t, last=self.usage or 0) for t in DEFAULT_TASKS]
                m["notified"] = []
            self._save("maintenance.json", m)
        return self.maintenance()

    # ───────── notifications ─────────
    def _notify_end(self, job, cfg):
        nc = cfg["notify"]
        if not nc["enabled"]:
            return
        T, lang = self._t(), self.lang_fn()
        c = self.cost(job.get("g"), job.get("kwh"), job.get("hours"), cfg)
        cur = (cfg["costs"].get("currency") or "EUR").upper()
        info = T["duration"].format(d=_hm(job["hours"])) + (f" · {_num_txt(job['g'], 0, lang)} g" if job.get("g") else "") + \
            (f" · ≈ {_money(c['cost'], cur, lang)}" if cfg["costs"]["enabled"] and c["cost"] else "")
        name = (job["name"] or T["job"]).replace("_", " ")
        p = job.get("progress") or 0
        if job["result"] == "finish" and nc["finish"]:
            self.send(T["finish_t"], T["finish"].format(n=name) + "\n" + info)
        elif job["result"] == "failed" and nc["failed"]:
            self.send(T["failed_t"], T["failed"].format(n=name, p=p))
        elif job["result"] == "cancel" and nc["failed"]:
            self.send(T["cancel_t"], T["cancel"].format(n=name, p=p))

    def _notify_live(self, st, cfg, status):
        nc, wn = cfg["notify"], cfg["warn"]
        if not nc["enabled"]:
            return
        v = st["v"]
        s = lambda k: (v.get(k) or {}).get("s")
        T = self._t()
        name = (s("subtask_name") or T["job"]).replace("_", " ")
        # almost done
        rem = _num(s("remaining_time"))
        if nc["soon"] and wn["soon"] and status == "running" and rem is not None and 0 < rem * 60 <= wn["soon"] and self.cur:
            if self.sent["soon"] != self.cur["start"]:
                self.sent["soon"] = self.cur["start"]
                self.send(T["soon_t"], T["soon"].format(n=name, m=max(1, round(rem * 60))))
        # HMS messages
        h = v.get("hms_errors") or {}
        codes = {}
        if h.get("s") == "on":
            a = h.get("a") or {}
            for i in range(1, int(_num(a.get("Count")) or 0) + 1):
                if a.get(f"{i}-Code"):
                    codes[a[f"{i}-Code"]] = a.get(f"{i}-Error") or a[f"{i}-Code"]
        if nc["hms"]:
            for code, txt in codes.items():
                if code not in self.sent["hms"]:
                    self.send(T["hms_t"], f"{txt}\n({code})")
        self.sent["hms"] = set(codes)
        # filament running low
        if nc["filament"] and wn["filament"]:
            for ui, unit in enumerate(st.get("ams") or []):
                for i, t in enumerate(unit.get("trays") or []):
                    a = (t or {}).get("a") or {}
                    r = a.get("remain")
                    slot = "ABCDEFGH"[ui] + str(a.get("slot") or i + 1)
                    if isinstance(r, (int, float)) and 0 <= r <= wn["filament"] and not a.get("empty"):
                        if time.time() - self.sent["filament"].get(slot, 0) > 12 * 3600:
                            self.sent["filament"][slot] = time.time()
                            self.send(T["fil_t"], T["fil"].format(s=slot, x=f"{a.get('type') or ''} {a.get('name') or ''}".strip(), r=r))
        # AMS humidity
        if nc["humidity"] and wn["humidity"]:
            for unit in st.get("ams") or []:
                hv = _num(((unit.get("v") or {}).get("humidity") or {}).get("s"))
                if hv is not None and hv >= wn["humidity"] and time.time() - self.sent["humidity"] > 12 * 3600:
                    self.sent["humidity"] = time.time()
                    self.send(T["hum_t"], T["hum"].format(u=unit.get("name") or unit.get("model") or "AMS", h=hv))
        # maintenance due
        if nc["maintenance"] and self.usage is not None:
            m = self._maint()
            for t in m["tasks"]:
                if self.usage - (t.get("last") or 0) >= t["every"] and t["id"] not in m.get("notified", []):
                    m.setdefault("notified", []).append(t["id"])
                    self._save("maintenance.json", m)
                    self.send(T["mt_t"], T["mt"].format(n=self._task_name(t), e=t["every"]))

    def send_test(self):
        T = self._t()
        return self.send(T["test_t"], T["test"])

    def send(self, title, message, cfg=None):
        """Send to every configured target. Returns a list of errors [{code, text}] (empty = all ok)."""
        nc = (cfg or self.settings_fn())["notify"]
        errs, sent = [], 0
        if nc["service"] and self.ha_rest:
            svc = nc["service"].split(".", 1)[-1]
            try:
                self.ha_rest(f"/api/services/notify/{svc}", {"title": title, "message": message})
                sent += 1
            except Exception as e:  # noqa: BLE001
                errs.append({"code": "", "text": f"Home Assistant: {e}"})
        if nc["telegram_token"] and nc["telegram_chat"]:
            try:
                body = urllib.parse.urlencode({"chat_id": nc["telegram_chat"], "text": f"{title}\n{message}"}).encode()
                req = urllib.request.Request(f"https://api.telegram.org/bot{nc['telegram_token']}/sendMessage", data=body)
                with urllib.request.urlopen(req, timeout=10) as r:
                    r.read()
                sent += 1
            except Exception as e:  # noqa: BLE001
                errs.append({"code": "", "text": f"Telegram: {str(e).replace(nc['telegram_token'], '***')}"})
        if not sent and not errs:
            errs.append({"code": "no_target", "text": self._t()["no_target"]})
        self.log(f"Push: {title}" + (f" – errors: {'; '.join(e['text'] for e in errs)}" if errs else ""))
        return errs
