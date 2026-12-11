import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Download, Loader2, Save, Trash2, X } from "lucide-react";

// Siglas → cidade. Os tokens dos hostnames que não casaram aparecem aqui para atribuir uma cidade.
export function CityPick({ value, onPick }) {
  const [q, setQ] = useState(value || "");
  const [opts, setOpts] = useState([]);
  useEffect(() => {
    if (q.length < 2) { setOpts([]); return undefined; }
    const t = setTimeout(() => api.get("/backbone/municipios", { params: { q } }).then(r => setOpts(r.data)).catch(() => setOpts([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative flex-1">
      <Input value={q} onChange={e => setQ(e.target.value)} placeholder="cidade…" className="h-8 bg-sunken border-line text-xs" />
      {opts.length > 0 && <div className="absolute z-20 mt-1 w-full max-h-48 overflow-y-auto rounded border border-line bg-surface shadow-lg">
        {opts.map((m, i) => <button key={i} onClick={() => { onPick(m); setQ(`${m.name}/${m.uf}`); setOpts([]); }}
          className="block w-full text-left px-2 py-1 text-xs hover:bg-slate-800">{m.name} <span className="text-slate-500">{m.uf}</span>{m.custom ? <span className="text-sky-300"> · local criado</span> : null}</button>)}
      </div>}
    </div>);
}

export default function Places({ tokens, unplaced = [], onClose, onSaved }) {
  const [d, setD] = useState(null);
  const [form, setForm] = useState({ sigla: "", city: null, lat: "", lon: "" });
  const [busy, setBusy] = useState(false);
  const [csv, setCsv] = useState("");
  const load = () => api.get("/backbone/places").then(r => setD(r.data)).catch(e => toast.error(formatApiError(e)));
  useEffect(() => { load(); }, []);
  const save = async (sigla, m) => {
    try {
      await api.put("/backbone/places", { sigla, name: m.name, uf: m.uf, lat: m.lat, lon: m.lon });
      toast.success(`${sigla} → ${m.name}/${m.uf}`);
      load(); onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const del = async (s) => { try { await api.delete(`/backbone/places/${s}`); load(); onSaved(); } catch (e) { toast.error(formatApiError(e)); } };
  const download = async () => {
    setBusy(true);
    try { const r = await api.post("/backbone/municipios/download"); toast.success(`${r.data.municipios} municípios`); load(); onSaved(); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const importCsv = async () => {
    try { const r = await api.post("/backbone/municipios/import", { csv }); toast.success(`${r.data.municipios} municípios`); setCsv(""); load(); onSaved(); }
    catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className="flex flex-col h-full" data-testid="bb-places">
      <div className="flex items-center p-4 border-b border-line"><div className="flex-1 font-semibold text-slate-100">Localidades</div>
        <button onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
      <div className="overflow-y-auto p-4 space-y-5 text-sm">
        <p className="text-[12px] text-slate-400">O equipamento vai para a cidade pela sigla no hostname (VTA, BHE, SPO…) ou pelo nome da cidade (IBITIRAMA-SW01, CAMPO-BELO-PE01).</p>
        {!!tokens?.length && <div>
          <div className="text-xs uppercase tracking-wide text-amber-300 mb-1">Sem cidade — escolha a cidade de cada sigla</div>
          <div className="space-y-1.5">{tokens.slice(0, 40).map(t => (
            <div key={t.token} className="flex items-center gap-2">
              <span className="font-mono w-14 text-slate-100">{t.token}</span>
              <CityPick onPick={(m) => save(t.token, m)} />
              <span className="text-[10px] text-slate-500 w-40 truncate" title={t.examples.join(", ")}>{t.count} equip. · {t.examples[0]}</span>
            </div>))}</div>
        </div>}
        {!!unplaced.length && <div>
          <div className="text-xs uppercase tracking-wide text-amber-300 mb-1">Equipamentos sem cidade ({unplaced.length}) — ou escolha direto</div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">{unplaced.slice(0, 200).map(u => (
            <div key={u.id} className="flex items-center gap-2">
              <span className="text-xs text-slate-200 w-44 truncate" title={u.name}>{u.name}</span>
              <CityPick onPick={async (m) => {
                try { await api.put("/backbone/device-place", { dev: u.id, name: m.name, uf: m.uf, lat: m.lat, lon: m.lon }); toast.success(`${u.name} → ${m.name}/${m.uf}`); onSaved(); }
                catch (e) { toast.error(formatApiError(e)); }
              }} />
            </div>))}</div>
        </div>}
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Nova sigla</div>
          <div className="flex gap-2 items-center">
            <Input value={form.sigla} onChange={e => setForm({ ...form, sigla: e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 6) })} placeholder="VTA" className="h-8 w-20 bg-sunken border-line text-xs font-mono" />
            <CityPick onPick={(m) => setForm({ ...form, city: m, lat: m.lat, lon: m.lon })} />
            <Button size="sm" disabled={!form.sigla || !form.city} onClick={() => { save(form.sigla, { ...form.city, lat: form.lat, lon: form.lon }); setForm({ sigla: "", city: null, lat: "", lon: "" }); }} className="h-8 bg-brand"><Save className="w-3.5 h-3.5" /></Button>
          </div>
          {d && !d.municipios && <div className="text-[11px] text-slate-500 mt-1">Sem a lista de municípios só as capitais aparecem na busca — baixe ou importe abaixo.</div>}
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Siglas cadastradas ({d?.places.length ?? "…"})</div>
          <div className="max-h-64 overflow-y-auto divide-y divide-line/60 border border-line rounded">
            {(d?.places || []).map(p => (
              <div key={p.sigla} className="flex items-center gap-2 px-2 py-1 text-xs">
                <span className="font-mono w-14 text-slate-100">{p.sigla}</span><span className="flex-1 text-slate-300">{p.name}/{p.uf}</span>
                <span className="text-slate-500 font-mono">{p.lat}, {p.lon}</span>
                <button onClick={() => del(p.sigla)} className="text-slate-500 hover:text-red-300" aria-label="Excluir"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>))}
          </div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Municípios do IBGE ({d?.municipios ?? 0})</div>
          <Button size="sm" variant="outline" onClick={download} disabled={busy} className="h-8 border-line bg-transparent">
            {busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Download className="w-3.5 h-3.5 mr-1.5" />}Baixar lista com coordenadas</Button>
          <div className="text-[11px] text-slate-500 mt-1">O servidor baixa a lista pública (IBGE, com latitude/longitude). Sem internet no servidor, cole o CSV (nome, latitude, longitude, uf ou codigo_uf):</div>
          <textarea value={csv} onChange={e => setCsv(e.target.value)} rows={3} className="w-full mt-1 rounded border border-line bg-sunken text-xs font-mono p-2" placeholder="nome,latitude,longitude,uf" />
          <Button size="sm" variant="outline" onClick={importCsv} disabled={!csv.trim()} className="h-8 border-line bg-transparent">Importar CSV</Button>
        </div>
      </div>
    </div>);
}
