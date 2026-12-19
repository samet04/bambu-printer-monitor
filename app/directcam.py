"""Printer Monitor – camera straight from the printer (bypassing Home Assistant).

ffmpeg pulls the printer's RTSP stream (rtsps://bblp:<access code>@<IP>:322/streaming/live/1) and writes it
WITHOUT re-encoding (-c copy) as HLS into a temp folder, which costs almost no CPU.
Works on models with an RTSP camera (X1 series, H2 series, P2S). ffmpeg only runs while someone watches
(it is stopped 45 s after the last request).
"""
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

IDLE = 45


class CamError(Exception):
    """Camera error with a short code the UI translates (err.<code>)."""

    def __init__(self, code, detail=""):
        super().__init__(detail or code)
        self.code, self.detail = code, detail or code


class DirectCam:
    def __init__(self, log=print):
        self.log = log
        self.dir = Path(tempfile.mkdtemp(prefix="pmcam-"))
        self.proc = None
        self.url = None
        self.err = ""
        self.last = 0.0
        self.lock = threading.Lock()
        self.available = shutil.which("ffmpeg") is not None
        threading.Thread(target=self._watch, daemon=True).start()

    # ───── control ─────
    def ensure(self, url):
        """Start ffmpeg (or keep it running) and wait for the first playlist."""
        if not self.available:
            raise CamError("no_ffmpeg", "ffmpeg is not installed in the container")
        with self.lock:
            self.last = time.time()
            running = self.proc and self.proc.poll() is None
            if not (running and self.url == url):
                self._stop()
                for f in self.dir.glob("*"):
                    try:
                        f.unlink()
                    except OSError:
                        pass
                self.url, self.err = url, ""
                cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin",
                       "-rtsp_transport", "tcp", "-timeout", "10000000",
                       "-fflags", "+genpts", "-i", url,
                       "-an", "-c:v", "copy",
                       "-f", "hls", "-hls_time", "1", "-hls_list_size", "6",
                       "-hls_flags", "delete_segments+independent_segments+omit_endlist",
                       "-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4",
                       "-hls_segment_filename", str(self.dir / "seg%05d.m4s"),
                       str(self.dir / "live.m3u8")]
                self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                threading.Thread(target=self._read_err, args=(self.proc,), daemon=True).start()
                self.log("Camera: connecting to the printer")
            proc = self.proc
        t0 = time.time()
        while time.time() - t0 < 20:
            if (self.dir / "live.m3u8").exists():
                return "/cam/live.m3u8"
            if proc.poll() is not None:
                raise CamError(*self.reason())
            time.sleep(0.25)
        raise CamError("timeout", "Printer camera did not answer (timeout)")

    def touch(self):
        self.last = time.time()

    def file(self, name):
        if "/" in name or "\\" in name or name.startswith("."):
            return None
        f = self.dir / name
        return f if f.is_file() else None

    def reason(self):
        e = self.err.lower()
        """(code, English text) for the last ffmpeg error."""
        e = self.err.lower()
        if "401" in e or "unauthorized" in e:
            return "auth", "Wrong access code (401)"
        if "refused" in e or "no route" in e or "unreachable" in e:
            return "refused", "Printer not reachable – is LAN liveview enabled on the printer?"
        if "timed out" in e or "timeout" in e:
            return "timeout", "Printer did not answer (timeout)"
        if "404" in e or "not found" in e:
            return "notfound", "Stream path not found"
        if self.err.strip():
            return "", "ffmpeg: " + self.err.strip().splitlines()[-1]
        return "ended", "Camera connection closed"

    # ───── internal ─────
    def _read_err(self, proc):
        for line in iter(proc.stderr.readline, b""):
            txt = line.decode("utf-8", "replace").strip()
            if txt:
                # never write the access code to the log
                if self.url and "@" in self.url:
                    secret = self.url.split("://", 1)[-1].split("@", 1)[0]
                    txt = txt.replace(secret, "bblp:***")
                self.err = (self.err + "\n" + txt)[-800:]
                self.log("Camera (ffmpeg): " + txt[:200])

    def _stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None

    def _watch(self):
        while True:
            time.sleep(5)
            with self.lock:
                if self.proc and self.proc.poll() is None and time.time() - self.last > IDLE:
                    self._stop()
                    self.log("Camera: nobody watching – connection closed")
