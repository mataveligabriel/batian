"""Envio de e-mail pelo SMTP configurado no BastiON (usado para mandar o acesso TACACS à pessoa).
A senha do SMTP fica cifrada no cofre; o envio roda numa thread com tempo limite."""
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from typing import Optional

DEFAULTS = {"host": "", "port": 587, "security": "starttls", "username": "", "password_enc": "", "from_addr": "", "from_name": "BastiON"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class MailError(ValueError):
    pass


def clean(body: dict, cur: Optional[dict] = None) -> dict:
    cur = {**DEFAULTS, **(cur or {})}
    host = str(body.get("host", cur["host"]) or "").strip()[:200]
    if host and not re.fullmatch(r"[A-Za-z0-9.\-]+", host):
        raise MailError("Servidor SMTP inválido")
    try:
        port = int(body.get("port", cur["port"]) or 587)
    except (TypeError, ValueError):
        raise MailError("Porta inválida")
    if not 1 <= port <= 65535:
        raise MailError("Porta inválida")
    sec = body.get("security", cur["security"])
    if sec not in ("starttls", "ssl", "none"):
        raise MailError("Segurança: starttls, ssl ou none")
    frm = str(body.get("from_addr", cur["from_addr"]) or "").strip()[:200]
    if frm and not EMAIL_RE.match(frm):
        raise MailError("Remetente inválido")
    return {"host": host, "port": port, "security": sec, "username": str(body.get("username", cur["username"]) or "").strip()[:200],
            "password_enc": cur.get("password_enc", ""), "from_addr": frm,
            "from_name": str(body.get("from_name", cur["from_name"]) or "BastiON").strip()[:80]}


def send(cfg: dict, password: str, to: str, subject: str, text: str, timeout: int = 20):
    if not cfg.get("host") or not cfg.get("from_addr"):
        raise MailError("E-mail (SMTP) não configurado: TACACS+ → Ajustes → Envio por e-mail")
    if not EMAIL_RE.match(to or ""):
        raise MailError(f"E-mail inválido: {to}")
    msg = EmailMessage()
    msg["From"] = formataddr((cfg.get("from_name") or "BastiON", cfg["from_addr"]))
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=cfg["from_addr"].split("@")[1])
    msg.set_content(text)
    ctx = ssl.create_default_context()
    try:
        if cfg["security"] == "ssl":
            s = smtplib.SMTP_SSL(cfg["host"], cfg["port"], timeout=timeout, context=ctx)
        else:
            s = smtplib.SMTP(cfg["host"], cfg["port"], timeout=timeout)
        with s:
            s.ehlo()
            if cfg["security"] == "starttls":
                s.starttls(context=ctx)
                s.ehlo()
            if cfg.get("username"):
                s.login(cfg["username"], password)
            s.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        raise MailError("O servidor SMTP recusou o usuário/senha")
    except (smtplib.SMTPException, OSError) as e:
        raise MailError(f"Falha no SMTP: {type(e).__name__}: {str(e)[:150]}")
