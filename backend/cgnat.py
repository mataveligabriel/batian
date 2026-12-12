"""CGNAT (A10 Thunder CGN / ACOS): leitura das saídas e diagnóstico do cliente e dos pools.

Comandos (ACOS 6.x):
- show cgnv6 lsn user-quota-sessions inside-user <IP>   -> portas alocadas (blocos) e sessões do cliente
- show cgnv6 lsn full-cone-sessions inside-user <IP>    -> mapeamentos IP interno:porta -> IP público:porta
- show session ipv4 source-v4-addr <IP>                 -> sessões abertas (destinos)
- show session | include <IP>                           -> o mesmo, em versões sem o filtro source-v4-addr
- show cgnv6 nat pool statistics                        -> uso dos pools e de cada IP público
- show running-config cgnv6                             -> pools, tamanho do bloco, limite por cliente
"""
import ipaddress
import re
from collections import Counter, defaultdict
from typing import Dict, List, Optional

PORTS_PER_IP = 65536 - 1024          # portas que o A10 usa por IP público (acima de 1023)
CGN_RANGE = ipaddress.ip_network("100.64.0.0/10")


def is_cgn_ip(ip: str) -> bool:
    try:
        return ipaddress.ip_address((ip or "").strip()) in CGN_RANGE
    except ValueError:
        return False


def parse_config(text: str) -> dict:
    pools, groups, lids, logging = {}, defaultdict(list), {}, []
    cur_group, cur_lid = None, None
    for ln in (text or "").splitlines():
        m = re.match(r"^cgnv6 nat pool (\S+) (\d+\.\d+\.\d+\.\d+) netmask /(\d+)(.*)$", ln)
        if m:
            b = re.search(r"port-batch-v2-size (\d+)", m.group(4)) or re.search(r"port-batch(?:ing)?-size (\d+)", m.group(4))
            pools[m.group(1)] = {"prefix": f"{m.group(2)}/{m.group(3)}", "batch": int(b.group(1)) if b else None}
            continue
        m = re.match(r"^cgnv6 nat pool-group (\S+)", ln)
        if m:
            cur_group, cur_lid = m.group(1), None
            continue
        m = re.match(r"^cgnv6 lsn-lid (\d+)", ln)
        if m:
            cur_lid, cur_group = int(m.group(1)), None
            lids[cur_lid] = {"id": cur_lid, "name": "", "pool": "", "quota": {}, "conn_rate": None}
            continue
        if not ln.startswith(" "):          # outra seção: fecha o bloco atual
            cur_group, cur_lid = None, None
            m = re.match(r"^cgnv6 server (\S+) (\S+)", ln)
            if m:
                logging.append({"name": m.group(1), "host": m.group(2)})
            continue
        s = ln.strip()
        if cur_group:
            m = re.match(r"member (\S+)", s)
            if m:
                groups[cur_group].append(m.group(1))
        elif cur_lid is not None:
            L = lids[cur_lid]
            m = re.match(r"name (\S+)", s)
            if m:
                L["name"] = m.group(1)
            m = re.match(r"source-nat-pool (\S+)", s)
            if m:
                L["pool"] = m.group(1)
            m = re.match(r"user-quota (icmp|udp|tcp) (\d+)", s)
            if m:
                L["quota"][m.group(1)] = int(m.group(2))
            m = re.match(r"conn-rate-limit (\d+)", s)
            if m:
                L["conn_rate"] = int(m.group(1))
    return {"pools": pools, "groups": dict(groups), "lids": lids, "logging": logging}


def parse_quota(text: str) -> List[dict]:
    out = []
    for m in re.finditer(r"^(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)", text or "", re.M):
        out.append({"inside": m.group(1), "nat_ip": m.group(2), "icmp": int(m.group(3)), "udp_alloc": int(m.group(4)),
                    "tcp_alloc": int(m.group(5)), "sessions": int(m.group(6)), "udp_sessions": int(m.group(7)),
                    "tcp_sessions": int(m.group(8)), "pool": m.group(9), "lid": int(m.group(10))})
    return out


