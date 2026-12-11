"""Backbone geográfico: topologia (enlaces L3 por sub-rede ponto a ponto + LLDP), membros de LAG, bordas eBGP,
carga medida continuamente e agregação por cidade/região com os alarmes (tráfego, trunk, flaps, bordas).

Dois ciclos (no server):
  - topologia (lento, ~1 h): SNMP completo de cada equipamento → build_topology()
  - carga (rápido, ~5 min): só os contadores das interfaces que importam (poll_targets) → rate() → apply_load()
Funções puras daqui são testáveis sem rede.
"""
import ipaddress
import re
from collections import defaultdict
from typing import Dict, Iterable, List, Optional, Tuple

import geoloc
import teopt
import topodisc

IF_STACK_STATUS = "1.3.6.1.2.1.31.1.2.1.3"
IF_LAST_CHANGE = "1.3.6.1.2.1.2.2.1.9"
WRAP64 = 2 ** 64


def parse_stack(walk: Dict[str, object]) -> Dict[int, List[int]]:
    """ifStackTable (higher.lower) → {higher: [lower,...]} sem as linhas com 0."""
    out: Dict[int, List[int]] = defaultdict(list)
    for oid, v in walk.items():
        parts = oid.strip(".").split(".")
        if len(parts) < 2:
            continue
        try:
            hi, lo = int(parts[-2]), int(parts[-1])
        except ValueError:
            continue
        if hi and lo and hi != lo and v in (1, None):
            out[hi].append(lo)
    return dict(out)


def stack_leaves(stack: Dict[int, List[int]], idx: int, depth: int = 0) -> List[int]:
    """Interfaces físicas debaixo de idx (ae1.0 → ae1 → et-0/0/0, et-0/0/1)."""
    if depth > 4 or idx not in stack:
        return [idx] if depth else []
    out = []
    for lo in stack[idx]:
        out += stack_leaves(stack, lo, depth + 1)
    return sorted(set(out))


def _members(data: dict, stacks: dict, did: str, idx: Optional[int]) -> List[dict]:
    if idx is None:
        return []
    leaves = stack_leaves(stacks.get(did) or {}, idx)
    if len(leaves) < 2:
        return []
    ifs = (data.get(did) or {}).get("ifaces") or {}
    return [{"idx": i, "name": (ifs.get(i) or {}).get("name") or f"ifIndex {i}", "speed": (ifs.get(i) or {}).get("speed_mbps") or 0}
            for i in leaves]


def _cost(data: dict, did: str, idx: Optional[int]) -> Optional[int]:
    o = (((data.get(did) or {}).get("ospf") or {}).get("ifaces") or {}).get(idx) or {}
    return o.get("cost")


_LOGICAL = re.compile(r"^(vlanif|vlan|irb|bdif|bvi|ve|svi|interface-vlan|vbdif)", re.I)


def is_logical(name: str) -> bool:
    """Interface sem velocidade própria confiável: Vlanif/irb… e subinterfaces (Eth-Trunk0.2117, ge-0/0/1.100)."""
    n = (name or "").strip()
    return bool(_LOGICAL.match(n) or re.search(r"[.:]\d+$", n) and not re.search(r"\d+/\d+:\d+$", n))


def link_capacity(a_if: str, a_speed, b_if: str, b_speed) -> Optional[float]:
    """Menor velocidade das duas pontas — mas interface lógica (Vlanif, irb…) reporta 1G/100M sem relação com a
    porta física: aí vale a do outro lado; se as duas forem lógicas, capacidade desconhecida."""
    la, lb = is_logical(a_if), is_logical(b_if)
    sp = [x for x, lg in ((a_speed, la), (b_speed, lb)) if x and not lg]
    return min(sp) if sp else None


# ---- Vlanif/irb → porta física: IP do vizinho (/30–/31) → ARP (MAC) → tabela MAC da VLAN (bridge port) → ifIndex
ARP_PHYS = "1.3.6.1.2.1.4.22.1.2"            # ipNetToMediaPhysAddress.ifIndex.ip
ARP_PHYS2 = "1.3.6.1.2.1.4.35.1.4"           # ipNetToPhysicalPhysAddress.ifIndex.1.4.ip
QFDB_PORT = "1.3.6.1.2.1.17.7.1.2.2.1.2"     # dot1qTpFdbPort.fdbId(vlan).mac
FDB_PORT = "1.3.6.1.2.1.17.4.3.1.2"          # dot1dTpFdbPort.mac (sem VLAN)
BASE_PORT_IF = "1.3.6.1.2.1.17.1.4.1.2"      # dot1dBasePortIfIndex.port


def vlan_id(name: str) -> Optional[int]:
    m = re.match(r"^(?:vlanif|vlan-?interface|vlan|irb\.|bvi|ve|svi)\s*(\d{1,4})$", (name or "").strip(), re.I)
    return int(m.group(1)) if m and 1 <= int(m.group(1)) <= 4094 else None


def vlan_peer_targets(ifaces: Dict[int, dict]) -> List[Tuple[int, int, str]]:
    """(ifIndex, vlan, IP do vizinho) das interfaces de VLAN com IP ponto a ponto."""
    out = []
    for idx, f in ifaces.items():
        v = vlan_id(f.get("name") or "")
        if not v:
            continue
        for cidr in f.get("ips") or []:
            try:
                ipi = ipaddress.IPv4Interface(cidr)
            except ValueError:
                continue
            if ipi.network.prefixlen not in (30, 31):
                continue
            hosts = [h for h in (ipi.network.hosts() if ipi.network.prefixlen == 30 else ipi.network) if h != ipi.ip]
            if len(hosts) == 1:
                out.append((idx, v, str(hosts[0])))
    return out


def mac_bytes(v) -> Optional[bytes]:
    if isinstance(v, bytes):
        b = v
    elif isinstance(v, str):
        b = None
        for enc in ("latin-1", "utf-8"):
            try:
                x = v.encode(enc)
            except UnicodeEncodeError:
                continue
            if len(x) == 6:
                b = x
                break
        if b is None:
            hx = re.sub(r"[^0-9a-fA-F]", "", v)
            b = bytes.fromhex(hx) if len(hx) == 12 else None
    else:
        return None
    return b if b and len(b) == 6 and any(b) else None


