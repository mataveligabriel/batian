"""Câmeras com IA: cadastro (RTSP e afins), zona de interesse, regras (passagem e permanência), horário e detecção
de pessoas. A parte de regras não depende do OpenCV (testável sem ele); a detecção carrega o cv2 só quando roda.

Detector: modelo YOLO em ONNX enviado pelo administrador (v5 ou v8, classe 0 = pessoa); sem modelo, o detector de
pessoas HOG que já vem no OpenCV. A detecção só roda quando há movimento na zona ou quando já tem gente nela
(pessoa parada não gera movimento, mas precisa continuar sendo vista para a regra de permanência)."""
import math
import re
import time
import uuid
from datetime import datetime
from typing import List, Optional, Tuple
from urllib.parse import quote, unquote, urlsplit, urlunsplit


class CamError(ValueError):
    pass


SCHEMES = ("rtsp", "rtsps", "http", "https", "rtmp")   # nada de file:, pipe:, concat: etc. (o ffmpeg leria arquivos do servidor)
DAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]
KINDS = {"passage": "Pessoa passou na frente", "loiter": "Pessoa parada", "offline": "Câmera sem imagem", "online": "Câmera voltou"}

DEFAULT_RULES = {"passage": True, "loiter_s": 120, "cooldown_s": 120, "min_conf": 0.45, "min_height": 0.08, "gap_s": 4.0}
DEFAULT_SCHED = {"mode": "always", "start": "18:00", "end": "06:00", "days": [0, 1, 2, 3, 4, 5, 6]}


def split_url(url: str) -> Tuple[str, str, str]:
    """Separa usuário/senha que vieram na URL (rtsp://user:senha@ip/...) para guardar a senha cifrada à parte."""
    u = (url or "").strip()
    try:
        p = urlsplit(u)
    except ValueError:
        raise CamError("URL inválida")
    if p.scheme.lower() not in SCHEMES:
        raise CamError("Use uma URL rtsp://, rtsps://, http(s):// (MJPEG) ou rtmp://")
    if not p.hostname:
        raise CamError("Falta o IP ou nome da câmera na URL")
    user = unquote(p.username or "")
    pw = unquote(p.password or "")
    host = p.hostname if ":" not in p.hostname else f"[{p.hostname}]"
    netloc = host + (f":{p.port}" if p.port else "")
    return urlunsplit((p.scheme.lower(), netloc, p.path or "", p.query, "")), user, pw


def build_url(url: str, user: str, pw: str) -> str:
    """URL usada só na hora de abrir o vídeo (nunca gravada nem mostrada)."""
    p = urlsplit(url)
    cred = ""
    if user:
        cred = quote(user, safe="") + (":" + quote(pw, safe="") if pw else "") + "@"
    return urlunsplit((p.scheme, cred + p.netloc, p.path, p.query, ""))


def mask(text: str, *secrets: str) -> str:
    """Tira credenciais de mensagens de erro do ffmpeg/OpenCV."""
    t = re.sub(r"(\w+://)[^/@\s]+@", r"\1***@", str(text or ""))
    for s in secrets:
        if s and len(s) >= 2:
            t = t.replace(s, "***").replace(quote(s, safe=""), "***")
    return t[:300]


def _hhmm(v: str, default: str) -> str:
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*", str(v or ""))
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        return default
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def _num(v, default, lo, hi, cast=float):
    try:
        x = cast(v)
    except (TypeError, ValueError):
        return default
    if isinstance(x, float) and math.isnan(x):
        return default
    return max(lo, min(hi, x))


def clean_zone(zone) -> List[List[float]]:
    pts = []
    for p in (zone or [])[:24]:
        try:
            x, y = float(p[0]), float(p[1])
        except (TypeError, ValueError, IndexError):
            continue
        pts.append([round(max(0.0, min(1.0, x)), 4), round(max(0.0, min(1.0, y)), 4)])
    return pts if len(pts) >= 3 else []