def parse_fullcone(text: str) -> List[dict]:
    out = []
    for m in re.finditer(r"^(TCP|UDP|ICMP)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+(\d+)\s+(\d+)\s+(\S+)", text or "", re.M | re.I):
        out.append({"proto": m.group(1).upper(), "inside_port": int(m.group(3)), "nat_ip": m.group(4), "nat_port": int(m.group(5)),
                    "out": int(m.group(6)), "in": int(m.group(7)), "pool": m.group(8)})
    return out


def parse_sessions(text: str) -> List[dict]:
    out = []
    for m in re.finditer(r"^(Tcp|Udp|Icmp|\w+)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+\S+\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+(\d+)\s+\d+\s+(\S+)\s+(\S+)",
                         text or "", re.M):
        out.append({"proto": m.group(1).upper(), "src": m.group(2), "src_port": int(m.group(3)), "dst": m.group(4), "dport": int(m.group(5)),
                    "nat_ip": m.group(6), "nat_port": int(m.group(7)), "age": int(m.group(8)), "flags": m.group(9), "type": m.group(10)})
    return out


def parse_pool_stats(text: str) -> dict:
    pools, ips, cur = {}, [], None
    for ln in (text or "").splitlines():
        m = re.match(r"^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", ln)
        if m and not ln.startswith(" "):
            pools[m.group(1)] = {"name": m.group(1), "ips": int(m.group(2)), "users": int(m.group(3)), "free_ips": int(m.group(4)), "used_ips": int(m.group(5))}
            continue
        m = re.match(r"^(\S+)\s+Address\s+Users", ln)
        if m:
            cur = m.group(1)
            continue
        m = re.match(r"^\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s+(\d+)\s+\d+\s+\d+\s+(\d+)\s+\d+\s+\d+\s+\d+\s+(\d+)", ln)
        if m and cur:
            ips.append({"pool": cur, "ip": m.group(1), "users": int(m.group(2)), "icmp": int(m.group(3)), "udp": int(m.group(4)), "tcp": int(m.group(5))})
    return {"pools": pools, "ips": ips}


SUSPECT_PORTS = {25: "e-mail (SMTP)", 23: "Telnet", 2323: "Telnet", 445: "SMB", 1433: "MSSQL", 3389: "RDP", 22: "SSH"}