async def resolve_vlan_ports(client, ifaces: Dict[int, dict]) -> Dict[int, int]:
    """{ifIndex da Vlanif: ifIndex da porta (física ou Eth-Trunk) por onde o vizinho é aprendido}."""
    out: Dict[int, int] = {}
    for idx, vlan, peer in vlan_peer_targets(ifaces)[:200]:
        try:
            r = await client.get([f"{ARP_PHYS}.{idx}.{peer}", f"{ARP_PHYS2}.{idx}.1.4.{peer}"])
            mac = mac_bytes(r.get(f"{ARP_PHYS}.{idx}.{peer}")) or mac_bytes(r.get(f"{ARP_PHYS2}.{idx}.1.4.{peer}"))
            if not mac:
                continue
            md = ".".join(str(x) for x in mac)
            r = await client.get([f"{QFDB_PORT}.{vlan}.{md}", f"{FDB_PORT}.{md}"])
            bport = next((x for x in (r.get(f"{QFDB_PORT}.{vlan}.{md}"), r.get(f"{FDB_PORT}.{md}")) if isinstance(x, int) and x > 0), None)
            if not bport:
                continue
            r = await client.get([f"{BASE_PORT_IF}.{bport}"])
            ifx = r.get(f"{BASE_PORT_IF}.{bport}")
            ifx = ifx if isinstance(ifx, int) and ifx > 0 else (bport if bport in ifaces else None)
            if ifx and ifx != idx:
                out[idx] = ifx
        except Exception:
            continue
    return out


def link_id(a: str, ai, b: str, bi) -> str:
    return f"{a[:8]}_{ai}-{b[:8]}_{bi}"


BORDER_KINDS = ["TRANSITO", "IX", "PNI", "CDN", "ACESSO", "CLIENTE"]
BORDER_LABEL = {"TRANSITO": "Trânsito", "IX": "IX", "PNI": "PNI", "CDN": "CDN", "ACESSO": "Acesso", "CLIENTE": "Cliente/oper"}
_KW = [("CDN", re.compile(r"CDN|GGC|GOOGLE|NETFLIX|\bOCA\b|\bFNA\b|FACEBOOK|\bMETA\b|AKAMAI|CLOUDFLARE|AMAZON|\bAWS\b|MICROSOFT|CACHE")),
       ("PNI", re.compile(r"\bPNI\b")),
       ("IX", re.compile(r"\bIX\b|\bIXP?\b|IX[-_.]?BR|\bPTT\b|\bIX[-_.]")),
       ("TRANSITO", re.compile(r"TRANSI|UPSTREAM|\bUPS\b|\bUPS[-_]|IP[-_ ]?T\b")),
       ("ACESSO", re.compile(r"ACESSO|ACCESS|\bOLT|\bBNG")),
       ("CLIENTE", re.compile(r"CLIENTE|\bCLI[-_ ]|OPERADORA|\bOPER\b|DEDICADO|\bB2B\b"))]
CDN_AS = {15169, 36040, 2906, 40027, 32934, 20940, 16625, 16509, 14618, 13335, 8075, 8068, 54113, 46489}
IX_AS = {26162}


def border_kind(alias: str, ases: Iterable[int] = ()) -> Optional[str]:
    """Categoria pela descrição da interface; sem palavra conhecida, pelo AS do vizinho (CDN/IX.br); eBGP sem pista = cliente/oper."""
    a = " " + re.sub(r"[^A-Z0-9.]+", " ", geoloc.norm_text(alias)) + " "
    for k, rx in _KW:
        if rx.search(a):
            return k
    ases = set(ases or [])
    if ases & CDN_AS:
        return "CDN"
    if ases & IX_AS:
        return "IX"
    return "CLIENTE" if ases else None


def borders(devs: Dict[str, dict], data: Dict[str, dict], own: Iterable[str] = ()) -> List[dict]:
    """Interfaces com sessão eBGP: a sub-rede da interface contém o IP do vizinho e o AS remoto não é o nosso."""
    own_ips = set(own)
    out: Dict[Tuple[str, int], dict] = {}
    for did, d in data.items():
        bgp = d.get("bgp") or {}
        las = bgp.get("local_as")
        nets = []
        for idx, f in (d.get("ifaces") or {}).items():
            for cidr in f.get("ips") or []:
                try:
                    nets.append((ipaddress.IPv4Interface(cidr).network, idx))
                except ValueError:
                    pass
        for p in bgp.get("peers") or []:
            ras = p.get("remote_as")
            if not ras or ras == las or p.get("ip") in own_ips:
                continue
            try:
                ip = ipaddress.IPv4Address(p["ip"])
            except (ValueError, KeyError):
                continue
            idx = next((i for n, i in sorted(nets, key=lambda x: -x[0].prefixlen) if n.prefixlen < 32 and ip in n), None)
            if idx is None:
                continue
            f = d["ifaces"][idx]
            b = out.setdefault((did, idx), {"id": f"{did[:8]}_{idx}", "dev": did, "dev_name": (devs.get(did) or {}).get("name", "?"),
                                            "idx": idx, "if": f.get("name"), "alias": f.get("alias") or "",
                                            "capacity_mbps": f.get("speed_mbps") or None, "peers": []})
            b["peers"].append({"ip": p["ip"], "as": ras, "state": p.get("state")})
    # sem BGP4-MIB (VRF/instância que a MIB não mostra): pela descrição da interface (TRANSITO/IX/PNI/CDN)
    for did, d in data.items():
        for idx, f in (d.get("ifaces") or {}).items():
            if (did, idx) in out or not f.get("speed_mbps") or f.get("admin") == "down":
                continue
            k = border_kind(f.get("alias") or "")
            if k in ("TRANSITO", "IX", "PNI", "CDN") and not re.search(r"\.\d+$", f.get("name") or ""):
                out[(did, idx)] = {"id": f"{did[:8]}_{idx}", "dev": did, "dev_name": (devs.get(did) or {}).get("name", "?"), "idx": idx,
                                   "if": f.get("name"), "alias": f.get("alias") or "", "capacity_mbps": f.get("speed_mbps") or None, "peers": []}
    for b in out.values():
        b["kind"] = border_kind(b["alias"], [p["as"] for p in b["peers"]]) or "CLIENTE"
    return sorted(out.values(), key=lambda b: (b["dev_name"], b["if"] or ""))


