"""Painéis de operação (NOC): telas montadas com blocos (indicadores, clientes no BNG, OLTs/PONs, incidentes,
equipamentos e gráficos de tráfego), vistas no BastiON ou por link público sem login (TV, celular).

Aqui ficam as partes sem banco: validação do painel, leitura da contagem de clientes do BNG e o motivo de queda
de uma PON. O servidor junta os dados."""
import re
import uuid
from typing import Dict, List, Optional


class PanelError(ValueError):
    pass


WIDGETS = {
    "kpis": "Indicadores (números grandes)",
    "bng": "Clientes no BNG",
    "olts": "OLTs: ONUs online por OLT",
    "pons": "PONs com queda (energia ou rompimento)",
    "incidents": "Incidentes ativos",
    "devices": "Equipamentos (estado, latência e perda)",
    "traffic": "Gráfico de tráfego (de um dashboard)",
    "dashboards": "Dashboards inteiros (todos os gráficos, como no Painel NOC)",
}
KPI_ITEMS = {
    "devices": "Equipamentos online", "incidents": "Problemas ativos", "onus": "ONUs online", "bng": "Assinantes PPPoE",
    "pons": "PONs com queda", "avail_down": "Fora no mapa de disponibilidade", "traffic": "Tráfego (de um dashboard)",
}
WIDTHS = (3, 4, 6, 8, 12)          # colunas de 12


def _ids(v, n=50) -> List[str]:
    return [str(x)[:64] for x in (v or []) if str(x).strip()][:n]


def clean_widget(w: dict) -> dict:
    t = w.get("type")
    if t not in WIDGETS:
        raise PanelError(f"Bloco desconhecido: {t}")
    try:
        width = int(w.get("w") or 12)
    except (TypeError, ValueError):
        width = 12
    width = min(WIDTHS, key=lambda x: abs(x - width))
    o = w.get("opts") or {}
    opts: Dict = {}
    if t == "kpis":
        opts["items"] = [i for i in (o.get("items") or ["devices", "incidents", "onus", "bng", "pons"]) if i in KPI_ITEMS][:8]
        if "traffic" in opts["items"]:
            # vários indicadores de tráfego (um por gráfico); o formato antigo (um só, em "traffic") continua valendo
            raw = o.get("traffics") if isinstance(o.get("traffics"), list) else ([o["traffic"]] if o.get("traffic") else [])
            tl = []
            for t0 in raw[:12]:
                t0 = t0 or {}
                d, g = str(t0.get("dashboard_id") or "")[:64], str(t0.get("widget_id") or "")[:64]
                if d and g:
                    tl.append({"dashboard_id": d, "widget_id": g, "label": str(t0.get("label") or "").strip()[:40]})
            opts["traffics"] = tl
    if t in ("incidents",):
        opts["sources"] = [str(s)[:20] for s in (o.get("sources") or [])][:20]        # vazio = todas
        opts["min_severity"] = o.get("min_severity") if o.get("min_severity") in ("info", "low", "medium", "high", "critical") else "info"
        opts["avail"] = o.get("avail", True) is not False                              # junta o que está fora no mapa de disponibilidade
        opts["limit"] = max(5, min(200, int(o.get("limit") or 50)))
    if t == "devices":
        opts["source"] = o.get("source") if o.get("source") in ("tags", "tag", "avail", "ids") else "tags"
        opts["tags"] = [str(x).strip()[:40] for x in (o.get("tags") or []) if str(x).strip()][:30]
        opts["device_ids"] = _ids(o.get("device_ids"), 2000)
        opts["exclude_ids"] = _ids(o.get("exclude_ids"), 5000)       # tirados da seleção (em massa)
        opts["include_ids"] = _ids(o.get("include_ids"), 2000)       # colocados a mais, fora das tags/mapas
        opts["group_by_type"] = o.get("group_by_type", True) is not False
    if t == "traffic":
        opts["dashboard_id"] = str(o.get("dashboard_id") or "")[:64]
        opts["widget_id"] = str(o.get("widget_id") or "")[:64]
        opts["minutes"] = int(o.get("minutes") or 1440) if int(o.get("minutes") or 1440) in (60, 360, 1440, 10080) else 1440
        if not opts["dashboard_id"] or not opts["widget_id"]:
            raise PanelError("Escolha o dashboard e o gráfico de tráfego")
    if t == "dashboards":
        opts["dashboard_ids"] = _ids(o.get("dashboard_ids"), 20)
        m = int(o.get("minutes") or 1440) if str(o.get("minutes") or "1440").isdigit() else 1440
        opts["minutes"] = m if m in (60, 360, 1440, 10080) else 1440
        try:
            opts["cols"] = max(1, min(4, int(o.get("cols") or 0))) if o.get("cols") else 0     # 0 = automático
        except (TypeError, ValueError):
            opts["cols"] = 0
        if not opts["dashboard_ids"]:
            raise PanelError("Escolha ao menos um dashboard")
    if t in ("bng", "olts", "pons"):
        opts["only_alarms"] = bool(o.get("only_alarms"))
    if t == "pons":
        try:
            opts["max_hours"] = max(1, min(720, int(o.get("max_hours") or 72)))     # só quedas mais novas que isso
        except (TypeError, ValueError):
            opts["max_hours"] = 72
    if t in ("bng", "olts", "pons", "incidents"):
        # filtro de equipamentos do bloco (tags do BastiON + tirados/colocados); vazio = todos os da operação do painel
        opts["tags"] = [str(x).strip()[:40] for x in (o.get("tags") or []) if str(x).strip()][:30]
        opts["exclude_ids"] = _ids(o.get("exclude_ids"), 5000)
        opts["include_ids"] = _ids(o.get("include_ids"), 2000)
    if t in ("incidents", "devices", "kpis"):
        opts["avail_maps"] = _ids(o.get("avail_maps"), 50)                             # mapas de disponibilidade (vazio = todos)
    return {"id": str(w.get("id") or uuid.uuid4().hex[:10])[:20], "type": t, "title": str(w.get("title") or "").strip()[:60],
            "w": width, "opts": opts}


