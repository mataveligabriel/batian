"""Tela de gráficos (estilo PRTG) dos dashboards: coleta rápida (10 s) das interfaces dos dashboards abertos.

- Só lê o que alguém está olhando (dashboard aberto na tela nos últimos 3 min): não pesa nos equipamentos à toa.
- Guarda na memória os últimos 180 min por interface (1080 pontos de 10 s) e as mudanças de estado (flaps):
  ifOperStatus diferente da leitura anterior ou ifLastChange que andou (caiu e voltou entre duas leituras).
Funções puras daqui são testáveis sem rede.
"""
import time
from collections import deque  # noqa: F401  (usado também pelo server)
from typing import Dict, List, Optional, Tuple

INTERVAL = 10
KEEP = 1080


def hist_step(window_min: int) -> int:
    """Passo do histórico (coleta normal) na tela: 1 min até 3 h; acima, ~300 pontos (6 h = 1 min… 24 h = 5 min)."""
    return 60 if window_min <= 180 else max(60, (window_min * 60 // 300) // 60 * 60)
WATCH_SEC = 180
WRAP64 = 2 ** 64


def clean_wall(body: dict, widget_ids: List[str], old: Optional[dict] = None) -> dict:
    old = old or {}
    try:
        cols = max(1, min(12, int(body.get("cols", old.get("cols", 6)) or 6)))
    except (TypeError, ValueError):
        cols = 6
    try:
        window = int(body.get("window_min", old.get("window_min", 120)) or 120)
    except (TypeError, ValueError):
        window = 120
    window = window if window in (5, 15, 30, 60, 120, 180, 360, 720, 1440) else 120
    order = [w for w in (body.get("order") or old.get("order") or []) if w in widget_ids]
    order += [w for w in widget_ids if w not in order]
    tiles = {}
    for wid, t in (body.get("tiles") or old.get("tiles") or {}).items():
        if wid in widget_ids and isinstance(t, dict):
            tiles[wid] = {"w": max(1, min(4, int(t.get("w") or 1))), "h": max(1, min(3, int(t.get("h") or 1)))}
    return {"cols": cols, "window_min": window, "order": order, "tiles": tiles,
            "row_h": max(90, min(320, int(body.get("row_h", old.get("row_h", 150)) or 150))),
            # linhas que cabem na tela (0 = altura fixa por linha, com rolagem); mais gráficos que a grade = páginas
            "rows": max(0, min(12, int(body.get("rows", old.get("rows", 0)) or 0))),
            "rotate_sec": int(body.get("rotate_sec", old.get("rotate_sec", 0)) or 0) if int(body.get("rotate_sec", old.get("rotate_sec", 0)) or 0) in (0, 10, 20, 30, 60, 120) else 0,
            "theme": body.get("theme", old.get("theme", "dark")) if body.get("theme", old.get("theme", "dark")) in ("dark", "light") else "dark"}


def targets(widgets: List[dict]) -> Dict[str, set]:
    """{device_id: {if_index}} de todos os gráficos de tráfego/agregado."""
    out: Dict[str, set] = {}
    for w in widgets:
        if w.get("type") == "aggregate":
            for s in w.get("sources") or []:
                out.setdefault(s["device_id"], set()).add(int(s["if_index"]))
        elif w.get("type") in ("traffic", "optics") and w.get("device_id") and w.get("if_index") is not None:
            out.setdefault(w["device_id"], set()).add(int(w["if_index"]))
    return out


class Store:
    def __init__(self):
        self.raw: Dict[Tuple[str, int], dict] = {}
        self.pts: Dict[Tuple[str, int], deque] = {}
        self.flaps: Dict[Tuple[str, int], deque] = {}
        self.oper: Dict[Tuple[str, int], Optional[str]] = {}
        self.watch: Dict[str, float] = {}         # dash_id -> último acesso
        self.errors: Dict[str, str] = {}          # device_id -> erro da última leitura
        self.last_tick: Optional[float] = None
        self.last_count = 0

    def touch(self, dash_id: str):
        self.watch[dash_id] = time.time()

    def watched(self, now: Optional[float] = None) -> List[str]:
        now = now or time.time()
        for k in [k for k, t in self.watch.items() if now - t > WATCH_SEC]:
            self.watch.pop(k, None)
        return list(self.watch)

    def feed(self, dev: str, idx: int, t: float, hc_in, hc_out, oper: Optional[str], last_change=None):
        """Uma leitura de contadores → ponto (bps) e flap, se houver."""
        k = (dev, idx)
        p = self.raw.get(k)
        self.raw[k] = {"t": t, "in": hc_in, "out": hc_out, "lc": last_change}
        if p and oper is not None and self.oper.get(k) is not None and (oper != self.oper[k] or
                                                                          (isinstance(last_change, int) and isinstance(p.get("lc"), int) and last_change != p["lc"])):
            self.flaps.setdefault(k, deque(maxlen=200)).append({"t": t, "oper": oper, "was": self.oper[k],
                                                                "silent": oper == self.oper[k]})
        if oper is not None:
            self.oper[k] = oper
        if not p or t - p["t"] < 1:
            return
        dt = t - p["t"]
        if dt > 3 * INTERVAL:      # a tela ficou fechada (sem leitura rápida): não faz média do buraco, recomeça daqui
            return

        def r(a, b):
            if not isinstance(a, int) or not isinstance(b, int):
                return None
            d = b - a
            if d < 0:
                d = d + WRAP64 if a > WRAP64 * 0.9 else None
            return round(d * 8 / dt) if d is not None else None
        self.pts.setdefault(k, deque(maxlen=KEEP)).append((round(t), r(p["in"], hc_in), r(p["out"], hc_out)))

    def series(self, dev: str, idx: int, since: float = 0) -> List[tuple]:
        return [x for x in self.pts.get((dev, idx), ()) if x[0] > since]

    def agg(self, sources: List[dict], since: float = 0) -> List[tuple]:
        """Soma de várias interfaces alinhada pelo ciclo (mesmo segundo de leitura arredondado a 10 s)."""
        acc: Dict[int, list] = {}
        for s in sources:
            for t, i, o in self.series(s["device_id"], int(s["if_index"]), since):
                if s.get("invert"):
                    i, o = o, i
                b = acc.setdefault(t // INTERVAL * INTERVAL, [0, 0, 0])
                b[0] += i or 0
                b[1] += o or 0
                b[2] += 1
        return [(t, v[0], v[1]) for t, v in sorted(acc.items())]

    def flaps_of(self, keys: List[Tuple[str, int]], since: float = 0) -> List[dict]:
        out = []
        for k in keys:
            out += [{**f, "if_index": k[1]} for f in self.flaps.get(k, ()) if f["t"] > since]
        return sorted(out, key=lambda f: f["t"])
