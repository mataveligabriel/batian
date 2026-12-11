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


def link_id(a: str, ai, b: str, bi) -> str:
    return f"{a[:8]}_{ai}-{b[:8]}_{bi}"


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
    return sorted(out.values(), key=lambda b: (b["dev_name"], b["if"] or ""))


def build_topology(devs: Dict[str, dict], data: Dict[str, dict], lldp: Dict[str, list], stacks: Dict[str, dict]) -> dict:
    ok = {d: v for d, v in data.items() if v.get("ok")}
    ip_links, _ = teopt.discover_links(devs, ok)
    ll_links, _ = topodisc.lldp_links(devs, ok, lldp)
    rows = topodisc.merge(devs, ok, ip_links, ll_links, physical=False)
    own_ips = {ip.split("/")[0] for v in ok.values() for f in (v.get("ifaces") or {}).values() for ip in f.get("ips") or []}
    links = []
    for r in rows:
        if r["a_idx"] is None:
            continue
        links.append({"id": link_id(r["a"], r["a_idx"], r["b"], r["b_idx"]), "a": r["a"], "b": r["b"],
                      "a_idx": r["a_idx"], "b_idx": r["b_idx"], "a_if": r["a_if"], "b_if": r["b_if"], "alias": r.get("a_alias") or "",
                      "capacity_mbps": r["capacity_mbps"], "method": r["method"], "net": r.get("net"),
                      "cost_a": _cost(ok, r["a"], r["a_idx"]), "cost_b": _cost(ok, r["b"], r["b_idx"]),
                      "members_a": _members(ok, stacks, r["a"], r["a_idx"]), "members_b": _members(ok, stacks, r["b"], r["b_idx"])})
    return {"links": links, "borders": borders(devs, ok, own_ips),
            "errors": {d: v.get("error") for d, v in data.items() if not v.get("ok")}}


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
        up = [m for m in mem if m["oper"] == "up"]
        cap_up = sum(m["speed"] for m in up) if mem and any(m["oper"] for m in mem) else cap
        R = {**L, "ab_bps": ab, "ba_bps": ba, "ab_pct": _pct(ab, cap), "ba_pct": _pct(ba, cap),
             "oper": A.get("oper") or B.get("oper"), "members": mem, "members_side": side,
             "members_up": len(up) if mem else None, "capacity_up_mbps": cap_up or cap}
        R["pct"] = max([p for p in (R["ab_pct"], R["ba_pct"]) if p is not None] or [None]) if cap else None
        ps = [m["pct"] for m in up if m["pct"] is not None]
        R["hash_spread"] = round(max(ps) - min(ps), 1) if len(ps) > 1 else None
        out.append(R)
    return out


def border_load(topo: dict, load: Dict[str, dict]) -> List[dict]:
    out = []
    for b in topo.get("borders") or []:
        x = load.get(f"{b['dev']}:{b['idx']}") or {}
        mx = max([v for v in (x.get("in_bps"), x.get("out_bps")) if v is not None] or [None])
        out.append({**b, "in_bps": x.get("in_bps"), "out_bps": x.get("out_bps"), "oper": x.get("oper"), "pct": _pct(mx, b.get("capacity_mbps"))})
    return out


def devinfo(devs: Dict[str, dict], by_sigla: Dict[str, dict], by_name: Dict[str, Optional[dict]]) -> Dict[str, dict]:
    out = {}
    for did, d in devs.items():
        p, how, cand = geoloc.resolve(d.get("name") or "", by_sigla, by_name)
        place = None
        if p:
            place = {"key": f"{p['uf']}:{geoloc.norm(p['name'])}", "name": p["name"], "uf": p["uf"], "lat": p["lat"], "lon": p["lon"],
                     "region": geoloc.region(p["uf"]), "sigla": p.get("sigla")}
        out[did] = {"id": did, "name": d.get("name") or did, "host": d.get("host") or "", "role": geoloc.role(d.get("name") or "") or "OUTRO",
                    "place": place, "how": how, "cand": cand}
    return out


def _label(L, dv):
    a, b = dv.get(L["a"]) or {}, dv.get(L["b"]) or {}
    ca, cb = (a.get("place") or {}).get("name") or a.get("name", "?"), (b.get("place") or {}).get("name") or b.get("name", "?")
    return f"{ca} ↔ {cb}"


