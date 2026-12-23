"""Registro de IPs (quem estava com qual IP, quando): BNG (PPPoE) e CGNAT A10 (LSN com blocos de portas).

BNG Huawei, lido por SSH a cada poucos minutos:
- `display access-user user-type pppoe`: por usuário, duas linhas — ID, login (cortado com "..." se longo), interface,
  IPv4, MAC / VLAN, prefixo IPv6 delegado (PD), tipo de acesso.
- `display access-user user-id <ID> verbose` para quem entrou: hora exata de entrada (Access start time), login inteiro,
  prefixo NDRA + Interface ID (= IPv6 da WAN do roteador do cliente), sessão de accounting.

A10: as mensagens de alocação/liberação de bloco de portas chegam pelo syslog (o mesmo receptor de logs do BastiON).
Funções puras daqui são testáveis sem rede.
"""
import ipaddress
import re
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

HW_LIST_CMD = "display access-user user-type pppoe"
HW_VERBOSE_CMD = "display access-user user-id {uid} verbose"
HW_VERBOSE_USER_CMD = "display access-user username {user} verbose"


def verbose_cmd(uid: int, user: str, truncated: bool) -> str:
    """Pelo login (comando que já se sabe que funciona); pelo ID só quando a lista cortou o nome."""
    if not truncated and re.fullmatch(r"[\w.@+\-]{1,64}", user or ""):
        return HW_VERBOSE_USER_CMD.format(user=user)
    return HW_VERBOSE_CMD.format(uid=uid)

_MAC = r"([0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4})"
_L1 = re.compile(r"^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+|-)\s+" + _MAC + r"\s*$", re.I)
_L2 = re.compile(r"^\s+(\S+/\S+|-)\s+([0-9a-f:]+/\d+|-)\s+(\S+)\s*$", re.I)


def parse_hw_list(text: str) -> List[dict]:
    """Lista de sessões PPPoE do Huawei (formato de 2 linhas por usuário)."""
    out: List[dict] = []
    for ln in (text or "").splitlines():
        m = _L1.match(ln)
        if m:
            user = m.group(2)
            out.append({"uid": int(m.group(1)), "user": user[:-3] if user.endswith("...") else user, "truncated": user.endswith("..."),
                        "interface": m.group(3), "ipv4": "" if m.group(4) == "-" else m.group(4), "mac": m.group(5).lower(),
                        "vlan": "", "pd": "", "access": ""})
            continue
        m = _L2.match(ln)
        if m and out and not out[-1]["access"]:
            out[-1].update(vlan=m.group(1), pd="" if m.group(2) == "-" else norm_net(m.group(2)), access=m.group(3))
    return out


def norm_net(s: str) -> str:
    try:
        return str(ipaddress.ip_network(s.strip(), strict=False))
    except ValueError:
        return ""


def _kv(text: str) -> Dict[str, str]:
    d = {}
    for ln in (text or "").splitlines():
        m = re.match(r"^\s*([^:]+?)\s*:\s?(.*?)\s*$", ln)
        if m and m.group(1) not in d:
            d[m.group(1).strip().lower()] = m.group(2).strip()
    return d


def wan_ipv6(ndra: str, iid: str) -> str:
    """Prefixo NDRA (/64) + Interface ID (26C0-13FF-FEDA-421D) = endereço IPv6 da WAN do cliente."""
    try:
        n = ipaddress.ip_network(ndra, strict=False)
        h = re.sub(r"[^0-9a-f]", "", (iid or "").lower())
        if n.version != 6 or len(h) != 16 or n.prefixlen > 64:
            return ""
        return str(ipaddress.IPv6Address(int(n.network_address) | int(h, 16)))
    except ValueError:
        return ""


