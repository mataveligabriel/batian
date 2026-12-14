import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { LayoutDashboard, Plus, Pencil, Save, Trash2, ChevronUp, ChevronDown, Loader2, Maximize, Link2, Copy, RotateCcw, ExternalLink, X, Eye } from "lucide-react";
import { OpsHeader, OpsGrid } from "@/components/ops/OpsView";

// Painéis de operação: o NOC monta a tela com os blocos que quer (BNG, OLTs/PONs, incidentes, equipamentos, tráfego)
const sel = "h-9 rounded-md bg-sunken border border-line px-2 text-sm text-slate-200";
const lbl = "text-xs text-slate-400 mb-1 block";
const WIDTHS = [[3, "¼"], [4, "⅓"], [6, "½"], [8, "⅔"], [12, "inteira"]];
const SOURCES = [["bastion", "BastiON (ping/interface)"], ["gpon", "GPON"], ["zabbix", "Zabbix"], ["librenms", "LibreNMS"], ["syslog", "Syslog"], ["trap", "Trap SNMP"],
  ["probe", "Sondas"], ["bgp", "Monitor BGP"], ["virt", "Virtualização"], ["generic", "Webhook"], ["manual", "Manual"]];
const SEVS = [["info", "Todas"], ["low", "Atenção ou mais"], ["medium", "Média ou mais"], ["high", "Alta ou mais"], ["critical", "Só crítica"]];
const rid = () => Math.random().toString(36).slice(2, 12);

function Chips({ options, value, onChange }) {
  return <div className="flex flex-wrap gap-1">{options.map(([k, l]) => {
    const on = value.includes(k);
    return <button key={k} type="button" onClick={() => onChange(on ? value.filter(x => x !== k) : [...value, k])}
      className={`text-xs px-2 py-1 rounded border ${on ? "border-brand/60 text-brand-soft bg-brand/10" : "border-line text-slate-400"}`}>{l}</button>;
  })}</div>;
}

function TrafficPick({ value, onChange }) {
  const [dashes, setDashes] = useState([]);
  const [ws, setWs] = useState([]);
  useEffect(() => { api.get("/dashboards").then(r => setDashes(r.data || [])).catch(() => {}); }, []);
  useEffect(() => { if (value.dashboard_id) api.get(`/dashboards/${value.dashboard_id}`).then(r => setWs((r.data.widgets || []).filter(w => w.type !== "optics"))).catch(() => setWs([])); else setWs([]); }, [value.dashboard_id]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div><label className={lbl}>Dashboard</label><select value={value.dashboard_id || ""} onChange={e => onChange({ ...value, dashboard_id: e.target.value, widget_id: "" })} className={`${sel} w-full`}>
        <option value="">escolha…</option>{dashes.map(d => <option key={d.id} value={d.id}>{d.group ? `${d.group} · ` : ""}{d.name}</option>)}</select></div>
      <div><label className={lbl}>Gráfico</label><select value={value.widget_id || ""} onChange={e => onChange({ ...value, widget_id: e.target.value })} className={`${sel} w-full`} disabled={!ws.length}>
        <option value="">escolha…</option>{ws.map(w => <option key={w.id} value={w.id}>{w.title || w.if_name || w.id}{w.type === "aggregate" ? " (agregado)" : ""}</option>)}</select></div>
    </div>
  );
}

function DashPick({ value, onChange }) {
  const [dashes, setDashes] = useState([]);
  useEffect(() => { api.get("/dashboards").then(r => setDashes(r.data || [])).catch(() => {}); }, []);
  return (
    <div><label className={lbl}>Dashboards (todos os gráficos de cada um, na ordem escolhida)</label>
      <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto">{dashes.map(d => {
        const on = (value || []).includes(d.id);
        return <button key={d.id} type="button" onClick={() => onChange(on ? value.filter(x => x !== d.id) : [...(value || []), d.id])}
          className={`text-xs px-2 py-1 rounded border ${on ? "border-brand/60 text-brand-soft bg-brand/10" : "border-line text-slate-400"}`}>
          {on ? `${value.indexOf(d.id) + 1}. ` : ""}{d.group ? `${d.group} · ` : ""}{d.name} <span className="opacity-60">{(d.widgets || []).length || d.widgets_count || ""}</span></button>;
      })}{!dashes.length && <span className="text-xs text-slate-500">Nenhum dashboard criado ainda.</span>}</div>
    </div>);
}

