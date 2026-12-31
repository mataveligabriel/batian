"""Comandos de NOC do BastiON (Telegram, Google Chat e a tela Comandos do app) — parte pura: cartões, textos e datas.

Um comando devolve um "cartão": {title, subtitle, sections: [{header, lines: [..]}], buttons: [{text, url}]}.
Cada canal desenha do seu jeito (texto no Telegram, cardsV2 no Google Chat, componente no app).
"""
import html
import re
import unicodedata
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

HELP = [
    ("/resumo · /turno", "passagem de turno agora: incidentes, clientes afetados, quedas, saturações, flaps e quem mexeu"),
    ("/relatorio capacidade | higiene | sla | te", "relatório na hora"),
    ("/saturacoes [%]", "portas monitoradas acima de 95% (ou do % que você passar) agora"),
    ("/quedas", "o que está caído agora, há quanto tempo e quantos clientes"),
    ("/porque <a> <b>", "o que aconteceu nas 2 h antes entre os equipamentos A e B (incidentes, interfaces, syslog, comandos)"),
    ("/comandos [horas] [caixa | IP | login]", "o que foi digitado nos equipamentos (TACACS, syslog e BastiON), por pessoa e caixa — padrão 6 h"),
    ("/executivo", "fotografia para a gestão: o que está fora e há quanto tempo, clientes, saturação e capacidade"),
    ("/caixa <nome ou IP>", "tudo de um equipamento: estado, interfaces mais cheias, erros, incidentes e comandos de 24 h"),
    ("/bordas [ix | transito | pni | cdn | todas]", "uso das portas de borda agora, da mais cheia para a mais vazia, e a soma por classe"),
    ("/crc [caixa]", "interfaces com erro (CRC/entrada/saída) agora e nas últimas 24 h"),
    ("/flaps [horas] [caixa]", "interfaces que mais caíram e voltaram (padrão 24 h)"),
    ("/ts", "troubleshooting de circuito com IA — uma linha por campo: Circuito, Serviço, Ponta A, Ponta B, Relato"),
    ("/lembra <quando> <o quê>", "lembrete nesta conversa: 03:00 · 15h30 · amanhã 9h · quinta às 15 · em 2h · 02/12 03:00"),
    ("/lembretes · /cancela <n> · /adia <n> <tempo>", "lista, cancela ou adia lembretes desta conversa"),
    ("/vigia <caixa> [x <caixa>] <N>h | voltar", "avisa quando ficar N horas sem queda/flap, ou quando voltar"),
    ("pergunta livre", "qualquer outra mensagem vai para o Assistente IA (só leitura)"),
]


def card(title: str, subtitle: str = "", sections: Optional[List[dict]] = None, buttons: Optional[List[dict]] = None) -> dict:
    return {"title": title, "subtitle": subtitle, "sections": [s for s in (sections or []) if s and (s.get("lines") or s.get("text"))],
            "buttons": buttons or []}


def sec(header: str, lines: List[str], empty: str = "") -> dict:
    lines = [l for l in lines if l]
    return {"header": header, "lines": lines or ([empty] if empty else [])}


def help_card() -> dict:
    return card("BastiON — comandos", "só leitura nos equipamentos · lembretes e vigias ficam guardados",
                [{"header": "", "lines": [f"{c}\n   {d}" for c, d in HELP]}])


def render_text(c: dict) -> str:
    """Telegram / texto puro."""
    out = [f"📋 {c['title']}"]
    if c.get("subtitle"):
        out.append(c["subtitle"])
    for s in c.get("sections") or []:
        out.append("")
        if s.get("header"):
            out.append(f"▸ {s['header']}")
        for l in s.get("lines") or []:
            out.append(f"  {l}" if s.get("header") else l)
    for b in c.get("buttons") or []:
        out.append(f"\n🔗 {b['text']}: {b['url']}")
    return "\n".join(out).strip()


def render_gchat(c: dict) -> dict:
    """cardsV2 do Google Chat."""
    secs = []
    for s in c.get("sections") or []:
        txt = "<br>".join(html.escape(l).replace("\n", "<br>") for l in s.get("lines") or [])
        w = [{"textParagraph": {"text": txt[:3900]}}] if txt else []
        if w:
            secs.append({**({"header": html.escape(s["header"])} if s.get("header") else {}), "widgets": w})
    if c.get("buttons"):
        secs.append({"widgets": [{"buttonList": {"buttons": [{"text": b["text"], "onClick": {"openLink": {"url": b["url"]}}} for b in c["buttons"][:6]]}}]})
    return {"cardsV2": [{"cardId": "bastion", "card": {"header": {"title": c["title"][:200], "subtitle": (c.get("subtitle") or "")[:200]},
                                                        "sections": secs[:20] or [{"widgets": [{"textParagraph": {"text": "—"}}]}]}}],
            "text": c["title"]}