def client_stats(fc: List[dict], sess: List[dict], batch: Optional[int]) -> dict:
    by_proto = Counter(x["proto"] for x in fc)
    nat_ips = sorted({x["nat_ip"] for x in fc} | {s["nat_ip"] for s in sess})
    blocks = sorted({x["nat_port"] // batch for x in fc}) if batch else []
    ranges = [f"{b * batch}–{b * batch + batch - 1}" for b in blocks] if batch else []
    remotes = defaultdict(set)
    for s in sess:
        remotes[(s["proto"], s["src_port"])].add(s["dst"])
    p2p = [{"proto": k[0], "port": k[1], "peers": len(v)} for k, v in remotes.items() if len(v) >= 3]
    sus = Counter()
    sus_dst = defaultdict(set)
    for s in sess:
        if s["dport"] in SUSPECT_PORTS:
            sus[s["dport"]] += 1
            sus_dst[s["dport"]].add(s["dst"])
    half = sum(1 for s in sess if re.match(r"^NFh", s["flags"]))
    top_ports = Counter(s["dport"] for s in sess).most_common(8)
    inbound = sum(1 for x in fc if x["in"] > 0)
    return {"mappings": len(fc), "by_proto": dict(by_proto), "nat_ips": nat_ips, "blocks": len(blocks), "port_ranges": ranges,
            "sessions_listed": len(sess), "p2p": sorted(p2p, key=lambda x: -x["peers"])[:5], "half_open": half,
            "suspect": {p: {"count": c, "dsts": len(sus_dst[p]), "label": SUSPECT_PORTS[p]} for p, c in sus.items()},
            "top_dst_ports": top_ports, "inbound_mappings": inbound}


def _f(sev, title, detail="", action=""):
    return {"sev": sev, "title": title, "detail": detail, "action": action}


def diagnose_client(q: Optional[dict], st: dict, lid: Optional[dict], batch: Optional[int]) -> List[dict]:
    F = []
    if not q and not st.get("mappings"):
        return [_f("info", "Cliente sem sessões no CGNAT agora", "Sem tráfego de IPv4 saindo pelo CGNAT neste momento.", "")]
    quota = (lid or {}).get("quota") or {}
    for proto, used in (("TCP", st["by_proto"].get("TCP", 0)), ("UDP", st["by_proto"].get("UDP", 0))):
        lim = quota.get(proto.lower())
        if lim and used >= lim * 0.9:
            F.append(_f("bad", f"Estouro de portas {proto}: {used} de {lim}",
                        "Novas conexões falham (sites e apps abrindo pela metade, jogos e WhatsApp travando).",
                        "Ver o equipamento do cliente (vírus, câmera, torrent) ou aumentar o limite (user-quota) deste cliente."))
        elif lim and used >= lim * 0.7:
            F.append(_f("warn", f"Uso alto de portas {proto}: {used} de {lim}", "Perto do limite por cliente.", "Acompanhar; se encostar no limite, investigar."))
    if q and batch and quota:
        max_blocks = max(quota.get("tcp", 0), quota.get("udp", 0)) // batch if batch else 0
        got = max(q["tcp_alloc"], q["udp_alloc"]) // batch
        if max_blocks and got >= max_blocks:
            F.append(_f("info", f"Já pegou todos os blocos de portas permitidos ({got} de {max_blocks} de {batch})",
                        f"Em uso agora: {st['mappings']} mapeamentos. Se precisar de mais portas, não ganha outro bloco.", ""))
    for port, d in st.get("suspect", {}).items():
        if port == 25 and d["count"] >= 5:
            F.append(_f("warn", f"{d['count']} conexões saindo para porta 25 (e-mail) em {d['dsts']} servidores",
                        "Padrão de computador infectado mandando spam: o IP público do CGNAT pode entrar em lista negra.",
                        "Avisar o cliente para verificar vírus; bloquear a porta 25 de saída para clientes CGNAT."))
        elif port != 25 and d["dsts"] >= 10:
            F.append(_f("warn", f"Conexões para {d['label']} (porta {port}) em {d['dsts']} IPs diferentes",
                        "Padrão de varredura (vírus/botnet procurando outros equipamentos).", "Verificar os equipamentos do cliente."))
    if st.get("half_open", 0) >= 50:
        F.append(_f("warn", f"{st['half_open']} conexões TCP sem resposta", "Muitas tentativas que não completam: varredura ou vírus.", "Verificar os equipamentos do cliente."))
    if st.get("p2p") and st["p2p"][0]["peers"] >= 10:
        p = st["p2p"][0]
        F.append(_f("info", f"Tráfego P2P: porta {p['port']} ({p['proto']}) falando com {p['peers']} IPs",
                    "Torrent, jogo online ou chamada de vídeo. Atrás do CGNAT funciona, mas sem receber conexões de fora.", ""))
    if q and q["sessions"] >= 3000:
        F.append(_f("warn", f"{q['sessions']} sessões abertas ao mesmo tempo", "Bem acima do normal de uma residência.", "Ver se há equipamento infectado."))
    return F


def pool_overview(ps: dict, cfg: dict) -> dict:
    """Uso dos pools e dos IPs públicos; aponta IP com clientes demais para o caso de todos pegarem o máximo de portas."""
    lid_by_pool = {}
    for L in cfg.get("lids", {}).values():
        for p in cfg.get("groups", {}).get(L.get("pool"), [L.get("pool")]):
            lid_by_pool[p] = L
    out_pools, hot = [], []
    for name, p in ps.get("pools", {}).items():
        ips = [x for x in ps.get("ips", []) if x["pool"] == name]
        pcfg = cfg.get("pools", {}).get(name, {})
        batch = pcfg.get("batch")
        L = lid_by_pool.get(name) or {}
        max_user = max((L.get("quota") or {}).get("tcp", 0), (L.get("quota") or {}).get("udp", 0))
        used = sum(x["tcp"] for x in ips)
        cap = len(ips) * PORTS_PER_IP if ips else None
        worst = None
        if ips and max_user:
            worst = max(x["users"] * max_user / PORTS_PER_IP for x in ips)
            for x in ips:
                if x["users"] * max_user > PORTS_PER_IP:
                    hot.append({**x, "worst_pct": round(100 * x["users"] * max_user / PORTS_PER_IP)})
        out_pools.append({**p, "batch": batch, "max_per_user": max_user or None, "ports_used_pct": round(100 * used / cap, 1) if cap else None,
                          "users_per_ip": round(p["users"] / max(1, p["used_ips"]), 1), "worst_ip_pct": round(100 * worst) if worst else None})
    return {"pools": out_pools, "overbooked_ips": sorted(hot, key=lambda x: -x["worst_pct"])[:20]}


# ----- NAT fixo (determinístico) e leitura genérica dos IPs públicos -----
_IP = r"\d+\.\d+\.\d+\.\d+"
_INTERNAL = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "0.0.0.0/8")]