def build_topology(devs: Dict[str, dict], data: Dict[str, dict], lldp: Dict[str, list], stacks: Dict[str, dict]) -> dict:
    ok = {d: v for d, v in data.items() if v.get("ok")}
    ip_links, _ = teopt.discover_links(devs, ok)
    ll_links, _ = topodisc.lldp_links(devs, ok, lldp)
    rows = topodisc.merge(devs, ok, ip_links, ll_links, physical=False)
    own_ips = {ip.split("/")[0] for v in ok.values() for f in (v.get("ifaces") or {}).values() for ip in f.get("ips") or []}
    def phys_ports(r):
        """Enlace L3 numa interface lógica (Vlanif/irb): as portas físicas do mesmo par vistas pelo LLDP, do lado A."""
        out = []
        for ll in ll_links:
            if {ll["a"], ll["b"]} != {r["a"], r["b"]}:
                continue
            idx = ll["a_idx"] if ll["a"] == r["a"] else ll["b_idx"]
            if idx is None:
                continue
            f = ((ok.get(r["a"]) or {}).get("ifaces") or {}).get(idx) or {}
            if not is_logical(f.get("name") or ""):
                out.append({"idx": idx, "name": f.get("name") or f"ifIndex {idx}", "speed": f.get("speed_mbps") or 0})
        return sorted({m["idx"]: m for m in out}.values(), key=lambda m: m["name"])

    def side_cap(did, idx, name, speed):
        """Velocidade confiável de um lado: soma das portas físicas debaixo dela (LAG/subinterface) ou a própria."""
        leaves = stack_leaves(stacks.get(did) or {}, idx) if idx is not None else []
        ifs = (ok.get(did) or {}).get("ifaces") or {}
        sp = sum((ifs.get(i) or {}).get("speed_mbps") or 0 for i in leaves)
        if sp:
            return sp
        return None if is_logical(name) else (speed or None)

    def side_cap_link(r):
        c = [x for x in (side_cap(r["a"], r["a_idx"], r["a_if"], r.get("a_speed")), side_cap(r["b"], r["b_idx"], r["b_if"], r.get("b_speed"))) if x]
        return min(c) if c else (None if is_logical(r["a_if"]) and is_logical(r["b_if"]) else r["capacity_mbps"])

    links = []
    for r in rows:
        if r["a_idx"] is None:
            continue
        phys, pside, via = [], "a", ""
        for sd in ("a", "b"):
            if not vlan_id(r[f"{sd}_if"]):
                continue
            port = ((ok.get(r[sd]) or {}).get("vlan_ports") or {}).get(r[f"{sd}_idx"])
            if port is None:
                port = ((ok.get(r[sd]) or {}).get("vlan_ports") or {}).get(str(r[f"{sd}_idx"]))
            if port:
                ifs = (ok.get(r[sd]) or {}).get("ifaces") or {}
                leaves = stack_leaves(stacks.get(r[sd]) or {}, port) or [port]
                phys = [{"idx": i, "name": (ifs.get(i) or {}).get("name") or f"ifIndex {i}", "speed": (ifs.get(i) or {}).get("speed_mbps") or 0,
                         "port": (ifs.get(port) or {}).get("name")} for i in leaves]
                pside, via = sd, "ARP/MAC"
                break
        if not phys and (is_logical(r["a_if"]) or is_logical(r["b_if"])):
            phys = phys_ports(r)
            via = "LLDP" if phys else ""
        links.append({"id": link_id(r["a"], r["a_idx"], r["b"], r["b_idx"]), "a": r["a"], "b": r["b"],
                      "a_idx": r["a_idx"], "b_idx": r["b_idx"], "a_if": r["a_if"], "b_if": r["b_if"], "alias": r.get("a_alias") or "",
                      "capacity_mbps": side_cap_link(r),
                      "method": r["method"], "net": r.get("net"),
                      "cost_a": _cost(ok, r["a"], r["a_idx"]), "cost_b": _cost(ok, r["b"], r["b_idx"]),
                      "members_a": (phys if pside == "a" else []) if phys else _members(ok, stacks, r["a"], r["a_idx"]),
                      "members_b": (phys if pside == "b" else []) if phys else _members(ok, stacks, r["b"], r["b_idx"]),
                      "phys": bool(phys), "phys_via": via, "phys_port": (phys[0].get("port") if phys else None)})
        if phys and sum(m["speed"] for m in phys):
            links[-1]["capacity_mbps"] = sum(m["speed"] for m in phys)
    return {"links": links, "borders": borders(devs, ok, own_ips),
            "errors": {d: v.get("error") for d, v in data.items() if not v.get("ok")}}


def apply_overrides(topo: dict, overrides: Dict[str, dict], dev_ifaces: Dict[str, dict]) -> dict:
    """Porta física escolhida à mão para um enlace (quando ARP/MAC e LLDP não acham): {link_id: {side, idx}}.
    dev_ifaces: {dev: {"ifaces": {idx: [nome, velocidade]}, "stack": {idx: [lower]}}}."""
    if not overrides:
        return topo
    links = []
    for L in topo.get("links") or []:
        o = overrides.get(L["id"])
        if o and o.get("side") in ("a", "b") and o.get("idx"):
            di = dev_ifaces.get(L[o["side"]]) or {}
            ifs = {int(k): v for k, v in (di.get("ifaces") or {}).items()}
            stack = {int(k): v for k, v in (di.get("stack") or {}).items()}
            port = int(o["idx"])
            leaves = stack_leaves(stack, port) or [port]
            mem = [{"idx": i, "name": (ifs.get(i) or [f"ifIndex {i}"])[0], "speed": (ifs.get(i) or [None, 0])[1] or 0,
                    "port": (ifs.get(port) or [f"ifIndex {port}"])[0]} for i in leaves]
            L = {**L, "members_a": mem if o["side"] == "a" else [], "members_b": mem if o["side"] == "b" else [],
                 "phys": True, "phys_via": "manual", "phys_port": mem[0]["port"]}
        links.append(L)
    return {**topo, "links": links}