def fold(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", (s or "").lower()) if unicodedata.category(ch) != "Mn")


def parse_command(text: str) -> Tuple[str, List[str], str]:
    """'/caixa@bot PE01' -> ('caixa', ['PE01'], resto). Sem barra: ('', [], texto)."""
    t = (text or "").strip()
    if not t.startswith("/"):
        return "", [], t
    m = re.match(r"^(\S+)\s*(.*)$", t, re.S)
    first, rest = m.group(1), m.group(2)
    cmd = fold(first[1:].split("@")[0])
    return cmd, rest.split(), rest.strip()


def dur(seconds: float) -> str:
    s = int(max(0, seconds))
    if s < 3600:
        return f"{max(1, s // 60)} min"
    if s < 86400:
        return f"{s // 3600}h{s % 3600 // 60:02d}"
    return f"{s // 86400}d {s % 86400 // 3600}h"


def bps(b) -> str:
    if b is None:
        return "—"
    return f"{b / 1e9:.2f} Gbps" if b >= 1e9 else f"{b / 1e6:.0f} Mbps"


# ---------------------------------------------------------------- datas dos lembretes
WEEK = {"segunda": 0, "seg": 0, "terca": 1, "ter": 1, "quarta": 2, "qua": 2, "quinta": 3, "qui": 3, "sexta": 4, "sex": 4,
        "sabado": 5, "sab": 5, "domingo": 6, "dom": 6}
_HM = r"(\d{1,2})(?:(?::|h)(\d{2})?)?(?:h|hs)?"


def parse_when(text: str, now: datetime) -> Tuple[Optional[datetime], str]:
    """Interpreta o começo do texto como data/hora e devolve (quando, resto). now já no fuso local."""
    t = text.strip()
    f = fold(t)
    m = re.match(r"^(?:daqui\s+a|em)\s+(\d+)\s*(min|minutos?|m|h|horas?|d|dias?)\b\s*(.*)$", f)
    if m:
        n, u = int(m.group(1)), m.group(2)
        delta = timedelta(minutes=n) if u.startswith("m") else timedelta(days=n) if u.startswith("d") else timedelta(hours=n)
        return now + delta, t[len(t) - len(m.group(3)):].strip()
    m = re.match(r"^(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?\s+(?:as\s+)?" + _HM + r"\b\s*(.*)$", f)
    if m:
        d, mo = int(m.group(1)), int(m.group(2))
        y = int(m.group(3)) if m.group(3) else now.year
        y = y + 2000 if y < 100 else y
        when = _at(now.replace(year=y, month=mo, day=d), m.group(4), m.group(5))
        if when and not m.group(3) and when < now:
            when = when.replace(year=y + 1)
        return when, t[len(t) - len(m.group(6)):].strip()
    m = re.match(r"^(hoje|amanha|depois de amanha|" + "|".join(WEEK) + r")(?:-feira)?\s+(?:as\s+|a\s+)?" + _HM + r"\b\s*(.*)$", f)
    if m:
        w = m.group(1)
        base = now
        if w == "amanha":
            base = now + timedelta(days=1)
        elif w == "depois de amanha":
            base = now + timedelta(days=2)
        elif w in WEEK:
            ahead = (WEEK[w] - now.weekday()) % 7
            base = now + timedelta(days=ahead)
        when = _at(base, m.group(2), m.group(3))
        if when and w in WEEK and when <= now:
            when += timedelta(days=7)
        return when, t[len(t) - len(m.group(4)):].strip()
    m = re.match(r"^(?:as\s+|a\s+)?(\d{1,2})(?::(\d{2})|h(\d{2})?|hs)\b\s*(.*)$", f)
    if m:
        when = _at(now, m.group(1), m.group(2) or m.group(3))
        if when and when <= now:
            when += timedelta(days=1)
        return when, t[len(t) - len(m.group(4)):].strip()
    return None, t


def _at(base: datetime, h, mi) -> Optional[datetime]:
    h, mi = int(h), int(mi or 0)
    if h > 23 or mi > 59:
        return None
    return base.replace(hour=h, minute=mi, second=0, microsecond=0)


def parse_delta(text: str) -> Optional[timedelta]:
    m = re.match(r"^\s*(\d+)\s*(min|minutos?|m|h|horas?|d|dias?)\b", fold(text))
    if not m:
        return None
    n, u = int(m.group(1)), m.group(2)
    return timedelta(minutes=n) if u.startswith("m") else timedelta(days=n) if u.startswith("d") else timedelta(hours=n)


def parse_ts(text: str) -> Dict[str, str]:
    """Campos do /ts, um por linha ('Circuito: X', 'Ponta A: PE01 Gi0/1'...)."""
    keys = {"circuito": "circuito", "servico": "servico", "serviço": "servico", "ponta a": "a", "ponta b": "b", "relato": "relato",
            "interface": "interface", "desde": "desde", "chamado": "chamado"}
    out: Dict[str, str] = {}
    for line in (text or "").splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        kk = keys.get(fold(k.strip()))
        if kk and v.strip():
            out[kk] = v.strip()[:300]
    return out


IF_CLASSES = {"ix": r"\b(ix|ixbr|ix\.br|ptt|pix)\b", "transito": r"\b(transito|transit|upstream|ip ?transit)\b", "pni": r"\b(pni|peering privado)\b",
              "cdn": r"\b(cdn|google|ggc|netflix|nflx|oca|akamai|meta|facebook|fna|cloudflare|amazon|aws)\b"}


def if_class(alias: str, name: str = "") -> Optional[str]:
    s = fold(f"{alias} {name}")
    for k, rx in IF_CLASSES.items():
        if re.search(rx, s):
            return k
    return None


CMD_RX = re.compile(r"(CMDRECORD|CFGLOG_LOGGEDCMD|UI_CMDLINE_READ_LINE|UI_COMMIT|SHELL_CMD|cmd(?:line)?\s*[:=]|Command\s*:|executed|config changed|"
                    r"user\s+\S+\s+(?:logged in|executed))", re.I)
