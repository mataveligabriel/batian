"""Onde fica cada equipamento: sigla CNL (Anatel) ou nome da cidade no hostname → cidade, UF, região, lat/lon.

- Siglas: tabela editável (coleção geo_places): sigla → cidade/UF/lat/lon. Vem com as siglas que o usuário já usa;
  o resto ele cadastra na tela (os tokens que não casaram aparecem em "sem UF" para atribuir uma cidade).
- Municípios: lista do IBGE com coordenadas (coleção geo_municipios), baixada pelo servidor ou importada por CSV;
  serve para o autocompletar e para casar hostnames que trazem o nome da cidade (IBITIRAMA-SW01, CAMPO-BELO-PE01).
- Papel do equipamento pelo hostname: P, PE, BORDA, SW, EDGE.
Nada aqui acessa a rede.
"""
import csv
import io
import re
import unicodedata
from typing import Dict, Iterable, List, Optional, Tuple

REGION = {
    "AC": "Norte", "AM": "Norte", "AP": "Norte", "PA": "Norte", "RO": "Norte", "RR": "Norte", "TO": "Norte",
    "AL": "Nordeste", "BA": "Nordeste", "CE": "Nordeste", "MA": "Nordeste", "PB": "Nordeste", "PE": "Nordeste",
    "PI": "Nordeste", "RN": "Nordeste", "SE": "Nordeste",
    "DF": "Centro-Oeste", "GO": "Centro-Oeste", "MS": "Centro-Oeste", "MT": "Centro-Oeste",
    "ES": "Sudeste", "MG": "Sudeste", "RJ": "Sudeste", "SP": "Sudeste",
    "PR": "Sul", "RS": "Sul", "SC": "Sul",
}
REGIONS = ["Sul", "Sudeste", "Centro-Oeste", "Nordeste", "Norte"]
UF_IBGE = {"11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO", "21": "MA", "22": "PI",
           "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA", "31": "MG", "32": "ES",
           "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS", "50": "MS", "51": "MT", "52": "GO", "53": "DF"}

ROLES = ["P", "PE", "BORDA", "SW", "EDGE"]
_ROLE_RE = re.compile(r"(PE|P|BORDA|BRD|SW|EDGE)\d*")
_ROLE_ALIAS = {"BRD": "BORDA"}
# tokens que nunca são cidade: datacenter, número, papel, fabricante/modelo comuns
_NOT_PLACE = re.compile(r"(DC|POP|RT|RTR|CE|OLT|BNG|CGNAT|NE|ASR|MX|PTX|QFX|EX|ACX|CX|CORE|AGG|ACC|DIST|LAB)\d*|\d+")

# siglas que o usuário informou (sigla CNL ou própria) — o resto entra pela tela
SEED = [
    ("IIH", "Ibitirama", "ES", -20.5428, -41.6667), ("VTA", "Vitória", "ES", -20.3155, -40.3128),
    ("CBA", "Cuiabá", "MT", -15.6010, -56.0974), ("BHE", "Belo Horizonte", "MG", -19.9167, -43.9345),
    ("CEM", "Contagem", "MG", -19.9317, -44.0536), ("IIG", "Ipatinga", "MG", -19.4683, -42.5367),
    ("SPO", "São Paulo", "SP", -23.5505, -46.6333), ("RJO", "Rio de Janeiro", "RJ", -22.9068, -43.1729),
    ("CPO", "Campo Belo", "MG", -20.8975, -45.2772), ("ULA", "Uberlândia", "MG", -18.9186, -48.2772),
]
# capitais: casam pelo nome no hostname mesmo sem a lista do IBGE baixada
CAPITALS = [
    ("Brasília", "DF", -15.7939, -47.8828), ("Salvador", "BA", -12.9714, -38.5014), ("Fortaleza", "CE", -3.7319, -38.5267),
    ("Recife", "PE", -8.0476, -34.8770), ("Porto Alegre", "RS", -30.0346, -51.2177), ("Curitiba", "PR", -25.4284, -49.2733),
    ("Florianópolis", "SC", -27.5954, -48.5480), ("Goiânia", "GO", -16.6869, -49.2648), ("Campo Grande", "MS", -20.4697, -54.6201),
    ("Manaus", "AM", -3.1190, -60.0217), ("Belém", "PA", -1.4558, -48.4902), ("São Luís", "MA", -2.5307, -44.3068),
    ("Teresina", "PI", -5.0920, -42.8038), ("Natal", "RN", -5.7945, -35.2110), ("João Pessoa", "PB", -7.1195, -34.8450),
    ("Maceió", "AL", -9.6658, -35.7353), ("Aracaju", "SE", -10.9472, -37.0731), ("Palmas", "TO", -10.2491, -48.3243),
    ("Porto Velho", "RO", -8.7612, -63.9004), ("Rio Branco", "AC", -9.9747, -67.8100), ("Macapá", "AP", 0.0349, -51.0694),
    ("Boa Vista", "RR", 2.8235, -60.6758), ("Vitória", "ES", -20.3155, -40.3128), ("Cuiabá", "MT", -15.6010, -56.0974),
    ("Belo Horizonte", "MG", -19.9167, -43.9345), ("São Paulo", "SP", -23.5505, -46.6333), ("Rio de Janeiro", "RJ", -22.9068, -43.1729),
]