def manual_link(m: dict, dev_ifaces: Dict[str, dict]) -> Optional[dict]:
    """Enlace criado à mão: {id, a, a_idx, b, b_idx?, name}. Porta LAG vira membros; capacidade = soma das físicas."""
    def side(did, idx):
        di = dev_ifaces.get(did) or {}
        ifs = {int(k): v for k, v in (di.get("ifaces") or {}).items()}
        stack = {int(k): v for k, v in (di.get("stack") or {}).items()}
        if idx is None:
            return None, [], None
        leaves = stack_leaves(stack, int(idx))
        mem = [{"idx": i, "name": (ifs.get(i) or [f"ifIndex {i}"])[0], "speed": (ifs.get(i) or [None, 0])[1] or 0} for i in leaves]
        speed = sum(x["speed"] for x in mem) or (ifs.get(int(idx)) or [None, 0])[1] or None
        return (ifs.get(int(idx)) or [f"ifIndex {idx}"])[0], (mem if len(mem) > 1 else []), speed
    if not m.get("a") or m.get("a_idx") is None or not m.get("b"):
        return None
    an, am, asp = side(m["a"], m["a_idx"])
    bn, bm, bsp = side(m["b"], m.get("b_idx"))
    caps = [c for c in (asp, bsp) if c]
    return {"id": m["id"], "a": m["a"], "b": m["b"], "a_idx": int(m["a_idx"]), "b_idx": int(m["b_idx"]) if m.get("b_idx") is not None else None,
            "a_if": an, "b_if": bn or "—", "alias": m.get("name") or "", "capacity_mbps": float(m["capacity_mbps"]) if m.get("capacity_mbps") else (min(caps) if caps else None),
            "method": "manual", "net": None, "cost_a": None, "cost_b": None,
            "members_a": am, "members_b": [] if am else bm, "phys": False, "manual": True, "cap_fixed": bool(m.get("capacity_mbps"))}


def compact_ifaces(data: dict, stack: dict) -> dict:
    """Lista de interfaces de um equipamento para a escolha manual (só físicas/LAG com velocidade)."""
    ifs = {str(i): [f.get("name"), f.get("speed_mbps") or 0, (f.get("alias") or f.get("descr") or "")[:120] if (f.get("alias") or "") != f.get("name") else ""]
           for i, f in (data.get("ifaces") or {}).items()
           if f.get("name") and not is_logical(f.get("name")) and (f.get("speed_mbps") or i in stack)}
    return {"ifaces": ifs, "stack": {str(k): v for k, v in (stack or {}).items()}, "ver": 2}


def poll_targets(topo: dict) -> Dict[str, List[int]]:
    t: Dict[str, set] = defaultdict(set)
    for L in topo.get("links") or []:
        t[L["a"]].add(L["a_idx"])
        if L["b_idx"] is not None:
            t[L["b"]].add(L["b_idx"])
        for m in L.get("members_a") or []:
            t[L["a"]].add(m["idx"])
        for m in L.get("members_b") or []:
            t[L["b"]].add(m["idx"])
    for b in topo.get("borders") or []:
        t[b["dev"]].add(b["idx"])
    return {d: sorted(v) for d, v in t.items()}


def rate(prev: Optional[dict], cur: dict) -> dict:
    """Duas leituras {t, in, out, oper, lc} → {in_bps, out_bps, oper}; contador que voltou = reinício (sem taxa)."""
    out = {"oper": cur.get("oper"), "in_bps": None, "out_bps": None}
    if not prev or cur["t"] - prev["t"] < 1:
        return out
    dt = cur["t"] - prev["t"]
    for k in ("in", "out"):
        a, b = prev.get(k), cur.get(k)
        if isinstance(a, int) and isinstance(b, int):
            d = b - a
            if d < 0:
                d = d + WRAP64 if a > WRAP64 * 0.9 else None
            out[f"{k}_bps"] = round(d * 8 / dt) if d is not None else None
    return out


def _pct(bps, mbps):
    return round(bps / (mbps * 1e6) * 100, 1) if bps is not None and mbps else None


