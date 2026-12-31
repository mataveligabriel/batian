import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Gauge, Loader2, Play } from "lucide-react";

// Teste de banda com iperf3: do BastiON ou de um jump, para um IP, para o próprio BastiON ou para outro jump.
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const EMPTY = { source: "local", target_kind: "ip", target: "", port: 5201, seconds: 10, reverse: false, udp: false, bandwidth_mbps: 0, streams: 1 };

function Form({ f, setF, agents }) {
  const s = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-xs text-slate-400">Origem (quem envia)<select value={f.source} onChange={s("source")} className={`mt-1 w-full ${sel}`}><option value="local">BastiON</option>{agents.map((a) => <option key={a.id} value={`agent:${a.id}`}>jump {a.name}</option>)}</select></label>
        <label className="text-xs text-slate-400">Destino<select value={f.target_kind} onChange={s("target_kind")} className={`mt-1 w-full ${sel}`}>
          <option value="ip">um IP com servidor iperf3</option><option value="bastion">o servidor iperf3 do BastiON</option>{agents.map((a) => <option key={a.id} value={`agent:${a.id}`}>jump {a.name} (sobe o servidor sozinho)</option>)}</select></label>
        <label className="text-xs text-slate-400">IP/nome do destino{f.target_kind !== "ip" && " (vazio = o cadastrado)"}<Input value={f.target} onChange={s("target")} placeholder="x.x.x.x" className={`mt-1 ${inp} font-mono`} /></label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-400">Porta<Input type="number" value={f.port} onChange={s("port")} className={`mt-1 ${inp} w-24 h-9`} /></label>
        <label className="text-xs text-slate-400">Duração (s)<Input type="number" value={f.seconds} onChange={s("seconds")} className={`mt-1 ${inp} w-20 h-9`} /></label>
        <label className="text-xs text-slate-400">Fluxos<Input type="number" value={f.streams} onChange={s("streams")} className={`mt-1 ${inp} w-20 h-9`} /></label>
        <label className="text-xs text-slate-400">Limite (Mbps, 0 = sem)<Input type="number" value={f.bandwidth_mbps} onChange={s("bandwidth_mbps")} className={`mt-1 ${inp} w-28 h-9`} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-300 pb-2"><input type="checkbox" checked={f.reverse} onChange={s("reverse")} />inverter (destino envia)</label>
        <label className="flex items-center gap-2 text-sm text-slate-300 pb-2"><input type="checkbox" checked={f.udp} onChange={s("udp")} />UDP (perda e jitter)</label>
      </div>
    </div>
  );
}

const res = (r) => (r.error ? <span className="text-red-400">{r.error}</span> : <span className="text-slate-100 font-medium">{r.mbps} Mbps{r.udp ? ` · perda ${r.loss_pct}% · jitter ${r.jitter_ms} ms` : `${r.retrans != null ? ` · ${r.retrans} retransmissões` : ""}${r.rtt_ms ? ` · RTT ${r.rtt_ms} ms` : ""}`}</span>);

