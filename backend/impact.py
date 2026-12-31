"""Impacto no cliente: quantos assinantes um incidente derrubou, e os textos para o atendimento.

Fontes (o que o BastiON já coleta):
- GPON: queda em massa numa PON (gpon_pons.mass_open) — afetados = ONUs que caíram desde o início da queda;
  OLT fora do ar — afetados = ONUs que estavam online na última leitura.
- BNG: queda de sessões PPPoE (bng_samples) — afetados = "normal" (mediana antes) menos o total agora.
- Outros equipamentos (PE, switch, rádio): a soma das OLTs/BNGs que dependem dele (correlação pela topologia).
"""
from statistics import median
from typing import Dict, List, Optional

CAUSES = {"fibra": "Rompimento de fibra", "energia": "Falta de energia na região", "equipamento": "Falha de equipamento",
          "manutencao": "Manutenção", "link": "Problema no link/operadora", "outro": "Em análise"}


def gpon_pon_affected(pon: dict) -> int:
    mo = pon.get("mass_open")
    if not mo:
        return 0
    base_off = max(0, int(mo.get("offline") or 0) - int(mo.get("newly") or 0))   # já estavam fora antes da queda
    cur = pon.get("offline")
    return int(mo.get("newly") or 0) if cur is None else max(0, int(cur) - base_off)


def olt_affected(pons: List[dict], device_down: bool) -> int:
    if device_down:
        return sum(int(p.get("online") or 0) for p in pons)          # última leitura antes de cair
    return sum(gpon_pon_affected(p) for p in pons)


def bng_baseline(totals_before: List[int]) -> Optional[int]:
    vals = [int(x) for x in totals_before if x is not None]
    return int(median(vals)) if len(vals) >= 3 else None


def bng_affected(baseline: Optional[int], now_total: Optional[int], device_down: bool) -> int:
    if baseline is None:
        return 0
    if device_down or now_total is None:
        return baseline
    return max(0, baseline - int(now_total))


def bng_drop(baseline: Optional[int], now_total: Optional[int], pct: float, min_abs: int) -> bool:
    """Queda que vale alarme: perdeu ao menos pct% e min_abs sessões em relação ao normal."""
    if baseline is None or now_total is None or baseline <= 0:
        return False
    lost = baseline - now_total
    return lost >= min_abs and lost * 100.0 / baseline >= pct


def bng_recovered(baseline: Optional[int], now_total: Optional[int]) -> bool:
    return baseline is not None and now_total is not None and now_total >= baseline * 0.9


def cause_from_gpon(label: str) -> str:
    l = (label or "").lower()
    if "energia" in l or "dying" in l:
        return "energia"
    if "fibra" in l or "los" in l:
        return "fibra"
    return "outro"


def changed_enough(old: int, new: int) -> bool:
    """Vale avisar o atendimento de novo? (número mudou bastante)"""
    if old <= 0:
        return new > 0
    return abs(new - old) >= max(10, old * 0.3)


def fmt_n(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def notice(ev: dict, kind: str) -> tuple:
    """(título, texto) do aviso para o grupo do atendimento. kind: open | update | resolved"""
    reg = ev.get("region") or "região não informada"
    n = int(ev.get("customers") or 0)
    cause = CAUSES.get(ev.get("cause") or "outro", "Em análise")
    if kind == "resolved":
        return (f"✅ Normalizado — {reg}", "\n".join(x for x in [
            ev.get("title") or "", f"Clientes afetados no pico: ~{fmt_n(int(ev.get('peak') or n))}", f"Duração: {ev.get('duration', '')}",
            ev.get("last_note") and f"Obs.: {ev['last_note']}"] if x))
    head = "⚠️ Instabilidade" if kind == "open" else "🔄 Atualização"
    lines = [ev.get("title") or "", f"📍 {reg}", f"👥 ~{fmt_n(n)} cliente(s) afetado(s)" if n else "👥 clientes afetados: em levantamento",
             f"🔎 Causa provável: {cause}", f"🕒 Desde {ev.get('since_local', '')}",
             f"⏱ Previsão: {ev['forecast']}" if ev.get("forecast") else "⏱ Previsão: sem previsão ainda",
             ev.get("last_note") and f"📝 {ev['last_note']}"]
    return (f"{head} — {reg}", "\n".join(x for x in lines if x))
