"""MTR contínuo (estilo WinMTR): roda o mtr em modo --raw no próprio BastiON (opcionalmente saindo pela interface
de uma VPN) ou num jump por SSH, e acumula por salto: enviados, recebidos, perda, melhor/média/pior/último e jitter.
Fica rodando até alguém clicar em Parar.

Formato --raw do mtr (0.93+): "x <salto> <seq>" (sonda enviada), "h <salto> <ip>", "d <salto> <nome>",
"p <salto> <microssegundos> <seq>" (resposta). No 0.92 não tem "x" nem seq: aí os enviados saem do número de ciclos.
"""
import ipaddress
import math
import re
import shlex
import time
from typing import Dict, List, Optional

HOST_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9\-.]{0,252})$")
PROTOS = ("icmp", "udp", "tcp")
LOST_AFTER = 5.0           # sonda sem resposta há mais que isso conta como perdida


class MtrError(ValueError):
    pass


def check_target(t: str) -> str:
    t = (t or "").strip().strip("[]")
    try:
        return str(ipaddress.ip_address(t))
    except ValueError:
        pass
    if not HOST_RE.match(t) or ".." in t or t.endswith("-"):
        raise MtrError("destino inválido: use um IP (v4/v6) ou nome (ex.: x.x.x.x ou exemplo.com.br)")
    return t.lower()


def build_args(target: str, proto: str = "icmp", port: int = 0, ipv: str = "", interval: float = 1.0, size: int = 64,
               max_hops: int = 30, dns: bool = True, iface: str = "", min_interval: float = 0.2) -> List[str]:
    target = check_target(target)
    if proto not in PROTOS:
        raise MtrError("protocolo inválido")
    interval = max(min_interval, min(float(interval or 1), 60.0))
    args = ["mtr", "--raw", "-c", "100000000", "-i", f"{interval:g}", "-m", str(max(1, min(int(max_hops or 30), 64))),
            "-s", str(max(28, min(int(size or 64), 9000)))]
    if not dns:
        args.append("-n")
    if proto == "udp":
        args.append("-u")
        if port:
            args += ["-P", str(int(port))]
    elif proto == "tcp":
        args += ["-T", "-P", str(max(1, min(int(port or 80), 65535)))]
    if ipv in ("4", "6"):
        args.append(f"-{ipv}")
    if iface:
        if not re.fullmatch(r"[A-Za-z0-9_.\-]{1,15}", iface):
            raise MtrError("interface inválida")
        args += ["-I", iface]
    args.append(target)
    return args


def shell_cmd(args: List[str]) -> str:
    """Para o jump (SSH): procura o mtr também em /usr/sbin, que não está no PATH de usuário comum no Debian."""
    rest = " ".join(shlex.quote(a) for a in args[1:])
    return ("M=$(command -v mtr || ls /usr/sbin/mtr /usr/bin/mtr 2>/dev/null | head -1); "
            "[ -n \"$M\" ] || { echo 'ERRO: mtr não instalado neste jump (Debian/Ubuntu: apt install mtr-tiny)'; exit 127; }; "
            f"exec \"$M\" {rest} 2>&1")


class Hop:
    __slots__ = ("hosts", "names", "xsent", "recv", "lost", "best", "worst", "sum", "sumsq", "last", "pending", "jit", "_prev")

    def __init__(self):
        self.hosts: List[str] = []
        self.names: Dict[str, str] = {}
        self.xsent = 0
        self.recv = 0
        self.lost = 0
        self.best = None
        self.worst = None
        self.sum = 0.0
        self.sumsq = 0.0
        self.last = None
        self.pending: Dict[int, float] = {}
        self.jit = 0.0           # jitter médio (diferença entre respostas seguidas)
        self._prev = None