export default function Iperf() {
  const { user } = useAuth();
  const [agents, setAgents] = useState([]);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState([]);
  const [cfg, setCfg] = useState(null);
  const loadRuns = () => api.get("/iperf/runs").then((r) => setRuns(r.data)).catch(() => {});
  useEffect(() => { api.get("/agents").then((r) => setAgents(r.data)).catch(() => {}); loadRuns(); api.get("/iperf/config").then((r) => setCfg(r.data)).catch(() => {}); }, []);
  const run = async () => {
    setBusy(true);
    try { const r = await api.post("/iperf/run", { ...f, port: Number(f.port), seconds: Number(f.seconds), streams: Number(f.streams), bandwidth_mbps: Number(f.bandwidth_mbps) }); r.data.error ? toast.error(r.data.error) : toast.success(`${r.data.mbps} Mbps`); loadRuns(); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const saveCfg = async (c) => { try { const r = await api.put("/iperf/config", c); setCfg(r.data); toast.success("Salvo"); } catch (e) { toast.error(formatApiError(e)); } };
  const label = (t) => (t.target_kind?.startsWith("agent:") ? `jump ${agents.find((a) => `agent:${a.id}` === t.target_kind)?.name || ""}` : t.target_kind === "bastion" ? "BastiON" : t.target);
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="iperf-page">
      <div className="flex items-center gap-3"><Gauge className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Teste de banda (iperf3)</h1></div>
      <div className={`${box} p-4 space-y-3`}>
        <Form f={f} setF={setF} agents={agents} />
        <Button onClick={run} disabled={busy || (f.target_kind === "ip" && !f.target)} data-testid="iperf-run">{busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}{busy ? `testando (${f.seconds}s)…` : "Testar agora"}</Button>
        <p className="text-[11px] text-slate-500">No jump o iperf3 precisa estar instalado (apt install iperf3). Quando o destino é um jump, o BastiON sobe nele um servidor que atende um teste só e sai. A porta precisa estar liberada no caminho.</p>
      </div>
      {cfg && user?.role === "admin" && (
        <div className={`${box} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={cfg.server} onChange={(e) => saveCfg({ ...cfg, server: e.target.checked })} />servidor iperf3 no BastiON (para testar dos POPs/clientes até aqui)</label>
            <label className="flex items-center gap-2 text-xs text-slate-400">porta<Input type="number" value={cfg.port} onChange={(e) => setCfg({ ...cfg, port: Number(e.target.value) })} onBlur={() => saveCfg(cfg)} className={`${inp} h-8 w-24`} /></label>
            <span className={`text-xs ${cfg.server_running ? "text-emerald-500" : "text-slate-500"}`}>{cfg.server_running ? "rodando" : "parado"}</span>
          </div>
          <div className="text-sm font-medium text-slate-100">Testes agendados</div>
          {cfg.tests.map((t, i) => (
            <div key={t.id || i} className="flex flex-wrap items-center gap-2 text-sm border-t border-line/60 pt-2">
              <span className="text-slate-200 w-48 truncate">{t.name}</span><span className="text-xs text-slate-400">{t.source === "local" ? "BastiON" : `jump ${agents.find((a) => `agent:${a.id}` === t.source)?.name || ""}`} → {label(t)}</span>
              <span className="text-xs text-slate-400">a cada {t.every_h} h · mínimo {t.min_mbps || 0} Mbps</span>
              <button className="text-xs text-red-400 ml-auto" onClick={() => saveCfg({ ...cfg, tests: cfg.tests.filter((_, j) => j !== i) })}>remover</button>
            </div>))}
          <div className="flex flex-wrap items-end gap-2">
            <Button size="sm" variant="outline" onClick={() => {
              const name = window.prompt("Nome do teste agendado (usa as opções do formulário acima):"); if (!name) return;
              const every = Number(window.prompt("Rodar a cada quantas horas?", "6")) || 6;
              const min = Number(window.prompt("Abrir incidente abaixo de quantos Mbps? (0 = só se falhar)", "0")) || 0;
              saveCfg({ ...cfg, tests: [...cfg.tests, { ...f, name, every_h: every, min_mbps: min }] });
            }}>Agendar o teste do formulário</Button>
          </div>
        </div>)}
      <div className={`${box} p-4`}>
        <div className="text-xs text-slate-500 mb-2">Últimos testes</div>
        {!runs.length && <div className="text-sm text-slate-500">Nenhum ainda.</div>}
        {runs.slice(0, 50).map((r) => (
          <div key={r.id} className="flex flex-wrap gap-x-4 text-sm py-1 border-b border-line/50 last:border-0">
            <span className="text-xs text-slate-500 w-32">{new Date(r.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
            <span className="text-slate-300">{r.source_label} → {r.target}{r.opts?.reverse ? " (invertido)" : ""}{r.opts?.udp ? " UDP" : ""}</span>{res(r)}<span className="text-xs text-slate-500 ml-auto">{r.by}</span>
          </div>))}
      </div>
    </div>
  );
}
