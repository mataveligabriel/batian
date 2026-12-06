"""Leitura contínua das câmeras: uma thread por câmera abre o vídeo (OpenCV/FFmpeg), guarda o último quadro para a
tela ao vivo e, no ritmo configurado (fps de análise), mede movimento, procura pessoas e aplica as regras.
Os eventos voltam para o loop do servidor por call_soon_threadsafe (gravar, mandar no Telegram)."""
import logging
import os
import threading
import time
from datetime import datetime
from typing import Callable, Dict, Optional

import cameras as cammod

log = logging.getLogger("cameras")
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|timeout;8000000")

MOTION_MIN = 0.004          # fração da zona em movimento para valer a pena procurar pessoas


class Worker(threading.Thread):
    def __init__(self, cam: dict, url: str, secrets: tuple, detector_factory: Callable, emit: Callable, now_local: Callable):
        super().__init__(daemon=True, name=f"cam-{cam['id'][:8]}")
        self.cam = cam
        self.url = url
        self.secrets = secrets
        self.detector_factory = detector_factory
        self.emit = emit                   # emit(cam_id, event_dict, jpeg_bytes)
        self.now_local = now_local
        self.stop_ev = threading.Event()
        self.lock = threading.Lock()
        self.frame = None
        self.boxes = []
        self.st = {"state": "starting", "error": "", "fps_in": 0.0, "since": time.time(), "last_frame": None,
                   "people": 0, "present_s": 0, "motion": 0.0, "detector": "", "w": 0, "h": 0, "analysed": 0}
        self.rules = cammod.RuleState(cam.get("rules") or {})
        self.offline_sent = False

    def stop(self):
        self.stop_ev.set()

    def status(self) -> dict:
        return dict(self.st)

    def latest(self):
        with self.lock:
            return (None if self.frame is None else self.frame.copy()), list(self.boxes)

    def run(self):
        try:
            import cv2
        except ImportError:
            self.st.update(state="offline", error="OpenCV não está instalado no servidor (rode o update.sh)")
            return
        try:
            det = self.detector_factory()
            self.st["detector"] = det.kind
        except Exception as e:
            det = None
            self.st["detector"] = "erro"
            self.st["error"] = f"detector: {cammod.mask(e)}"
        motion = cammod.Motion()
        backoff = 5
        down_since = None
        while not self.stop_ev.is_set():
            cap = None
            try:
                cap = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG)
                if not cap.isOpened():
                    raise RuntimeError("não abriu o vídeo (endereço, usuário/senha ou porta)")
                self.st.update(state="online", error="")
                if down_since and self.offline_sent:
                    self._emit({"kind": "online"}, None)
                down_since, self.offline_sent, backoff = None, False, 5
                self._loop(cap, det, motion)
            except Exception as e:
                self.st.update(state="offline", error=cammod.mask(e, *self.secrets))
            finally:
                if cap is not None:
                    cap.release()
            if self.stop_ev.is_set():
                break
            self.st["state"] = "offline"
            down_since = down_since or time.time()
            if not self.offline_sent and time.time() - down_since > 120:
                self.offline_sent = True
                self._emit({"kind": "offline", "detail": self.st.get("error") or ""}, None)
            self.stop_ev.wait(backoff)
            backoff = min(60, backoff * 2)

    def _loop(self, cap, det, motion):
        cam = self.cam
        period = 1.0 / float(cam.get("fps") or 2)
        last_an = 0.0
        n, t0 = 0, time.time()
        fails = 0
        while not self.stop_ev.is_set():
            ok, frame = cap.read()
            if not ok or frame is None:
                fails += 1
                if fails > 25:
                    raise RuntimeError("o vídeo parou de chegar")
                time.sleep(0.2)
                continue
            fails = 0
            n += 1
            now = time.time()
            if now - t0 >= 5:
                self.st["fps_in"] = round(n / (now - t0), 1)
                n, t0 = 0, now
            with self.lock:
                self.frame = frame
            self.st["last_frame"] = now
            self.st["h"], self.st["w"] = frame.shape[:2]
            if now - last_an < period:
                continue
            last_an = now
            self._analyse(frame, det, motion, now)
            # a análise segurou a leitura: descarta os quadros que acumularam para a imagem não ficar atrasada
            late = int((time.time() - now) * (self.st["fps_in"] or 10))
            for _ in range(min(late, 60)):
                if not cap.grab():
                    break

    def _analyse(self, frame, det, motion, now):
        cam = self.cam
        zone = cam.get("zone") or []
        lvl = motion.level(frame, zone)
        self.st["motion"] = round(lvl, 4)
        armed = cam.get("armed", True) and cammod.in_schedule(cam.get("schedule") or {}, self.now_local())
        if det is None or (lvl < MOTION_MIN and not self.rules.present):
            if self.rules.present:
                self.rules.feed(now, 0)
            with self.lock:
                self.boxes = []
            self.st["people"] = 0
            self.st["present_s"] = 0
            return
        h, w = frame.shape[:2]
        r = cam.get("rules") or {}
        boxes = det.detect(frame)
        inzone = cammod.people_in_zone(boxes, w, h, zone, float(r.get("min_height", 0.08)), float(r.get("min_conf", 0.45)))
        self.st["analysed"] += 1
        with self.lock:
            self.boxes = inzone
        self.st["people"] = len(inzone)
        events = self.rules.feed(now, len(inzone))
        self.st["present_s"] = int(now - self.rules.since) if self.rules.present else 0
        if not armed:
            return
        for ev in events:
            label = f"{cam['name']}  {datetime.fromtimestamp(now).strftime('%d/%m %H:%M:%S')}"
            self._emit(ev, cammod.jpeg(cammod.draw(frame, inzone, zone, label)))

    def _emit(self, ev: dict, img: Optional[bytes]):
        try:
            self.emit(self.cam["id"], ev, img)
        except Exception as e:
            log.warning("evento da câmera %s: %s", self.cam.get("name"), e)


