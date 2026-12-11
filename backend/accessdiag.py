"""Rede de Acesso: leitura das saídas de OLT/BNG e diagnóstico do cliente (ONU + sessão PPPoE).

Funções puras (sem rede): o servidor roda os comandos e passa o texto para cá.
"""
import re
from collections import Counter
from datetime import datetime, timedelta
from typing import Dict, List, Optional

# ----------------------------------------------------------------------------------------------- OLT ZTE
_TS = r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})"
_HIST = re.compile(rf"^\s*\d+\s+{_TS}\s+{_TS}\s*(\S*)\s*$", re.M)


def _dt(s: str) -> Optional[datetime]:
    if not s or s.startswith("0000"):
        return None
    try:
        return datetime.strptime(s, "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None


def parse_zte_history(text: str) -> List[dict]:
    """Tabela Authpass Time / OfflineTime / Cause do `show gpon onu detail-info` (mais recente primeiro)."""
    rows = []
    for up, down, cause in _HIST.findall(text or ""):
        u, d = _dt(up), _dt(down)
        if not u and not d:
            continue
        rows.append({"up": u, "down": d, "cause": cause or ""})
    rows.sort(key=lambda r: (r["up"] or r["down"] or datetime.min), reverse=True)
    return rows


def parse_zte_detail_extra(text: str) -> dict:
    g = lambda k: (re.search(rf"^\s*{k}\s*:\s*(.*?)\s*$", text or "", re.M | re.I) or [None, ""])[1]     # noqa: E731
    dist = re.search(r"(\d+)\s*m", g("ONU Distance"))
    dur = g("Online Duration")
    hms = re.match(r"(\d+)h\s*(\d+)m\s*(\d+)s", dur or "")
    return {"distance_m": int(dist.group(1)) if dist else None, "online_s": (int(hms.group(1)) * 3600 + int(hms.group(2)) * 60 + int(hms.group(3))) if hms else None,
            "phase": g("Phase state").lower(), "state": g("State").lower(), "type": g("Type"), "sn": g("Serial number"), "name": g("Name"),
            "description": g("Description")}


def parse_zte_attenuation(text: str) -> dict:
    """`show pon power attenuation`: up = OLT Rx / ONU Tx; down = OLT Tx / ONU Rx."""
    out = {}
    t = text or ""
    m = re.search(r"up\s+Rx\s*:\s*(-?\d+(?:\.\d+)?)\(dbm\)\s+Tx\s*:\s*(-?\d+(?:\.\d+)?)\(dbm\)\s+(-?\d+(?:\.\d+)?)\(dB\)", t, re.I)
    if m:
        out.update(olt_rx=float(m.group(1)), onu_tx=float(m.group(2)), up_att=float(m.group(3)))
    m = re.search(r"down\s+Tx\s*:\s*(-?\d+(?:\.\d+)?)\(dbm\)\s+Rx\s*:\s*(-?\d+(?:\.\d+)?)\(dbm\)\s+(-?\d+(?:\.\d+)?)\(dB\)", t, re.I)
    if m:
        out.update(olt_tx=float(m.group(1)), onu_rx=float(m.group(2)), down_att=float(m.group(3)))
    return out


def parse_zte_state(text: str) -> List[dict]:
    """`show gpon onu state gpon-olt_1/x/x`."""
    out = []
    for m in re.finditer(r"^\s*(\d+)/(\d+)/(\d+):(\d+)\s+(\S+)\s+(\S+)\s+(\S+)", text or "", re.M):
        out.append({"slot": int(m.group(2)), "pon": int(m.group(3)), "onu": int(m.group(4)), "admin": m.group(5).lower(),
                    "omcc": m.group(6).lower(), "phase": m.group(7).lower(), "off": m.group(7).lower() != "working"})
    return out


# ----------------------------------------------------------------------------------------------- OLT Huawei
def parse_hw_optical(text: str) -> dict:
    """`display ont optical-info P O` (dentro de interface gpon F/S)."""
    def f(k):
        m = re.search(rf"^\s*{k}\s*:\s*(-?\d+(?:\.\d+)?)", text or "", re.M | re.I)
        return float(m.group(1)) if m else None
    out = {"onu_rx": f(r"Rx optical power\(dBm\)"), "onu_tx": f(r"Tx optical power\(dBm\)"), "olt_rx": f(r"OLT Rx ONT optical power\(dBm\)")}
    return {k: v for k, v in out.items() if v is not None}


def parse_hw_ont_extra(text: str) -> dict:
    g = lambda k: (re.search(rf"^\s*{k}\s*:\s*(.*?)\s*$", text or "", re.M | re.I) or [None, ""])[1]     # noqa: E731
    dist = re.search(r"(\d+)", g(r"ONT distance\(m\)"))
    return {"distance_m": int(dist.group(1)) if dist else None, "last_up": g("Last up time"), "last_down": g("Last down time"),
            "cause": g("Last down cause"), "run": g("Run state").lower()}


# ----------------------------------------------------------------------------------------------- BNG
def _kv(text: str) -> Dict[str, str]:
    out = {}
    for ln in (text or "").splitlines():
        # "Chave   : valor" (o separador tem espaço antes; chaves como "Online time (h:min:sec)" têm ':' dentro)
        m = re.match(r"^\s*([A-Za-z][^:]*?(?:\([^)]*\))?)\s+:\s?(.*?)\s*$", ln) or re.match(r"^\s*([A-Za-z][\w\s\-/().,&+]*?)\s*:\s*(.*?)\s*$", ln)
        if m and m.group(1).strip().lower() not in out:
            out[m.group(1).strip().lower()] = m.group(2)
    return out


def _hms(s: str) -> Optional[int]:
    m = re.match(r"^\s*(\d+):(\d{1,2}):(\d{1,2})\s*$", s or "")
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) if m else None