function AvailMaps({ value, onChange }) {
  const [maps, setMaps] = useState([]);
  useEffect(() => { api.get("/avail/maps").then(r => setMaps(r.data.maps || [])).catch(() => {}); }, []);
  const roots = maps.filter(m => !m.parents?.length);
  return (
    <div><label className={lbl}>Mapas de disponibilidade (com os submapas; nada marcado = todos)</label>
      <Chips options={(roots.length ? roots : maps).map(m => [m.id, m.name])} value={value || []} onChange={onChange} /></div>
  );
}

// equipamentos do bloco: por tag do BastiON + marcar/desmarcar em massa (tirar alguns ou colocar outros fora da tag)
let _devCache = null;
const TYPE_L = { huawei: "Huawei", zte: "ZTE", fiberhome: "FiberHome", juniper: "Juniper", cisco: "Cisco", mikrotik: "MikroTik", datacom: "Datacom", a10: "A10", linux: "Linux", ubiquiti: "Ubiquiti", other: "Outro" };
function DevicesSelector({ o, set, panelTag }) {
  const [all, setAll] = useState(_devCache);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [open, setOpen] = useState(false);
  const [outside, setOutside] = useState(false);
  useEffect(() => { if (!_devCache) api.get("/ops-panels-devices").then(r => { _devCache = r.data; setAll(r.data); }).catch(() => setAll({ devices: [], tags: [] })); }, []);
  if (!all) return <div className="text-xs text-slate-500">carregando equipamentos…</div>;
  const tags = o.tags?.length ? o.tags : (o.source === "tag" && panelTag ? [panelTag] : []);
  const exc = new Set(o.exclude_ids || []), inc = new Set(o.include_ids || []);
  const base = new Set(all.devices.filter(d => tags.length && d.tags.some(t => tags.includes(t))).map(d => d.id));
  const isOn = (id) => (base.has(id) && !exc.has(id)) || inc.has(id);
  const chosen = all.devices.filter(d => isOn(d.id)).length;
  const pool = all.devices.filter(d => outside || base.has(d.id) || inc.has(d.id));
  const vis = pool.filter(d => (!type || d.type === type) && (!q || `${d.name} ${d.host}`.toLowerCase().includes(q.toLowerCase())));
  const apply = (ids, on) => {
    const e = new Set(exc), i = new Set(inc);
    ids.forEach(id => { if (base.has(id)) { on ? e.delete(id) : e.add(id); } else { on ? i.add(id) : i.delete(id); } });
    set({ exclude_ids: [...e], include_ids: [...i] });
  };
  const types = [...new Set(pool.map(d => d.type))].sort();
  return (
    <div className="space-y-2" data-testid="ops-dev-selector">
      <div><label className={lbl}>Tags do BastiON (equipamentos com qualquer uma delas)</label>
        <div className="flex flex-wrap gap-1">{all.tags.map(t => { const on = tags.includes(t.name);
          return <button key={t.name} type="button" onClick={() => set({ source: "tags", tags: on ? tags.filter(x => x !== t.name) : [...tags, t.name] })}
            className={`text-xs px-2 py-1 rounded border ${on ? "border-brand/60 text-brand-soft bg-brand/10" : "border-line text-slate-400"}`}>{t.name} <span className="text-slate-500">{t.count}</span></button>; })}</div></div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-200"><b>{chosen}</b> equipamento(s) no bloco</span>
        {(exc.size > 0 || inc.size > 0) && <span className="text-xs text-slate-400">({exc.size} tirado(s) · {inc.size} colocado(s) à mão)</span>}
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(v => !v)} className="h-7">{open ? "Fechar lista" : "Ajustar seleção"}</Button>
        {(exc.size > 0 || inc.size > 0) && <Button type="button" size="sm" variant="ghost" onClick={() => set({ exclude_ids: [], include_ids: [] })} className="h-7 text-slate-400">desfazer ajustes</Button>}
      </div>
      {open && <div className="rounded-lg border border-line">
        <div className="flex flex-wrap items-center gap-2 p-2 border-b border-line">
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="filtrar por nome ou IP" className="bg-sunken border-line h-8 w-56" />
          <select value={type} onChange={e => setType(e.target.value)} className={`${sel} h-8`}><option value="">todos os tipos</option>{types.map(t => <option key={t} value={t}>{TYPE_L[t] || t || "sem tipo"}</option>)}</select>
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => apply(vis.map(d => d.id), true)}>Marcar {vis.length} visíveis</Button>
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => apply(vis.map(d => d.id), false)}>Tirar {vis.length} visíveis</Button>
          <label className="flex items-center gap-1.5 text-xs text-slate-400 ml-auto"><Switch checked={outside} onCheckedChange={setOutside} />mostrar também os fora das tags</label>
        </div>
        <div className="max-h-72 overflow-auto">
          {vis.slice(0, 800).map(d => (
            <label key={d.id} className="flex items-center gap-2 px-2 py-1 text-sm hover:bg-white/5 cursor-pointer">
              <input type="checkbox" checked={isOn(d.id)} onChange={e => apply([d.id], e.target.checked)} />
              <span className="text-slate-100 truncate">{d.name}</span><span className="text-xs text-slate-500 font-mono">{d.host}</span>
              <span className="ml-auto text-[11px] text-slate-500">{TYPE_L[d.type] || d.type}{d.tags.length ? ` · ${d.tags.join(", ")}` : ""}</span>
            </label>))}
          {vis.length > 800 && <div className="text-xs text-slate-500 p-2">mostrando 800 de {vis.length}: use o filtro (os botões de marcar/tirar valem para todos os {vis.length})</div>}
          {!vis.length && <div className="text-xs text-slate-500 p-3">{tags.length ? "Nenhum equipamento com esse filtro." : "Escolha uma tag acima ou ligue \"mostrar também os fora das tags\" para escolher um a um."}</div>}
        </div>
      </div>}
    </div>
  );
}