class Manager:
    """Liga/desliga as threads conforme o cadastro."""

    def __init__(self):
        self.workers: Dict[str, Worker] = {}
        self.sig: Dict[str, str] = {}

    def sync(self, cams: list, make: Callable[[dict], Optional[Worker]]):
        want = {c["id"]: c for c in cams if c.get("enabled")}
        for cid in list(self.workers):
            c = want.get(cid)
            if c is None or self.sig.get(cid) != _sig(c):
                self.workers.pop(cid).stop()
                self.sig.pop(cid, None)
        for cid, c in want.items():
            if cid not in self.workers:
                w = make(c)
                if w:
                    self.workers[cid] = w
                    self.sig[cid] = _sig(c)
                    w.start()

    def restart_all(self):
        for w in self.workers.values():
            w.stop()
        self.workers.clear()
        self.sig.clear()

    def get(self, cid: str) -> Optional[Worker]:
        return self.workers.get(cid)

    def stop(self):
        self.restart_all()


def _sig(c: dict) -> str:
    keys = ("url", "username", "password_enc", "zone", "rules", "schedule", "fps", "armed", "name", "location")
    return repr([c.get(k) for k in keys])


def grab_once(url: str, timeout: float = 15.0):
    """Abre o vídeo, pega um quadro e fecha (botão Testar do cadastro). Devolve (frame, erro)."""
    import cv2
    box = {}

    def go():
        cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
        try:
            if not cap.isOpened():
                box["err"] = "não abriu o vídeo (endereço, usuário/senha ou porta)"
                return
            for _ in range(30):
                ok, f = cap.read()
                if ok and f is not None:
                    box["frame"] = f
                    return
            box["err"] = "abriu, mas não chegou imagem"
        except Exception as e:
            box["err"] = str(e)
        finally:
            cap.release()
    t = threading.Thread(target=go, daemon=True)
    t.start()
    t.join(timeout)
    if t.is_alive():
        return None, "a câmera não respondeu a tempo"
    return box.get("frame"), box.get("err", "")
