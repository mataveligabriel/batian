import React, { useCallback, useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Copy, Pencil, Plus, RefreshCw, Save, Send, Trash2, X } from "lucide-react";

// Uma integração por grupo: cada Zabbix/LibreNMS tem a sua URL e as tags da operação.
// O incidente leva essas tags: vê quem tem essas operações (e os usuários marcados) e o Telegram segue os grupos de alerta delas.
const SRC = { zabbix: "Zabbix", librenms: "LibreNMS", generic: "Genérico" };
const SEV = [["", "todas (a regra geral)"], ["critical", "Crítica"], ["high", "Alta"], ["medium", "Média"], ["low", "Baixa"]];
const BLANK = { name: "", source: "zabbix", tags: [], user_ids: [], enabled: true, min_severity: "" };

function Form({ init, meta, onClose, onSaved }) {
  const [f, setF] = useState({ ...BLANK, ...(init || {}) });
  const [tq, setTq] = useState("");
  const set = (p) => setF(s => ({ ...s, ...p }));
  const flip = (k, v) => set({ [k]: f[k].includes(v) ? f[k].filter(x => x !== v) : [...f[k], v] });
  const save = async () => {
    try {
      init?.id ? await api.put(`/incidents-integrations/${init.id}`, f) : await api.post("/incidents-integrations", f);
      toast.success("Integração salva"); onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const tags = meta.tags_all.filter(([t]) => !tq || t.toLowerCase().includes(tq.toLowerCase()) || f.tags.includes(t));
  return (
    <div className="rounded-md border border-brand/40 bg-brand/5 p-4 space-y-3" data-testid="int-form">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="text-xs text-slate-400 space-y-1">Nome<Input value={f.name} onChange={e => set({ name: e.target.value })} placeholder="Zabbix HELP" className="h-9 bg-sunken border-line" /></label>
        <label className="text-xs text-slate-400 space-y-1">Sistema
          <select value={f.source} onChange={e => set({ source: e.target.value })} className="block w-full h-9 px-2 rounded-md bg-sunken border border-line text-slate-100 text-sm">
            {Object.entries(SRC).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="text-xs text-slate-400 space-y-1">Abrir incidente a partir de
          <select value={f.min_severity} onChange={e => set({ min_severity: e.target.value })} className="block w-full h-9 px-2 rounded-md bg-sunken border border-line text-slate-100 text-sm">
            {SEV.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <div>
        <div className="flex items-center gap-2 mb-1"><span className="text-xs text-slate-400 flex-1">Tags (grupos) deste {SRC[f.source]} — os incidentes entram com elas</span>
          <Input value={tq} onChange={e => setTq(e.target.value)} placeholder="buscar…" className="h-7 w-36 bg-sunken border-line text-xs" /></div>
        <div className="flex flex-wrap gap-1 max-h-36 overflow-y-auto">
          {tags.map(([t, n]) => <button key={t} type="button" onClick={() => flip("tags", t)}
            className={`px-2 py-1 rounded border text-[11px] ${f.tags.includes(t) ? "border-brand bg-brand/20 text-slate-100" : "border-line text-slate-400"}`}>{t} <span className="opacity-60">{n}</span></button>)}
        </div>
      </div>
      <div>
        <div className="text-xs text-slate-400 mb-1">Ver também (além de quem já tem essas tags nas operações)</div>
        <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
          {meta.users.map(u => <button key={u.id} type="button" onClick={() => flip("user_ids", u.id)}
            className={`px-2 py-1 rounded border text-[11px] ${f.user_ids.includes(u.id) ? "border-brand bg-brand/20 text-slate-100" : "border-line text-slate-400"}`}>{u.name}</button>)}
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={f.enabled} onChange={e => set({ enabled: e.target.checked })} /> ativa</label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} className="h-9 text-slate-300"><X className="w-4 h-4 mr-1" />Cancelar</Button>
        <Button onClick={save} className="h-9 bg-brand hover:bg-brand-strong"><Save className="w-4 h-4 mr-1.5" />Salvar</Button>
      </div>
    </div>);
}

export default function IncIntegrations() {
  const [d, setD] = useState(null);
  const [edit, setEdit] = useState(null);       // null | {} (nova) | integração
  const load = useCallback(() => api.get("/incidents-integrations").then(r => setD(r.data)).catch(e => toast.error(formatApiError(e))), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="text-xs text-slate-500">Carregando…</div>;
  const url = (i) => `${window.location.origin}/api/hooks/inc/${i.token}`;
  const copy = (t) => { navigator.clipboard?.writeText(t); toast.success("Copiado"); };
  const rotate = async (i) => {
    if (!window.confirm(`Gerar token novo para "${i.name}"? A URL atual para de funcionar e precisa ser trocada no ${SRC[i.source]}.`)) return;
    try { await api.put(`/incidents-integrations/${i.id}`, { rotate: true }); load(); toast.success("Token novo gerado"); } catch (e) { toast.error(formatApiError(e)); }
  };
  const del = async (i) => {
    if (!window.confirm(`Excluir a integração "${i.name}"? A URL dela para de funcionar.`)) return;
    try { await api.delete(`/incidents-integrations/${i.id}`); load(); } catch (e) { toast.error(formatApiError(e)); }
  };
  const test = async (i) => {
    try {
      const body = i.source === "zabbix" ? { event_id: "teste-bastion", event_value: "1", severity: "High", host: "teste", trigger: `Teste da integração ${i.name}`, message: "Pode resolver." }
        : i.source === "librenms" ? { id: "teste-bastion", state: "1", severity: "critical", hostname: "teste", title: `Teste da integração ${i.name}`, msg: "Pode resolver." }
        : { key: "teste-bastion", severity: "high", title: `Teste da integração ${i.name}`, host: "teste", description: "Pode resolver." };
      const r = await fetch(url(i), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || r.status);
      toast.success(j.number ? `Incidente #${j.number} (${j.action === "repeated" ? "somado" : "aberto"}) com as tags ${(i.tags || []).join(", ") || "—"}` : `Recebido: ${j.action}`);
      load();
    } catch (e) { toast.error(`Falhou: ${e.message}`); }
  };
  return (
    <div className="space-y-3" data-testid="inc-integrations">
      {d.integrations.map(i => edit?.id === i.id
        ? <Form key={i.id} init={i} meta={d} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />
        : (
          <div key={i.id} className="rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-100">{i.name}</span>
              <span className="text-[11px] px-1.5 rounded border border-line text-slate-400">{SRC[i.source]}</span>
              {!i.enabled && <span className="text-[11px] text-amber-300">desativada</span>}
              <span className="flex flex-wrap gap-1">{(i.tags || []).map(t => <span key={t} className="text-[11px] px-1.5 rounded bg-brand/20 text-slate-100">{t}</span>)}</span>
              <span className="ml-auto text-[11px] text-slate-500">{i.count || 0} evento(s){i.last_at ? ` · último ${new Date(i.last_at).toLocaleString("pt-BR")}` : " · ainda nada recebido"}</span>
            </div>
            <div className="flex gap-2 items-center mt-2">
              <code className="flex-1 min-w-0 truncate text-[11px] bg-sunken border border-line rounded px-2 py-1.5 text-slate-300">{url(i)}</code>
              <Button size="sm" variant="ghost" onClick={() => copy(url(i))} title="Copiar URL" className="h-8 text-slate-400"><Copy className="w-4 h-4" /></Button>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Quem vê: administradores{i.users_seeing?.length ? `, ${i.users_seeing.join(", ")}` : ""}. Telegram: o chat principal e os grupos de alerta das tags {(i.tags || []).join(", ") || "—"}.</div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              <Button size="sm" variant="outline" onClick={() => test(i)} className="h-7 border-line bg-transparent text-xs"><Send className="w-3.5 h-3.5 mr-1" />Testar</Button>
              <Button size="sm" variant="outline" onClick={() => setEdit(i)} className="h-7 border-line bg-transparent text-xs"><Pencil className="w-3.5 h-3.5 mr-1" />Editar</Button>
              <Button size="sm" variant="ghost" onClick={() => rotate(i)} className="h-7 text-amber-300 text-xs"><RefreshCw className="w-3.5 h-3.5 mr-1" />Token novo</Button>
              <Button size="sm" variant="ghost" onClick={() => del(i)} className="h-7 text-red-300 text-xs ml-auto"><Trash2 className="w-3.5 h-3.5 mr-1" />Excluir</Button>
            </div>
          </div>))}
      {edit && !edit.id ? <Form meta={d} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />
        : <Button size="sm" onClick={() => setEdit({})} className="h-8 bg-brand hover:bg-brand-strong"><Plus className="w-4 h-4 mr-1" />Nova integração de grupo</Button>}
      {!d.integrations.length && <p className="text-[11px] text-slate-500">Nenhuma ainda. A URL geral abaixo continua valendo para quem não precisa separar.</p>}
    </div>);
}