MUNICIPIOS_URL = "https://raw.githubusercontent.com/kelvins/municipios-brasileiros/main/csv/municipios.csv"


class GeoError(ValueError):
    pass


def norm(s: str) -> str:
    """Sem acento, maiúsculo, só letras e números ("São João-del Rei" → "SAOJOAODELREI")."""
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Z0-9]", "", s.upper())


def norm_text(s: str) -> str:
    """Sem acento e maiúsculo, mantendo espaços e pontuação."""
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().upper()


def tokens(hostname: str) -> List[str]:
    t = unicodedata.normalize("NFKD", str(hostname or "")).encode("ascii", "ignore").decode().upper()
    return [x for x in re.split(r"[^A-Z0-9]+", t) if x]


def role(hostname: str) -> Optional[str]:
    """Papel pelo token do hostname: AVT-PAE-DC02-PE04 → PE; BRD01 → BORDA."""
    for t in tokens(hostname):
        m = _ROLE_RE.fullmatch(t)
        if m:
            return _ROLE_ALIAS.get(m.group(1), m.group(1))
    return None


def region(uf: Optional[str]) -> Optional[str]:
    return REGION.get((uf or "").upper())


def clean_place(b: dict) -> dict:
    sigla = norm(b.get("sigla") or "")
    if not 2 <= len(sigla) <= 6 or not sigla.isalpha():
        raise GeoError("Sigla: de 2 a 6 letras (ex.: VTA, BHE)")
    name = str(b.get("name") or "").strip()[:80]
    uf = str(b.get("uf") or "").strip().upper()
    if not name:
        raise GeoError("Informe a cidade")
    if uf not in REGION:
        raise GeoError("UF inválida")
    try:
        lat, lon = float(b.get("lat")), float(b.get("lon"))
    except (TypeError, ValueError):
        raise GeoError("Latitude/longitude inválidas")
    if not (-34.5 <= lat <= 6 and -74.5 <= lon <= -28.5):
        raise GeoError("Coordenadas fora do Brasil")
    return {"sigla": sigla, "name": name, "uf": uf, "lat": round(lat, 5), "lon": round(lon, 5)}


def seed_places() -> List[dict]:
    return [{"sigla": s, "name": n, "uf": u, "lat": la, "lon": lo, "source": "seed"} for s, n, u, la, lo in SEED]


def name_index(places: Iterable[dict], municipios: Iterable[dict] = ()) -> Dict[str, Optional[dict]]:
    """nome normalizado → lugar (None quando o nome existe em mais de uma UF: ambíguo, não casa sozinho)."""
    idx: Dict[str, Optional[dict]] = {}

    def add(p, force=False):
        k = norm(p["name"])
        if len(k) < 5:
            return
        if force:
            idx[k] = p
        elif k in idx and idx[k] is not None and (idx[k]["uf"], idx[k]["name"]) != (p["uf"], p["name"]):
            idx[k] = None
        else:
            idx.setdefault(k, p)

    for m in municipios:
        add(m)
    for n, u, la, lo in CAPITALS:                  # capital ganha de homônimo pequeno
        add({"name": n, "uf": u, "lat": la, "lon": lo}, force=True)
    for p in places:                               # o que o usuário cadastrou ganha de tudo
        add(p, force=True)
    return idx


def resolve(hostname: str, by_sigla: Dict[str, dict], by_name: Dict[str, Optional[dict]]) -> Tuple[Optional[dict], str, List[str]]:
    """(lugar, como casou, tokens candidatos a sigla quando não casou)."""
    tk = tokens(hostname)
    for t in tk:
        if t in by_sigla:
            return by_sigla[t], f"sigla {t}", []
    for n in (3, 2, 1):                            # nome da cidade, inclusive quebrado em tokens (CAMPO-BELO)
        for i in range(len(tk) - n + 1):
            k = "".join(tk[i:i + n])
            if by_name.get(k):
                return by_name[k], "nome", []
    cand = [t for t in tk if 3 <= len(t) <= 5 and t.isalpha() and not _ROLE_RE.fullmatch(t) and not _NOT_PLACE.fullmatch(t)]
    return None, "", cand


def parse_municipios(text: str) -> List[dict]:
    """CSV do IBGE com coordenadas (colunas nome, latitude, longitude e codigo_uf ou uf; separador , ou ;)."""
    text = text.lstrip("﻿")
    sample = text[:2000]
    delim = ";" if sample.count(";") > sample.count(",") else ","
    rows = csv.DictReader(io.StringIO(text), delimiter=delim)
    out = []
    for r in rows:
        r = {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()}
        name = r.get("nome") or r.get("municipio") or r.get("name")
        uf = (r.get("uf") or UF_IBGE.get(r.get("codigo_uf", ""), "")).upper()
        try:
            lat = float((r.get("latitude") or r.get("lat") or "").replace(",", "."))
            lon = float((r.get("longitude") or r.get("lon") or "").replace(",", "."))
        except ValueError:
            continue
        if name and uf in REGION:
            out.append({"name": name, "uf": uf, "lat": round(lat, 5), "lon": round(lon, 5), "ibge": r.get("codigo_ibge") or None})
    if len(out) < 10:
        raise GeoError("CSV sem municípios reconhecidos (precisa das colunas nome, latitude, longitude e uf/codigo_uf)")
    return out