def apply_load(topo: dict, load: Dict[str, dict]) -> List[dict]:
    """load: {"dev:idx": {in_bps, out_bps, oper}} → enlaces com tráfego em cada sentido e o % de cada membro."""
    def g(d, i):
        return load.get(f"{d}:{i}") or {}

    out = []
    for L in topo.get("links") or []:
        A, B = g(L["a"], L["a_idx"]), g(L["b"], L["b_idx"])
        ab = A.get("out_bps") if A.get("out_bps") is not None else B.get("in_bps")
        ba = B.get("out_bps") if B.get("out_bps") is not None else A.get("in_bps")
        cap = L.get("capacity_mbps")
        side = "a" if L.get("members_a") else ("b" if L.get("members_b") else None)
        mem = []
        for m in (L.get(f"members_{side}") or []) if side else []:
            M = g(L[side], m["idx"])
            mx = max([v for v in (M.get("in_bps"), M.get("out_bps")) if v is not None] or [None]) if M else None
            mem.append({**m, "in_bps": M.get("in_bps"), "out_bps": M.get("out_bps"), "oper": M.get("oper"), "pct": _pct(mx, m["speed"])})
        if L.get("phys") and mem and any(m["out_bps"] is not None for m in mem):
            so, si = sum(m["out_bps"] or 0 for m in mem), sum(m["in_bps"] or 0 for m in mem)   # Vlanif: o que conta é a porta física
            ab, ba = (so, si) if side == "a" else (si, so)
        up = [m for m in mem if m["oper"] == "up"]
        if mem and sum(m["speed"] for m in mem) and not L.get("cap_fixed"):
            cap = sum(m["speed"] for m in mem)           # LAG: a capacidade é a soma dos membros, não o ifHighSpeed do trunk/subinterface
        cap_up = sum(m["speed"] for m in up) if mem and any(m["oper"] for m in mem) else cap
        eff = cap_up or cap                              # % sobre o que está no ar (2 de 4 membros = metade)
        R = {**L, "capacity_mbps": cap, "ab_bps": ab, "ba_bps": ba, "ab_pct": _pct(ab, eff), "ba_pct": _pct(ba, eff),
             "oper": A.get("oper") or B.get("oper"), "members": mem, "members_side": side,
             "members_up": len(up) if mem else None, "capacity_up_mbps": eff}
        R["own_pct"] = max([p for p in (R["ab_pct"], R["ba_pct"]) if p is not None] or [None]) if eff else None
        R["trunk_pct"] = None
        if mem and eff and not L.get("phys"):
            # enlace numa VLAN/subinterface de um trunk compartilhado: o que satura é o trunk inteiro
            tin, tout = sum(m["in_bps"] or 0 for m in mem), sum(m["out_bps"] or 0 for m in mem)
            if any(m["in_bps"] is not None or m["out_bps"] is not None for m in mem):
                R["trunk_pct"] = _pct(max(tin, tout), eff)
        R["pct"] = max([p for p in (R["own_pct"], R["trunk_pct"]) if p is not None] or [None])
        R["cap_suspect"] = False
        if R["pct"] is not None and R["pct"] > 110:      # tráfego maior que a velocidade lida: a velocidade está errada
            R.update({"cap_suspect": True, "pct": None, "ab_pct": None, "ba_pct": None})
        ps = [m["pct"] for m in up if m["pct"] is not None]
        R["hash_spread"] = round(max(ps) - min(ps), 1) if len(ps) > 1 else None
        out.append(R)
    return out


def border_load(topo: dict, load: Dict[str, dict]) -> List[dict]:
    out = []
    for b in topo.get("borders") or []:
        x = load.get(f"{b['dev']}:{b['idx']}") or {}
        mx = max([v for v in (x.get("in_bps"), x.get("out_bps")) if v is not None] or [None])
        p = _pct(mx, b.get("capacity_mbps"))
        out.append({**b, "in_bps": x.get("in_bps"), "out_bps": x.get("out_bps"), "oper": x.get("oper"),
                    "pct": p if p is None or p <= 110 else None, "cap_suspect": bool(p and p > 110)})
    return out


def devinfo(devs: Dict[str, dict], by_sigla: Dict[str, dict], by_name: Dict[str, Optional[dict]],
            dev_place: Optional[Dict[str, dict]] = None, city_pos: Optional[Dict[str, dict]] = None) -> Dict[str, dict]:
    """dev_place: cidade escolhida à mão por equipamento (ganha do hostname); city_pos: posição de uma cidade arrastada no mapa."""
    dev_place, city_pos = dev_place or {}, city_pos or {}
    out = {}
    for did, d in devs.items():
        if dev_place.get(did):
            p, how, cand = dev_place[did], "manual", []
        else:
            p, how, cand = geoloc.resolve(d.get("name") or "", by_sigla, by_name)
        place = None
        if p:
            key = f"{p['uf']}:{geoloc.norm(p['name'])}"
            pos = city_pos.get(key) or {}
            place = {"key": key, "name": p["name"], "uf": p["uf"], "lat": pos.get("lat", p["lat"]), "lon": pos.get("lon", p["lon"]),
                     "region": geoloc.region(p["uf"]), "sigla": p.get("sigla"), "moved": bool(pos)}
        out[did] = {"id": did, "name": d.get("name") or did, "host": d.get("host") or "", "role": geoloc.role(d.get("name") or "") or "OUTRO",
                    "tags": list(d.get("tags") or []),
                    "place": place, "how": how, "cand": cand}
    return out


def _label(L, dv):
    a, b = dv.get(L["a"]) or {}, dv.get(L["b"]) or {}
    ca, cb = (a.get("place") or {}).get("name") or a.get("name", "?"), (b.get("place") or {}).get("name") or b.get("name", "?")
    return f"{ca} ↔ {cb}"


HIST_BINS = 14                       # 7 dias em fatias de 12 h


