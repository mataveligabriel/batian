import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { usePageActive } from "@/lib/pageActive";
import { BatteryCharging, Settings2 } from "lucide-react";

// Infraestrutura dos POPs: nobreak (UPS-MIB) e sensores SNMP (retificador, temperatura, porta, gerador).
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const ST = { ok: "text-emerald-500", alto: "text-red-400", baixo: "text-red-400", alarme: "text-red-400", "sem leitura": "text-slate-500" };
const v = (x, u = "") => (x == null ? "—" : `${Math.round(x * 10) / 10}${u}`);

function Card({ it }) {
  const u = it.ups;
  const bad = it.error || u?.on_battery || u?.battery_bad || (it.sensors || []).some((s) => s.state !== "ok" && s.state !== "sem leitura");
  return (
    <div className={`${box} p-4 space-y-2 ${bad ? "border-l-4 border-l-red-500" : ""}`}>
      <div className="flex items-baseline gap-2"><span className="font-medium text-slate-100">{it.name}</span><span className="text-xs text-slate-500">{it.pop}</span>
        <span className="ml-auto text-[11px] text-slate-500">{it.at ? new Date(it.at).toLocaleTimeString("pt-BR") : ""}</span></div>
      {it.error && <div className="text-xs text-red-400">{it.error}</div>}
      {u && Object.keys(u).length > 0 && <div className="grid grid-cols-3 gap-2 text-sm">
        <div><div className="text-[11px] text-slate-500">alimentação</div><div className={u.on_battery ? "text-red-400 font-medium" : "text-emerald-500"}>{u.on_battery ? `BATERIA (${Math.floor(u.on_battery_s / 60)} min)` : u.source || "—"}</div></div>
        <div><div className="text-[11px] text-slate-500">autonomia</div><div className={u.on_battery && u.minutes_left < 30 ? "text-red-400 font-medium" : "text-slate-200"}>{v(u.minutes_left, " min")}</div></div>
        <div><div className="text-[11px] text-slate-500">carga bateria</div><div className="text-slate-200">{v(u.charge_pct, "%")}</div></div>
        <div><div className="text-[11px] text-slate-500">bateria</div><div className={u.battery_bad ? "text-red-400" : "text-slate-200"}>{u.battery || "—"} · {v(u.battery_v, " V")}</div></div>
        <div><div className="text-[11px] text-slate-500">entrada</div><div className="text-slate-200">{v(u.input_v, " V")}</div></div>
        <div><div className="text-[11px] text-slate-500">uso do nobreak</div><div className="text-slate-200">{v(u.load_pct, "%")}</div></div>
      </div>}
      {(it.sensors || []).length > 0 && <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">{it.sensors.map((s) => (
        <div key={s.name} className="flex justify-between gap-2"><span className="text-slate-400 truncate">{s.name}</span><span className={ST[s.state] || "text-slate-200"}>{v(s.value, s.unit ? ` ${s.unit}` : "")}{s.state !== "ok" ? ` (${s.state})` : ""}</span></div>))}</div>}
    </div>
  );
}

