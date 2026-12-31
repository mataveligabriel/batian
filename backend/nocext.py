"""Ferramentas de NOC (parte pura, sem rede): capacidade/95º percentil, infraestrutura dos POPs (nobreak/sensores),
iperf3, rastreio de MAC/IP, localização de rompimento de fibra e provisionamento L2/L3 por modelo."""
import ipaddress
import json
import math
import re
from collections import defaultdict
from datetime import datetime, timezone
from typing import Dict, Iterable, List, Optional, Tuple


# ===================================================================== capacidade / 95º percentil
def pct(values: Iterable[float], p: float) -> Optional[float]:
    v = sorted(x for x in values if x is not None)
    if not v:
        return None
    k = (len(v) - 1) * p
    lo = int(k)
    hi = min(lo + 1, len(v) - 1)
    return v[lo] + (v[hi] - v[lo]) * (k - lo)


def billing_p95(samples: List[Tuple[float, float]], mode: str = "max") -> dict:
    """samples: [(in_bps, out_bps)] de 5 em 5 min. mode: max = 95º do maior entre entrada e saída em cada amostra
    (padrão de trânsito); sep = entrada e saída separadas."""
    ins = [a for a, _ in samples if a is not None]
    outs = [b for _, b in samples if b is not None]
    out = {"n": len(samples), "in_p95": pct(ins, 0.95), "out_p95": pct(outs, 0.95),
           "in_max": max(ins) if ins else None, "out_max": max(outs) if outs else None,
           "in_avg": sum(ins) / len(ins) if ins else None, "out_avg": sum(outs) / len(outs) if outs else None}
    out["billed"] = pct([max(a or 0, b or 0) for a, b in samples], 0.95) if mode == "max" else max(out["in_p95"] or 0, out["out_p95"] or 0)
    return out


def linfit(points: List[Tuple[float, float]]) -> Optional[Tuple[float, float]]:
    """Mínimos quadrados: y = a + b·x. points: [(x, y)]"""
    pts = [(x, y) for x, y in points if y is not None]
    n = len(pts)
    if n < 3:
        return None
    sx = sum(x for x, _ in pts); sy = sum(y for _, y in pts)
    sxx = sum(x * x for x, _ in pts); sxy = sum(x * y for x, y in pts)
    d = n * sxx - sx * sx
    if d == 0:
        return None
    b = (n * sxy - sx * sy) / d
    return (sy - b * sx) / n, b


def forecast(daily_peaks: List[Tuple[float, float]], capacity: Optional[float], limit_pct: float = 80) -> dict:
    """daily_peaks: [(dia desde a época, pico do dia em bps)]. Devolve crescimento por mês e em quantos dias chega no limite."""
    f = linfit(daily_peaks)
    last = daily_peaks[-1][1] if daily_peaks else None
    recent = [y for _, y in daily_peaks[-7:] if y is not None]
    peak7 = max(recent) if recent else None
    out = {"peak7": peak7, "growth_month": None, "days_to_limit": None, "use_pct": None}
    if capacity:
        out["use_pct"] = round(100.0 * (peak7 or 0) / capacity, 1)
    if not f:
        return out
    a, b = f
    out["growth_month"] = b * 30
    if capacity and b > 0 and len(daily_peaks) >= 14:
        x_now = daily_peaks[-1][0]
        y_now = a + b * x_now
        target = capacity * limit_pct / 100.0
        out["days_to_limit"] = 0 if y_now >= target else round((target - y_now) / b)
    return out


