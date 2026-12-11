import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { fmtMbps } from "./util";

// Lista de portas com a descrição em letra pequena embaixo (o <select> nativo não mostra duas linhas).
// groups: [{label, value_prefix, ports: [{idx, name, speed, alias, lag}]}] · value: "prefixo+idx" ou ""
export default function PortSelect({ groups, value, onChange, placeholder, emptyLabel, disabled }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const all = useMemo(() => groups.flatMap(g => g.ports.map(p => ({ ...p, value: `${g.prefix || ""}${p.idx}`, group: g.label }))), [groups]);
  const cur = all.find(p => p.value === String(value));
  const t = q.trim().toLowerCase();
  const pick = (v) => { onChange(v); setOpen(false); setQ(""); };
  return (
    <div ref={box} className="relative">
      <button type="button" disabled={disabled} onClick={() => setOpen(o => !o)}
        className="w-full min-h-8 rounded border border-line bg-sunken text-xs px-2 py-1 flex items-center gap-1 text-left disabled:opacity-60">
        <span className="flex-1 min-w-0">
          {cur ? <><span className="block truncate text-slate-100">{cur.name}{cur.lag ? " (LAG)" : ""} · {fmtMbps(cur.speed)}</span>
            {cur.alias && <span className="block truncate text-[10px] text-slate-500">{cur.alias}</span>}</> : <span className="text-slate-400">{placeholder}</span>}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[16rem] rounded border border-line bg-surface shadow-xl">
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="buscar porta ou descrição…" className="w-full h-8 px-2 text-xs bg-sunken border-b border-line outline-none" />
          <div className="max-h-72 overflow-y-auto">
            {emptyLabel && <button type="button" onClick={() => pick("")} className="block w-full text-left px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-800">{emptyLabel}</button>}
            {groups.map(g => {
              const ps = g.ports.filter(p => !t || `${p.name} ${p.alias || ""}`.toLowerCase().includes(t));
              if (!ps.length) return null;
              return (
                <div key={g.label || "g"}>
                  {g.label && <div className="px-2 pt-2 pb-0.5 text-[10px] uppercase tracking-wide text-slate-500">{g.label}</div>}
                  {ps.map(p => {
                    const v = `${g.prefix || ""}${p.idx}`;
                    return (
                      <button type="button" key={v} onClick={() => pick(v)}
                        className={`block w-full text-left px-2 py-1 hover:bg-slate-800 ${String(value) === v ? "bg-brand/15" : ""}`}>
                        <span className="block text-xs text-slate-100">{p.name}{p.lag ? <span className="text-sky-300"> (LAG)</span> : null} <span className="text-slate-500">· {fmtMbps(p.speed)}</span></span>
                        {p.alias && <span className="block text-[10px] leading-tight text-slate-500 truncate">{p.alias}</span>}
                      </button>);
                  })}
                </div>);
            })}
          </div>
        </div>)}
    </div>);
}
