import React, { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { Radar, Search } from "lucide-react";

// Quais mapas de disponibilidade o usuário vê. Marcar um mapa libera também tudo que está dentro dele (submapas).
// Nada marcado = vê todos.
export function AvailMapsPicker({ value, onChange }) {
  const [maps, setMaps] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { api.get("/avail/maps").then(r => setMaps(r.data.maps || [])).catch(() => setMaps([])); }, []);
  const cur = value || [];
  const byId = useMemo(() => Object.fromEntries((maps || []).map(m => [m.id, m])), [maps]);
  // caminho "Pai › Filho" para achar o mapa certo quando há nomes repetidos
  const path = (m) => { const p = (m.parents || []).map(id => byId[id]?.name).filter(Boolean); return p.length ? `${p[0]} › ${m.name}` : m.name; };
  // mapas já cobertos porque um mapa acima deles está marcado
  const covered = useMemo(() => {
    const out = new Set(); const todo = [...cur];
    while (todo.length) { const id = todo.pop(); for (const c of byId[id]?.children || []) if (!out.has(c)) { out.add(c); todo.push(c); } }
    return out;
  }, [cur, byId]);
  const list = (maps || []).filter(m => !q || path(m).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.parents?.length ? 1 : 0) - (b.parents?.length ? 1 : 0) || path(a).localeCompare(path(b)));
  const toggle = (id) => onChange(cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
  return (
    <div className="rounded-md border border-line p-3 space-y-2" data-testid="avail-maps-picker">
      <div className="flex items-center gap-2 text-sm text-slate-200"><Radar className="w-4 h-4 text-brand-soft" />Disponibilidade: mapas que ele vê</div>
      <div className="text-[11px] text-slate-400">{cur.length ? `${cur.length} mapa(s) marcado(s), com os submapas de dentro.` : "Nenhum marcado: vê todos os mapas."} Marcar um mapa libera tudo que está dentro dele.</div>
      <div className="relative"><Search className="w-3.5 h-3.5 absolute left-2 top-2.5 text-slate-500" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Procurar mapa" className="w-full h-8 pl-7 pr-2 rounded-md bg-sunken border border-line text-sm text-slate-100" /></div>
      <div className="max-h-56 overflow-y-auto space-y-0.5">
        {maps === null ? <div className="text-xs text-slate-500">carregando…</div>
          : list.length ? list.map(m => {
            const on = cur.includes(m.id), inh = !on && covered.has(m.id);
            return (
              <label key={m.id} className={`flex items-center gap-2 px-1.5 py-1 rounded text-sm cursor-pointer hover:bg-white/5 ${inh ? "text-slate-500" : "text-slate-200"}`}>
                <input type="checkbox" checked={on || inh} disabled={inh} onChange={() => toggle(m.id)} className="accent-[rgb(var(--c-brand))]" />
                <span className="truncate">{path(m)}</span>
                {inh && <span className="ml-auto text-[10px] text-slate-500 shrink-0">pelo mapa de cima</span>}
              </label>
            );
          }) : <div className="text-xs text-slate-500">Nenhum mapa encontrado.</div>}
      </div>
      {cur.length > 0 && <button type="button" onClick={() => onChange([])} className="text-xs text-brand-soft hover:underline">liberar todos</button>}
    </div>
  );
}