def clean(data: dict, old: Optional[dict] = None) -> Tuple[dict, Optional[str]]:
    """Valida o cadastro. Devolve (câmera sem senha, senha nova ou None = manter a atual)."""
    old = old or {}
    name = str(data.get("name") or "").strip()[:80]
    if not name:
        raise CamError("Dê um nome para a câmera")
    url, u_user, u_pw = split_url(data.get("url") or "")
    username = str(data.get("username") if data.get("username") is not None else "").strip()[:80] or u_user
    pw = data.get("password")
    new_pw = (str(pw) if pw else "") or u_pw or None
    r = {**DEFAULT_RULES, **(old.get("rules") or {}), **(data.get("rules") or {})}
    rules = {"passage": bool(r.get("passage")), "loiter_s": int(_num(r.get("loiter_s"), 120, 0, 86400, int)),
             "cooldown_s": int(_num(r.get("cooldown_s"), 120, 10, 86400, int)), "min_conf": _num(r.get("min_conf"), 0.45, 0.1, 0.95),
             "min_height": _num(r.get("min_height"), 0.08, 0.02, 0.9), "gap_s": _num(r.get("gap_s"), 4.0, 1.0, 30.0)}
    sc = {**DEFAULT_SCHED, **(old.get("schedule") or {}), **(data.get("schedule") or {})}
    days = sorted({int(d) for d in (sc.get("days") or []) if str(d).isdigit() and 0 <= int(d) <= 6})
    sched = {"mode": "window" if sc.get("mode") == "window" else "always", "start": _hhmm(sc.get("start"), "18:00"),
             "end": _hhmm(sc.get("end"), "06:00"), "days": days or list(range(7))}
    tg = {**{"enabled": True, "chat_id": ""}, **(old.get("telegram") or {}), **(data.get("telegram") or {})}
    chat = str(tg.get("chat_id") or "").strip()
    if chat and not re.fullmatch(r"-?\d{3,20}|@[A-Za-z0-9_]{4,64}", chat):
        raise CamError("Chat do Telegram inválido (use o ID numérico, ex.: -1001234567890, ou @canal)")
    tags = [str(t).strip()[:40] for t in (data.get("tags") if data.get("tags") is not None else old.get("tags") or []) if str(t).strip()][:10]
    cam = {"id": old.get("id") or str(uuid.uuid4()), "name": name, "url": url, "username": username,
           "location": str(data.get("location") or "").strip()[:120], "tags": tags,
           "enabled": bool(data.get("enabled", old.get("enabled", True))), "armed": bool(data.get("armed", old.get("armed", True))),
           "fps": _num(data.get("fps", old.get("fps", 2)), 2, 0.5, 5), "zone": clean_zone(data.get("zone") if "zone" in data else old.get("zone")),
           "rules": rules, "schedule": sched, "telegram": {"enabled": bool(tg.get("enabled")), "chat_id": chat}}
    return cam, new_pw


def in_schedule(sched: dict, now: datetime) -> bool:
    """Horário de vigilância: sempre, ou numa janela (pode passar da meia-noite: 18:00 → 06:00 vale pelo dia de início)."""
    if (sched or {}).get("mode") != "window":
        return True
    days = set(sched.get("days") or range(7))
    a = int(sched["start"][:2]) * 60 + int(sched["start"][3:])
    b = int(sched["end"][:2]) * 60 + int(sched["end"][3:])
    m = now.hour * 60 + now.minute
    wd = now.weekday()
    if a == b:
        return wd in days
    if a < b:
        return a <= m < b and wd in days
    if m >= a:
        return wd in days
    if m < b:
        return (wd - 1) % 7 in days          # madrugada: pertence à janela que começou ontem
    return False