# ===================================================================== infraestrutura dos POPs (SNMP)
UPS = "1.3.6.1.2.1.33.1"
UPS_OIDS = {   # UPS-MIB (RFC 1628): a maioria dos nobreaks com placa SNMP
    "battery_status": f"{UPS}.2.1.0",          # 1 desconhecido 2 normal 3 baixa 4 esgotada
    "on_battery_s": f"{UPS}.2.2.0",
    "minutes_left": f"{UPS}.2.3.0",
    "charge_pct": f"{UPS}.2.4.0",
    "battery_v": f"{UPS}.2.5.0",                # 0,1 V
    "battery_temp": f"{UPS}.2.7.0",
    "input_v": f"{UPS}.3.3.1.3.1",
    "output_source": f"{UPS}.4.1.0",            # 3 normal 4 bypass 5 bateria
    "load_pct": f"{UPS}.4.4.1.5.1",
    "alarms": f"{UPS}.6.1.0",
}
BATT = {1: "desconhecido", 2: "normal", 3: "baixa", 4: "esgotada"}
SRC = {1: "outro", 2: "nenhuma", 3: "rede elétrica", 4: "bypass", 5: "bateria", 6: "booster", 7: "redutor"}


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        m = re.search(r"-?\d+(?:\.\d+)?", str(v or ""))
        return float(m.group(0)) if m else None


def parse_ups(vals: Dict[str, object]) -> dict:
    g = {k: _num(vals.get(o)) for k, o in UPS_OIDS.items()}
    if all(v is None for v in g.values()):
        return {}
    bs = int(g["battery_status"]) if g["battery_status"] is not None else None
    src = int(g["output_source"]) if g["output_source"] is not None else None
    return {"battery": BATT.get(bs, "—") if bs else None, "on_battery": src == 5 or bool(g["on_battery_s"]),
            "on_battery_s": int(g["on_battery_s"] or 0), "minutes_left": g["minutes_left"], "charge_pct": g["charge_pct"],
            "battery_v": round(g["battery_v"] / 10, 1) if g["battery_v"] is not None else None, "battery_temp": g["battery_temp"],
            "input_v": g["input_v"], "source": SRC.get(src, "—") if src else None, "load_pct": g["load_pct"],
            "alarms": int(g["alarms"] or 0), "battery_bad": bs in (3, 4)}


def eval_sensor(s: dict, raw) -> dict:
    """Sensor genérico (retificador, temperatura, porta, gerador…): valor = raw × escala; alarme fora de mín/máx
    ou igual ao 'valor de alarme' (contato seco)."""
    v = _num(raw)
    if v is not None:
        v = round(v * float(s.get("scale") or 1), 2)
    st = "ok"
    if v is None:
        st = "sem leitura"
    elif s.get("alarm_value") not in (None, "") and v == float(s["alarm_value"]):
        st = "alarme"
    elif s.get("min") not in (None, "") and v < float(s["min"]):
        st = "baixo"
    elif s.get("max") not in (None, "") and v > float(s["max"]):
        st = "alto"
    return {"value": v, "state": st}


def ups_alerts(u: dict, min_minutes: float = 15) -> Dict[str, str]:
    a = {}
    if u.get("on_battery"):
        a["battery"] = f"nobreak na BATERIA há {u.get('on_battery_s', 0) // 60} min — autonomia ~{int(u['minutes_left']) if u.get('minutes_left') is not None else '?'} min"
    if u.get("battery_bad"):
        a["battery_bad"] = f"bateria {u.get('battery')}"
    if u.get("on_battery") and u.get("minutes_left") is not None and u["minutes_left"] <= min_minutes:
        a["autonomy"] = f"autonomia acabando: ~{int(u['minutes_left'])} min"
    return a


# ===================================================================== iperf3
IPERF_HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.\-:]{0,252}$")


def iperf_args(target: str, port: int = 5201, seconds: int = 10, reverse: bool = False, udp: bool = False,
               bandwidth_mbps: int = 0, streams: int = 1) -> List[str]:
    t = (target or "").strip().strip("[]")
    if not IPERF_HOST_RE.match(t) or t.startswith("-"):
        raise ValueError("destino inválido")
    a = ["iperf3", "-c", t, "-p", str(max(1, min(int(port or 5201), 65535))), "-t", str(max(1, min(int(seconds or 10), 120))), "-J",
         "-P", str(max(1, min(int(streams or 1), 16)))]
    if reverse:
        a.append("-R")
    if udp:
        a += ["-u", "-b", f"{max(1, int(bandwidth_mbps or 100))}M"]
    elif bandwidth_mbps:
        a += ["-b", f"{int(bandwidth_mbps)}M"]
    return a