def flap_summary(events: List[dict], now_ts: float) -> Dict[str, dict]:
    """Eventos de queda {key, ts, oper, silent} → por interface: quedas em 1 h, 24 h e 7 dias, quantas "silenciosas"
    (caiu e voltou entre duas leituras: o monitoramento nem chegou a ver a interface fora), histograma de 7 dias e a classe:
      agudo   = 3+ na última hora (está flapando agora)
      crônico = flapou em 3+ dias diferentes da semana, ou 10+ vezes (volta sempre)
      esporádico = o resto."""
    out: Dict[str, dict] = {}
    for e in events:
        age = now_ts - e["ts"]
        if age > 7 * 86400 or age < -60:
            continue
        x = out.setdefault(e["key"], {"h1": 0, "h24": 0, "d7": 0, "silent": 0, "last": None, "oper": None,
                                      "hist": [0] * HIST_BINS, "days": set()})
        x["d7"] += 1
        x["days"].add(int((now_ts - age) // 86400))
        x["hist"][max(0, HIST_BINS - 1 - int(max(0, age) // 43200))] += 1
        if age <= 86400:
            x["h24"] += 1
            x["silent"] += 1 if e.get("silent") else 0
        if age <= 3600:
            x["h1"] += 1
        if x["last"] is None or e["ts"] > x["last"]:
            x["last"], x["oper"] = e["ts"], e.get("oper")
    for x in out.values():
        x["cls"] = "agudo" if x["h1"] >= 3 else "crônico" if len(x["days"]) >= 3 or x["d7"] >= 10 else "esporádico"
        x["days"] = len(x["days"])
    return out


def view(links: List[dict], brd: List[dict], dv: Dict[str, dict], flaps: Dict[str, dict], warn: float = 75, crit: float = 90,
         region: Optional[str] = None, groups: Optional[Iterable[str]] = None,
         trunk_warn: float = 20, trunk_crit: float = 40, trunk_hot: float = 50) -> dict:
    """Agrega por cidade e região e monta os alarmes. flaps: flap_summary() por "dev:idx"."""
    groups = set(groups or [])
    flaps = {k: (v if isinstance(v, dict) else {"h1": v, "h24": v, "d7": v, "silent": 0, "last": None, "oper": None, "hist": [], "cls": "esporádico"})
             for k, v in (flaps or {}).items()}

    def keep_dev(d):
        x = dv.get(d)
        return bool(x) and (not groups or bool(groups & set(x.get("tags") or [])))

    def reg(d):
        p = (dv.get(d) or {}).get("place")
        return p["region"] if p else "sem UF"

    def lkeys(L):
        ks = [(f"{L[s]}:{i}", s, i, L[f"{s}_if"]) for s, i in (("a", L["a_idx"]), ("b", L["b_idx"])) if i is not None]
        return ks + [(f"{L[L['members_side']]}:{m['idx']}", L["members_side"], m["idx"], m["name"]) for m in L.get("members") or []]

    def lflaps(L, k="h1"):
        return sum((flaps.get(x[0]) or {}).get(k, 0) for x in lkeys(L))

    base = [L for L in links if keep_dev(L["a"]) and keep_dev(L["b"])]
    regions = []
    for r in geoloc.REGIONS + ["sem UF"]:
        rl = [L for L in base if r in (reg(L["a"]), reg(L["b"]))]
        if rl:
            ps = [L["pct"] for L in rl if L["pct"] is not None]
            regions.append({"name": r, "links": len(rl), "worst": max(ps) if ps else None,
                            "lags": sum(1 for L in rl if L.get("members")), "flaps": sum(1 for L in rl if lflaps(L))})
    sel = [L for L in base if not region or region in (reg(L["a"]), reg(L["b"]))]

    cities: Dict[str, dict] = {}
    # todos os equipamentos do escopo aparecem (também os que ainda não têm enlace), filtrados por grupo/região
    alone = {d for d in dv if keep_dev(d) and (not region or reg(d) == region)}
    for d in {L[s] for L in sel for s in ("a", "b")} | alone:
        x = dv[d]
        p = x["place"]
        if not p:
            continue
        c = cities.setdefault(p["key"], {"key": p["key"], "name": p["name"], "uf": p["uf"], "region": p["region"], "moved": p.get("moved"), "lat": p["lat"],
                                         "lon": p["lon"], "devices": [], "roles": defaultdict(int), "worst": None, "worst_label": ""})
        c["devices"].append(d)
        c["roles"][x["role"]] += 1
    pairs: Dict[Tuple[str, str], dict] = {}
    for L in sel:
        pa, pb = dv[L["a"]]["place"], dv[L["b"]]["place"]
        for p in (pa, pb):
            if p and L["pct"] is not None and (cities[p["key"]]["worst"] is None or L["pct"] > cities[p["key"]]["worst"]):
                cities[p["key"]]["worst"], cities[p["key"]]["worst_label"] = L["pct"], _label(L, dv)
        if not pa or not pb or pa["key"] == pb["key"]:
            continue
        k = tuple(sorted((pa["key"], pb["key"])))
        e = pairs.setdefault(k, {"id": f"{k[0]}|{k[1]}", "a": k[0], "b": k[1], "links": [], "capacity_mbps": 0, "worst": None, "flaps": 0,
                                 "fwd_bps": 0, "rev_bps": 0})
        e["links"].append(L["id"])
        e["capacity_mbps"] += L.get("capacity_mbps") or 0
        fwd, rev = (L["ab_bps"], L["ba_bps"]) if pa["key"] == k[0] else (L["ba_bps"], L["ab_bps"])
        e["fwd_bps"] += fwd or 0
        e["rev_bps"] += rev or 0
        e["flaps"] += lflaps(L)
        if L["pct"] is not None and (e["worst"] is None or L["pct"] > e["worst"]):
            e["worst"] = L["pct"]
    for e in pairs.values():
        e["pct"] = _pct(max(e["fwd_bps"], e["rev_bps"]), e["capacity_mbps"]) if e["capacity_mbps"] else None
    pair_of = {}
    for e in pairs.values():
        for i in e["links"]:
            pair_of[i] = e
    for c in cities.values():
        c["roles"] = dict(c["roles"])
        c["count"] = len(c["devices"])

    # alarmes
    def lrow(L, extra=None):
        return {"link": L["id"], "label": _label(L, dv), "a_name": dv[L["a"]]["name"], "b_name": dv[L["b"]]["name"],
                "a_if": L["a_if"], "b_if": L["b_if"], "pct": L["pct"], "ab_bps": L["ab_bps"], "ba_bps": L["ba_bps"],
                "capacity_mbps": L.get("capacity_mbps"), **(extra or {})}

    def adj(L):
        hot = max((m for m in L.get("members") or [] if m["pct"] is not None), key=lambda m: m["pct"], default=None)
        port = hot["name"] if hot else (L["a_if"] if (L["ab_pct"] or 0) >= (L["ba_pct"] or 0) else L["b_if"])
        e = pair_of.get(L["id"])
        txt = f"adjacência {port}"
        if e and len(e["links"]) > 1 and e["pct"] is not None:
            txt += f" — o par inteiro está a {e['pct']}%"
        elif hot and L["pct"] is not None and len(L["members"]) > 1:
            txt += f" — o LAG inteiro está a {L['pct']}%"
        return {"adj": txt, "pair_pct": e["pct"] if e else None}

    traffic = sorted([lrow(L, adj(L)) for L in sel if L["pct"] is not None and L["pct"] >= warn], key=lambda r: -r["pct"])
    top = sorted([lrow(L, adj(L)) for L in sel if L["pct"] is not None], key=lambda r: -r["pct"])[:15]
    # trunk: membro fora (grave), desbalanceado (diferença entre o membro mais e o menos carregado ≥ trunk_warn pontos;
    # grave com ≥ trunk_crit pontos e o membro quente ≥ trunk_hot %) e LAG inteiro acima da atenção
    trunk = []
    for L in sel:
        mem = L.get("members") or []
        if not mem:
            continue
        lag = L["a_if"] if L.get("members_side") == "a" else L["b_if"]
        down = [m for m in mem if m["oper"] and m["oper"] != "up"]
        up = [m for m in mem if m["oper"] == "up" and m["pct"] is not None]
        if down:
            trunk.append(lrow(L, {"kind": "down", "sev": "grave", "lag": lag, "name": f"LAG {lag}",
                                  "text": f"{len(down)} de {len(mem)} membro(s) fora: {', '.join(m['name'] for m in down)}"
                                  + (f" — capacidade caiu para {fmt_mbps(L['capacity_up_mbps'])}" if L.get('capacity_up_mbps') else "")}))
        if len(up) > 1:
            hot, cold = max(up, key=lambda m: m["pct"]), min(up, key=lambda m: m["pct"])
            spread = round(hot["pct"] - cold["pct"], 1)
            if spread >= trunk_warn:
                sev = "grave" if spread >= trunk_crit and hot["pct"] >= trunk_hot else "desbalanceado"
                trunk.append(lrow(L, {"kind": "unbalanced", "sev": sev, "lag": lag, "name": hot["name"], "pct": hot["pct"],
                                      "member_speed": hot["speed"], "member_in": hot["in_bps"], "member_out": hot["out_bps"], "spread": spread,
                                      "text": f"porta do trunk {lag} · {fmt_mbps(hot['speed'])} · {spread} pts acima de {cold['name']} ({cold['pct']}%) · LAG {L['pct']}%"}))
        if L["pct"] is not None and L["pct"] >= warn:
            trunk.append(lrow(L, {"kind": "lag", "sev": "grave" if L["pct"] >= crit else "atenção", "lag": lag,
                                  "name": f"LAG {lag}", "text": f"adjacência (LAG inteiro) · {len(mem)} circuitos · {fmt_mbps(L.get('capacity_up_mbps'))}"}))
    sevr = {"grave": 0, "desbalanceado": 1, "atenção": 2}
    trunk.sort(key=lambda r: (sevr.get(r["sev"], 3), -(r["pct"] or 0)))
    fl = []
    for L in sel:
        for key, s, i, ifn in lkeys(L):
            f = flaps.get(key)
            if not f or not f.get("d7", f["h24"]):
                continue
            fl.append({"link": L["id"], "label": _label(L, dv), "dev": dv[L[s]]["name"], "if": ifn, "pct": L["pct"],
                       "capacity_mbps": L.get("capacity_mbps"), **{k: f.get(k) for k in ("h1", "h24", "d7", "silent", "last", "oper", "hist", "cls")},
                       "member": s == L.get("members_side") and i not in (L["a_idx"], L["b_idx"])})
    for b in brd:
        f = flaps.get(f"{b['dev']}:{b['idx']}")
        if f and f.get("d7", f["h24"]) and keep_dev(b["dev"]):
            fl.append({"link": None, "border": b["id"], "label": f"borda {BORDER_LABEL.get(b.get('kind'), '')} {b.get('alias') or ''}".strip(),
                       "dev": b["dev_name"], "if": b["if"], "pct": b.get("pct"), "capacity_mbps": b.get("capacity_mbps"),
                       **{k: f.get(k) for k in ("h1", "h24", "d7", "silent", "last", "oper", "hist", "cls")}, "member": False})
    rank = {"agudo": 0, "crônico": 1, "esporádico": 2}
    fl.sort(key=lambda r: (rank.get(r["cls"], 3), -(r["h1"] or 0), -(r["d7"] or 0), -(r["last"] or 0)))
    bsel = [b for b in brd if keep_dev(b["dev"]) and (not region or reg(b["dev"]) == region)]
    bords = sorted([{**b, "kind": b.get("kind") or "CLIENTE", "kind_label": BORDER_LABEL.get(b.get("kind") or "CLIENTE"),
                     "city": ((dv.get(b["dev"]) or {}).get("place") or {}).get("name")} for b in bsel], key=lambda b: -(b["pct"] or 0))

    total = sum((b["in_bps"] or 0) + (b["out_bps"] or 0) for b in bsel) if bsel else \
        sum(max(L["ab_bps"] or 0, L["ba_bps"] or 0) for L in sel)
    ps = [L for L in sel if L["pct"] is not None]
    worst = max(ps, key=lambda L: L["pct"]) if ps else None
    devs_in = {L[s] for L in base for s in ("a", "b")} | {d for d in dv if keep_dev(d)}
    unplaced = sorted([{"id": d, "name": dv[d]["name"], "role": dv[d]["role"], "cand": dv[d]["cand"]} for d in devs_in
                       if not dv[d]["place"]], key=lambda x: x["name"])
    group_count = defaultdict(int)
    for d in {L[s] for L in links for s in ("a", "b")}:
        for t in (dv.get(d) or {}).get("tags") or []:
            group_count[t] += 1
    return {
        "kpis": {"traffic_bps": total, "traffic_src": "bordas" if bsel else "enlaces", "links": len(sel),
                 "links_up": sum(1 for L in sel if L.get("oper") == "up"), "worst_pct": worst["pct"] if worst else None,
                 "worst_label": _label(worst, dv) if worst else "", "crit": sum(1 for r in traffic if r["pct"] >= crit),
                 "warn": sum(1 for r in traffic if r["pct"] < crit), "trunk": len(trunk),
                 "trunk_grave": sum(1 for r in trunk if r["sev"] == "grave"), "trunk_unbal": sum(1 for r in trunk if r["sev"] == "desbalanceado"),
                 "lags": sum(1 for L in sel if L.get("members")), "circuits": sum(max(1, len(L.get("members") or [])) for L in sel),
                 "flaps": sum(1 for r in fl if r["h1"]), "flaps24": sum(1 for r in fl if r["h24"]), "flaps7": len(fl),
                 "chronic": sum(1 for r in fl if r["cls"] == "crônico"), "acute": sum(1 for r in fl if r["cls"] == "agudo"),
                 "silent": sum(r["silent"] or 0 for r in fl),
                 "borders": len(bords), "b_crit": sum(1 for b in bords if (b["pct"] or 0) >= crit),
                 "b_warn": sum(1 for b in bords if warn <= (b["pct"] or 0) < crit),
                 "b_kinds": {k: sum(1 for b in bords if b.get("kind") == k) for k in BORDER_KINDS}},
        "regions": regions, "groups": dict(sorted(group_count.items(), key=lambda x: -x[1])),
        "cities": sorted(cities.values(), key=lambda c: -c["count"]), "pairs": list(pairs.values()),
        "alarms": {"traffic": traffic[:100], "top": top, "trunk": trunk[:150], "flaps": fl[:150], "borders": bords[:500]},
        "unplaced": unplaced, "thresholds": {"warn": warn, "crit": crit},
    }


def fmt_mbps(m) -> str:
    if not m:
        return "?"
    return f"{m / 1000:g} Gbps" if m >= 1000 else f"{m:g} Mbps"


def unplaced_tokens(unplaced: List[dict]) -> List[dict]:
    """Tokens candidatos a sigla agrupados (PAE: 4 equipamentos) — a tela pede a cidade de cada um."""
    c: Dict[str, List[str]] = defaultdict(list)
    for u in unplaced:
        for t in u["cand"][:2]:
            c[t].append(u["name"])
    return sorted([{"token": t, "count": len(v), "examples": v[:4]} for t, v in c.items()], key=lambda x: -x["count"])


def diagnose(devs: Dict[str, dict], data: Dict[str, dict], lldp: Dict[str, list], topo: dict) -> List[dict]:
    """Por equipamento: o que a coleta achou e, quando ficou sem enlace, o motivo provável."""
    nets: Dict[str, set] = defaultdict(set)
    for did, d in data.items():
        for f in (d.get("ifaces") or {}).values():
            for c in f.get("ips") or []:
                try:
                    n = ipaddress.IPv4Interface(c).network
                except ValueError:
                    continue
                if 29 <= n.prefixlen <= 31:
                    nets[str(n)].add(did)
    nlinks: Dict[str, int] = defaultdict(int)
    for L in topo.get("links") or []:
        nlinks[L["a"]] += 1
        nlinks[L["b"]] += 1
    nb: Dict[str, int] = defaultdict(int)
    for b in topo.get("borders") or []:
        nb[b["dev"]] += 1
    names = {topodisc.norm_host(str(x)) for dv in devs.values() for x in (dv.get("name"), dv.get("snmp_sys_name")) if x} | \
            {topodisc.norm_host(str(d.get("sys_name"))) for d in data.values() if d.get("sys_name")}
    out = []
    for did, dv in devs.items():
        d = data.get(did) or {"ok": False, "error": "não lido"}
        ifs = d.get("ifaces") or {}
        mine = [n for n, s in nets.items() if did in s]
        alone = [n for n in mine if len(nets[n]) == 1]
        ll = lldp.get(did) or []
        ll_match = sum(1 for x in ll if topodisc.norm_host(x.get("sys_name") or "") in names)
        row = {"id": did, "name": dv.get("name"), "type": dv.get("device_type"), "ok": bool(d.get("ok")), "error": d.get("error") if not d.get("ok") else None,
               "sys_name": d.get("sys_name"), "ifaces": len(ifs), "p2p": len(mine), "p2p_alone": len(alone), "lldp": len(ll), "lldp_match": ll_match,
               "ospf": bool((d.get("ospf") or {}).get("enabled")), "vlan_ports": len(d.get("vlan_ports") or {}), "links": nlinks.get(did, 0),
               "borders": nb.get(did, 0)}
        if not row["ok"]:
            why = f"SNMP: {row['error']}"
        elif row["links"]:
            why = ""
        elif not ifs:
            why = "SNMP respondeu mas sem interfaces (IF-MIB)"
        elif not mine and not ll:
            why = "sem IP ponto a ponto (/29–/31) e sem LLDP pela SNMP"
        elif mine and len(alone) == len(mine) and not ll_match:
            why = f"tem {len(mine)} /30 mas o outro lado não está no escopo" + (f"; LLDP vê {len(ll)} vizinho(s) que não casaram pelo nome" if ll else "")
        elif ll and not ll_match:
            why = f"LLDP vê {len(ll)} vizinho(s), nenhum casou pelo nome com os equipamentos do escopo"
        else:
            why = "enlaces descartados (sub-rede com mais de 2 equipamentos?)"
        row["why"] = why
        out.append(row)
    return sorted(out, key=lambda r: (r["links"] > 0, r["ok"], (r["name"] or "").lower()))


def side_ip(data: dict, did: str, idx, net: Optional[str]) -> Optional[str]:
    """IP da interface idx que está dentro da sub-rede do enlace."""
    if not net or idx is None:
        return None
    f = ((data.get(did) or {}).get("ifaces") or {}).get(idx) or {}
    for c in f.get("ips") or []:
        try:
            ii = ipaddress.IPv4Interface(c)
        except ValueError:
            continue
        if str(ii.network) == net:
            return str(ii.ip)
    return None


def fill_cli_costs(links: List[dict], data: dict, costs_by_dev: Dict[str, Dict[str, int]]) -> int:
    """Custo OSPF que o SNMP não trouxe, pelo IP da interface na saída da CLI ({dev: {ip: custo}})."""
    n = 0
    for L in links:
        for sd in ("a", "b"):
            if L.get(f"cost_{sd}") is None:
                ip = side_ip(data, L[sd], L[f"{sd}_idx"], L.get("net"))
                c = (costs_by_dev.get(L[sd]) or {}).get(ip or "")
                if c is not None:
                    L[f"cost_{sd}"] = c
                    L["cost_src"] = "CLI"
                    n += 1
    return n
