import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { TrendingUp } from "lucide-react";

// Capacidade: quando cada enlace, PON e BNG enche; e o 95º percentil de trânsito e clientes dedicados.
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const bps = (b) => (b == null ? "—" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} Gbps` : `${(b / 1e6).toFixed(0)} Mbps`);
const nf = (n) => (n == null ? "—" : Math.round(n).toLocaleString("pt-BR"));
const when = (d) => (d == null ? "—" : d === 0 ? "já passou" : d < 60 ? `~${d} dias` : d < 730 ? `~${Math.round(d / 30)} meses` : "mais de 2 anos");

function Spark({ v, color = "#38bdf8" }) {
  if (!v || v.length < 2) return null;
  const mx = Math.max(...v) || 1, w = 120, h = 24;
  const pts = v.map((y, i) => `${(i / (v.length - 1)) * w},${h - (y / mx) * h}`).join(" ");
  return <svg width={w} height={h} className="inline-block"><polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" /></svg>;
}

function Links() {
  const [d, setD] = useState(null);
  const [days, setDays] = useState(60);
  useEffect(() => { setD(null); api.get(`/capacity/links?days=${days}`).then((r) => setD(r.data)).catch((e) => toast.error(formatApiError(e))); }, [days]);
  return (
    <div className={`${box} p-4 overflow-x-auto`}>
      <div className="flex items-center gap-3 mb-2 text-xs text-slate-400">
        <span>Pico diário (95º de cada hora, o maior entre entrada e saída) e tendência dos últimos</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={sel}>{[30, 60, 90, 180, 365].map((n) => <option key={n} value={n}>{n} dias</option>)}</select>
        {d && <span>· "enche" = chega em {d.limit_pct}% da velocidade da porta</span>}
      </div>
      {!d ? <div className="text-sm text-slate-500">Carregando…</div> : !d.links.length ? <div className="text-sm text-slate-500">Ainda sem histórico. O BastiON junta as amostras de hora em hora das interfaces monitoradas (mapas e dashboards); a previsão aparece com 14 dias.</div> : (
        <table className="w-full text-sm tabular-nums">
          <thead><tr className="text-xs text-slate-500 border-b border-line text-left"><th className="py-1 font-normal">enlace</th><th className="font-normal text-right">porta</th><th className="font-normal text-right">pico 7 dias</th><th className="font-normal text-right">uso</th><th className="font-normal text-right">cresce/mês</th><th className="font-normal text-right">enche em</th><th className="font-normal pl-3">tendência</th></tr></thead>
          <tbody>{d.links.map((l) => (
            <tr key={`${l.device_id}:${l.if_index}`} className="border-b border-line/50">
              <td className="py-1"><div className="text-slate-200">{l.device} · {l.if_name}</div>{l.alias && <div className="text-xs text-slate-500">{l.alias}</div>}</td>
              <td className="text-right text-slate-400">{bps(l.capacity_bps)}</td>
              <td className="text-right text-slate-200">{bps(l.peak7)}</td>
              <td className={`text-right ${l.use_pct >= 80 ? "text-red-400" : l.use_pct >= 60 ? "text-amber-400" : "text-slate-300"}`}>{l.use_pct != null ? `${l.use_pct}%` : "—"}</td>
              <td className="text-right text-slate-300">{l.growth_month != null ? `${l.growth_month >= 0 ? "+" : ""}${bps(l.growth_month)}` : "—"}</td>
              <td className={`text-right ${l.days_to_limit != null && l.days_to_limit < 90 ? "text-red-400 font-medium" : "text-slate-300"}`}>{l.days < 14 ? `${l.days} dias de dado` : when(l.days_to_limit)}</td>
              <td className="pl-3"><Spark v={l.spark} /></td>
            </tr>))}</tbody>
        </table>)}
    </div>
  );
}

function Pons() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/capacity/pons").then((r) => setD(r.data)).catch(() => {}); }, []);
  if (!d) return null;
  return (
    <div className={`${box} p-4`}>
      <div className="text-xs text-slate-400 mb-2">{d.count} PONs · {d.over80} com 80% ou mais de {d.limit} ONUs</div>
      <div className="grid gap-1 md:grid-cols-2 xl:grid-cols-3">{d.pons.slice(0, 60).map((p, i) => (
        <div key={i} className="text-sm flex items-center gap-2"><span className="flex-1 min-w-0 truncate text-slate-300">{p.olt_name} · {p.pon_name}</span>
          <div className="w-24 h-2 rounded-full bg-slate-500/20 overflow-hidden"><div className={`h-full ${p.pct >= 90 ? "bg-red-500" : p.pct >= 80 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${Math.min(100, p.pct)}%` }} /></div>
          <span className="w-16 text-right tabular-nums text-slate-400">{p.total}/{d.limit}</span></div>))}</div>
    </div>
  );
}

function Bngs() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/capacity/bng").then((r) => setD(r.data)).catch(() => {}); }, []);
  if (!d) return null;
  return (
    <div className={`${box} p-4`}>
      {!d.bngs.length ? <div className="text-sm text-slate-500">Sem histórico de assinantes ainda (junta de hora em hora).</div> : d.bngs.map((b) => (
        <div key={b.bng_id} className="flex items-center gap-4 text-sm py-1 border-b border-line/50 last:border-0">
          <span className="w-48 truncate text-slate-200">{b.name}</span><span className="tabular-nums text-slate-300">pico 7 dias {nf(b.peak7)}</span>
          <span className="tabular-nums text-slate-400">{b.growth_month != null ? `${b.growth_month >= 0 ? "+" : ""}${nf(b.growth_month)}/mês` : ""}</span><Spark v={b.spark} color="#34d399" /></div>))}
    </div>
  );
}

function Billing() {
  const { user } = useAuth();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [devs, setDevs] = useState([]);
  const [ifs, setIfs] = useState({});
  const load = () => api.get(`/capacity/billing?month=${month}`).then((r) => setD(r.data)).catch((e) => toast.error(formatApiError(e)));
  useEffect(() => { load(); }, [month]); // eslint-disable-line
  const edit = async () => {
    const r = await api.get("/capacity/config"); setCfg(r.data);
    api.get("/devices").then((x) => setDevs(x.data)).catch(() => {});
  };
  const loadIfs = (id) => { if (id && !ifs[id]) api.get(`/devices/${id}/interfaces`).then((r) => setIfs((p) => ({ ...p, [id]: r.data.interfaces || [] }))).catch(() => {}); };
  const save = async () => { try { await api.put("/capacity/config", cfg); toast.success("Salvo — as amostras de 5 min começam a ser guardadas agora"); setCfg(null); load(); } catch (e) { toast.error(formatApiError(e)); } };
  const upd = (i, k, v) => setCfg({ ...cfg, billing: cfg.billing.map((b, j) => (j === i ? { ...b, [k]: v } : b)) });
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={`${inp} w-44 h-9`} />
        {user?.role === "admin" && <Button size="sm" variant="outline" onClick={edit}>Interfaces de faturamento</Button>}
      </div>
      {cfg && <div className={`${box} p-4 space-y-2`}>
        {cfg.billing.map((b, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-400">Nome<Input value={b.name} onChange={(e) => upd(i, "name", e.target.value)} className={`mt-1 ${inp} h-9 w-44`} /></label>
            <label className="text-xs text-slate-400">Equipamento<select value={b.device_id} onChange={(e) => { upd(i, "device_id", e.target.value); loadIfs(e.target.value); }} onFocus={() => loadIfs(b.device_id)} className={`mt-1 block ${sel} w-48`}><option value="">—</option>{devs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className="text-xs text-slate-400">Interface<select value={b.if_index} onChange={(e) => upd(i, "if_index", e.target.value)} onFocus={() => loadIfs(b.device_id)} className={`mt-1 block ${sel} w-56`}><option value="">—</option>{(ifs[b.device_id] || []).map((x) => <option key={x.index} value={x.index}>{x.name}{x.alias ? ` — ${x.alias}` : ""}</option>)}{b.if_index && !(ifs[b.device_id] || []).length && <option value={b.if_index}>ifIndex {b.if_index}</option>}</select></label>
            <label className="text-xs text-slate-400">Compromisso (Mbps)<Input type="number" value={b.commit_mbps} onChange={(e) => upd(i, "commit_mbps", e.target.value)} className={`mt-1 ${inp} h-9 w-28`} /></label>
            <label className="text-xs text-slate-400">Tipo<select value={b.kind} onChange={(e) => upd(i, "kind", e.target.value)} className={`mt-1 block ${sel}`}><option value="transito">trânsito/IX</option><option value="cliente">cliente dedicado</option></select></label>
            <label className="text-xs text-slate-400">Cálculo<select value={b.mode} onChange={(e) => upd(i, "mode", e.target.value)} className={`mt-1 block ${sel}`}><option value="max">maior entre entrada/saída</option><option value="sep">entrada e saída separadas</option></select></label>
            <button className="text-xs text-red-400 pb-2" onClick={() => setCfg({ ...cfg, billing: cfg.billing.filter((_, j) => j !== i) })}>remover</button>
          </div>))}
        <button className="text-xs text-sky-500" onClick={() => setCfg({ ...cfg, billing: [...cfg.billing, { name: "", device_id: "", if_index: "", commit_mbps: 0, kind: "transito", mode: "max" }] })}>+ interface</button>
        <div className="flex gap-2"><Button size="sm" onClick={save}>Salvar</Button><Button size="sm" variant="ghost" onClick={() => setCfg(null)}>Cancelar</Button></div>
        <p className="text-[11px] text-slate-500">O 95º percentil usa médias de 5 minutos guardadas por 400 dias só destas interfaces (a interface precisa estar sendo monitorada num mapa ou dashboard).</p>
      </div>}
      <div className={`${box} p-4 overflow-x-auto`}>
        {!d ? null : !d.items.length ? <div className="text-sm text-slate-500">Nenhuma interface de faturamento.</div> : (
          <table className="w-full text-sm tabular-nums">
            <thead><tr className="text-xs text-slate-500 border-b border-line text-left"><th className="py-1 font-normal">nome</th><th className="font-normal text-right">95º entrada</th><th className="font-normal text-right">95º saída</th><th className="font-normal text-right">cobrado (95º)</th><th className="font-normal text-right">compromisso</th><th className="font-normal text-right">excedente</th><th className="font-normal text-right">pico</th><th className="font-normal text-right">cobertura</th></tr></thead>
            <tbody>{d.items.map((b) => (
              <tr key={b.id} className="border-b border-line/50">
                <td className="py-1"><div className="text-slate-200">{b.name || b.device}</div><div className="text-xs text-slate-500">{b.device} · {b.kind === "cliente" ? "cliente" : "trânsito"}</div></td>
                <td className="text-right">{bps(b.in_p95)}</td><td className="text-right">{bps(b.out_p95)}</td>
                <td className="text-right font-medium text-slate-100">{bps(b.billed)}</td><td className="text-right text-slate-400">{b.commit_mbps ? `${b.commit_mbps} Mbps` : "—"}</td>
                <td className={`text-right ${b.excess_bps > 0 ? "text-amber-400" : "text-slate-400"}`}>{b.excess_bps == null ? "—" : bps(b.excess_bps)}</td>
                <td className="text-right text-slate-400">{bps(Math.max(b.in_max || 0, b.out_max || 0))}</td>
                <td className={`text-right ${b.coverage_pct < 95 ? "text-amber-400" : "text-slate-400"}`} title="amostras de 5 min que existem no mês até agora">{b.coverage_pct}%</td>
              </tr>))}</tbody>
          </table>)}
      </div>
    </div>
  );
}

const TABS = [["links", "Enlaces"], ["pons", "PONs"], ["bng", "Assinantes (BNG)"], ["p95", "95º percentil"]];

export default function Capacity() {
  const [tab, setTab] = useState("links");
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="capacity-page">
      <div className="flex items-center gap-3"><TrendingUp className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Capacidade</h1>
        <span className="text-xs text-slate-500">quando cada enlace enche e o 95º percentil do mês</span></div>
      <div className="flex gap-1 border-b border-line">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm border-b-2 -mb-px ${tab === k ? "border-sky-500 text-slate-100" : "border-transparent text-slate-400 hover:text-slate-200"}`}>{l}</button>)}</div>
      {tab === "links" && <Links />}{tab === "pons" && <Pons />}{tab === "bng" && <Bngs />}{tab === "p95" && <Billing />}
    </div>
  );
}
