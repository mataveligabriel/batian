import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Radar, Save, X } from "lucide-react";

export default function Settings({ onClose, onSaved }) {
  const [f, setF] = useState(null);
  useEffect(() => { api.get("/backbone/settings").then(r => setF({ ...r.data, tagsText: (r.data.tags || []).join(", ") })); }, []);
  if (!f) return null;
  const set = (p) => setF(s => ({ ...s, ...p }));
  const save = async (discover) => {
    try {
      const r = await api.put("/backbone/settings", { ...f, tags: f.tagsText.split(",").map(t => t.trim()).filter(Boolean) });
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
          <div className="text-xs text-slate-400 mb-1">Equipamentos pelo papel no hostname</div>
          <div className="flex flex-wrap gap-1">{f.roles_all.map(r => (
            <button key={r} onClick={() => set({ roles: f.roles.includes(r) ? f.roles.filter(x => x !== r) : [...f.roles, r] })}
              className={`px-2 py-1 rounded border text-[11px] ${f.roles.includes(r) ? "border-brand bg-brand/20 text-slate-100" : "border-line text-slate-400"}`}>{r === "OUTRO" ? "sem papel" : r}</button>))}</div>
        </div>
        <label className="text-xs text-slate-400 space-y-1 block">e/ou equipamentos destas tags (separe por vírgula)
          <Input value={f.tagsText} onChange={e => set({ tagsText: e.target.value })} placeholder="BACKBONE, TRANSPORTE" className="h-8 bg-sunken border-line" /></label>
        <div className="grid grid-cols-2 gap-3">
          {num("interval_min", "Ler a carga a cada (min)", 1, 60)}{num("topo_hours", "Redescobrir a topologia a cada (h)", 1, 48)}
          {num("warn", "Atenção a partir de (%)", 10, 99)}{num("crit", "Crítico a partir de (%)", 10, 100)}
        </div>
        <p className="text-[11px] text-slate-500">A topologia é lida por SNMP (interfaces, IPs ponto a ponto, OSPF, BGP, LLDP e membros de LAG). A carga lê só os contadores dos enlaces, dos membros e das bordas. Enlaces IS-IS entram pela sub-rede ponto a ponto; o custo mostrado é o do OSPF.</p>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => save(false)} className="h-9 border-line bg-transparent"><Save className="w-4 h-4 mr-1.5" />Salvar</Button>
          <Button onClick={() => save(true)} className="h-9 bg-brand hover:bg-brand-strong"><Radar className="w-4 h-4 mr-1.5" />Salvar e descobrir topologia</Button>
        </div>
      </div>
    </div>);
}