def clean_panel(body: dict, old: Optional[dict] = None) -> dict:
    old = old or {}
    name = str(body.get("name", old.get("name", "")) or "").strip()[:80]
    if not name:
        raise PanelError("Dê um nome ao painel")
    ws = body.get("widgets", old.get("widgets", []))
    if len(ws) > 40:
        raise PanelError("No máximo 40 blocos por painel")
    return {"name": name, "subtitle": str(body.get("subtitle", old.get("subtitle", "")) or "").strip()[:120],
            "tag": str(body.get("tag", old.get("tag", "")) or "").strip()[:40],
            "refresh_sec": max(15, min(600, int(body.get("refresh_sec", old.get("refresh_sec", 30)) or 30))),
            "widgets": [clean_widget(w) for w in ws]}


# ---------- clientes no BNG ----------
BNG_COUNT_CMDS = {
    "huawei": ["display access-user online-total", "display access-user user-type pppoe | include Total"],
    "juniper": ["show subscribers summary"],
    "mikrotik": ["/ppp active print count-only"],
    "cisco": ["show subscriber session all summary"],
}


def _num(s: str) -> int:
    return int(re.sub(r"[^\d]", "", s))


def parse_bng_count(vendor: str, text: str) -> Optional[dict]:
    """Total de assinantes (e PPPoE quando aparece) na saída do BNG. None = não achei o número."""
    t = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text or "")
    if vendor == "mikrotik":
        m = re.search(r"^\s*(\d+)\s*$", t, re.M)
        return {"total": int(m.group(1)), "pppoe": int(m.group(1))} if m else None
    if vendor == "juniper":
        tot = re.search(r"Total\s+Subscribers\s*:?\s*([\d,]+)", t, re.I)
        ppp = re.search(r"^\s*PPPoE\s*:?\s*([\d,]+)", t, re.I | re.M)
        if tot:
            return {"total": _num(tot.group(1)), "pppoe": _num(ppp.group(1)) if ppp else None}
        return None
    # Huawei / Cisco / genérico: "Total users : 10021", "The total number of online users is 10021", "total ... : N"
    best = None
    for m in re.finditer(r"(?i)total[^\n\d]{0,60}?(\d[\d,]*)", t):
        n = _num(m.group(1))
        line = t[t.rfind("\n", 0, m.start()) + 1: t.find("\n", m.end()) if t.find("\n", m.end()) >= 0 else len(t)].lower()
        if "ipv6" in line or "max" in line or "limit" in line or "license" in line:
            continue
        if best is None or n > best:
            best = n
    if best is None:
        return None
    ppp = re.search(r"(?im)^\s*pppoe[^\n\d]{0,40}?(\d[\d,]*)\s*$", t)
    return {"total": best, "pppoe": _num(ppp.group(1)) if ppp else None}


# ---------- PON caída: energia x rompimento ----------
def pon_cause(p: dict) -> dict:
    """Pelo que as ONUs fora estão dizendo agora (LOS/LOFi = sinal/fibra, dying gasp = energia)."""
    mo = (p.get("mass_open") or {}).get("cause") or {}
    los, dg, off = int(p.get("los") or 0), int(p.get("dying_gasp") or 0), int(p.get("offline") or 0)
    known = los + dg                       # só conta quem disse o motivo (ONU "offline" sem motivo não pesa)
    if mo.get("kind") in ("fibra", "energia", "misto"):
        kind = mo["kind"]
    elif known and los / known >= 0.7:
        kind = "fibra"
    elif known and dg / known >= 0.7:
        kind = "energia"
    elif known:
        kind = "misto"
    else:
        kind = ""
    label = {"fibra": "Rompimento (LOS)", "energia": "Energia (dying gasp)", "misto": "Misto (LOS e energia)"}.get(kind, "")
    return {"kind": kind, "label": label, "los": los, "dying_gasp": dg, "offline": off}