def parse_iperf(text: str) -> dict:
    i = (text or "").find("{")
    try:
        j = json.loads(text[i:]) if i >= 0 else {}
    except ValueError:
        j = {}
    if j.get("error"):
        return {"error": str(j["error"])[:300]}
    end = j.get("end") or {}
    if not end:
        return {"error": (text or "").strip()[-300:] or "o iperf3 não devolveu resultado"}
    if "sum" in end and "jitter_ms" in (end.get("sum") or {}):         # UDP
        s = end["sum"]
        return {"mbps": round(s.get("bits_per_second", 0) / 1e6, 1), "jitter_ms": round(s.get("jitter_ms", 0), 2),
                "loss_pct": round(s.get("lost_percent", 0), 2), "udp": True}
    snt, rcv = end.get("sum_sent") or {}, end.get("sum_received") or {}
    return {"mbps": round((rcv.get("bits_per_second") or snt.get("bits_per_second") or 0) / 1e6, 1),
            "sent_mbps": round((snt.get("bits_per_second") or 0) / 1e6, 1), "retrans": snt.get("retransmits"),
            "rtt_ms": round(((end.get("streams") or [{}])[0].get("sender") or {}).get("mean_rtt", 0) / 1000, 2) if end.get("streams") else None,
            "udp": False}


# ===================================================================== rastreio de MAC / IP
FDB_Q = "1.3.6.1.2.1.17.7.1.2.2.1.2"     # dot1qTpFdbPort: .<vlan>.<6 bytes do MAC> = bridge port
FDB_D = "1.3.6.1.2.1.17.4.3.1.2"         # dot1dTpFdbPort: .<6 bytes do MAC> = bridge port
BASEPORT = "1.3.6.1.2.1.17.1.4.1.2"      # dot1dBasePortIfIndex: bridge port -> ifIndex
ARP = "1.3.6.1.2.1.4.22.1.2"             # ipNetToMediaPhysAddress: .<ifIndex>.<IP> = MAC
IFNAME = "1.3.6.1.2.1.31.1.1.1.1"


def mac_s(b) -> str:
    if isinstance(b, (bytes, bytearray)):
        h = bytes(b).hex()
    else:
        s = str(b or "").strip()
        if s.startswith("0x"):
            h = s[2:]
        else:
            h = re.sub(r"[^0-9a-fA-F]", "", s) if re.fullmatch(r"([0-9A-Fa-f]{1,2}[:\- ]){5}[0-9A-Fa-f]{1,2}", s) else s.encode("latin-1", "replace").hex()
    h = h.lower()[-12:].rjust(12, "0")
    return ":".join(h[i:i + 2] for i in range(0, 12, 2))


def norm_mac(q: str) -> Optional[str]:
    h = re.sub(r"[^0-9a-fA-F]", "", q or "")
    return ":".join(h[i:i + 2] for i in range(0, 12, 2)).lower() if len(h) == 12 else None


def _tail(oid: str, base: str) -> List[int]:
    return [int(x) for x in oid[len(base) + 1:].split(".") if x.isdigit()]


def parse_fdb(fdb_q: Dict[str, object], fdb_d: Dict[str, object], baseport: Dict[str, object], ifname: Dict[str, object]) -> List[dict]:
    bp = {_tail(k, BASEPORT)[0]: int(_num(v) or 0) for k, v in baseport.items() if _tail(k, BASEPORT)}
    names = {_tail(k, IFNAME)[0]: str(v) for k, v in ifname.items() if _tail(k, IFNAME)}
    out = []
    for base, data, has_vlan in ((FDB_Q, fdb_q, True), (FDB_D, fdb_d, False)):
        for k, v in data.items():
            t = _tail(k, base)
            if len(t) < (7 if has_vlan else 6):
                continue
            vlan = t[0] if has_vlan else None
            mac = ":".join(f"{x:02x}" for x in t[-6:])
            port = int(_num(v) or 0)
            ifi = bp.get(port, port)
            out.append({"mac": mac, "vlan": vlan, "if_index": ifi, "if_name": names.get(ifi, f"porta {port}")})
        if out and has_vlan:
            break                     # com Q-BRIDGE não precisa da tabela antiga
    return out