class MtrStats:
    def __init__(self, interval: float = 1.0):
        self.interval = interval
        self.hops: Dict[int, Hop] = {}
        self.has_seq = False
        self.started = time.time()
        self.errors: List[str] = []
        self.lines = 0

    def hop(self, pos: int) -> Hop:
        h = self.hops.get(pos)
        if h is None:
            h = self.hops[pos] = Hop()
        return h

    def feed(self, line: str, now: Optional[float] = None):
        now = now or time.time()
        p = line.strip().split()
        if len(p) < 3 or len(p[0]) != 1 or not p[1].isdigit():
            if line.strip():
                self.errors = (self.errors + [line.strip()[:300]])[-5:]
            return
        self.lines += 1
        kind, pos = p[0], int(p[1])
        if pos > 255:
            return
        h = self.hop(pos)
        if kind == "x":
            h.xsent += 1
            if p[2].isdigit():
                self.has_seq = True
                h.pending[int(p[2])] = now
        elif kind == "h":
            if p[2] not in h.hosts:
                h.hosts.append(p[2])
            if "" in h.names:                       # o nome chegou antes do IP
                h.names.setdefault(p[2], h.names.pop(""))
        elif kind == "d":
            h.names[h.hosts[-1] if h.hosts else ""] = p[2]
        elif kind == "p" and p[2].isdigit():
            ms = int(p[2]) / 1000.0
            if len(p) > 3 and p[3].isdigit():
                seq = int(p[3])
                if seq in h.pending:
                    del h.pending[seq]
                elif self.has_seq:
                    # resposta de uma sonda que já demos como perdida (chegou muito atrasada)
                    if h.lost:
                        h.lost -= 1
            h.recv += 1
            h.last = ms
            h.best = ms if h.best is None else min(h.best, ms)
            h.worst = ms if h.worst is None else max(h.worst, ms)
            h.sum += ms
            h.sumsq += ms * ms
            if h._prev is not None:
                h.jit += (abs(ms - h._prev) - h.jit) / 16.0      # como o jitter do RTP (RFC 3550)
            h._prev = ms

    def expire(self, now: Optional[float] = None):
        now = now or time.time()
        lim = max(LOST_AFTER, self.interval * 3)
        for h in self.hops.values():
            old = [s for s, t in h.pending.items() if now - t > lim]
            for s in old:
                del h.pending[s]
                h.lost += 1

    def snapshot(self, now: Optional[float] = None) -> dict:
        now = now or time.time()
        self.expire(now)
        rows = []
        if not self.hops:
            return {"hops": [], "cycles": 0, "elapsed": round(now - self.started)}
        last_resp = max((k for k, h in self.hops.items() if h.hosts), default=-1)
        top = max(self.hops)
        cycles_est = max(0, int((now - self.started) / self.interval))
        for pos in range(0, top + 1):
            if pos > last_resp + 1:
                break                       # depois do último salto que respondeu, mostra só um "sem resposta"
            h = self.hops.get(pos) or Hop()
            if self.has_seq:
                done = h.recv + h.lost
                sent = done + len(h.pending)
                loss = 100.0 * h.lost / done if done else 0.0
            else:
                sent = max(h.xsent, cycles_est, h.recv)
                loss = 100.0 * (sent - h.recv) / sent if sent else 0.0
            avg = h.sum / h.recv if h.recv else None
            sd = math.sqrt(max(0.0, h.sumsq / h.recv - avg * avg)) if h.recv else None
            host = h.hosts[0] if h.hosts else ""
            rows.append({"nr": pos + 1, "host": host, "name": h.names.get(host, ""), "others": h.hosts[1:4],
                         "sent": sent, "recv": h.recv, "loss": round(max(0.0, min(100.0, loss)), 1),
                         "best": _r(h.best), "avg": _r(avg), "worst": _r(h.worst), "last": _r(h.last), "stdev": _r(sd),
                         "jitter": _r(h.jit if h.recv > 1 else None)})
        sent0 = max((r["sent"] for r in rows), default=0)
        return {"hops": rows, "cycles": sent0, "elapsed": round(now - self.started)}


def _r(v):
    return None if v is None else round(v, 1 if v < 100 else 0)


def report_text(target: str, source: str, snap: dict) -> str:
    """Texto no formato do WinMTR (para copiar/colar em chamado)."""
    w = max([len("Hostname")] + [len(_hostcol(r)) for r in snap["hops"]])
    head = f"{'Hostname':<{w}} {'Nr':>3} {'Loss %':>7} {'Sent':>6} {'Recv':>6} {'Best':>6} {'Avrg':>6} {'Worst':>6} {'Last':>6}"
    out = [f"MTR para {target} — origem: {source}", head, "-" * len(head)]
    for r in snap["hops"]:
        out.append(f"{_hostcol(r):<{w}} {r['nr']:>3} {r['loss']:>7} {r['sent']:>6} {r['recv']:>6} {_f(r['best']):>6} {_f(r['avg']):>6} {_f(r['worst']):>6} {_f(r['last']):>6}")
    return "\n".join(out) + "\n"


def _hostcol(r: dict) -> str:
    if not r["host"]:
        return "Sem resposta do host"
    return f"{r['name']} ({r['host']})" if r["name"] and r["name"] != r["host"] else r["host"]


def _f(v) -> str:
    return "-" if v is None else f"{v:g}"