def _hilo(s: str) -> Optional[int]:
    m = re.match(r"^\(\s*(\d+)\s*,\s*(\d+)\s*\)$", (s or "").strip())
    return int(m.group(1)) * (1 << 32) + int(m.group(2)) if m else None


def _int0(s) -> Optional[int]:
    m = re.match(r"\s*(\d+)", s or "")
    return int(m.group(1)) if m else None


def parse_bng_huawei(text: str) -> Optional[dict]:
    """`display access-user username X verbose` (NE8000/ME60). None = usuário não está online."""
    kv = _kv(text)
    if not kv.get("user name"):
        return None
    vlan = kv.get("user access pevlan/cevlan", "")
    return {
        "online": True, "user": kv.get("user name"), "domain": kv.get("domain name", ""), "index": _int0(kv.get("user access index")),
        "interface": kv.get("user access interface", ""), "phys": kv.get("user access physical interface", ""),
        "vlan": vlan.replace("/-", "").strip(), "mac": kv.get("user mac", ""), "ip": kv.get("user ip address", "").split("(")[0].strip(),
        "ipv6_pd": kv.get("user ipv6 pd prefix", "").split("(")[0].strip("- ") or "",
        "ipv6_lan": kv.get("user ipv6 ndra prefix", "").split("(")[0].strip("- ") or "", "auth_ip_type": kv.get("user authen ip type", ""),
        "start": kv.get("access start time", ""), "uptime_s": _hms(kv.get("online time (h:min:sec)", "")),
        "authen": kv.get("authen result", ""), "acct": kv.get("accounting state", ""), "radius": kv.get("radius-server-template", ""),
        "mtu": int(kv["mtu"]) if kv.get("mtu", "").isdigit() else None,
        "speed_kbyte_min": _int0(kv.get("realtime speed")),
        "speed_in_kbyte_min": _int0(kv.get("realtime speed inbound")), "speed_out_kbyte_min": _int0(kv.get("realtime speed outbound")),
        "user_group": kv.get("user-group", "").strip("- "), "gateway": kv.get("user gateway address", ""),
        "up_bytes": _hilo(kv.get("up bytes number(high,low)")), "down_bytes": _hilo(kv.get("down bytes number(high,low)")),
        "dns": [x for x in (kv.get("user primary-dns"), kv.get("user secondary-dns")) if x and x != "-"],
    }


