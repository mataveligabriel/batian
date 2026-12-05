"""Importação de usuários por CSV (planilha) com perfil, módulos e operações por linha.

Colunas (cabeçalho obrigatório, em qualquer ordem): nome, email, perfil, modulos, operacoes, senha
- perfil: admin | operador | view (padrão: operador)
- modulos: chaves ou nomes separados por | (vazio = todos)   ex.: gpon|terminal|incidents
- operacoes: tags separadas por | (vazio = todas)              ex.: FLEX|NETDRP
- senha: opcional; vazia = o BastiON gera uma e mostra uma única vez no resultado
Separador ; ou , (detectado sozinho).
"""
import csv
import io
import re
import secrets
import unicodedata
from typing import Dict, List

ROLE_ALIASES = {"admin": "admin", "administrador": "admin", "adm": "admin", "operador": "operator", "operator": "operator",
                "view": "viewer", "viewer": "viewer", "visualizacao": "viewer", "": "operator"}
TEMPLATE = "nome;email;perfil;modulos;operacoes;senha\nNOME DO USUÁRIO;usuario@empresa.com.br;operador;gpon|terminal|incidents;FLEX;\n"


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", s)


def parse(text: str, modules: List[tuple], existing_emails: set) -> List[dict]:
    """Devolve uma linha por usuário: {nome, email, role, modules, op_tags, password, gen, errors}."""
    text = (text or "").lstrip("﻿")
    if not text.strip():
        return []
    first = text.splitlines()[0]
    delim = ";" if first.count(";") >= first.count(",") else ","
    rd = csv.reader(io.StringIO(text), delimiter=delim)
    rows = [r for r in rd if any(c.strip() for c in r)]
    if not rows:
        return []
    head = [_norm(h) for h in rows[0]]
    idx = {k: next((i for i, h in enumerate(head) if h in alts), None) for k, alts in {
        "nome": ("nome", "name"), "email": ("email", "mail", "login"), "perfil": ("perfil", "role", "papel"),
        "modulos": ("modulos", "modules", "modulo"), "operacoes": ("operacoes", "operacao", "tags", "operations"), "senha": ("senha", "password")}.items()}
    if idx["email"] is None:
        return [{"line": 1, "errors": ["cabeçalho sem a coluna email (use o modelo)"]}]
    by_key = {}
    for key, label, *_ in modules:
        by_key[_norm(key)] = key
        by_key[_norm(label)] = key
    out, seen = [], set()
    for n, r in enumerate(rows[1:], start=2):
        g = lambda k: (r[idx[k]].strip() if idx[k] is not None and idx[k] < len(r) else "")     # noqa: E731
        errs = []
        email = g("email").lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            errs.append("e-mail inválido")
        elif email in existing_emails:
            errs.append("e-mail já cadastrado")
        elif email in seen:
            errs.append("e-mail repetido na planilha")
        seen.add(email)
        role = ROLE_ALIASES.get(_norm(g("perfil")))
        if role is None:
            errs.append(f"perfil '{g('perfil')}' inválido (admin, operador ou view)")
        mods, bad = [], []
        for m in [x for x in re.split(r"[|/]", g("modulos")) if x.strip()]:
            k = by_key.get(_norm(m))
            (mods.append(k) if k else bad.append(m.strip()))
        if bad:
            errs.append("módulo(s) desconhecido(s): " + ", ".join(bad))
        ops = list(dict.fromkeys(t.strip()[:40] for t in re.split(r"[|/]", g("operacoes")) if t.strip()))[:30]
        pw, gen = g("senha"), False
        if pw and len(pw) < 6:
            errs.append("senha com menos de 6 caracteres")
        if not pw:
            pw, gen = secrets.token_urlsafe(9), True
        out.append({"line": n, "name": g("nome") or email.split("@")[0], "email": email, "role": role or "operator",
                    "modules": mods if (role == "operator" and mods) else None, "op_tags": ops if role != "admin" else [],
                    "password": pw, "generated": gen, "errors": errs})
    return out
