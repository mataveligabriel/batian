import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Label } from "@/components/ui/label";

// Operações (tags dos equipamentos: FLEX, NETDRP, HELP…) que o usuário enxerga. value: [] = todas.
let cache = null;
export function useDeviceTags() {
  const [tags, setTags] = useState(cache || []);
  useEffect(() => {
    if (cache) return;
    api.get("/devices").then(r => {
      const c = new Map();
      (r.data || []).forEach(d => (d.tags || []).forEach(t => c.set(t, (c.get(t) || 0) + 1)));
      cache = [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(x => x[0]);
      setTags(cache);
    }).catch(() => {});
  }, []);
  return tags;
}

export function OpsPicker({ value, onChange, label = "Operações que ele enxerga", hint }) {
  const tags = useDeviceTags();
  const [extra, setExtra] = useState("");
  const cur = value || [];
  const list = [...new Set([...tags, ...cur])];
  const toggle = (t) => onChange(cur.includes(t) ? cur.filter(x => x !== t) : [...cur, t]);
  const add = () => { const t = extra.trim(); if (t && !cur.includes(t)) onChange([...cur, t]); setExtra(""); };
  return (
    <div data-testid="ops-picker">
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-1.5 mt-1.5">
        <button type="button" onClick={() => onChange([])} data-testid="ops-all"
                className={`px-2 py-0.5 rounded-md text-xs border ${!cur.length ? "bg-brand border-brand text-onbrand" : "border-line text-slate-300 hover:border-line2"}`}>Todas</button>
        {list.slice(0, 60).map(t => (
          <button key={t} type="button" onClick={() => toggle(t)} data-testid={`ops-${t}`}
                  className={`px-2 py-0.5 rounded-md text-xs border ${cur.includes(t) ? "bg-brand/25 border-brand text-slate-100" : "border-line text-slate-400 hover:text-slate-200"}`}>{t}</button>
        ))}
        <input value={extra} onChange={e => setExtra(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="outra tag + Enter"
               className="h-6 w-32 rounded-md bg-sunken border border-line px-2 text-xs text-slate-200" />
      </div>
      <div className="text-[11px] text-slate-500 mt-1.5">{hint || "Com operações marcadas, ele só vê equipamentos com essas tags (lista de equipamentos, terminal, Rede de Acesso). \"Todas\" = sem filtro. O administrador sempre vê tudo."}</div>
    </div>
  );
}
