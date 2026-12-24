"""DWDM no BastiON: leitura e interpretação (funções puras, testáveis sem rede).

ZTE Z7000 / C2D (ZENIC ONE/ElasticNet), SNMP:
- OTN-MIB 1.3.6.1.4.1.3902.3.6000.522.1.1 (otnTable), índice shelf.slot.porttype.port.canal:
  .6 FEC corrigidos (Counter64) · .7 blocos não corrigidos (Counter64) · .8 Rx (dBm, texto) · .9 Tx (dBm, texto)
  .10 temperatura do módulo (°C, texto) · .11 BER pré-FEC (texto)
- otnBoardTable .522.2.1.3 (shelf.slot): temperatura da placa
- ZXR10-ALARM-MIB 1.3.6.1.4.1.3902.3.302.1.1 (curAlarmTable, índice = flow): .5 nível · .7 início (unix) · .13 descrição · .15 comentário

A placa é reconhecida pelos tipos de porta do slot (planilha "MIB description C2D"):
MQB4U (transponder: 35146 linha + 2457 clientes) · OAU (amplificador: 2466 + 35003/35002/35154, OM com 35127)
OADMU4 (35005 IN + 35010 A1..A4 + 35016 EXP) · SOPU2 (proteção: 35068/35069) · WSUU/T20 (35005 IN + 35004 OUT)
"""
import re
from typing import Dict, List, Optional, Tuple

OTN = "1.3.6.1.4.1.3902.3.6000.522.1.1"
BOARD_TEMP = "1.3.6.1.4.1.3902.3.6000.522.2.1.3"
ALARM = "1.3.6.1.4.1.3902.3.302.1.1"
OTN_COLS = {6: "fec_corr", 7: "fec_uncorr", 8: "rx", 9: "tx", 10: "temp", 11: "ber"}
ALARM_COLS = {5: "level", 7: "since", 13: "desc", 15: "comment"}
LEVELS = {1: "emergência", 2: "alerta", 3: "crítico", 4: "erro", 5: "aviso", 6: "notificação", 7: "informação", 8: "depuração"}
LEVEL_SEV = {1: "critical", 2: "critical", 3: "critical", 4: "major", 5: "minor", 6: "info", 7: "info", 8: "info"}

DEFAULTS = {"los": -40.0, "tx_off": -40.0, "drop_db": 3.0, "om_min": -35.0, "modtemp_max": 70.0, "boardtemp_max": 65.0,
            "ber_warn": 1e-3, "ber_high": 1e-2}

_NUM = re.compile(r"-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?")


def text(v) -> str:
    if isinstance(v, bytes):
        v = v.decode("utf-8", "replace")
    return str(v if v is not None else "").replace("\x00", "").strip()