def parse_bng_juniper(text: str, now: Optional[datetime] = None) -> Optional[dict]:
    """`show subscribers user-name X extensive` (MX)."""
    kv = _kv(text)
    if not kv.get("user name"):
        return None
    login = kv.get("login time", "")
    start = _dt(login[:19]) if re.match(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", login) else None
    now = now or datetime.now()
    tz = login[19:].strip().upper()           # hora do BNG: ajusta o "agora" (em horário de Brasília) para o fuso que ele mostra
    now = now + timedelta(hours={"BRT": 0, "-03": 0, "AMT": -1, "-04": -1, "ACT": -2, "UTC": 3, "GMT": 3, "FNT": 1}.get(tz, 0))
    plan = re.sub(r"[-_]?(UP|DOWN|IN|OUT)$", "", kv.get("ipv4 input filter name", "").split("-pp0")[0], flags=re.I)
    return {
        "online": (kv.get("state", "active").lower() == "active"), "user": kv.get("user name"), "ip": kv.get("ip address", ""),
        "ipv6_pd": kv.get("ipv6 prefix", ""), "ipv6_lan": kv.get("ipv6 user prefix", ""), "mac": kv.get("mac address", ""),
        "interface": kv.get("interface", ""), "phys": kv.get("underlying interface", ""), "vlan": kv.get("vlan id", ""),
        "start": login, "uptime_s": int((now - start).total_seconds()) if start and now >= start else None,
        "auth_ip_type": "ipv4/ipv6" if kv.get("ipv6 prefix") or kv.get("ipv6 user prefix") else "ipv4",
        "plan": plan, "pool": kv.get("ip address pool", ""), "radius": "", "authen": "",
        "dns": [x for x in (kv.get("primary dns address"), kv.get("secondary dns address")) if x],
    }


def parse_bng_generic(text: str, vendor: str) -> Optional[dict]:
    """Juniper/MikroTik/Cisco: leitura por chave (melhor esforço até termos saídas reais desses modelos)."""
    t = text or ""
    if vendor == "mikrotik":
        if not re.search(r"name=", t):
            return None
        g = lambda k: (re.search(rf"\b{k}=\"?([^\s\"]+)", t) or [None, ""])[1]     # noqa: E731
        up = g("uptime")
        secs = 0
        for n, u in re.findall(r"(\d+)([wdhms])", up):
            secs += int(n) * {"w": 604800, "d": 86400, "h": 3600, "m": 60, "s": 1}[u]
        return {"online": True, "user": g("name"), "ip": g("address"), "mac": g("caller-id"), "interface": g("service"),
                "uptime_s": secs or None, "vlan": "", "ipv6_pd": ""}
    kv = _kv(t)
    user = kv.get("user name") or kv.get("username") or kv.get("user-name")
    if not user:
        return None
    up = kv.get("login time") or kv.get("uptime") or kv.get("session up time") or ""
    return {"online": True, "user": user, "ip": kv.get("ip address") or kv.get("ipv4 address") or "", "mac": kv.get("mac address") or "",
            "interface": kv.get("interface") or kv.get("underlying interface") or "", "vlan": kv.get("vlan id") or kv.get("stacked vlan id") or "",
            "uptime_s": _hms(up), "start": up, "ipv6_pd": ""}


BNG_CMD = {
    "huawei": "display access-user username {u} verbose",
    "juniper": "show subscribers user-name {u} extensive",
    "mikrotik": '/ppp active print detail without-paging where name="{u}"',
    "cisco": "show subscriber session username {u} detail",
}
BNG_FAIL_CMD = {"huawei": "display aaa online-fail-record username {u}", "juniper": "", "mikrotik": "", "cisco": ""}
BNG_OFF_CMD = {"huawei": "display aaa offline-record username {u}", "juniper": "", "mikrotik": "", "cisco": ""}


def parse_reasons(text: str) -> List[dict]:
    """Registros de falha/queda do AAA Huawei: horário + motivo (melhor esforço)."""
    out = []
    cur: dict = {}
    for ln in (text or "").splitlines():
        m = re.match(r"^\s*(?:User\s+)?(?:online|offline|access)?\s*(?:fail\s+)?time\s*:\s*(.+?)\s*$", ln, re.I)
        if m:
            if cur.get("reason"):
                out.append(cur)
                cur = {}
            cur["time"] = m.group(1)
            continue
        m = re.match(r"^\s*(?:User\s+)?(?:online\s+fail|offline|fail|cut)\s+reason\s*:\s*(.+?)\s*$", ln, re.I)
        if m:
            cur["reason"] = m.group(1)
    if cur.get("reason"):
        out.append(cur)
    return out[-10:]


# ----------------------------------------------------------------------------------------------- diagnóstico
LOS_CAUSES = ("los", "losi", "lofi", "lof", "lobi", "loami", "sufi")


def cause_kind(c: str) -> str:
    c = (c or "").lower().replace("-", "").replace("_", "")
    if "dying" in c or "dyinggasp" in c or "power" in c:
        return "energia"
    if any(c.startswith(x) for x in LOS_CAUSES) or "los" in c or "lof" in c:
        return "fibra"
    if not c:
        return ""
    return "outro"


def history_stats(rows: List[dict], now: datetime) -> dict:
    out = {}
    for days in (1, 7, 30):
        since = now - timedelta(days=days)
        c = Counter(cause_kind(r["cause"]) or "outro" for r in rows if r.get("down") and r["down"] >= since)
        out[f"d{days}"] = dict(c)
    return out


def _f(sev, title, detail="", action=""):
    return {"sev": sev, "title": title, "detail": detail, "action": action}


def diagnose(onu: Optional[dict], power: dict, history: List[dict], neighbors: dict, bng: Optional[dict],
             now: datetime, thresholds: Optional[dict] = None) -> dict:
    """Junta ONU, sinal, histórico de quedas, vizinhos da PON e sessão PPPoE num veredito para o suporte.

    onu: {"off": bool, "cause": str, "online_s": int, "distance_m": int}
    neighbors: {"total": n, "offline": n, "offline_fibra": n, "offline_energia": n, "same_window": n}
    bng: sessão (parse_bng_*) com "online", ou {"online": False, "reasons": [...]}, ou None (não consultado)
    """
    th = {"rx_warn": -25.0, "rx_bad": -27.0, "rx_hot": -8.0, "olt_rx_warn": -28.0, "olt_rx_bad": -30.0, **(thresholds or {})}
    F: List[dict] = []
    st = history_stats(history, now)
    nb = neighbors or {}
    if onu is not None and onu.get("off"):
        kind = cause_kind(onu.get("cause"))
        many = nb.get("same_window", 0) >= 3
        if kind == "fibra":
            if many:
                F.append(_f("bad", f"Sem sinal óptico, junto com {nb['same_window']} vizinhos da mesma PON",
                            "Várias ONUs da PON perderam a luz no mesmo intervalo.", "Provável rompimento/caixa: abrir chamado de rede (não é o cliente)."))
            else:
                F.append(_f("bad", "Sem sinal óptico só neste cliente (LOS)",
                            "Os vizinhos da PON estão online.", "Drop/conector do cliente, fibra dobrada ou cordão desconectado da ONU: visita técnica."))
        elif kind == "energia":
            if many and nb.get("offline_energia", 0) >= 3:
                F.append(_f("warn", f"ONU desligada por falta de energia (e mais {nb['same_window']} vizinhos)",
                            "Dying gasp em várias ONUs ao mesmo tempo.", "Queda de energia na região: aguardar a concessionária."))
            else:
                F.append(_f("warn", "ONU desligada por falta de energia (dying gasp)",
                            "A ONU avisou que perdeu a alimentação.", "Cliente sem luz, ONU desligada da tomada ou fonte com defeito."))
        else:
            F.append(_f("bad", f"ONU offline ({onu.get('cause') or 'motivo não informado'})", "", "Conferir no local."))
    elif onu is not None:
        rx = power.get("onu_rx")
        if rx is not None:
            if rx < th["rx_bad"]:
                F.append(_f("bad", f"Sinal recebido pela ONU muito baixo: {rx} dBm", f"Limite {th['rx_bad']} dBm.",
                            "Conector sujo/emenda ruim/curvatura: limpar conectores e medir com power meter."))
            elif rx < th["rx_warn"]:
                F.append(_f("warn", f"Sinal da ONU no limite: {rx} dBm", f"Bom acima de {th['rx_warn']} dBm.", "Agendar revisão antes de virar reclamação."))
            elif rx > th["rx_hot"]:
                F.append(_f("warn", f"Sinal alto demais na ONU: {rx} dBm", "Pode saturar o receptor.", "Conferir se está sem splitter/atenuador."))
        orx = power.get("olt_rx")
        if orx is not None:
            if orx < th["olt_rx_bad"]:
                F.append(_f("bad", f"OLT recebe a ONU muito fraca: {orx} dBm", "Sentido de subida (ONU → OLT).", "ONU com laser fraco ou fibra ruim: trocar ONU/revisar drop."))
            elif orx < th["olt_rx_warn"]:
                F.append(_f("warn", f"OLT recebe a ONU fraca: {orx} dBm", "Sentido de subida.", "Acompanhar; se cair mais, revisar."))
        if power.get("up_att") and power.get("down_att") and abs(power["up_att"] - power["down_att"]) > 4:
            F.append(_f("warn", "Diferença grande entre subida e descida",
                        f"Atenuação subida {power['up_att']} dB × descida {power['down_att']} dB.", "Típico de ONU com laser fraco."))
        if onu.get("online_s") is not None and onu["online_s"] < 3600:
            F.append(_f("info", f"ONU voltou há pouco ({onu['online_s'] // 60} min)", "", ""))
        if (onu.get("distance_m") or 0) > 20000:
            F.append(_f("warn", f"ONU longe: {onu['distance_m'] / 1000:.1f} km", "", ""))
    d7 = st.get("d7", {})
    if d7.get("fibra", 0) >= 3:
        F.append(_f("warn", f"{d7['fibra']} quedas por sinal (LOS/LOF) nos últimos 7 dias",
                    "Fibra/conector instável.", "Revisar drop, conectores e caixa; ver se outros da PON também caem."))
    if d7.get("energia", 0) >= 3:
        F.append(_f("warn", f"{d7['energia']} quedas por energia nos últimos 7 dias",
                    "A ONU desliga com frequência.", "Fonte da ONU, tomada/estabilizador ou rede elétrica do cliente."))
    if nb.get("total") and nb.get("offline", 0) >= max(3, nb["total"] // 2) and not (onu or {}).get("off"):
        F.append(_f("warn", f"A PON está com {nb['offline']} de {nb['total']} ONUs fora", "O cliente está online, mas a PON tem problema.", "Ver o painel GPON."))
    if bng is not None:
        if bng.get("online"):
            up = bng.get("uptime_s")
            if up is not None and up < 600:
                F.append(_f("info", f"PPPoE reconectou há {up // 60} min", "", ""))
            if "ipv6" in (bng.get("auth_ip_type") or "") and not bng.get("ipv6_pd"):
                F.append(_f("warn", "Sessão sem prefixo IPv6 (PD)", "O RADIUS autorizou IPv6, mas o roteador não pegou prefixo.", "Ver IPv6/DHCPv6-PD no roteador do cliente."))
            if bng.get("mtu") and bng["mtu"] < 1480:
                F.append(_f("warn", f"MTU baixo na sessão: {bng['mtu']}", "", "Conferir MTU/MRU do roteador."))
            if bng.get("authen") and bng["authen"].lower() != "success":
                F.append(_f("warn", f"Autenticação: {bng['authen']}", "", ""))
        else:
            if onu is not None and not onu.get("off"):
                rs = bng.get("reasons") or []
                why = f" Último motivo: {rs[-1]['reason']}." if rs else ""
                F.append(_f("bad", "ONU online, mas o PPPoE não está conectado",
                            "A parte óptica está ok; o problema é na autenticação ou no roteador." + why,
                            "Ver usuário/senha no roteador, bloqueio financeiro no IXC e se o roteador está discando."))
            elif onu is None:
                F.append(_f("warn", "PPPoE não está conectado em nenhum BNG", "", "Sem ONU localizada para cruzar."))
    sev_rank = {"bad": 0, "warn": 1, "info": 2}
    F.sort(key=lambda x: sev_rank.get(x["sev"], 3))
    worst = F[0]["sev"] if F else "ok"
    if worst == "info" or not F:
        headline = "Cliente sem problema aparente na fibra e no PPPoE." if bng and bng.get("online") else "Sem problema aparente na fibra."
        status = "ok"
    else:
        headline, status = F[0]["title"], worst
    return {"status": status, "headline": headline, "findings": F, "history_stats": st}


def classify_outage(causes: List[str]) -> dict:
    """Queda em massa numa PON: o que as ONUs que caíram disseram."""
    kinds = Counter(cause_kind(c) or "outro" for c in causes if c is not None)
    n = sum(kinds.values())
    if not n:
        return {"kind": "desconhecido", "label": "motivo não identificado", "counts": {}}
    if kinds["fibra"] / n >= 0.6:
        return {"kind": "fibra", "label": "possível rompimento de fibra (ONUs em LOS)", "counts": dict(kinds)}
    if kinds["energia"] / n >= 0.6:
        return {"kind": "energia", "label": "falta de energia na região (ONUs em dying gasp)", "counts": dict(kinds)}
    return {"kind": "misto", "label": "causas misturadas (sinal e energia)", "counts": dict(kinds)}


def rogue_suspect(flaps: List[tuple], total: int, now_ts: float, window_s: int = 3600) -> Optional[dict]:
    """ONU com defeito (rogue) emitindo luz fora de hora derruba ONUs aleatórias da PON: muitas ONUs diferentes
    caindo e voltando em pouco tempo, sem queda em massa. flaps = [(timestamp, onu)]."""
    recent = {o for ts, o in flaps if now_ts - ts <= window_s}
    need = max(4, int(total * 0.25)) if total else 4
    if len(recent) >= need:
        return {"onus": sorted(recent), "count": len(recent), "need": need}
    return None


_LOS_PHASES = ("los", "losi", "lof", "lofi")


def rogue_pattern(onus: List[dict], now_ts: float, recent_s: int = 3600, min_down: int = 3) -> Optional[dict]:
    """Assinatura de ONU rogue: só UMA ONU continua de pé e todas as outras que caíram há pouco estão em LOS/LOFi
    (a rogue ilumina fora de hora e as vizinhas perdem o sinal; ela mesma segue online).
    Queda de energia (dying gasp) ou mistura de motivos não conta. ONUs que já estavam fora antes (cliente
    cancelado, ONU desligada há dias) são ignoradas."""
    from datetime import datetime as _dt
    up = [o for o in onus if not o.get("off")]
    if len(up) != 1:
        return None
    recent = []
    for o in onus:
        if not o.get("off"):
            continue
        try:
            ts = _dt.fromisoformat(str(o.get("down_since"))).timestamp()
        except (TypeError, ValueError):
            continue
        if now_ts - ts <= recent_s:
            recent.append(o)
    if len(recent) < min_down:
        return None
    if any((o.get("phase") or "").lower() not in _LOS_PHASES for o in recent):
        return None                      # dying gasp, offline sem motivo etc.: não é a assinatura de rogue
    s = up[0]
    return {"suspect": s.get("onu"), "suspect_name": s.get("name") or s.get("description") or "", "suspect_sn": s.get("sn") or "",
            "onus": sorted(o.get("onu") for o in recent), "count": len(recent)}


def merge_findings(diag: dict, extra: List[dict]) -> dict:
    """Junta achados de outra fonte (ex.: CGNAT) e recalcula o veredito."""
    F = list(diag.get("findings") or []) + list(extra or [])
    rank = {"bad": 0, "warn": 1, "info": 2}
    F.sort(key=lambda x: rank.get(x["sev"], 3))
    worst = F[0]["sev"] if F else "ok"
    if worst in ("bad", "warn"):
        return {**diag, "findings": F, "status": worst, "headline": F[0]["title"]}
    return {**diag, "findings": F}


def hw_list_line(text: str, login: str) -> Optional[dict]:
    """Uma linha do `display access-user ... | include <login>` (ID, nome, interface, IP, MAC) vira uma sessão resumida."""
    low = (login or "").lower()
    for m in re.finditer(r"^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+|-)\s+([0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4})", text or "", re.M | re.I):
        name = m.group(2)
        if name.lower() == low or name.lower().split("@")[0] == low:
            ip = m.group(4) if m.group(4) != "-" else ""
            return {"online": True, "user": name, "index": int(m.group(1)), "interface": m.group(3), "ip": ip, "mac": m.group(5),
                    "brief": True, "vlan": "", "ipv6_pd": "", "uptime_s": None, "start": "", "up_bytes": None, "down_bytes": None}
    return None


def hw_ids_for(text: str, login: str) -> List[int]:
    """Linhas do `display access-user | include <login>`: ID do usuário (1ª coluna) quando o nome bate (com ou sem @domínio)."""
    out = []
    low = (login or "").lower()
    for m in re.finditer(r"^\s*(\d+)\s+(\S+)\s", text or "", re.M):
        name = m.group(2).lower()
        if name == low or name.split("@")[0] == low:
            out.append(int(m.group(1)))
    return list(dict.fromkeys(out))[:3]


# ----- PPPoE -> ONU pelo MAC (o MAC que o BNG vê é aprendido pela OLT na porta da ONU) -----
def mac_hex(mac: str) -> str:
    h = re.sub(r"[^0-9a-f]", "", (mac or "").lower())
    return h if len(h) == 12 else ""


def mac_fmt(mac: str, style: str) -> str:
    h = mac_hex(mac)
    if not h:
        return ""
    if style == "dot":                    # ZTE: d401.c37d.9668
        return f"{h[0:4]}.{h[4:8]}.{h[8:12]}"
    if style == "dash":                   # Huawei: d401-c37d-9668
        return f"{h[0:4]}-{h[4:8]}-{h[8:12]}"
    return ":".join(h[i:i + 2] for i in range(0, 12, 2))


def parse_mac_location(text: str, mac: str) -> Optional[dict]:
    """Acha a ONU onde a OLT aprendeu o MAC. ZTE: gpon-onu_1/2/3:14, gpon_onu-1/2/3:14 ou vport-1/2/3.14:1.
    Huawei (display mac-address / display location): F/S/P e o ONT-ID na mesma linha ou em linhas 'F/S/P' e 'ONT-ID'."""
    h = mac_hex(mac)
    if not h or not text:
        return None
    lines = text.splitlines()
    for ln in lines:
        flat = re.sub(r"[^0-9a-f]", "", ln.lower())
        if h not in flat:
            continue
        m = re.search(r"gpon[-_]onu[-_](\d+)/(\d+)/(\d+):(\d+)", ln, re.I) or re.search(r"vport-(\d+)/(\d+)/(\d+)\.(\d+):\d+", ln, re.I)
        if m:
            vl = re.search(r"\b(\d{1,4})\b\s+(?:dynamic|static|Dynamic)", ln)
            return {"vendor": "zte", "slot": int(m.group(2)), "pon": int(m.group(3)), "onu": int(m.group(4)), "vlan": int(vl.group(1)) if vl else None}
        m = re.search(r"\b(\d+)\s*/\s*(\d+)\s*/\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", ln)     # Huawei: F /S /P  VPI(ONT)  VCI(GEM)  VLAN
        if m:
            return {"vendor": "huawei", "frame": int(m.group(1)), "slot": int(m.group(2)), "pon": int(m.group(3)), "onu": int(m.group(4)), "vlan": int(m.group(6))}
    # display location: campos em linhas separadas
    fsp = re.search(r"F\s*/\s*S\s*/\s*P\s*:\s*(\d+)\s*/\s*(\d+)\s*/\s*(\d+)", text, re.I)
    ont = re.search(r"ONT[- ]?ID\s*:\s*(\d+)", text, re.I)
    if fsp and ont and h in re.sub(r"[^0-9a-f]", "", text.lower()):
        return {"vendor": "huawei", "frame": int(fsp.group(1)), "slot": int(fsp.group(2)), "pon": int(fsp.group(3)), "onu": int(ont.group(1)), "vlan": None}
    return None


# ----- índice de logins PPPoE (para achar o cliente por parte do nome) -----
BNG_LIST_CMD = {
    "huawei": "display access-user user-type pppoe",
    "juniper": "show subscribers client-type pppoe",
    "mikrotik": "/ppp active print terse without-paging",
}
_MAC_ANY = r"([0-9a-f]{4}[-.][0-9a-f]{4}[-.][0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})"


def parse_login_list(text: str, vendor: str) -> List[dict]:
    """Lista de sessões PPPoE do BNG → [{user, ip, mac, interface}] (só o que cada linha tiver)."""
    out = []
    t = text or ""
    if vendor == "huawei":
        for m in re.finditer(r"^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+|-)\s+" + _MAC_ANY, t, re.M | re.I):
            out.append({"user": m.group(2), "interface": m.group(3), "ip": "" if m.group(4) == "-" else m.group(4), "mac": m.group(5)})
    elif vendor == "mikrotik":
        for line in t.splitlines():
            n = re.search(r"\bname=(\"[^\"]+\"|\S+)", line)
            if not n:
                continue
            ip = re.search(r"\baddress=(\d+\.\d+\.\d+\.\d+)", line)
            mac = re.search(r"\bcaller-id=" + _MAC_ANY, line, re.I)
            out.append({"user": n.group(1).strip('"'), "interface": "", "ip": ip.group(1) if ip else "", "mac": mac.group(1) if mac else ""})
    elif vendor == "juniper":
        # Interface  IP Address/VLAN ID  User Name  LS:RI
        for m in re.finditer(r"^(\S+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s+\S+\s*$", t, re.M):
            out.append({"user": m.group(3), "interface": m.group(1), "ip": m.group(2), "mac": ""})
    seen, res = set(), []
    for r in out:
        k = r["user"].lower()
        if k in seen or k in ("username", "user-name"):
            continue
        seen.add(k)
        res.append(r)
    return res