def view(links: List[dict], brd: List[dict], dv: Dict[str, dict], flaps: Dict[str, int], warn: float = 75, crit: float = 90,
         region: Optional[str] = None, roles: Optional[Iterable[str]] = None) -> dict:
    """Agrega por cidade e região e monta os alarmes. flaps: {"dev:idx": quedas na última hora}."""
    roles = set(roles or [])

    def keep_dev(d):
        x = dv.get(d)
        return bool(x) and (not roles or x["role"] in roles)

    def reg(d):
        p = (dv.get(d) or {}).get("place")
        return p["region"] if p else "sem UF"

    def lflaps(L):
        return sum(flaps.get(f"{L[s]}:{i}", 0) for s, i in (("a", L["a_idx"]), ("b", L["b_idx"])) if i is not None) + \
            sum(flaps.get(f"{L[L['members_side']]}:{m['idx']}", 0) for m in L.get("members") or [])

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
    for d in {L[s] for L in sel for s in ("a", "b")}:
        x = dv[d]
        p = x["place"]
        if not p:
            continue
        c = cities.setdefault(p["key"], {"key": p["key"], "name": p["name"], "uf": p["uf"], "region": p["region"], "lat": p["lat"],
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
        e = pairs.setdefault(k, {"id": f"{k[0]}|{k[1]}", "a": k[0], "b": k[1], "links": [], "capacity_mbps": 0, "worst": None, "flaps": 0})
        e["links"].append(L["id"])
        e["capacity_mbps"] += L.get("capacity_mbps") or 0
        e["flaps"] += lflaps(L)
        if L["pct"] is not None and (e["worst"] is None or L["pct"] > e["worst"]):
            e["worst"] = L["pct"]
    for c in cities.values():
        c["roles"] = dict(c["roles"])
        c["count"] = len(c["devices"])

    # alarmes
    def lrow(L, extra=None):
        return {"link": L["id"], "label": _label(L, dv), "a_name": dv[L["a"]]["name"], "b_name": dv[L["b"]]["name"],
                "a_if": L["a_if"], "b_if": L["b_if"], "pct": L["pct"], "ab_bps": L["ab_bps"], "ba_bps": L["ba_bps"],
                "capacity_mbps": L.get("capacity_mbps"), **(extra or {})}

    traffic = sorted([lrow(L) for L in sel if L["pct"] is not None and L["pct"] >= warn], key=lambda r: -r["pct"])
    top = sorted([lrow(L) for L in sel if L["pct"] is not None], key=lambda r: -r["pct"])[:15]
    trunk = []
    for L in sel:
        mem = L.get("members") or []
        if not mem:
            continue
        down = [m for m in mem if m["oper"] and m["oper"] != "up"]
        hot = [m for m in mem if m["pct"] is not None and m["pct"] >= warn and (L["pct"] is None or m["pct"] - L["pct"] >= 15)]
        if down:
            trunk.append(lrow(L, {"kind": "down", "text": f"{len(down)} de {len(mem)} membro(s) fora: {', '.join(m['name'] for m in down)}"
                                  + (f" — capacidade caiu para {fmt_mbps(L['capacity_up_mbps'])}" if L.get('capacity_up_mbps') else "")}))
        for m in hot:
            trunk.append(lrow(L, {"kind": "member", "pct": m["pct"],
                                  "text": f"circuito {m['name']} a {m['pct']}% — o LAG inteiro está a {L['pct'] if L['pct'] is not None else '?'}% (hash desequilibrado)"}))
    trunk.sort(key=lambda r: (r["kind"] != "down", -(r["pct"] or 0)))
    fl = sorted([lrow(L, {"flaps": lflaps(L)}) for L in sel if lflaps(L)], key=lambda r: -r["flaps"])
    bsel = [b for b in brd if keep_dev(b["dev"]) and (not region or reg(b["dev"]) == region)]
    bords = sorted([{**b, "city": ((dv.get(b["dev"]) or {}).get("place") or {}).get("name")} for b in bsel],
                   key=lambda b: -(b["pct"] or 0))

    total = sum((b["in_bps"] or 0) + (b["out_bps"] or 0) for b in bsel) if bsel else \
        sum(max(L["ab_bps"] or 0, L["ba_bps"] or 0) for L in sel)
    ps = [L for L in sel if L["pct"] is not None]
    worst = max(ps, key=lambda L: L["pct"]) if ps else None
    devs_in = {L[s] for L in base for s in ("a", "b")}
    unplaced = sorted([{"id": d, "name": dv[d]["name"], "role": dv[d]["role"], "cand": dv[d]["cand"]} for d in devs_in
                       if not dv[d]["place"]], key=lambda x: x["name"])
    role_count = defaultdict(int)
    for d in {L[s] for L in links for s in ("a", "b")}:
        if d in dv:
            role_count[dv[d]["role"]] += 1
    return {
        "kpis": {"traffic_bps": total, "traffic_src": "bordas" if bsel else "enlaces", "links": len(sel),
                 "links_up": sum(1 for L in sel if L.get("oper") == "up"), "worst_pct": worst["pct"] if worst else None,
                 "worst_label": _label(worst, dv) if worst else "", "crit": sum(1 for r in traffic if r["pct"] >= crit),
                 "warn": sum(1 for r in traffic if r["pct"] < crit), "trunk": len(trunk), "flaps": len(fl)},
        "regions": regions, "roles": dict(role_count),
        "cities": sorted(cities.values(), key=lambda c: -c["count"]), "pairs": list(pairs.values()),
        "alarms": {"traffic": traffic[:100], "top": top, "trunk": trunk[:100], "flaps": fl[:100], "borders": bords[:100]},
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