function WidgetEditor({ w, meta, onChange, onUp, onDown, onDel, panelTag, devTags = [] }) {
  const o = w.opts || {};
  const set = (k, v) => onChange({ ...w, opts: { ...o, [k]: v } });
  return (
    <div className="rounded-xl border border-line bg-surface p-3 space-y-3" data-testid={`ops-edit-${w.type}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-slate-100 w-56 truncate">{meta.widgets[w.type]}</span>
        <Input value={w.title || ""} onChange={e => onChange({ ...w, title: e.target.value })} placeholder="título (opcional)" className="bg-sunken border-line h-8 w-56" />
        <div className="flex gap-0.5" title="Largura">{WIDTHS.map(([v, l]) => <button key={v} type="button" onClick={() => onChange({ ...w, w: v })}
          className={`h-8 px-2 rounded text-xs border ${w.w === v ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`}>{l}</button>)}</div>
        <div className="ml-auto flex gap-1">
          <Button size="icon" variant="ghost" onClick={onUp} title="Subir"><ChevronUp className="w-4 h-4" /></Button>
          <Button size="icon" variant="ghost" onClick={onDown} title="Descer"><ChevronDown className="w-4 h-4" /></Button>
          <Button size="icon" variant="ghost" onClick={onDel} title="Tirar" className="text-slate-500 hover:text-red-300"><Trash2 className="w-4 h-4" /></Button>
        </div>
      </div>
      {w.type === "kpis" && <>
        <Chips options={Object.entries(meta.kpi_items)} value={o.items || []} onChange={v => set("items", v)} />
        {(o.items || []).includes("traffic") && (() => {
          const list = o.traffics || (o.traffic?.dashboard_id ? [o.traffic] : []);
          const setL = (l) => onChange({ ...w, opts: { ...o, traffics: l, traffic: undefined } });
          return (
            <div className="space-y-2 rounded-lg border border-line/70 p-2">
              <div className="text-xs text-slate-300">Indicadores de tráfego — um número grande para cada gráfico (download e upload atuais)</div>
              {list.map((t, k) => (
                <div key={k} className="grid gap-2 sm:grid-cols-[1fr_12rem_auto] items-end">
                  <TrafficPick value={t} onChange={v => setL(list.map((x, j2) => (j2 === k ? { ...x, ...v } : x)))} />
                  <div><label className={lbl}>Nome no indicador</label><Input value={t.label || ""} onChange={e => setL(list.map((x, j2) => (j2 === k ? { ...x, label: e.target.value } : x)))} placeholder="usa o nome do gráfico" className="bg-sunken border-line h-9" /></div>
                  <Button type="button" size="sm" variant="ghost" className="h-9 text-slate-400 hover:text-red-300" onClick={() => setL(list.filter((_, j2) => j2 !== k))} title="Tirar"><Trash2 className="w-4 h-4" /></Button>
                </div>))}
              <Button type="button" size="sm" variant="outline" className="h-8 border-line" onClick={() => setL([...list, { dashboard_id: list[list.length - 1]?.dashboard_id || "", widget_id: "", label: "" }])}><Plus className="w-3.5 h-3.5 mr-1" />Adicionar gráfico</Button>
            </div>);
        })()}
        {(o.items || []).includes("avail_down") && <AvailMaps value={o.avail_maps} onChange={v => set("avail_maps", v)} />}
      </>}
      {w.type === "incidents" && <>
        <div><label className={lbl}>Origens (nada marcado = todas)</label><Chips options={SOURCES} value={o.sources || []} onChange={v => set("sources", v)} /></div>
        <div className="flex flex-wrap items-end gap-3">
          <div><label className={lbl}>Severidade</label><select value={o.min_severity || "info"} onChange={e => set("min_severity", e.target.value)} className={sel}>{SEVS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div><label className={lbl}>Mostrar até</label><Input type="number" value={o.limit || 50} onChange={e => set("limit", Number(e.target.value))} className="bg-sunken border-line h-9 w-24" /></div>
          <label className="flex items-center gap-2 text-sm text-slate-300 h-9"><Switch checked={o.avail !== false} onCheckedChange={v => set("avail", v)} />Juntar quem está fora no mapa de disponibilidade (switches, backbone)</label>
        </div>
        {o.avail !== false && <AvailMaps value={o.avail_maps} onChange={v => set("avail_maps", v)} />}
      </>}
      {w.type === "devices" && <>
        <div className="flex flex-wrap gap-2">{[["tags", "Por tag do BastiON"], ["avail", "Do mapa de disponibilidade"]].map(([k, l]) => {
          const cur = o.source === "avail" ? "avail" : "tags";
          return <button key={k} type="button" onClick={() => set("source", k)} className={`h-8 px-3 rounded-md text-sm border ${cur === k ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`}>{l}</button>; })}
          <label className="flex items-center gap-2 text-sm text-slate-300 ml-2"><Switch checked={o.group_by_type !== false} onCheckedChange={v => set("group_by_type", v)} />separar por tipo</label></div>
        {o.source === "avail" ? <AvailMaps value={o.avail_maps} onChange={v => set("avail_maps", v)} />
          : <DevicesSelector o={o} panelTag={panelTag} set={(patch) => onChange({ ...w, opts: { ...o, ...(o.source === "ids" ? { source: "tags", include_ids: [...new Set([...(o.include_ids || []), ...(o.device_ids || [])])] } : {}), ...patch } })} />}
      </>}
      {w.type === "traffic" && <div className="grid gap-2 sm:grid-cols-[1fr_10rem]"><TrafficPick value={o} onChange={v => onChange({ ...w, opts: { ...o, ...v } })} />
        <div><label className={lbl}>Período</label><select value={o.minutes || 1440} onChange={e => set("minutes", Number(e.target.value))} className={`${sel} w-full`}>
          {[[60, "1 hora"], [360, "6 horas"], [1440, "24 horas"], [10080, "7 dias"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div></div>}
      {w.type === "dashboards" && <div className="space-y-2"><DashPick value={o.dashboard_ids || []} onChange={v => set("dashboard_ids", v)} />
        <div className="flex flex-wrap gap-3">
          <div><label className={lbl}>Período</label><select value={o.minutes || 1440} onChange={e => set("minutes", Number(e.target.value))} className={sel}>
            {[[60, "1 hora"], [360, "6 horas"], [1440, "24 horas"], [10080, "7 dias"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div><label className={lbl}>Gráficos por linha</label><select value={o.cols || 0} onChange={e => set("cols", Number(e.target.value))} className={sel}>
            {[[0, "automático"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <p className="text-[11px] text-slate-500">Dica: deixe este bloco com largura inteira (12) para caber vários gráficos por linha.</p></div>}
      {["bng", "olts", "pons"].includes(w.type) && <label className="flex items-center gap-2 text-sm text-slate-300"><Switch checked={!!o.only_alarms} onCheckedChange={v => set("only_alarms", v)} />Mostrar só o que está com problema</label>}
      {w.type === "pons" && <div className="flex items-center gap-2 text-sm text-slate-300"><span>Mostrar só quedas das últimas</span>
        <Input type="number" min={1} max={720} value={o.max_hours || 72} onChange={e => set("max_hours", Number(e.target.value) || 72)} className="bg-sunken border-line h-8 w-20" /><span>horas (ONU fora há mais tempo não aparece)</span></div>}
      {["bng", "olts", "pons", "incidents"].includes(w.type) && <div className="rounded-lg border border-line/70 p-2 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-300">{w.type === "bng" ? "Quais BNGs" : w.type === "incidents" ? "Incidentes só destes equipamentos" : "Quais OLTs"} (nada escolhido = todos{panelTag ? ` da operação ${panelTag}` : ""})</span>
          {devTags.length > 0 && <Button type="button" size="sm" variant="ghost" className="h-7 text-brand-soft" onClick={() => onChange({ ...w, opts: { ...o, tags: devTags } })}>usar as tags do bloco Equipamentos</Button>}
        </div>
        <DevicesSelector o={{ ...o, source: "tags" }} panelTag="" set={(patch) => { const { source, ...rest } = patch; onChange({ ...w, opts: { ...o, ...rest } }); }} />
      </div>}
    </div>
  );
}

function Share({ p, onChange }) {
  const url = p.share?.token ? `${window.location.origin}/ops/${p.share.token}` : "";
  const call = async (body) => { try { onChange((await api.post(`/ops-panels/${p.id}/share`, body)).data); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className="rounded-xl border border-line bg-surface p-3 flex flex-wrap items-center gap-3" data-testid="ops-share">
      <Link2 className="w-4 h-4 text-brand-soft" />
      <label className="flex items-center gap-2 text-sm text-slate-200"><Switch checked={!!p.share?.enabled} onCheckedChange={v => call({ enabled: v })} />Link público (TV, celular, sem login, só leitura)</label>
      {p.share?.enabled && url && <>
        <code className="text-xs bg-sunken border border-line rounded px-2 py-1 text-slate-300 truncate max-w-[28rem]">{url}</code>
        <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(url).then(() => toast.success("Link copiado")); }}><Copy className="w-4 h-4 mr-1" />Copiar</Button>
        <Button size="sm" variant="ghost" onClick={() => window.open(url, "_blank")}><ExternalLink className="w-4 h-4 mr-1" />Abrir</Button>
        <Button size="sm" variant="ghost" onClick={() => window.confirm("Gerar outro endereço? O atual para de funcionar na hora.") && call({ new_link: true })}><RotateCcw className="w-4 h-4 mr-1" />Novo link</Button>
        {p.share.last_seen && <span className="text-[11px] text-slate-500">visto {new Date(p.share.last_seen).toLocaleString("pt-BR")}</span>}
      </>}
    </div>
  );
}

export default function OpsPanels() {
  const [sp, setSp] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [cur, setCur] = useState(null);
  const [draft, setDraft] = useState(null);       // edição
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef(null);
  const load = useCallback(async (keep) => {
    try {
      const r = (await api.get("/ops-panels")).data;
      setMeta(r);
      const id = keep || sp.get("p") || r.panels[0]?.id;
      setCur(r.panels.find(p => p.id === id) || r.panels[0] || null);
    } catch (e) { toast.error(formatApiError(e)); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!cur || draft) return undefined;
    let alive = true, t = null;
    const tick = async () => {
      try { const r = await api.get(`/ops-panels/${cur.id}/data`); if (alive) setData(r.data); } catch (e) { /* mantém o último */ }
      if (alive) t = setTimeout(tick, (cur.refresh_sec || 30) * 1000);
    };
    setData(null); tick();
    return () => { alive = false; clearTimeout(t); };
  }, [cur?.id, cur?.updated_at, draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = async () => {
    const name = window.prompt("Nome do painel", "Visão geral da rede");
    if (!name) return;
    try { const r = (await api.post("/ops-panels", { name })).data; await load(r.id); setSp({ p: r.id }); setDraft(r); } catch (e) { toast.error(formatApiError(e)); }
  };
  const save = async () => {
    setBusy(true);
    try { const r = (await api.put(`/ops-panels/${draft.id}`, draft)).data; setDraft(null); await load(r.id); toast.success("Painel salvo"); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!window.confirm(`Excluir o painel ${cur.name}?`)) return;
    try { await api.delete(`/ops-panels/${cur.id}`); setSp({}); await load(); } catch (e) { toast.error(formatApiError(e)); }
  };
  const mv = (i, d) => { const ws = [...draft.widgets]; const j = i + d; if (j < 0 || j >= ws.length) return; [ws[i], ws[j]] = [ws[j], ws[i]]; setDraft({ ...draft, widgets: ws }); };
  const fetcher = (wid, m) => api.get(`/ops-panels/${cur.id}/traffic/${wid}`, { params: { minutes: m } });
  const dashFetcher = (wid, did, gid, m) => api.get(`/ops-panels/${cur.id}/dash/${wid}/${did}/${gid}`, { params: { minutes: m } });
  if (!meta) return <div className="p-6"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>;
  return (
    <div className="p-4 md:p-6 flex-1 overflow-y-auto space-y-4" data-testid="ops-panels-page">
      <div className="flex flex-wrap items-center gap-2">
        <LayoutDashboard className="w-6 h-6 text-brand-soft" />
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-slate-100 mr-2">Painéis de operação</h1>
        {meta.panels.length > 0 && <select value={cur?.id || ""} onChange={e => { setDraft(null); setCur(meta.panels.find(p => p.id === e.target.value)); setSp({ p: e.target.value }); }} className={`${sel} min-w-[14rem]`} data-testid="ops-select">
          {meta.panels.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <div className="ml-auto flex gap-2">
          {cur && !draft && <>
            <Button variant="outline" onClick={() => setDraft(JSON.parse(JSON.stringify(cur)))} data-testid="ops-edit"><Pencil className="w-4 h-4 mr-1.5" />Editar</Button>
            <Button variant="outline" onClick={() => boxRef.current?.requestFullscreen?.()}><Maximize className="w-4 h-4 mr-1.5" />Tela cheia</Button></>}
          {draft && <>
            <Button variant="ghost" onClick={() => setDraft(null)}><X className="w-4 h-4 mr-1" />Cancelar</Button>
            <Button onClick={save} disabled={busy} data-testid="ops-save">{busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}Salvar painel</Button></>}
          {!draft && <Button onClick={create} data-testid="ops-new"><Plus className="w-4 h-4 mr-1.5" />Novo painel</Button>}
        </div>
      </div>

      {!cur && <div className="rounded-2xl border border-line bg-surface p-10 text-center">
        <LayoutDashboard className="w-10 h-10 mx-auto text-slate-500" />
        <div className="text-slate-100 font-medium mt-2">Nenhum painel ainda</div>
        <p className="text-sm text-slate-400 mt-1 max-w-lg mx-auto">Monte a tela do NOC: clientes no BNG, ONUs por OLT, PONs caídas (energia ou rompimento), incidentes com o que está fora no mapa de disponibilidade, equipamentos e gráficos de tráfego. Dá para abrir por link na TV.</p>
        <Button className="mt-4" onClick={create}><Plus className="w-4 h-4 mr-1.5" />Criar painel</Button></div>}

      {draft && <div className="space-y-3" data-testid="ops-editor">
        <div className="rounded-xl border border-line bg-surface p-3 grid gap-3 sm:grid-cols-4">
          <div><label className={lbl}>Nome</label><Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className="bg-sunken border-line h-9" /></div>
          <div className="sm:col-span-2"><label className={lbl}>Subtítulo</label><Input value={draft.subtitle || ""} onChange={e => setDraft({ ...draft, subtitle: e.target.value })} placeholder="OLTs, BNG, borda, CGNAT e problemas ativos em uma tela" className="bg-sunken border-line h-9" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl}>Operação (tag)</label><select value={draft.tag || ""} onChange={e => setDraft({ ...draft, tag: e.target.value })} className={`${sel} w-full`}><option value="">Todas</option>{meta.tags.map(t => <option key={t} value={t}>{t}</option>)}</select></div>
            <div><label className={lbl}>Atualizar (s)</label><Input type="number" value={draft.refresh_sec} onChange={e => setDraft({ ...draft, refresh_sec: Number(e.target.value) })} className="bg-sunken border-line h-9" /></div>
          </div>
        </div>
        {draft.widgets.map((w, i) => <WidgetEditor key={w.id} w={w} meta={meta} panelTag={draft.tag} devTags={[...new Set(draft.widgets.filter(x => x.type === "devices").flatMap(x => x.opts?.tags || []))]} onChange={nw => setDraft({ ...draft, widgets: draft.widgets.map((x, j) => (j === i ? nw : x)) })}
          onUp={() => mv(i, -1)} onDown={() => mv(i, 1)} onDel={() => setDraft({ ...draft, widgets: draft.widgets.filter((_, j) => j !== i) })} />)}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-400">Colocar bloco:</span>
          {Object.entries(meta.widgets).map(([k, l]) => <Button key={k} size="sm" variant="outline" onClick={() => setDraft({ ...draft, widgets: [...draft.widgets, { id: rid(), type: k, title: "", w: k === "kpis" || k === "dashboards" ? 12 : 6, opts: k === "kpis" ? { items: ["devices", "incidents", "onus", "bng", "pons"] } : {} }] })}><Plus className="w-3.5 h-3.5 mr-1" />{l}</Button>)}
        </div>
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" className="text-red-400" onClick={del}><Trash2 className="w-4 h-4 mr-1.5" />Excluir painel</Button>
        </div>
      </div>}

      {cur && !draft && <>
        <Share p={cur} onChange={(np) => { setCur(np); setMeta(m => ({ ...m, panels: m.panels.map(x => (x.id === np.id ? np : x)) })); }} />
        <div ref={boxRef} className="space-y-4 bg-canvas [&:fullscreen]:p-6 [&:fullscreen]:overflow-y-auto">
          <OpsHeader panel={cur} at={data?.at} />
          {data ? <OpsGrid data={data} fetcher={fetcher} dashFetcher={dashFetcher} /> : <div className="py-16 text-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400 mx-auto" /></div>}
        </div>
      </>}
    </div>
  );
}