function Config({ onSaved }) {
  const [cfg, setCfg] = useState(null);
  const [devs, setDevs] = useState([]);
  useEffect(() => { api.get("/infra/config").then((r) => setCfg(r.data)); api.get("/devices").then((r) => setDevs(r.data)).catch(() => {}); }, []);
  if (!cfg) return null;
  const upd = (i, p) => setCfg({ ...cfg, devices: cfg.devices.map((d, j) => (j === i ? { ...d, ...p } : d)) });
  const save = async () => { try { await api.put("/infra/config", cfg); toast.success("Salvo — leitura a cada minuto"); onSaved(); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className={`${box} p-4 space-y-4`}>
      {cfg.devices.map((d, i) => (
        <div key={i} className="space-y-2 border-b border-line pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <select value={d.device_id} onChange={(e) => upd(i, { device_id: e.target.value })} className={`${sel} w-64`}><option value="">— equipamento (nobreak, retificador, sensor) —</option>{devs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={d.ups} onChange={(e) => upd(i, { ups: e.target.checked })} />é nobreak (UPS-MIB padrão)</label>
            <button className="text-xs text-red-400 ml-auto" onClick={() => setCfg({ ...cfg, devices: cfg.devices.filter((_, j) => j !== i) })}>remover</button>
          </div>
          {(d.sensors || []).map((s, k) => (
            <div key={k} className="flex flex-wrap items-center gap-2 pl-4">
              {[["name", "nome (ex.: Tensão retificador)", "w-44"], ["oid", "OID (ex.: 1.3.6.1.4.1…)", "w-56 font-mono"], ["unit", "unid.", "w-16"], ["scale", "escala", "w-20"], ["min", "mín", "w-20"], ["max", "máx", "w-20"], ["alarm_value", "alarme se =", "w-24"]].map(([f, ph, w]) => (
                <Input key={f} value={s[f] ?? ""} placeholder={ph} onChange={(e) => upd(i, { sensors: d.sensors.map((x, j) => (j === k ? { ...x, [f]: e.target.value } : x)) })} className={`${inp} h-8 ${w}`} />))}
              <button className="text-xs text-red-400" onClick={() => upd(i, { sensors: d.sensors.filter((_, j) => j !== k) })}>×</button>
            </div>))}
          <button className="text-xs text-sky-500 pl-4" onClick={() => upd(i, { sensors: [...(d.sensors || []), { name: "", oid: "", unit: "", scale: 1 }] })}>+ sensor por OID</button>
        </div>))}
      <div className="flex flex-wrap items-center gap-3">
        <button className="text-xs text-sky-500" onClick={() => setCfg({ ...cfg, devices: [...cfg.devices, { device_id: "", ups: true, sensors: [] }] })}>+ equipamento</button>
        <label className="text-xs text-slate-400 flex items-center gap-2 ml-auto">alerta de autonomia abaixo de<Input type="number" value={cfg.min_minutes} onChange={(e) => setCfg({ ...cfg, min_minutes: Number(e.target.value) })} className={`${inp} h-8 w-20`} />min</label>
        <Button size="sm" onClick={save}>Salvar</Button>
      </div>
      <p className="text-[11px] text-slate-500">Nobreaks com placa SNMP costumam falar a UPS-MIB (RFC 1628). Retificador, temperatura, porta e gerador entram como sensor: OID, escala (ex.: 0.1 quando o valor vem em décimos), limites mín/máx ou "alarme se =" para contato seco (ex.: porta aberta = 1). Alarme vira incidente.</p>
    </div>
  );
}

export default function PopInfra() {
  const { user } = useAuth();
  const active = usePageActive();
  const [d, setD] = useState(null);
  const [cfg, setCfg] = useState(false);
  const load = () => api.get("/infra").then((r) => setD(r.data)).catch((e) => toast.error(formatApiError(e)));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!active) return; const t = setInterval(() => document.visibilityState === "visible" && load(), 30000); return () => clearInterval(t); }, [active]);
  const pops = {};
  (d?.items || []).forEach((it) => { (pops[it.pop || "sem POP"] = pops[it.pop || "sem POP"] || []).push(it); });
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="infra-page">
      <div className="flex items-center gap-3"><BatteryCharging className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Infraestrutura dos POPs</h1>
        <span className="text-xs text-slate-500">nobreak, retificador e sensores — leitura a cada minuto</span>
        {user?.role === "admin" && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setCfg(!cfg)}><Settings2 className="w-4 h-4 mr-1" />Equipamentos</Button>}</div>
      {cfg && <Config onSaved={() => { setCfg(false); setTimeout(load, 3000); }} />}
      {d && !d.items.length && !cfg && <div className={`${box} p-4 text-sm text-slate-400`}>Nenhum equipamento ainda. Cadastre os nobreaks/retificadores em Equipamentos (com a community SNMP) e escolha-os aqui.</div>}
      {Object.entries(pops).map(([pop, items]) => (
        <div key={pop}><div className="text-xs text-slate-500 mb-2">{pop}</div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{items.map((it) => <Card key={it.device_id} it={it} />)}</div></div>))}
    </div>
  );
}