def _internal(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return True
    return any(a in n for n in _INTERNAL) or a.is_multicast or ip.startswith("255.")


def parse_fixed_config(text: str) -> List[dict]:
    """`cgnv6 fixed-nat inside <ini> <fim> netmask /x nat <ini> <fim> netmask /y ... ports-per-user N` (ACOS)."""
    out = []
    for ln in (text or "").splitlines():
        if not re.match(r"^\s*cgnv6 fixed-nat inside", ln):
            continue
        ips = re.findall(_IP, ln)
        ins = [i for i in ips if _internal(i)]
        nat = [i for i in ips if i not in ins]
        ppu = re.search(r"ports-per-user (\d+)", ln)
        out.append({"inside": "–".join(ins[:2]) if ins else "", "nat": "–".join(nat[:2]) if nat else "",
                    "nat_count": _range_len(nat[:2]), "inside_count": _range_len(ins[:2]),
                    "ports_per_user": int(ppu.group(1)) if ppu else None,
                    "users_per_ip": (PORTS_PER_IP // int(ppu.group(1))) if ppu and int(ppu.group(1)) else None})
    return out


def _range_len(pair: List[str]) -> Optional[int]:
    try:
        if len(pair) == 2:
            return int(ipaddress.ip_address(pair[1])) - int(ipaddress.ip_address(pair[0])) + 1
        return 1 if pair else None
    except ValueError:
        return None


def public_ips(text: str, inside: str = "") -> List[dict]:
    """IPs públicos que aparecem numa saída do A10 (qualquer comando), com quantas vezes: o mais frequente é o do cliente."""
    c = Counter()
    for ip in re.findall(r"(?<![\d.])(" + _IP + r")(?![\d.])", text or ""):
        try:
            a = ipaddress.ip_address(ip)
        except ValueError:
            continue
        if ip == inside or _internal(ip) or str(a).startswith("255."):
            continue
        c[ip] += 1
    return [{"ip": ip, "count": n} for ip, n in c.most_common(20)]


def port_ranges(text: str) -> List[str]:
    """Faixas de porta (ex.: 'Port range: 1024-2023' ou '1024 - 2023') na saída do NAT fixo."""
    out = []
    for a, b in re.findall(r"(?<!\d)(\d{3,5})\s*[-~]\s*(\d{3,5})(?!\d)", text or ""):
        if 0 < int(a) < int(b) <= 65535:
            out.append(f"{a}-{b}")
    return list(dict.fromkeys(out))[:20]



def sessions_of(text: str, ip: str) -> List[dict]:
    """Sessões em que o cliente é a origem (o `show session | include <ip>` também traz linhas onde ele é destino)."""
    return [x for x in parse_sessions(text) if x.get("src") == ip]