def num(v) -> Optional[float]:
    """'-12.3', '-12.3dBm', '1.2E-05' -> float. Sem número (ou '---', 'N/A') -> None."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    m = _NUM.search(text(v))
    return float(m.group(0)) if m else None


def port_name(pt: int, p: int, ch: int, direction: str = "") -> str:
    """Nome da porta como no gerenciador ZTE (Rx/Tx juntam na mesma linha: LR/LT -> LINHA)."""
    names = {35146: "LINHA", 35005: "IN", 35004: "OUT", 35016: "EXP"}
    if pt in names:
        return names[pt]
    if pt == 2457:
        return f"C{p}"
    if pt == 35010:
        return f"A{p}"
    if pt == 35068:
        return {1: "SIG1", 17: "SIG2"}.get(p, f"SIG-{p}")
    if pt == 35069:
        return {1: "A1", 2: "B1", 17: "A2", 18: "B2"}.get(p, f"SW-{p}")
    if pt == 2466:
        return {1: "OSC-A", 2: "OSC-B"}.get(p, f"OSC-{p}")
    if pt == 35003:
        return f"IN{p}"
    if pt == 35002:
        return f"OUT{p}"
    if pt == 35154:
        return f"RX{p}"
    if pt == 35127:
        return f"OM{p - 4} canal {ch}"
    return f"PT{pt}-P{p}-C{ch}"


def board_type(ptypes: set) -> str:
    if 35146 in ptypes or 2457 in ptypes:
        return "MQB4U"
    if 35068 in ptypes or 35069 in ptypes:
        return "SOPU2"
    if 2466 in ptypes or 35003 in ptypes or 35154 in ptypes or 35127 in ptypes:
        return "OAU (OM)" if 35127 in ptypes else "OAU"
    if 35010 in ptypes or 35016 in ptypes:
        return "OADMU4"
    if 35005 in ptypes or 35004 in ptypes:
        return "WSUU/T20"
    return "placa"


BOARD_ROLE = {"MQB4U": "transponder / muxponder", "OAU": "amplificador", "OAU (OM)": "amplificador com monitor de canais",
              "OADMU4": "OADM (add/drop)", "SOPU2": "proteção de linha (OLP)", "WSUU/T20": "WSS", "placa": ""}


def _idx(oid: str, base: str) -> Optional[Tuple[int, str]]:
    """'<base>.<col>.<índice>' -> (col, índice)."""
    if not oid.startswith(base + "."):
        return None
    rest = oid[len(base) + 1:]
    col, _, idx = rest.partition(".")
    return (int(col), idx) if col.isdigit() and idx else None


def parse_otn(walk: Dict[str, object]) -> Dict[str, dict]:
    """Walk da otnTable (colunas 6 a 11) -> {índice: {shelf, slot, ptype, port, chan, rx, tx, temp, ber, fec_corr, fec_uncorr}}."""
    rows: Dict[str, dict] = {}
    for oid, v in walk.items():
        c = _idx(oid.strip("."), OTN)
        if not c or c[0] not in OTN_COLS:
            continue
        col, idx = c
        parts = idx.split(".")
        if len(parts) < 5 or not all(p.isdigit() for p in parts[:5]):
            continue
        r = rows.setdefault(idx, {"idx": idx, "shelf": int(parts[0]), "slot": int(parts[1]), "ptype": int(parts[2]),
                                  "port": int(parts[3]), "chan": int(parts[4])})
        key = OTN_COLS[col]
        if key in ("fec_corr", "fec_uncorr"):
            r[key] = int(v) if isinstance(v, int) and not isinstance(v, bool) else (int(num(v)) if num(v) is not None else None)
        else:
            r[key] = num(v)
    for r in rows.values():
        r["name"] = port_name(r["ptype"], r["port"], r["chan"])
    return rows


def parse_boards(walk: Dict[str, object]) -> Dict[Tuple[int, int], Optional[float]]:
    out = {}
    for oid, v in walk.items():
        o = oid.strip(".")
        if not o.startswith(BOARD_TEMP + "."):
            continue
        parts = o[len(BOARD_TEMP) + 1:].split(".")
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            out[(int(parts[0]), int(parts[1]))] = num(v)
    return out


def parse_alarms(walk: Dict[str, object]) -> List[dict]:
    rows: Dict[str, dict] = {}
    for oid, v in walk.items():
        c = _idx(oid.strip("."), ALARM)
        if not c or c[0] not in ALARM_COLS:
            continue
        col, flow = c
        r = rows.setdefault(flow, {"flow": flow})
        k = ALARM_COLS[col]
        if k in ("level", "since"):
            n = num(v)
            r[k] = int(n) if n is not None else None
        else:
            r[k] = re.sub(r"\s+", " ", text(v))[:400]
    out = []
    for r in rows.values():
        lv = r.get("level") or 0
        out.append({"flow": r["flow"], "level": lv, "level_name": LEVELS.get(lv, str(lv)), "sev": LEVEL_SEV.get(lv, "info"),
                    "desc": r.get("desc", ""), "comment": r.get("comment", ""),
                    "since": r.get("since") if (r.get("since") or 0) > 946684800 else None})       # depois de 2000: hora válida
    out.sort(key=lambda a: (a["level"] or 99, -(a["since"] or 0)))
    return out


def alarm_slot(a: dict) -> Optional[int]:
    """Slot citado no alarme ('slot=5', 'Slot 5', 'rack=1,shelf=1,slot=5')."""
    m = re.search(r"slot\s*[=:\s]\s*(\d{1,3})", f"{a.get('desc', '')} {a.get('comment', '')}", re.I)
    return int(m.group(1)) if m else None


def port_state(p: dict, th: dict, base_rx: Optional[float] = None, had_light: bool = True) -> str:
    """ok · baixa (caiu X dB do normal) · los (sem luz) · apagada (porta que nunca teve luz: sem uso) · tx_off · sem_leitura."""
    rx, tx = p.get("rx"), p.get("tx")
    if rx is None and tx is None:
        return "sem_leitura"
    if rx is not None and rx <= th["los"]:
        return "los" if had_light else "apagada"
    if tx is not None and tx <= th["tx_off"] and rx is None:
        return "tx_off" if had_light else "apagada"
    if rx is not None and base_rx is not None and rx < base_rx - th["drop_db"]:
        return "baixa"
    if (p.get("ber") or 0) > th["ber_high"]:
        return "ber"
    return "ok"


STATE_RANK = {"los": 0, "tx_off": 0, "ber": 1, "baixa": 1, "alarme": 1, "quente": 2, "ok": 3, "sem_leitura": 4, "apagada": 5}


def build(otn: Dict[str, dict], boards_t: Dict[Tuple[int, int], Optional[float]], alarms: List[dict], th: dict,
          base: Dict[str, float], lit: Dict[str, bool], prev_fec: Dict[str, int]) -> dict:
    """Junta tudo por placa. base = Rx normal de cada porta (mediana de 24 h); lit = porta já teve luz alguma vez."""
    slots: Dict[Tuple[int, int], dict] = {}
    om: Dict[Tuple[int, int], List[dict]] = {}
    for p in otn.values():
        k = (p["shelf"], p["slot"])
        b = slots.setdefault(k, {"shelf": k[0], "slot": k[1], "ptypes": set(), "ports": []})
        b["ptypes"].add(p["ptype"])
        if p["ptype"] == 35127:                      # canais do monitor OM: vão para o espectro, não para a lista de portas
            if p.get("rx") is not None and p["rx"] > th["om_min"]:
                om.setdefault(k, []).append({"om": p["port"] - 4, "chan": p["chan"], "rx": p["rx"], "idx": p["idx"]})
            continue
        unc = p.get("fec_uncorr")
        new_unc = (unc - prev_fec[p["idx"]]) if (unc is not None and p["idx"] in prev_fec and unc >= prev_fec[p["idx"]]) else 0
        st = port_state(p, th, base.get(p["idx"]), lit.get(p["idx"], (p.get("rx") or -99) > th["los"]))
        if st == "ok" and (p.get("temp") or 0) > th["modtemp_max"]:
            st = "quente"
        if st == "ok" and new_unc > 0:
            st = "ber"
        b["ports"].append({**{k2: p.get(k2) for k2 in ("idx", "name", "ptype", "port", "chan", "rx", "tx", "temp", "ber")},
                           "base_rx": base.get(p["idx"]), "uncorr_new": new_unc, "state": st})
    for k, t in boards_t.items():
        slots.setdefault(k, {"shelf": k[0], "slot": k[1], "ptypes": set(), "ports": []})["temp"] = t
    by_slot_alarm: Dict[int, int] = {}
    for a in alarms:
        s = alarm_slot(a)
        if s is not None and a["sev"] in ("critical", "major"):
            by_slot_alarm[s] = by_slot_alarm.get(s, 0) + 1
    out = []
    for k, b in sorted(slots.items()):
        t = board_type(b["ptypes"])
        b["ports"].sort(key=lambda p: (p["ptype"] != 35146, p["ptype"], p["port"], p["chan"]))
        states = [p["state"] for p in b["ports"]]
        worst = min(states, key=lambda s: STATE_RANK.get(s, 9)) if states else "ok"
        if b.get("temp") is not None and b["temp"] > th["boardtemp_max"] and STATE_RANK.get(worst, 9) > STATE_RANK["quente"]:
            worst = "quente"
        if by_slot_alarm.get(b["slot"]) and STATE_RANK.get(worst, 9) > STATE_RANK["alarme"]:
            worst = "alarme"                        # placa sem porta ruim, mas com alarme crítico/erro citando o slot
        chans = sorted(om.get(k, []), key=lambda c: (c["om"], c["chan"]))
        out.append({"shelf": b["shelf"], "slot": b["slot"], "type": t, "role": BOARD_ROLE.get(t, ""), "temp": b.get("temp"),
                    "ports": b["ports"], "om": chans, "state": worst, "alarms": by_slot_alarm.get(b["slot"], 0)})
    cnt = {s: sum(1 for a in alarms if a["sev"] == s) for s in ("critical", "major", "minor")}
    ports = [p for b in out for p in b["ports"]]
    return {"boards": out, "alarms": alarms, "alarm_count": cnt,
            "summary": {"boards": len(out), "ports": len(ports), "lit": sum(1 for p in ports if p["state"] not in ("apagada", "sem_leitura")),
                        "problems": sum(1 for p in ports if p["state"] in ("los", "tx_off", "baixa", "ber")),
                        "hot": sum(1 for b in out if b["state"] == "quente"),
                        "max_board_temp": max([b["temp"] for b in out if b.get("temp") is not None] or [None], key=lambda x: x or -999)}}


def worst_state(dev: dict) -> str:
    if not dev or dev.get("error") and not dev.get("boards"):
        return "sem_leitura"
    if (dev.get("alarm_count") or {}).get("critical") or (dev.get("summary") or {}).get("problems"):
        return "critico"
    if (dev.get("alarm_count") or {}).get("major") or (dev.get("summary") or {}).get("hot"):
        return "atencao"
    return "ok"
