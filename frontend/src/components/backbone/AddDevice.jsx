import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Plus, Trash2, X } from "lucide-react";
import { CityPick } from "./Places";

// Põe no mapa equipamentos que o escopo (grupos/hostnames) não pegou, já na cidade certa se quiser.
export default function AddDevice({ onClose, onSaved }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState([]);
  const [extra, setExtra] = useState([]);
  const [pick, setPick] = useState(null);       // {dev, city}
  const [busy, setBusy] = useState(false);
  const loadExtra = () => api.get("/backbone/devices", { params: { extra_only: true } }).then(r => setExtra(r.data.devices)).catch(() => {});
  useEffect(() => { loadExtra(); }, []);
  useEffect(() => {
    const t = setTimeout(() => api.get("/backbone/devices", { params: { q } }).then(r => setList(r.data.devices)).catch(e => toast.error(formatApiError(e))), 250);
    return () => clearTimeout(t);
  }, [q]);
  const add = async () => {
    setBusy(true);
    try {
      const c = pick.city;
      const r = await api.post("/backbone/devices", { dev: pick.dev.id, ...(c ? { name: c.name, uf: c.uf, lat: c.lat, lon: c.lon } : {}) });
      toast.success(`${r.data.name} no mapa · ${r.data.ports} porta(s) lida(s)`);
      setPick(null); loadExtra(); onSaved();
      setList(l => l.map(d => (d.id === pick.dev.id ? { ...d, in_map: true, extra: true } : d)));
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const remove = async (id) => { try { await api.delete(`/backbone/devices/${id}`); loadExtra(); onSaved(); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className="flex flex-col h-full" data-testid="bb-add-device">
      <div className="flex items-center p-4 border-b border-line"><div className="flex-1 font-semibold text-slate-100">Adicionar equipamento ao mapa</div>
        <button onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
      <div className="overflow-y-auto p-4 space-y-4 text-sm">
        <p className="text-[12px] text-slate-400">Para equipamentos fora dos grupos escolhidos ou que a descoberta não pegou. As portas são lidas na hora por SNMP; depois dá para ligar com <b>Enlace</b>. Na próxima descoberta ele entra como os outros.</p>
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="buscar por nome ou IP…" className="h-8 bg-sunken border-line text-xs" autoFocus />
        <div className="border border-line rounded divide-y divide-line/60 max-h-72 overflow-y-auto">
          {list.map(d => (
            <div key={d.id} className="px-2 py-1.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-slate-100">{d.name} <span className="text-slate-500 font-mono">{d.host}</span></span>
                <span className="text-slate-500">{d.device_type}</span>
                {d.in_map ? <span className="text-emerald-300">no mapa</span>
                  : <button onClick={() => setPick(pick?.dev.id === d.id ? null : { dev: d, city: null })} className="text-brand-soft hover:underline">adicionar</button>}
              </div>
              {pick?.dev.id === d.id && <div className="flex items-center gap-2 mt-1.5">
                <CityPick onPick={(m) => setPick(p => ({ ...p, city: m }))} />
                <Button size="sm" onClick={add} disabled={busy} className="h-8 bg-brand"><Plus className="w-3.5 h-3.5 mr-1" />{pick.city ? `em ${pick.city.name}` : "pelo hostname"}</Button>
              </div>}
            </div>))}
          {!list.length && <div className="px-2 py-2 text-[11px] text-slate-500">Nenhum equipamento encontrado.</div>}
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Adicionados à mão ({extra.length})</div>
          <div className="border border-line rounded divide-y divide-line/60">
            {extra.map(d => (
              <div key={d.id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                <span className="flex-1 truncate text-slate-200">{d.name}</span>
                <button onClick={() => remove(d.id)} className="text-slate-500 hover:text-red-300" aria-label="Tirar do mapa"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>))}
            {!extra.length && <div className="px-2 py-2 text-[11px] text-slate-500">Nenhum.</div>}
          </div>
        </div>
      </div>
    </div>);
}
