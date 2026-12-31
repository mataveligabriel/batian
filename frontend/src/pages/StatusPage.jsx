import React, { useCallback, useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { usePageActive } from "@/lib/pageActive";
import { Megaphone, Plus, Settings2, CheckCircle2, Users, Clock } from "lucide-react";

// Status para o atendimento: ocorrências abertas com quantos clientes foram afetados, região, causa e previsão.
// As automáticas nascem dos incidentes (queda de PON/OLT/BNG); o NOC também abre na mão. Interna, com login.

const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const nf = (n) => Number(n || 0).toLocaleString("pt-BR");
const hhmm = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const since = (iso, end) => {
  const s = Math.max(0, ((end ? new Date(end) : new Date()) - new Date(iso)) / 1000);
  return s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}` : `${Math.max(1, Math.floor(s / 60))} min`;
};

function Editor({ ev, causes, onSaved, onClose }) {
  const isNew = !ev;
  const [f, setF] = useState({ title: ev?.title || "", region: ev?.region || "", cause: ev?.cause || "outro", customers: ev?.customers ?? "", forecast: ev?.forecast || "", note: "", notify: true });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, customers: f.customers === "" ? null : Number(f.customers) };
      if (isNew) await api.post("/status/events", body); else await api.put(`/status/events/${ev.id}`, body);
      toast.success(f.notify ? "Salvo e avisado ao atendimento" : "Salvo"); onSaved(); onClose();
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 border-t border-line pt-3 mt-3" data-testid="status-editor">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-400">O que está acontecendo<Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="clientes sem conexão no bairro…" className={`mt-1 ${inp}`} /></label>
        <label className="text-xs text-slate-400">Região<Input value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} placeholder="cidade / bairro / POP" className={`mt-1 ${inp}`} /></label>
        <label className="text-xs text-slate-400">Causa<select value={f.cause} onChange={(e) => setF({ ...f, cause: e.target.value })} className={`mt-1 w-full ${sel}`}>{Object.entries(causes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-slate-400">Previsão<Input value={f.forecast} onChange={(e) => setF({ ...f, forecast: e.target.value })} placeholder="ex.: até 14h" className={`mt-1 ${inp}`} /></label>
          {(isNew || !ev.auto) && <label className="text-xs text-slate-400">Clientes (estimado)<Input type="number" value={f.customers} onChange={(e) => setF({ ...f, customers: e.target.value })} className={`mt-1 ${inp}`} /></label>}
        </div>
      </div>
      <label className="text-xs text-slate-400 block">Atualização para o atendimento<Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="ex.: equipe a caminho, fusão em andamento" className={`mt-1 ${inp}`} /></label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={f.notify} onChange={(e) => setF({ ...f, notify: e.target.checked })} />avisar o grupo do atendimento</label>
        <Button size="sm" onClick={save} disabled={busy || (isNew && (!f.title || !f.region))} className="ml-auto" data-testid="status-save">{isNew ? "Abrir ocorrência" : "Salvar"}</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancelar</Button>
      </div>
    </div>
  );
}

function Event({ ev, causes, reload, open }) {
  const [edit, setEdit] = useState(false);
  const resolve = async () => {
    const note = window.prompt("Normalizar esta ocorrência? Observação para o atendimento (opcional):", "");
    if (note === null) return;
    try { await api.post(`/status/events/${ev.id}/resolve`, { note, notify: true }); toast.success("Normalizado"); reload(); } catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className={`${box} p-4 ${open ? "border-l-4 border-l-red-500" : ""}`} data-testid="status-event">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-slate-500">{ev.region || "região não informada"}{ev.incident_number ? ` · incidente #${ev.incident_number}` : " · aberta pelo NOC"}</div>
          <div className="text-base font-semibold text-slate-100 break-words">{ev.title}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-sm">
            <span className={open ? "text-red-400 font-medium" : "text-slate-400"}><Users className="w-3.5 h-3.5 inline mr-1" />{open ? `~${nf(ev.customers)} clientes` : `pico ~${nf(ev.peak)} clientes`}</span>
            <span className="text-slate-300">{causes[ev.cause] || "Em análise"}</span>
            <span className="text-slate-400"><Clock className="w-3.5 h-3.5 inline mr-1" />desde {hhmm(ev.started_at)} ({since(ev.started_at, ev.resolved_at)})</span>
            {open && <span className={ev.forecast ? "text-sky-400" : "text-slate-500"}>previsão: {ev.forecast || "sem previsão"}</span>}
            {!open && <span className="text-emerald-500">normalizado {hhmm(ev.resolved_at)}</span>}
          </div>
          {ev.detail && <div className="text-xs text-slate-500 mt-1">{ev.detail}</div>}
        </div>
        {open && <div className="flex gap-1">
          <Button size="sm" variant="outline" onClick={() => setEdit(!edit)}>Atualizar</Button>
          <Button size="sm" variant="ghost" className="text-emerald-500" onClick={resolve}><CheckCircle2 className="w-4 h-4 mr-1" />Normalizar</Button>
        </div>}
      </div>
      {(ev.updates || []).length > 0 && <div className="mt-2 space-y-0.5">{ev.updates.slice(-5).map((u, i) => <div key={i} className="text-xs text-slate-400"><span className="text-slate-500">{hhmm(u.at)}</span> — {u.text}</div>)}</div>}
      {edit && <Editor ev={ev} causes={causes} onSaved={reload} onClose={() => setEdit(false)} />}
    </div>
  );
}