def parse_arp(arp: Dict[str, object], ifname: Dict[str, object]) -> List[dict]:
    names = {_tail(k, IFNAME)[0]: str(v) for k, v in ifname.items() if _tail(k, IFNAME)}
    out = []
    for k, v in arp.items():
        t = _tail(k, ARP)
        if len(t) != 5:
            continue
        ip = ".".join(str(x) for x in t[1:])
        mac = mac_s(v)
        if mac == "00:00:00:00:00:00":
            continue
        out.append({"ip": ip, "mac": mac, "if_index": t[0], "if_name": names.get(t[0], "")})
    return out


def access_port(sightings: List[dict]) -> Optional[dict]:
    """Onde o MAC "mora": a porta com menos MACs aprendidos (porta de acesso), não o uplink cheio de MACs."""
    if not sightings:
        return None
    return min(sightings, key=lambda s: (s.get("port_macs") or 10 ** 6, -(_ts(s.get("last")))))


def _ts(iso) -> float:
    try:
        return datetime.fromisoformat(str(iso)).timestamp()
    except (TypeError, ValueError):
        return 0.0


def duplicates(arp_rows: List[dict]) -> Dict[str, List[str]]:
    by_ip = defaultdict(set)
    for r in arp_rows:
        by_ip[r["ip"]].add(r["mac"])
    return {ip: sorted(m) for ip, m in by_ip.items() if len(m) > 1}


# ===================================================================== fibra: ponto na rota pela distância do OTDR
R_EARTH = 6371008.8