def point_in_poly(x: float, y: float, poly: List[List[float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi:
            inside = not inside
        j = i
    return inside


def people_in_zone(boxes: List[tuple], w: int, h: int, zone: List[List[float]], min_height: float, min_conf: float) -> List[tuple]:
    """Pessoas (x, y, bw, bh, conf) cujos pés (centro da base da caixa) estão na zona; ignora as muito pequenas."""
    out = []
    for b in boxes:
        x, y, bw, bh, conf = b
        if conf < min_conf or bh < min_height * h:
            continue
        fx, fy = (x + bw / 2) / w, min(1.0, (y + bh) / h)
        if not zone or point_in_poly(fx, fy, zone) or point_in_poly(fx, max(0.0, fy - 0.02), zone):
            out.append(b)
    return out


class RuleState:
    """Máquina de estado por câmera. feed() recebe quantas pessoas estão na zona agora e devolve os eventos:
    - passage: começou uma presença (ninguém estava lá) — respeita o intervalo mínimo entre avisos;
    - loiter: a presença dura mais que loiter_s (repete a cada loiter_s enquanto continuar, no mínimo cooldown).
    Falhas curtas do detector (até gap_s sem ver a pessoa) não encerram a presença."""

    def __init__(self, rules: dict):
        self.rules = {**DEFAULT_RULES, **(rules or {})}
        self.since: Optional[float] = None
        self.last_seen: Optional[float] = None
        self.last_passage = -1e18
        self.last_loiter = -1e18
        self.peak = 0

    @property
    def present(self) -> bool:
        return self.since is not None

    def feed(self, t: float, count: int) -> List[dict]:
        r = self.rules
        ev = []
        if self.since is not None and self.last_seen is not None and t - self.last_seen > r["gap_s"]:
            self.since, self.last_seen, self.peak = None, None, 0          # foi embora
        if count <= 0:
            return ev
        if self.since is None:
            self.since = t
            self.last_loiter = -1e18
            if r["passage"] and t - self.last_passage >= r["cooldown_s"]:
                self.last_passage = t
                ev.append({"kind": "passage", "count": count})
        self.last_seen = t
        self.peak = max(self.peak, count)
        ls = r["loiter_s"]
        if ls and t - self.since >= ls and t - self.last_loiter >= max(ls, r["cooldown_s"]):
            self.last_loiter = t
            ev.append({"kind": "loiter", "count": count, "duration_s": int(t - self.since)})
        return ev


def human_dur(s: float) -> str:
    s = int(s)
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{s // 60} min" + (f" {s % 60} s" if s % 60 and s < 600 else "")
    return f"{s // 3600} h {(s % 3600) // 60} min"


def caption(cam: dict, ev: dict, when: datetime) -> str:
    kind = ev["kind"]
    head = {"passage": "🚶 Pessoa passou na frente", "loiter": "⏱️ Pessoa parada há muito tempo",
            "offline": "📵 Câmera sem imagem", "online": "✅ Câmera voltou"}.get(kind, kind)
    lines = [f"{head} · {cam['name']}"]
    if cam.get("location"):
        lines.append(f"📍 {cam['location']}")
    if kind in ("passage", "loiter"):
        n = ev.get("count") or 1
        lines.append(f"{n} pessoa{'s' if n > 1 else ''} na área vigiada" + (f" há {human_dur(ev['duration_s'])}" if ev.get("duration_s") else ""))
    if ev.get("detail"):
        lines.append(str(ev["detail"])[:200])
    lines.append(when.strftime("%d/%m/%Y %H:%M:%S"))
    return "\n".join(lines)


# =====================================================================================
# Detecção (OpenCV)
# =====================================================================================
class Detector:
    """Pessoas no quadro. Com modelo ONNX (YOLOv5/v8, 640x640) usa a rede; sem modelo, o HOG do OpenCV."""

    def __init__(self, model_path: Optional[str] = None):
        import cv2
        self.cv2 = cv2
        self.net = None
        self.kind = "hog"
        if model_path:
            self.net = cv2.dnn.readNetFromONNX(model_path)
            self.kind = "yolo"
        else:
            self.hog = cv2.HOGDescriptor()
            self.hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())

    def detect(self, frame) -> List[tuple]:
        h, w = frame.shape[:2]
        if self.net is not None:
            return self._yolo(frame, w, h)
        scale = 640.0 / w if w > 640 else 1.0
        img = self.cv2.resize(frame, (int(w * scale), int(h * scale))) if scale != 1.0 else frame
        rects, weights = self.hog.detectMultiScale(img, winStride=(8, 8), padding=(8, 8), scale=1.05)
        out = []
        for (x, y, bw, bh), wt in zip(rects, weights):
            conf = float(min(0.99, max(0.0, 0.35 + float(wt) * 0.35)))        # peso do SVM -> 0..1 aproximado
            out.append((x / scale, y / scale, bw / scale, bh / scale, conf))
        return _nms(out, 0.45)

    def _yolo(self, frame, w, h) -> List[tuple]:
        import numpy as np
        cv2 = self.cv2
        blob = cv2.dnn.blobFromImage(frame, 1 / 255.0, (640, 640), swapRB=True, crop=False)
        self.net.setInput(blob)
        out = self.net.forward()
        out = np.squeeze(out)
        if out.ndim != 2:
            return []
        if out.shape[0] < out.shape[1] and out.shape[0] in (84, 85, 5 + 80):   # v8: (84, N) -> (N, 84)
            out = out.T
        boxes = []
        sx, sy = w / 640.0, h / 640.0
        v5 = out.shape[1] == 85
        for row in out:
            if v5:
                obj = float(row[4])
                conf = obj * float(row[5])
                if conf < 0.25 or int(np.argmax(row[5:])) != 0:
                    continue
            else:
                scores = row[4:]
                if int(np.argmax(scores)) != 0:
                    continue
                conf = float(scores[0])
                if conf < 0.25:
                    continue
            cx, cy, bw, bh = (float(v) for v in row[:4])
            boxes.append(((cx - bw / 2) * sx, (cy - bh / 2) * sy, bw * sx, bh * sy, conf))
        return _nms(boxes, 0.45)


def _nms(boxes: List[tuple], thr: float) -> List[tuple]:
    boxes = sorted(boxes, key=lambda b: -b[4])
    keep = []
    for b in boxes:
        if all(_iou(b, k) < thr for k in keep):
            keep.append(b)
    return keep[:50]


def _iou(a, b) -> float:
    ax2, ay2, bx2, by2 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    iw = max(0.0, min(ax2, bx2) - max(a[0], b[0]))
    ih = max(0.0, min(ay2, by2) - max(a[1], b[1]))
    inter = iw * ih
    u = a[2] * a[3] + b[2] * b[3] - inter
    return inter / u if u > 0 else 0.0


def draw(frame, boxes: List[tuple], zone: List[List[float]], label: str = ""):
    """Quadro com a zona e as pessoas marcadas, pronto para virar JPEG."""
    import cv2
    import numpy as np
    img = frame.copy()
    h, w = img.shape[:2]
    if zone:
        pts = np.array([[int(x * w), int(y * h)] for x, y in zone], np.int32)
        ov = img.copy()
        cv2.fillPoly(ov, [pts], (0, 180, 255))
        img = cv2.addWeighted(ov, 0.12, img, 0.88, 0)
        cv2.polylines(img, [pts], True, (0, 200, 255), 2)
    for x, y, bw, bh, conf in boxes:
        p1, p2 = (int(x), int(y)), (int(x + bw), int(y + bh))
        cv2.rectangle(img, p1, p2, (40, 40, 255), 2)
        cv2.putText(img, f"pessoa {int(conf * 100)}%", (p1[0], max(14, p1[1] - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (40, 40, 255), 2)
    if label:
        cv2.rectangle(img, (0, 0), (w, 26), (0, 0, 0), -1)
        cv2.putText(img, label, (8, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1)
    return img


def jpeg(img, quality: int = 80) -> bytes:
    import cv2
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return buf.tobytes() if ok else b""


class Motion:
    """Movimento na zona (subtração de fundo). Barato: roda num quadro reduzido."""

    def __init__(self):
        import cv2
        self.cv2 = cv2
        self.sub = cv2.createBackgroundSubtractorMOG2(history=300, varThreshold=32, detectShadows=False)
        self.mask = None
        self.mask_key = None

    def level(self, frame, zone) -> float:
        import numpy as np
        cv2 = self.cv2
        small = cv2.resize(frame, (320, int(320 * frame.shape[0] / frame.shape[1])))
        g = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
        fg = self.sub.apply(g)
        h, w = fg.shape
        key = (w, h, str(zone))
        if self.mask_key != key:
            self.mask_key = key
            if zone:
                m = np.zeros((h, w), np.uint8)
                cv2.fillPoly(m, [np.array([[int(x * w), int(y * h)] for x, y in zone], np.int32)], 255)
                self.mask = m
            else:
                self.mask = None
        if self.mask is not None:
            fg = cv2.bitwise_and(fg, self.mask)
            area = max(1, int(np.count_nonzero(self.mask)))
        else:
            area = w * h
        return float(np.count_nonzero(fg > 0)) / area
