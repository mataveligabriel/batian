"""Correlação de alarmes pela topologia.

O grafo sai dos enlaces dos mapas (Mapas de rede e Mapa de disponibilidade). "Raízes" são os equipamentos de onde
o BastiON enxerga a rede (borda/núcleo). Um equipamento caído é:
- causa raiz, se ainda existe caminho até ele saindo das raízes sem passar por outro equipamento caído (ele mesmo falhou);
- consequência, se todos os caminhos passam por equipamentos caídos (ficou isolado) — com redundância (anel),
  só é consequência quando os dois lados caíram.
"""
from collections import deque
from typing import Dict, Iterable, List, Set


def build_graph(maps: Iterable[dict]) -> Dict[str, Set[str]]:
    g: Dict[str, Set[str]] = {}
    for m in maps:
        dev_of = {n.get("id"): n.get("device_id") for n in m.get("nodes") or [] if n.get("device_id")}
        for n in dev_of.values():
            g.setdefault(n, set())
        for l in m.get("links") or []:
            a, b = dev_of.get(l.get("from")), dev_of.get(l.get("to"))
            if a and b and a != b:
                g.setdefault(a, set()).add(b)
                g.setdefault(b, set()).add(a)
    return g


def reachable(g: Dict[str, Set[str]], roots: Iterable[str], removed: Set[str] = frozenset()) -> Set[str]:
    seen = set()
    q = deque(r for r in roots if r in g and r not in removed)
    seen.update(q)
    while q:
        x = q.popleft()
        for y in g.get(x, ()):
            if y not in seen and y not in removed:
                seen.add(y)
                q.append(y)
    return seen


def downstream(g: Dict[str, Set[str]], roots: Iterable[str], dev: str) -> Set[str]:
    """Equipamentos que perdem todo caminho até as raízes se 'dev' cair (respeita redundância)."""
    roots = [r for r in roots if r in g]
    if dev not in g or not roots:
        return set()
    before = reachable(g, roots)
    after = reachable(g, roots, {dev})
    return {x for x in before - after if x != dev}


def classify(g: Dict[str, Set[str]], roots: Iterable[str], down: Set[str]) -> Dict[str, Set[str]]:
    """Para cada equipamento isolado (caído ou não) -> causas (equipamentos caídos que são causa raiz).
    Causa raiz não aparece no resultado."""
    roots = [r for r in roots if r in g]
    if not roots:
        return {}
    known = reachable(g, roots)
    ok = reachable(g, roots, set(down))                          # alcançáveis sem passar por nada caído
    root_causes = {d for d in down if d in known and (d in roots or any(n in ok for n in g.get(d, ())))}
    out: Dict[str, Set[str]] = {}
    isolated = {x for x in known if x not in ok and x not in root_causes}
    for x in isolated:
        causes, seen, q = set(), {x}, deque([x])
        while q:
            y = q.popleft()
            for z in g.get(y, ()):
                if z in seen:
                    continue
                seen.add(z)
                if z in root_causes:
                    causes.add(z)
                elif z in isolated:
                    q.append(z)
        out[x] = causes
    return out


def stats(g: Dict[str, Set[str]], roots: List[str]) -> dict:
    roots = [r for r in roots if r in g]
    reach = reachable(g, roots) if roots else set()
    return {"devices": len(g), "links": sum(len(v) for v in g.values()) // 2, "roots": len(roots),
            "connected": len(reach), "orphans": sorted(x for x in g if x not in reach)}
