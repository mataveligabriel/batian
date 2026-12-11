import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { X } from "lucide-react";
import { ago } from "./util";

// O que a descoberta achou em cada equipamento e, quando ficou sem enlace, o motivo provável.
export default function Diag({ onClose }) {
  const [d, setD] = useState(null);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(true);
  useEffect(() => { api.get("/backbone/diag").then(r => setD(r.data)).catch(e => toast.error(formatApiError(e))); }, []);
  const rows = useMemo(() => (d?.rows || []).filter(r => (!only || !r.links) && (!q || `${r.name} ${r.type || ""} ${r.sys_name || ""}`.toLowerCase().includes(q.toLowerCase()))), [d, q, only]);
  return (
    <div className="flex flex-col h-full" data-testid="bb-diag">
      <div className="flex items-center p-4 border-b border-line"><div className="flex-1"><div className="font-semibold text-slate-100">Diagnóstico da coleta</div>
        <div className="text-[11px] text-slate-500">descoberta {ago(d?.at)} · {d?.rows.length ?? 0} equipamento(s) · {(d?.rows || []).filter(r => !r.links).length} sem enlace</div></div>
        <button onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
      <div className="flex gap-2 items-center px-4 py-2 border-b border-line">
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="filtrar (nome, tipo: datacom…)" className="h-8 bg-sunken border-line text-xs" />
        <label className="flex items-center gap-1 text-[11px] text-slate-400 shrink-0"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />só sem enlace</label>
      </div>
      <div className="overflow-y-auto">
        {!d ? <div className="p-4 text-xs text-slate-500">carregando…</div> : !d.rows.length ? <div className="p-4 text-xs text-slate-500">Rode a descoberta da topologia de novo para gerar o diagnóstico.</div> :
          rows.map(r => (
            <div key={r.id} className="px-4 py-2 border-b border-line/60 text-[12px]">
              <div className="flex gap-2"><span className="text-slate-100 font-medium truncate flex-1">{r.name}</span>
                <span className="text-slate-500">{r.type || "?"}</span>
                <span className={r.links ? "text-emerald-300" : r.ok ? "text-amber-300" : "text-red-300"}>{r.links ? `${r.links} enlace(s)` : r.ok ? "sem enlace" : "sem leitura"}</span></div>
              <div className="text-[11px] text-slate-500 font-mono">{r.ok ? `${r.ifaces} interfaces · ${r.p2p} IP /29–/31${r.p2p_alone ? ` (${r.p2p_alone} sem o outro lado)` : ""} · LLDP ${r.lldp_match}/${r.lldp} · OSPF ${r.ospf ? "sim" : "não"}${r.vlan_ports ? ` · ${r.vlan_ports} Vlanif→porta` : ""}${r.borders ? ` · ${r.borders} borda(s)` : ""}` : ""}{r.sys_name && r.sys_name !== r.name ? ` · sysName ${r.sys_name}` : ""}</div>
              {r.why && <div className={`text-[11px] ${r.ok ? "text-amber-300" : "text-red-300"}`}>{r.why}</div>}
            </div>))}
      </div>
    </div>);
}
