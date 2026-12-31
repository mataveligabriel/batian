import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { TagSelect } from "@/components/TagSelect";
import { ScanSearch, Search, RefreshCw, Settings2 } from "lucide-react";

// Rastreio de MAC/IP: tabelas MAC (bridge/Q-BRIDGE) e ARP lidas por SNMP. "Onde está esse MAC?", IP duplicado, MAC trocando de porta.
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const dt = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

export default function MacTrack() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [r, setR] = useState(null);
  const [ov, setOv] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [devs, setDevs] = useState([]);
  const loadOv = () => api.get("/mac/overview").then((x) => setOv(x.data)).catch(() => {});
  useEffect(() => { loadOv(); }, []);
  const search = async () => { try { setR((await api.get("/mac/search", { params: { q } })).data); } catch (e) { toast.error(formatApiError(e)); } };
  const openCfg = () => { setCfg({ devices: ov?.devices || [], interval_min: ov?.interval_min || 15 }); api.get("/devices").then((x) => setDevs(x.data)).catch(() => {}); };
  const saveCfg = async () => { try { await api.put("/mac/config", cfg); await api.post("/mac/poll"); toast.success("Salvo — lendo agora"); setCfg(null); setTimeout(loadOv, 5000); } catch (e) { toast.error(formatApiError(e)); } };
  const dups = (ov?.status || []).flatMap((s) => Object.entries(s.dups || {}).map(([ip, macs]) => ({ ip, macs, device: s.name })));
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="mac-page">
      <div className="flex items-center gap-3"><ScanSearch className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Rastreio de MAC/IP</h1>
        <span className="text-xs text-slate-500">{ov?.last_at ? `lido ${dt(ov.last_at)} · a cada ${ov.interval_min} min · ${ov.devices.length} equipamento(s)` : "ainda não lido"}</span>
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={async () => { try { await api.post("/mac/poll"); toast.success("Lendo — leva alguns segundos"); setTimeout(loadOv, 8000); } catch (e) { toast.error(formatApiError(e)); } }}><RefreshCw className="w-4 h-4 mr-1" />Ler agora</Button>
          {user?.role === "admin" && <Button size="sm" variant="outline" onClick={openCfg}><Settings2 className="w-4 h-4 mr-1" />Equipamentos</Button>}</span></div>
      {cfg && <div className={`${box} p-4 space-y-3`}>
        <div className="text-xs text-slate-400">Switches (tabela MAC) e roteadores/BNG/L3 (tabela ARP), com a community SNMP cadastrada.</div>
        <TagSelect devices={devs} selected={cfg.devices} onChange={(ids) => setCfg({ ...cfg, devices: ids })} testid="mac-devs" />
        <div className="flex items-center gap-3"><label className="text-xs text-slate-400 flex items-center gap-2">ler a cada<Input type="number" value={cfg.interval_min} onChange={(e) => setCfg({ ...cfg, interval_min: Number(e.target.value) })} className={`${inp} h-8 w-20`} />min</label>
          <Button size="sm" onClick={saveCfg}>Salvar</Button><Button size="sm" variant="ghost" onClick={() => setCfg(null)}>Cancelar</Button></div>
      </div>}
      <div className={`${box} p-4 space-y-3`}>
        <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && q && search()} placeholder="MAC (qualquer formato, ou parte) ou IP" className={`${inp} font-mono max-w-md`} data-testid="mac-q" />
          <Button onClick={search} disabled={!q}><Search className="w-4 h-4 mr-1" />Procurar</Button></div>
        {r && !r.results.length && <div className="text-sm text-slate-500">Nada encontrado nas tabelas lidas (90 dias).</div>}
        {r && r.results.map((m) => (
          <div key={m.mac} className="border-t border-line pt-3 space-y-1">
            <div className="flex flex-wrap items-baseline gap-3"><span className="font-mono text-slate-100">{m.mac}</span>
              {m.where && <span className="text-sm text-emerald-500">📍 {m.where.device} · {m.where.if_name}{m.where.vlan ? ` · VLAN ${m.where.vlan}` : ""} <span className="text-xs text-slate-500">(visto {dt(m.where.last)})</span></span>}
              {m.ips.length > 0 && <span className="text-sm text-slate-300">IP: {[...new Set(m.ips.map((x) => x.ip))].join(", ")}</span>}</div>
            <details className="text-xs text-slate-400"><summary className="cursor-pointer">onde mais apareceu ({m.sightings.length})</summary>
              <table className="mt-1 w-full"><tbody>{m.sightings.map((s, i) => (
                <tr key={i} className="border-b border-line/40"><td className="py-0.5 pr-3 text-slate-300">{s.device}</td><td className="pr-3">{s.if_name}</td><td className="pr-3">{s.vlan ? `VLAN ${s.vlan}` : ""}</td>
                  <td className="pr-3" title="MACs aprendidos nessa porta: muitos = uplink">{s.port_macs} MAC(s) na porta</td><td className="pr-3">desde {dt(s.first)}</td><td>até {dt(s.last)}</td></tr>))}</tbody></table></details>
          </div>))}
        {r && r.arp.length > 0 && !r.results.length && <div className="text-sm">{r.arp.map((a, i) => <div key={i}>{a.ip} → {a.mac} ({a.device})</div>)}</div>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${box} p-4`}>
          <div className="text-sm font-medium text-slate-100 mb-2">IP com mais de um MAC (possível IP duplicado)</div>
          {!dups.length ? <div className="text-sm text-slate-500">Nenhum na última leitura.</div> : dups.map((x, i) => <div key={i} className="text-sm"><span className="font-mono text-amber-400">{x.ip}</span> <span className="text-slate-400">em {x.device}:</span> <span className="font-mono text-slate-300">{x.macs.join(", ")}</span></div>)}
        </div>
        <div className={`${box} p-4`}>
          <div className="text-sm font-medium text-slate-100 mb-2">MAC que trocou de porta de acesso (48 h)</div>
          {!(ov?.moves || []).length ? <div className="text-sm text-slate-500">Nenhum.</div> : ov.moves.slice(0, 60).map((m, i) => (
            <div key={i} className="text-sm"><span className="text-xs text-slate-500">{dt(m.t)}</span> <span className="font-mono text-slate-200">{m.mac}</span> <span className="text-slate-400">{m.device}: {m.from} → {m.to}</span></div>))}
          <p className="text-[11px] text-slate-500 mt-2">Muitas trocas do mesmo MAC entre portas costumam ser loop ou MAC clonado.</p>
        </div>
      </div>
      {ov?.status?.some((s) => s.error) && <div className="text-xs text-amber-400">{ov.status.filter((s) => s.error).map((s) => `${s.name}: ${s.error}`).join(" · ")}</div>}
    </div>
  );
}
