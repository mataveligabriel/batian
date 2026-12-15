"""Tela de gráficos (estilo PRTG) dos dashboards: coleta rápida (10 s) das interfaces dos dashboards abertos.

- Lê o que alguém está olhando (dashboard aberto na tela nos últimos 3 min) e as telas marcadas com coleta contínua.
- Guarda na memória as últimas 24 h por interface (8640 pontos de 10 s) e as mudanças de estado (flaps):
  ifOperStatus diferente da leitura anterior ou ifLastChange que andou (caiu e voltou entre duas leituras).
Funções puras daqui são testáveis sem rede.
"""
import time
from collections import deque  # noqa: F401  (usado também pelo server)
from typing import Dict, List, Optional, Tuple

INTERVAL = 10
KEEP = 8640          # 24 h de pontos de 10 s (telas com coleta contínua)


def hist_step(window_min: int) -> int:
    """Passo do histórico (coleta normal) na tela: 1 min até 3 h; acima, ~300 pontos (6 h = 1 min… 24 h = 5 min)."""
    return 60 if window_min <= 180 else max(60, (window_min * 60 // 300) // 60 * 60)
WATCH_SEC = 180
WRAP64 = 2 ** 64
# janelas que dá para escolher na tela/link (até 7 dias = retenção padrão da coleta normal)
WINDOWS = (5, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080)
MIN_DT = 7          # s: abaixo disso a leitura não vira ponto (espera o próximo ciclo)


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
    window = window if window in WINDOWS else 120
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
            # coleta contínua: lê a cada 10 s mesmo com a tela fechada (o gráfico abre já com tudo em 10 s)
            "always": bool(body.get("always", old.get("always", False))),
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
        # leitura que veio cedo demais (ciclo anterior atrasou): a taxa num intervalo curto sai inflada, porque o equipamento
        # atualiza os contadores em degraus (Huawei a cada alguns segundos) — mantém a leitura anterior como base
        early = bool(p) and 0 <= t - p["t"] < MIN_DT
        if not early:
            self.raw[k] = {"t": t, "in": hc_in, "out": hc_out, "lc": last_change}
        if p and oper is not None and self.oper.get(k) is not None and (oper != self.oper[k] or
                                                                          (isinstance(last_change, int) and isinstance(p.get("lc"), int) and last_change != p["lc"])):
            self.flaps.setdefault(k, deque(maxlen=200)).append({"t": t, "oper": oper, "was": self.oper[k],
                                                                "silent": oper == self.oper[k]})
        if oper is not None:
            self.oper[k] = oper
        if not p or early or t - p["t"] < 1:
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
        """Soma de várias interfaces por janela de 10 s.

        Cada interface entra uma vez por janela (média, se caíram 2 leituras na mesma janela — antes somava as duas e
        o total dobrava) e, se não teve leitura naquela janela, entra com a última dos 30 s anteriores (sem buraco)."""
        per: List[Dict[int, Tuple[float, float]]] = []
        keys = set()
        for s in sources:
            acc: Dict[int, list] = {}
            for t, i, o in self.series(s["device_id"], int(s["if_index"]), since):
                if s.get("invert"):
                    i, o = o, i
                b = acc.setdefault(t // INTERVAL * INTERVAL, [0, 0, 0])
                b[0] += i or 0
                b[1] += o or 0
                b[2] += 1
            m = {k: (v[0] / v[2], v[1] / v[2]) for k, v in acc.items()}
            per.append(m)
            keys.update(m)
        out = []
        for k in sorted(keys):
            ti = to = 0.0
            for m in per:
                v = m.get(k)
                if v is None:
                    v = next((m[k - j * INTERVAL] for j in (1, 2, 3) if k - j * INTERVAL in m), None)
                if v:
                    ti += v[0]
                    to += v[1]
            out.append((k, round(ti), round(to)))
        return out

    def flaps_of(self, keys: List[Tuple[str, int]], since: float = 0) -> List[dict]:
        out = []
        for k in keys:
            out += [{**f, "if_index": k[1]} for f in self.flaps.get(k, ()) if f["t"] > since]
        return sorted(out, key=lambda f: f["t"])


def thin(pts: List[tuple], bucket: int) -> List[tuple]:
    """Média dos pontos de 10 s em baldes de `bucket` s (janelas longas: a 1ª carga não manda 8640 pontos por gráfico)."""
    if bucket <= INTERVAL or not pts:
        return list(pts)
    acc: Dict[int, list] = {}
    for t, i, o in pts:
        b = acc.setdefault(t // bucket * bucket + bucket // 2, [0, 0, 0, 0])
        if i is not None:
            b[0] += i; b[2] += 1
        if o is not None:
            b[1] += o; b[3] += 1
    return [(t, round(v[0] / v[2]) if v[2] else None, round(v[1] / v[3]) if v[3] else None) for t, v in sorted(acc.items())]