function Settings({ cfg, onSaved }) {
  const [f, setF] = useState(cfg);
  const save = async () => { try { await api.put("/status/config", f); toast.success("Salvo"); onSaved(); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className={`${box} p-4 space-y-3 max-w-3xl`}>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-400">Grupo do Telegram do atendimento<select value={f.route_id} onChange={(e) => setF({ ...f, route_id: e.target.value })} className={`mt-1 w-full ${sel}`}>
          <option value="">— não avisar —</option>{(cfg.routes || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <span className="text-[11px] text-slate-500">Os grupos são os de Configurações → Alertas (grupos do Telegram).</span></label>
        <label className="text-xs text-slate-400">Vira ocorrência a partir de (clientes)<Input type="number" value={f.min_customers} onChange={(e) => setF({ ...f, min_customers: Number(e.target.value) })} className={`mt-1 ${inp}`} /></label>
        <label className="text-xs text-slate-400">Queda no BNG que alarma (%)<Input type="number" value={f.bng_drop_pct} onChange={(e) => setF({ ...f, bng_drop_pct: Number(e.target.value) })} className={`mt-1 ${inp}`} /></label>
        <label className="text-xs text-slate-400">…e pelo menos (sessões)<Input type="number" value={f.bng_drop_min} onChange={(e) => setF({ ...f, bng_drop_min: Number(e.target.value) })} className={`mt-1 ${inp}`} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={f.notify_updates} onChange={(e) => setF({ ...f, notify_updates: e.target.checked })} />avisar de novo quando o número de clientes mudar bastante</label>
      <p className="text-[11px] text-slate-500">A região vem do primeiro grupo do equipamento (dá para corrigir na ocorrência). O número sai das ONUs que caíram na PON/OLT e das sessões que sumiram do BNG.</p>
      <Button size="sm" onClick={save}>Salvar</Button>
    </div>
  );
}

export default function StatusPage() {
  const { user } = useAuth();
  const active = usePageActive();
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showCfg, setShowCfg] = useState(false);
  const load = useCallback(() => api.get("/status/events").then((r) => setD(r.data)).catch((e) => toast.error(formatApiError(e))), []);
  const loadCfg = useCallback(() => api.get("/status/config").then((r) => setCfg(r.data)).catch(() => {}), []);
  useEffect(() => { load(); loadCfg(); }, [load, loadCfg]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 30000);
    return () => clearInterval(t);
  }, [active, load]);
  const causes = cfg?.causes || {};
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="status-page">
      <div className="flex flex-wrap items-center gap-3">
        <Megaphone className="w-5 h-5 text-slate-400" />
        <h1 className="text-xl font-semibold text-slate-100">Status para o atendimento</h1>
        {d && <span className={`text-sm ${d.open.length ? "text-red-400" : "text-emerald-500"}`}>{d.open.length ? `${d.open.length} ocorrência(s) · ~${nf(d.total_customers)} clientes afetados` : "nenhuma ocorrência aberta"}</span>}
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAdding(!adding)}><Plus className="w-4 h-4 mr-1" />Nova ocorrência</Button>
          {user?.role === "admin" && <Button size="sm" variant="ghost" onClick={() => setShowCfg(!showCfg)}><Settings2 className="w-4 h-4 mr-1" />Ajustes</Button>}
        </span>
      </div>
      {showCfg && cfg && <Settings cfg={cfg} onSaved={() => { loadCfg(); setShowCfg(false); }} />}
      {adding && <div className={`${box} p-4`}><div className="text-sm font-medium text-slate-100">Nova ocorrência</div><Editor ev={null} causes={causes} onSaved={load} onClose={() => setAdding(false)} /></div>}
      {d && d.open.map((ev) => <Event key={ev.id} ev={ev} causes={causes} reload={load} open />)}
      {d && !d.open.length && <div className={`${box} p-4 text-sm text-slate-400`}>Tudo normal. Quando uma PON, OLT ou BNG derrubar clientes, a ocorrência aparece aqui sozinha e o atendimento é avisado.</div>}
      {d && d.resolved.length > 0 && <>
        <div className="text-xs text-slate-500 pt-2">Normalizadas nos últimos 7 dias</div>
        {d.resolved.map((ev) => <Event key={ev.id} ev={ev} causes={causes} reload={load} />)}
      </>}
    </div>
  );
}
