import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Plus, Trash2, X } from "lucide-react";
import { fmtMbps } from "./util";

// Enlaces que a descoberta não acha (rádio, L2 sem LLDP, transporte de terceiro…): equipamento A + porta, equipamento B (+ porta).
function DevPick({ devices, value, onChange, placeholder }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => devices.filter(d => !q || d.name.toLowerCase().includes(q.toLowerCase())).slice(0, 300), [devices, q]);
  return (
    <div className="space-y-1">
      <Input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} className="h-8 bg-sunken border-line text-xs" />
      <select value={value} onChange={e => onChange(e.target.value)} size={5} className="w-full rounded border border-line bg-sunken text-xs">
        {list.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </div>);
}

function IfPick({ dev, value, onChange, optional }) {
  const [ports, setPorts] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setPorts(null); setErr("");
    if (!dev) return undefined;
    let alive = true;
    api.get(`/backbone/device/${dev}/ports`).then(r => alive && setPorts(r.data)).catch(e => alive && (setErr(formatApiError(e)), setPorts([])));
    return () => { alive = false; };
  }, [dev]);
  return (
    <div>
      <select value={value} onChange={e => onChange(e.target.value)} className="w-full h-8 rounded border border-line bg-sunken text-xs px-1" disabled={!dev || !ports}>
        <option value="">{!dev ? "escolha o equipamento" : !ports ? "lendo as portas…" : optional ? "porta do lado B (opcional)" : "porta do lado A"}</option>
        {(ports || []).map(i => <option key={i.idx} value={i.idx}>{i.name}{i.lag ? " (LAG)" : ""} · {fmtMbps(i.speed)}</option>)}
      </select>
      {err && <div className="text-[10px] text-red-300 mt-0.5">{err}</div>}
    </div>);
}

export default function ManualLinks({ onClose, onSaved }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState({ a: "", a_idx: "", b: "", b_idx: "", name: "", capacity_mbps: "" });
  const load = () => api.get("/backbone/manual-links").then(r => setD(r.data)).catch(e => toast.error(formatApiError(e)));
  useEffect(() => { load(); }, []);
  const set = (p) => setF(s => ({ ...s, ...p }));
  const create = async () => {
    try {
      await api.post("/backbone/manual-links", { ...f, capacity_mbps: f.capacity_mbps ? Number(f.capacity_mbps) * 1000 : null });
      toast.success("Enlace criado — o tráfego aparece na próxima leitura");
      setF({ a: "", a_idx: "", b: "", b_idx: "", name: "", capacity_mbps: "" }); load(); onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const del = async (id) => { try { await api.delete(`/backbone/manual-links/${id}`); load(); onSaved(); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className="flex flex-col h-full" data-testid="bb-manual">
      <div className="flex items-center p-4 border-b border-line"><div className="flex-1 font-semibold text-slate-100">Enlaces criados à mão</div>
        <button onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
      <div className="overflow-y-auto p-4 space-y-4 text-sm">
        <p className="text-[12px] text-slate-400">Para o que a descoberta não acha (rádio, L2 sem LLDP, transporte de terceiro). O tráfego é medido na porta do lado A (se for LAG, nos membros); a porta do lado B é opcional.</p>
        {!d ? <div className="text-xs text-slate-500">carregando…</div> : !d.devices.length ? <div className="text-xs text-amber-300">Nenhum equipamento no mapa ainda: escolha os grupos na engrenagem ou use "Equipamento".</div> : <>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><div className="text-xs text-slate-400">Lado A</div>
              <DevPick devices={d.devices} value={f.a} onChange={(a) => set({ a, a_idx: "" })} placeholder="buscar equipamento…" />
              <IfPick dev={f.a} value={f.a_idx} onChange={(a_idx) => set({ a_idx })} /></div>
            <div className="space-y-1.5"><div className="text-xs text-slate-400">Lado B</div>
              <DevPick devices={d.devices.filter(x => x.id !== f.a)} value={f.b} onChange={(b) => set({ b, b_idx: "" })} placeholder="buscar equipamento…" />
              <IfPick dev={f.b} value={f.b_idx} onChange={(b_idx) => set({ b_idx })} optional /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-400 space-y-1">Nome (opcional)<Input value={f.name} onChange={e => set({ name: e.target.value })} placeholder="rádio PTP, fibra de terceiro…" className="h-8 bg-sunken border-line text-xs" /></label>
            <label className="text-xs text-slate-400 space-y-1">Capacidade em Gbps (vazio = da porta)<Input type="number" min="0" step="0.1" value={f.capacity_mbps} onChange={e => set({ capacity_mbps: e.target.value })} className="h-8 bg-sunken border-line text-xs" /></label>
          </div>
          <div className="flex justify-end"><Button onClick={create} disabled={!f.a || !f.b || f.a_idx === ""} className="h-9 bg-brand hover:bg-brand-strong"><Plus className="w-4 h-4 mr-1.5" />Criar enlace</Button></div>
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Criados ({d.links.length})</div>
            <div className="divide-y divide-line/60 border border-line rounded">
              {d.links.map(m => (
                <div key={m.id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                  <span className="flex-1 text-slate-200 truncate">{m.a_name} ↔ {m.b_name}{m.name ? <span className="text-slate-500"> · {m.name}</span> : null}{m.capacity_mbps ? <span className="text-slate-500"> · {fmtMbps(m.capacity_mbps)}</span> : null}</span>
                  <button onClick={() => del(m.id)} className="text-slate-500 hover:text-red-300" aria-label="Excluir"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>))}
              {!d.links.length && <div className="px-2 py-2 text-[11px] text-slate-500">Nenhum ainda.</div>}
            </div>
          </div>
        </>}
      </div>
    </div>);
}