def hav_m(a, b) -> float:
    (lon1, lat1), (lon2, lat2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R_EARTH * math.asin(min(1, math.sqrt(h)))


def point_at(pts: List[List[float]], dist_m: float) -> dict:
    """pts: [[lon, lat], ...] (formato do KMZ). Anda dist_m pela rota a partir do primeiro ponto."""
    if len(pts) < 2:
        raise ValueError("rota sem traçado")
    total = sum(hav_m(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
    d = max(0.0, min(dist_m, total))
    acc = 0.0
    for i in range(len(pts) - 1):
        seg = hav_m(pts[i], pts[i + 1])
        if acc + seg >= d and seg > 0:
            f = (d - acc) / seg
            lon = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f
            lat = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f
            return {"lat": round(lat, 6), "lon": round(lon, 6), "route_m": round(total), "at_m": round(d), "beyond": dist_m > total}
        acc += seg
    return {"lat": pts[-1][1], "lon": pts[-1][0], "route_m": round(total), "at_m": round(total), "beyond": dist_m > total}


def otdr_to_route(otdr_m: float, slack_pct: float = 0, reserves_m: float = 0) -> float:
    """Fibra medida pelo OTDR -> distância no chão: tira as reservas técnicas (sobras enroladas nas caixas/postes)
    e a folga do cabo (o cabo é mais comprido que o traçado: catenária, subidas, ~2 a 5%)."""
    return max(0.0, (float(otdr_m) - float(reserves_m or 0)) / (1 + float(slack_pct or 0) / 100.0))


# ===================================================================== provisionamento L2/L3 por modelo
VAR_RE = re.compile(r"\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}")
TEMPLATES = {   # modelos padrão (editáveis na tela). {{variavel}}; linhas vazias são ignoradas
    "huawei": {
        "vpws": {"apply": "interface {{iface}}.{{vlan}}\n description {{desc}}\n vlan-type dot1q {{vlan}}\n mpls l2vc {{peer_ip}} {{vc_id}}\n undo shutdown\nquit",
                 "rollback": "undo interface {{iface}}.{{vlan}}"},
        "vpls": {"apply": "vsi {{vsi}} static\n description {{desc}}\n pwsignal ldp\n  vsi-id {{vc_id}}\n{{peers_huawei}}\nquit\ninterface {{iface}}.{{vlan}}\n description {{desc}}\n vlan-type dot1q {{vlan}}\n l2 binding vsi {{vsi}}\n undo shutdown\nquit",
                 "rollback": "undo interface {{iface}}.{{vlan}}\nundo vsi {{vsi}}"},
        "l3vpn": {"apply": "interface {{iface}}.{{vlan}}\n description {{desc}}\n vlan-type dot1q {{vlan}}\n ip binding vpn-instance {{vrf}}\n ip address {{ip_mask}}\n undo shutdown\nquit",
                  "rollback": "undo interface {{iface}}.{{vlan}}"},
        "commit": "", "pre": "display current-configuration interface {{iface}}.{{vlan}}", "mode": "system-view", "save": "save\ny",
    },
    "datacom": {
        "vpws": {"apply": "dot1q\n vlan {{vlan}}\n  name {{desc}}\n  interface {{iface}}\n  !\n !\n!\nmpls l2vpn vpws-group {{vsi}}\n vpn {{vsi}}\n  neighbor {{peer_ip}}\n   pw-type vlan {{vlan}}\n   pw-id {{vc_id}}\n  !\n  access-interface {{iface}}\n   dot1q {{vlan}}\n  !\n !\n!",
                 "rollback": "no mpls l2vpn vpws-group {{vsi}}\nno dot1q vlan {{vlan}}"},
        "vpls": {"apply": "mpls l2vpn vpls-group {{vsi}}\n vpn {{vsi}}\n  vfi\n   pw-type vlan {{vlan}}\n{{peers_datacom}}\n  !\n  bridge-domain\n   dot1q {{vlan}}\n   access-interface {{iface}}\n    dot1q {{vlan}}\n   !\n  !\n !\n!",
                 "rollback": "no mpls l2vpn vpls-group {{vsi}}"},
        "l3vpn": {"apply": "interface l3 {{desc}}\n vlan-interface {{vlan}}\n vrf {{vrf}}\n ipv4 address {{ip_mask_cidr}}\n!",
                  "rollback": "no interface l3 {{desc}}"},
        "commit": "commit", "pre": "show running-config interface {{iface}}", "mode": "config",
    },
    "juniper": {
        "vpws": {"apply": "set interfaces {{iface}} unit {{vlan}} description \"{{desc}}\" encapsulation vlan-ccc vlan-id {{vlan}}\nset protocols l2circuit neighbor {{peer_ip}} interface {{iface}}.{{vlan}} virtual-circuit-id {{vc_id}}",
                 "rollback": "delete protocols l2circuit neighbor {{peer_ip}} interface {{iface}}.{{vlan}}\ndelete interfaces {{iface}} unit {{vlan}}"},
        "vpls": {"apply": "set interfaces {{iface}} unit {{vlan}} encapsulation vlan-vpls vlan-id {{vlan}}\nset routing-instances {{vsi}} instance-type vpls\nset routing-instances {{vsi}} interface {{iface}}.{{vlan}}\nset routing-instances {{vsi}} protocols vpls vpls-id {{vc_id}}\n{{peers_juniper}}",
                 "rollback": "delete routing-instances {{vsi}}\ndelete interfaces {{iface}} unit {{vlan}}"},
        "l3vpn": {"apply": "set interfaces {{iface}} unit {{vlan}} vlan-id {{vlan}} family inet address {{ip_mask_cidr}}\nset routing-instances {{vrf}} interface {{iface}}.{{vlan}}",
                  "rollback": "delete routing-instances {{vrf}} interface {{iface}}.{{vlan}}\ndelete interfaces {{iface}} unit {{vlan}}"},
        "commit": "commit and-quit", "pre": "show configuration interfaces {{iface}} unit {{vlan}}", "mode": "configure",
    },
    "cisco": {
        "vpws": {"apply": "interface {{iface}}.{{vlan}}\n description {{desc}}\n encapsulation dot1Q {{vlan}}\n xconnect {{peer_ip}} {{vc_id}} encapsulation mpls\n no shutdown\nexit",
                 "rollback": "no interface {{iface}}.{{vlan}}"},
        "vpls": {"apply": "l2 vfi {{vsi}} manual\n vpn id {{vc_id}}\n{{peers_cisco}}\nexit\ninterface {{iface}}.{{vlan}}\n description {{desc}}\n encapsulation dot1Q {{vlan}}\n xconnect vfi {{vsi}}\n no shutdown\nexit",
                 "rollback": "no interface {{iface}}.{{vlan}}\nno l2 vfi {{vsi}} manual"},
        "l3vpn": {"apply": "interface {{iface}}.{{vlan}}\n description {{desc}}\n encapsulation dot1Q {{vlan}}\n vrf forwarding {{vrf}}\n ip address {{ip_mask}}\n no shutdown\nexit",
                  "rollback": "no interface {{iface}}.{{vlan}}"},
        "commit": "", "pre": "show running-config interface {{iface}}.{{vlan}}", "mode": "configure terminal", "save": "write memory",
    },
}
VENDOR_OF = {"huawei": "huawei", "datacom": "datacom", "juniper": "juniper", "cisco": "cisco"}
SAFE_VAL = re.compile(r"^[A-Za-z0-9_./:\- ]{0,80}$")


def render(tpl: str, vars_: Dict[str, str]) -> str:
    missing = sorted({m for m in VAR_RE.findall(tpl) if vars_.get(m) in (None, "")})
    if missing:
        raise ValueError("faltam: " + ", ".join(missing))
    out = VAR_RE.sub(lambda m: str(vars_[m.group(1)]), tpl)
    return "\n".join(l for l in out.splitlines() if l.strip())


def service_vars(kind: str, ep: dict, svc: dict, peers: List[str]) -> Dict[str, str]:
    for k in ("iface", "desc"):
        if not SAFE_VAL.match(str(ep.get(k) or svc.get(k) or "")):
            raise ValueError(f"valor inválido em {k}")
    vlan = int(ep.get("vlan") or svc.get("vlan") or 0)
    if not 1 <= vlan <= 4094:
        raise ValueError("VLAN de 1 a 4094")
    desc = re.sub(r"[^A-Za-z0-9_.\-]", "_", (svc.get("desc") or "CLIENTE"))[:60]
    v = {"iface": ep["iface"], "vlan": str(vlan), "desc": desc, "vc_id": str(svc.get("vc_id") or ""), "vsi": svc.get("vsi") or f"VSI-{svc.get('vc_id')}",
         "vrf": svc.get("vrf") or "", "peer_ip": ep.get("peer_ip") or (peers[0] if peers else ""),
         "peers_huawei": "\n".join(f"  peer {p}" for p in peers), "peers_datacom": "\n".join(f"   neighbor {p}\n    pw-id {svc.get('vc_id')}\n   !" for p in peers),
         "peers_juniper": "\n".join(f"set routing-instances {svc.get('vsi') or 'VSI-' + str(svc.get('vc_id'))} protocols vpls neighbor {p}" for p in peers),
         "peers_cisco": "\n".join(f" neighbor {p} encapsulation mpls" for p in peers)}
    if ep.get("ip"):
        net = ipaddress.ip_interface(ep["ip"])
        v["ip_mask"] = f"{net.ip} {net.netmask}"
        v["ip_mask_cidr"] = str(net)
    return v


def next_free(used: Iterable[int], start: int, end: int) -> Optional[int]:
    u = set(int(x) for x in used)
    return next((i for i in range(int(start), int(end) + 1) if i not in u), None)


def vlan_in_config(cfg_text: str, iface: str, vlan: int) -> bool:
    """A VLAN já aparece na configuração (sub-interface ou dot1q) daquela porta?"""
    s = cfg_text or ""
    sub = re.escape(f"{iface}.{vlan}")
    if re.search(rf"(?im)^\s*interface\s+{sub}\b", s):
        return True
    if re.search(rf"(?im)^\s*(?:set\s+interfaces\s+{re.escape(iface)}\s+unit\s+{vlan}\b)", s):
        return True
    return bool(re.search(rf"(?im)^\s*vlan\s+{vlan}\s*$", s)) and iface in s
