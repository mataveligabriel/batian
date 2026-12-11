import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Radar, Save, X } from "lucide-react";

// Escopo da coleta: grupos de equipamentos do BastiON + hostnames/IPs avulsos (curinga *), menos os excluídos.
export default function Settings({ onClose, onSaved }) {
  const [f, setF] = useState(null);
  const [gq, setGq] = useState("");
  const [pv, setPv] = useState(null);
  useEffect(() => {
    api.get("/backbone/settings").then(r => setF({ ...r.data, hostsText: (r.data.hosts || []).join("\n"), excText: (r.data.exclude || []).join("\n") }));
  }, []);
  const lines = (t) => (t || "").split(/\n|,/).map(x => x.trim()).filter(Boolean);
  const key = f ? JSON.stringify([f.tags, f.hostsText, f.excText]) : "";
  useEffect(() => {
    if (!f) return undefined;
    const t = setTimeout(() => api.post("/backbone/settings/preview", { tags: f.tags, hosts: lines(f.hostsText), exclude: lines(f.excText) })
      .then(r => setPv(r.data)).catch(() => setPv(null)), 400);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => (f?.groups_all || []).filter(([g]) => !gq || g.toLowerCase().includes(gq.toLowerCase())), [f, gq]);
  if (!f) return null;
  const set = (p) => setF(s => ({ ...s, ...p }));
  const save = async (discover) => {
    try {
      const r = await api.put("/backbone/settings", { ...f, hosts: lines(f.hostsText), exclude: lines(f.excText) });
      toast.success(`Salvo · ${r.data.devices} equipamento(s) no escopo`);
      if (discover) { await api.post("/backbone/discover"); toast.info("Descobrindo a topologia — leva alguns minutos"); }
      onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const num = (k, label, min, max) => (
    <label className="text-xs text-slate-400 space-y-1">{label}
      <Input type="number" min={min} max={max} value={f[k]} onChange={e => set({ [k]: e.target.value })} className="h-8 bg-sunken border-line" /></label>);
  return (
    <div className="flex flex-col h-full" data-testid="bb-settings">
      <div className="flex items-center p-4 border-b border-line"><div className="flex-1 font-semibold text-slate-100">Coleta do backbone</div>
        <button onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
      <div className="overflow-y-auto p-4 space-y-4 text-sm">
        <label className="flex items-center gap-2 text-slate-200"><Switch checked={f.enabled} onCheckedChange={v => set({ enabled: v })} /> coleta contínua ligada</label>
        <div>
          <div className="flex items-center gap-2 mb-1"><span className="text-xs text-slate-400 flex-1">Grupos de equipamentos ({f.tags.length} marcado(s))</span>
            <Input value={gq} onChange={e => setGq(e.target.value)} placeholder="buscar grupo…" className="h-7 w-40 bg-sunken border-line text-xs" /></div>
          <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto" data-testid="bb-groups">
            {groups.map(([g, n]) => (
              <button key={g} onClick={() => set({ tags: f.tags.includes(g) ? f.tags.filter(x => x !== g) : [...f.tags, g] })}
                className={`px-2 py-1 rounded border text-[11px] ${f.tags.includes(g) ? "border-brand bg-brand/20 text-slate-100" : "border-line text-slate-400 hover:border-line2"}`}>
                {g} <span className="opacity-60">{n}</span></button>))}
            {!groups.length && <span className="text-[11px] text-slate-500">Nenhum grupo encontrado.</span>}
          </div>
        </div>
        <label className="text-xs text-slate-400 space-y-1 block">Hostnames ou IPs avulsos — um por linha, * vale qualquer coisa
          <textarea value={f.hostsText} onChange={e => set({ hostsText: e.target.value })} rows={4} placeholder={"NOME DO EQUIPAMENTO\n*-PE0*\n6730*\nx.x.x.x"}
            className="w-full rounded border border-line bg-sunken p-2 font-mono text-xs" data-testid="bb-hosts" /></label>
        <label className="text-xs text-slate-400 space-y-1 block">Não incluir (mesmo se estiver num grupo)
          <textarea value={f.excText} onChange={e => set({ excText: e.target.value })} rows={2} placeholder={"*OLT*\nLAB-*"}
            className="w-full rounded border border-line bg-sunken p-2 font-mono text-xs" /></label>
        {pv && <details className="rounded border border-line bg-sunken/60 p-2 text-xs">
          <summary className="cursor-pointer text-slate-200">{pv.count} equipamento(s) no escopo</summary>
          <div className="mt-1 max-h-40 overflow-y-auto text-slate-400 font-mono text-[11px]">{pv.names.join(" · ")}</div></details>}
        <div className="grid grid-cols-2 gap-3">
          {num("interval_min", "Ler a carga a cada (min)", 1, 60)}{num("topo_hours", "Redescobrir a topologia a cada (h)", 1, 48)}
          {num("flap_sec", "Verificar flaps a cada (s)", 30, 600)}<div />
          {num("warn", "Atenção a partir de (%)", 10, 99)}{num("crit", "Crítico a partir de (%)", 10, 100)}
          {num("trunk_warn", "Trunk desbalanceado a partir de (pts)", 5, 90)}{num("trunk_crit", "Trunk grave a partir de (pts)", 5, 100)}
          {num("trunk_hot", "… com o membro quente ≥ (%)", 10, 100)}
        </div>
        <p className="text-[11px] text-slate-500">A topologia é lida por SNMP (interfaces, IPs ponto a ponto, OSPF, BGP, LLDP e membros de LAG). Enlace L3 em Vlanif/irb usa as portas físicas do LLDP para medir tráfego e capacidade. Os flaps vêm do ifLastChange: pega a interface que caiu e voltou entre duas leituras.</p>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => save(false)} className="h-9 border-line bg-transparent"><Save className="w-4 h-4 mr-1.5" />Salvar</Button>
          <Button onClick={() => save(true)} className="h-9 bg-brand hover:bg-brand-strong"><Radar className="w-4 h-4 mr-1.5" />Salvar e descobrir topologia</Button>
        </div>
      </div>
    </div>);
}
