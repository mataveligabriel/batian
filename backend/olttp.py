"""OLTs TP-Link DeltaStream (DS-P7001 e afins): leitura do estado e do sinal das ONUs.

Portas PON: Unit/Slot/Porta (ex.: 1/1/1). Comandos (CLI do DeltaStream, formato conferido numa OLT real):
  show ont info gpon               -> lista as faixas de porta: "(1/1/1-16),...,(1/2/1-16)"
  show ont info gpon 1/1/1         -> NO PON-ID ONU-ID SERIAL ONLINE ADMIN ACTIVE CONFIG MATCH ...
  show ont optical-info 1/1/1      -> NO PON-ID ONU-ID SERIAL ONLINE ACTIVE RX TX VCC BIAS TEMP
  show ont optical-info 1/1/1 4    -> só a ONU 4
O serial aparece como TPLG-CEF16C08 (vira TPLGCEF16C08). A OLT não diz o motivo da ONU fora nessa tela."""
import re
from typing import Dict, List, Optional, Tuple

PORT_RE = re.compile(r"\((\d+)/(\d+)/(\d+)-(\d+)\)")
ROW_RE = re.compile(r"^\s*\d+\s+(\d+)/(\d+)/(\d+)\s+(\d+)\s+([A-Za-z]{4}-?[0-9A-Fa-f]{8})\s+(\S+)\s+(.*)$")


def sn(v: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", v or "").upper()


def parse_ports(text: str) -> List[Tuple[int, int]]:
    """"(1/1/1-16),...,(1/2/1-16)" -> [(1, 1)..(1, 16), (2, 1)..(2, 16)] (slot, porta). O "..." entre dois slots
    preenche os slots do meio com o mesmo número de portas."""
    grp = [(int(u), int(s), int(a), int(b)) for u, s, a, b in PORT_RE.findall(text or "")]
    if not grp:
        return []
    slots: Dict[int, Tuple[int, int]] = {}
    for _, s, a, b in grp:
        slots[s] = (a, b)
    if "..." in (text or "") and len(grp) >= 2:
        lo, hi = min(slots), max(slots)
        a, b = slots[lo]
        for s in range(lo, hi + 1):
            slots.setdefault(s, (a, b))
    return [(s, p) for s in sorted(slots) for p in range(slots[s][0], slots[s][1] + 1)]


def parse_info(text: str) -> List[dict]:
    """show ont info gpon <porta>: ONU, serial, online/offline e se está ativa/combinando com o perfil."""
    out = []
    for ln in (text or "").splitlines():
        m = ROW_RE.match(ln)
        if not m:
            continue
        rest = m.group(7).split()
        online = m.group(6).lower()
        out.append({"slot": int(m.group(2)), "pon": int(m.group(3)), "onu": int(m.group(4)), "sn": sn(m.group(5)),
                    "online": online, "off": online != "online", "admin": rest[0] if rest else "",
                    "active": rest[1] if len(rest) > 1 else "", "match": rest[3] if len(rest) > 3 else ""})
    return out


def _f(v: str) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse_optical(text: str) -> Dict[Tuple[int, int, int], dict]:
    """show ont optical-info <porta> [onu]: RX/TX (dBm), tensão, corrente e temperatura por ONU."""
    out = {}
    for ln in (text or "").splitlines():
        m = ROW_RE.match(ln)
        if not m:
            continue
        rest = m.group(7).split()             # ACTIVE RX TX VCC BIAS TEMP
        rx, tx = _f(rest[1]) if len(rest) > 1 else None, _f(rest[2]) if len(rest) > 2 else None
        out[(int(m.group(2)), int(m.group(3)), int(m.group(4)))] = {
            "rx": rx if rx is not None and -50 < rx < 10 else None, "tx": tx, "vcc": _f(rest[3]) if len(rest) > 3 else None,
            "bias": _f(rest[4]) if len(rest) > 4 else None, "temp": _f(rest[5]) if len(rest) > 5 else None}
    return out


def port(slot: int, pon: int) -> str:
    return f"1/{slot}/{pon}"