def parse_local(ts: str, tz: str) -> Optional[datetime]:
    """Hora do BNG (relógio local dele) -> UTC."""
    try:
        return datetime.strptime(ts.strip()[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=ZoneInfo(tz)).astimezone(timezone.utc)
    except (ValueError, KeyError):
        return None


def parse_hw_verbose(text: str, tz: str = "America/Sao_Paulo") -> Optional[dict]:
    d = _kv(text)
    user = d.get("user name") or ""
    if not user:
        return None
    ndra = norm_net(d.get("user ipv6 ndra prefix", "")) if d.get("user ipv6 ndra prefix", "-") not in ("", "-") else ""
    pd = norm_net(d.get("user ipv6 pd prefix", "")) if d.get("user ipv6 pd prefix", "-") not in ("", "-") else ""
    ipv4 = d.get("user ip address", "")
    return {"user": user, "domain": d.get("domain name", ""), "ipv4": ipv4 if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", ipv4) else "",
            "mac": (d.get("user mac") or "").lower(), "interface": d.get("user access interface", ""),
            "vlan": d.get("user access pevlan/cevlan", ""), "pd": pd, "ndra": ndra,
            "wan6": wan_ipv6(ndra, d.get("user ipv6 interfaceid", "")) if ndra else "",
            "start": parse_local(d.get("access start time", ""), tz), "acct_session": d.get("accounting session id", ""),
            "calling": d.get("calling-station-id", "")}


def aw(d):
    """Datas do MongoDB voltam sem fuso (são UTC): deixa todas com fuso para comparar."""
    if isinstance(d, datetime) and d.tzinfo is None:
        return d.replace(tzinfo=timezone.utc)
    return d


# ---------- sessões: o que entrou e o que saiu entre duas leituras ----------
def skey(r: dict) -> str:
    """Identidade da sessão entre leituras (o PD pode chegar depois do IPv4: não entra na chave)."""
    return f"{r['uid']}|{r['user'].lower()}|{r['ipv4']}|{r['mac']}"


def diff(open_keys: Dict[str, dict], rows: List[dict]) -> Tuple[List[dict], List[str], List[Tuple[str, str]]]:
    """-> (sessões novas, chaves que sumiram, [(chave, PD novo)] das que ganharam/trocaram PD)."""
    seen, new, pd_upd = set(), [], []
    for r in rows:
        if not r["ipv4"] and not r["pd"]:
            continue
        k = skey(r)
        seen.add(k)
        o = open_keys.get(k)
        if o is None:
            new.append(r)
        elif r["pd"] and r["pd"] not in (o.get("pds") or []):
            pd_upd.append((k, r["pd"]))
    gone = [k for k in open_keys if k not in seen]
    return new, gone, pd_upd


def plausible_start(start: Optional[datetime], now: datetime, lower: Optional[datetime]) -> Optional[datetime]:
    """Hora de entrada lida no BNG só vale se fizer sentido (relógio do BNG errado não vira registro errado)."""
    start, now, lower = aw(start), aw(now), aw(lower)
    if not start:
        return None
    if start > now + timedelta(minutes=5) or start < now - timedelta(days=400):
        return None
    if lower and start < lower - timedelta(minutes=2):
        return None                       # "entrou antes da leitura anterior" sem estar nela: não confere (2 min = relógios)
    return start


# ---------- busca ----------
def ip_kind(ip: str) -> Optional[str]:
    try:
        a = ipaddress.ip_address(ip.strip())
    except ValueError:
        return None
    if a.version == 6:
        return "ipv6"
    if _private(str(a)):
        return "ipv4-private"
    return "ipv4-public"


def v6_candidates(ip: str) -> List[str]:
    """Prefixos (/32 a /64) que contêm o endereço: a busca acha o PD de qualquer tamanho com um `$in`."""
    a = ipaddress.IPv6Address(ip.strip())
    return [str(ipaddress.IPv6Network((int(a) >> (128 - p) << (128 - p), p))) for p in range(32, 65)]


def session_match(s: dict, t: datetime) -> Optional[str]:
    """'certo' (o IP era dele naquele instante), 'margem' (entre duas leituras) ou None."""
    s = {k: aw(v) for k, v in s.items()}
    t = aw(t)
    lower = s.get("start") if s.get("start_exact") else s.get("prev_poll")
    last = s.get("last_seen") or s.get("first_seen")
    upper = s.get("end_seen")
    if lower and t < lower:
        return None
    if upper and t > upper:
        return None
    if s.get("start_exact") and last and s["start"] <= t <= last:
        return "certo"
    if not s.get("start_exact") and s.get("first_seen") and last and s["first_seen"] <= t <= last:
        return "certo"
    if not upper and t >= (s.get("start") or s.get("first_seen")):
        return "certo"                    # sessão ainda aberta
    return "margem"


# ---------- A10: blocos de portas pelo syslog ----------
_FREE = re.compile(r"(free|freed|releas|dealloc|delet|remov|expir|withdraw)", re.I)
_ALLOC = re.compile(r"(alloc|creat|assign|add|new|reserv)", re.I)
_IPV4 = r"(\d{1,3}(?:\.\d{1,3}){3})"


_INSIDE = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10")]


def _private(ip: str) -> bool:
    """Endereço interno de cliente (RFC 1918 + CGNAT 100.64/10)."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return a.version == 4 and any(a in n for n in _INSIDE)


def _reserved(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return True
    return a.is_multicast or a.is_loopback or a.is_unspecified or ip.startswith(("0.", "255."))


# A10 ACOS (LSN, log sem lote): "NAT-OTR-T: 100.64.16.193 -> 203.0.113.148:22528,23039"
#   NAT-<x>TR-<proto>: O = bloco aberto (alocado); F/C/D/R = liberado; proto T = TCP, U = UDP, I = ICMP
_A10_TR = re.compile(r"NAT-([A-Z])TR-([A-Z])\s*:\s*(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?\s*->\s*(\d{1,3}(?:\.\d{1,3}){3})\s*:\s*(\d{1,5})\s*[,\-~]\s*(\d{1,5})", re.I)
_A10_ACT = {"O": "alloc", "F": "free", "C": "free", "D": "free", "R": "free"}
# "NAT-GRE-C: 100.64.5.150:54262 -> 203.0.113.49:25126" (sessão de um protocolo com porta única): C = criada, F/D = liberada
_A10_PS = re.compile(r"NAT-(GRE|TCP|UDP|ICMP|ESP|PPTP|[A-Z]{2,5})-([A-Z])\s*:\s*(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?\s*->\s*(\d{1,3}(?:\.\d{1,3}){3})\s*:\s*(\d{1,5})(?:\s*[,\-~]\s*(\d{1,5}))?", re.I)
_A10_PS_ACT = {"C": "alloc", "A": "alloc", "O": "alloc", "F": "free", "D": "free", "R": "free"}
_A10_PROTO = {"T": "TCP", "U": "UDP", "I": "ICMP"}


def parse_cgn_line(msg: str) -> Optional[dict]:
    """Mensagem de alocação/liberação de bloco de portas do A10 -> {action, proto, inside, nat_ip, p1, p2}.

    Tolerante ao formato: procura o IP interno (100.64/10 ou privado), o IP público com a faixa de portas
    (IP:ini-fim, IP:porta, "port(s) ini-fim" / "ini - fim") e a ação pelas palavras (alloc/free...)."""
    m = msg or ""
    t = _A10_TR.search(m)
    if t:
        act = _A10_ACT.get(t.group(1).upper())
        p1, p2 = int(t.group(5)), int(t.group(6))
        # o lado de dentro é o que vem antes do "->", seja qual for a faixa (há rede usando 100.133.x, fora do 100.64/10)
        if not act or not (0 < p1 <= p2 <= 65535) or _reserved(t.group(3)) or _reserved(t.group(4)):
            return None
        return {"action": act, "proto": _A10_PROTO.get(t.group(2).upper(), t.group(2).upper()), "inside": t.group(3), "nat_ip": t.group(4), "p1": p1, "p2": p2}
    t = _A10_PS.search(m)
    if t and not re.match(r"[A-Z]TR$", t.group(1), re.I):
        act = _A10_PS_ACT.get(t.group(2).upper())
        p1 = int(t.group(5))
        p2 = int(t.group(6)) if t.group(6) else p1
        if not act or not (0 < p1 <= p2 <= 65535) or _reserved(t.group(3)) or _reserved(t.group(4)):
            return None
        return {"action": act, "proto": t.group(1).upper(), "inside": t.group(3), "nat_ip": t.group(4), "p1": p1, "p2": p2}
    act = "free" if _FREE.search(m) else "alloc" if _ALLOC.search(m) else None
    if not act:
        return None
    ips = re.findall(_IPV4, m)
    inside = next((i for i in ips if _private(i)), None)
    nat = next((i for i in ips if not _private(i) and not _reserved(i)), None)
    if not inside or not nat:
        return None
    p1 = p2 = None
    r = re.search(re.escape(nat) + r"\s*[:/]\s*(\d{1,5})(?:\s*[-~,]\s*(\d{1,5}))?", m)
    if not r:
        r = re.search(r"(?:ports?|port-range|port_range|range)\s*[:=]?\s*\(?\s*(\d{1,5})(?:\s*[-~]\s*|\s+to\s+)(\d{1,5})", m, re.I)
    if not r:
        r = re.search(r"(?<![\d.:])(\d{3,5})\s*[-~]\s*(\d{3,5})(?![\d.])", m)
    if r:
        p1 = int(r.group(1))
        p2 = int(r.group(2)) if r.lastindex and r.lastindex >= 2 and r.group(2) else p1
    if p1 is None or not (0 < p1 <= p2 <= 65535):
        return None
    pr = re.search(r"\b(TCP|UDP|ICMP)\b", m, re.I)
    return {"action": act, "proto": pr.group(1).upper() if pr else "", "inside": inside, "nat_ip": nat, "p1": p1, "p2": p2}


def block_match(b: dict, t: datetime) -> bool:
    t = aw(t)
    return aw(b["alloc_at"]) <= t and (b.get("free_at") is None or t <= aw(b["free_at"]))
