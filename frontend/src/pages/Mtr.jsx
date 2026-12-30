import React, { useCallback, useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { usePageActive } from "@/lib/pageActive";
import { Route, Play, Square, Copy, Download, Trash2, Loader2 } from "lucide-react";

// Monitoramento > MTR: igual ao WinMTR, a partir do BastiON, de uma VPN ou de um jump. Roda até clicar em Parar.

const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const EMPTY = { target: "", source: "local", proto: "icmp", port: "", ipv: "", interval: 1, size: 64, max_hops: 30, dns: true };
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m` : s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${s}s`);
const lossCls = (l) => (l >= 20 ? "text-red-500 font-semibold" : l > 0 ? "text-amber-500" : "text-slate-300");
const num = (v) => (v == null ? "—" : v);

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function htmlReport(s) {
  const esc = (x) => String(x ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const rows = s.hops.map((r) => `<tr><td>${esc(r.host ? (r.name && r.name !== r.host ? `${r.name} (${r.host})` : r.host) : "Sem resposta do host")}</td><td>${r.nr}</td><td>${r.loss}</td><td>${r.sent}</td><td>${r.recv}</td><td>${num(r.best)}</td><td>${num(r.avg)}</td><td>${num(r.worst)}</td><td>${num(r.last)}</td></tr>`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>MTR ${esc(s.target)}</title><style>body{font:13px sans-serif}table{border-collapse:collapse}td,th{border:1px solid #999;padding:3px 8px;text-align:right}td:first-child,th:first-child{text-align:left}</style></head><body>
<h3>MTR para ${esc(s.target)} — origem: ${esc(s.source_label)}</h3><p>${esc(new Date(s.started_at).toLocaleString("pt-BR"))} · ${dur(s.elapsed)} · ${s.cycles} ciclos</p>
<table><tr><th>Hostname</th><th>Nr</th><th>Loss %</th><th>Sent</th><th>Recv</th><th>Best</th><th>Avrg</th><th>Worst</th><th>Last</th></tr>${rows}</table></body></html>`;
}

function Session({ id, onRemoved }) {
  const active = usePageActive();
  const [s, setS] = useState(null);
  const load = useCallback(() => api.get(`/mtr/${id}`).then((r) => setS(r.data)).catch(() => setS(null)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!active || !s || s.state !== "running") return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 1000);
    return () => clearInterval(t);
  }, [active, s?.state, load]); // eslint-disable-line
  if (!s) return <div className={`${box} p-4 text-sm text-slate-500`}><Loader2 className="w-4 h-4 animate-spin inline mr-2" />carregando…</div>;
  const stop = async () => { try { const r = await api.post(`/mtr/${id}/stop`); setS(r.data); } catch (e) { toast.error(formatApiError(e)); } };
  const remove = async () => { try { await api.delete(`/mtr/${id}`); onRemoved(id); } catch (e) { toast.error(formatApiError(e)); } };
  const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast.success("Copiado"); } catch { toast.error("O navegador não deixou copiar (use Exportar)"); } };
  const fname = `mtr-${s.target}-${new Date(s.started_at).toISOString().slice(0, 16).replace(/[:T]/g, "")}`;
  return (
    <div className={`${box} p-4 space-y-3`} data-testid="mtr-session">
      <div className="flex flex-wrap items-center gap-2">
        {s.state === "running" ? <span className="flex items-center gap-1.5 text-xs text-emerald-500"><span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />rodando</span>
          : s.state === "error" ? <span className="text-xs text-red-500">erro</span> : <span className="text-xs text-slate-500">parado</span>}
        <span className="font-mono text-slate-100">{s.target}</span>
        <span className="text-xs text-slate-500">de {s.source_label} · {s.opts.proto.toUpperCase()}{s.opts.proto !== "icmp" && s.opts.port ? `:${s.opts.port}` : ""} · a cada {s.opts.interval}s · {dur(s.elapsed)} · {s.cycles} enviados</span>
        <span className="ml-auto flex flex-wrap gap-1">
          {s.state === "running" && <Button size="sm" variant="outline" onClick={stop} data-testid="mtr-stop"><Square className="w-3.5 h-3.5 mr-1" />Parar</Button>}
          <Button size="sm" variant="ghost" onClick={() => copy(s.text)}><Copy className="w-3.5 h-3.5 mr-1" />Copiar texto</Button>
          <Button size="sm" variant="ghost" onClick={() => copy(htmlReport(s))}>Copiar HTML</Button>
          <Button size="sm" variant="ghost" onClick={() => download(`${fname}.txt`, s.text, "text/plain")}><Download className="w-3.5 h-3.5 mr-1" />TXT</Button>
          <Button size="sm" variant="ghost" onClick={() => download(`${fname}.html`, htmlReport(s), "text/html")}><Download className="w-3.5 h-3.5 mr-1" />HTML</Button>
          {s.state !== "running" && <Button size="sm" variant="ghost" className="text-red-500" onClick={remove}><Trash2 className="w-3.5 h-3.5" /></Button>}
        </span>
      </div>
      {s.error && <div className="text-xs text-red-500 whitespace-pre-wrap">{s.error}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead><tr className="text-xs text-slate-500 border-b border-line">
            <th className="text-left font-normal py-1 pr-3">Hostname</th><th className="text-right font-normal px-2">Nr</th><th className="text-right font-normal px-2">Perda %</th>
            <th className="text-right font-normal px-2">Enviados</th><th className="text-right font-normal px-2">Recebidos</th><th className="text-right font-normal px-2">Melhor</th>
            <th className="text-right font-normal px-2">Média</th><th className="text-right font-normal px-2">Pior</th><th className="text-right font-normal px-2">Último</th>
            <th className="text-right font-normal px-2" title="variação média entre respostas seguidas (ms)">Jitter</th></tr></thead>
          <tbody>
            {!s.hops.length && <tr><td colSpan={10} className="py-3 text-slate-500 text-xs">{s.state === "running" ? "esperando as primeiras respostas…" : "sem dados"}</td></tr>}
            {s.hops.map((r) => (
              <tr key={r.nr} className="border-b border-line/50 hover:bg-slate-500/10">
                <td className="py-1 pr-3 font-mono text-[13px] text-slate-200">{r.host ? (r.name && r.name !== r.host ? <>{r.name} <span className="text-slate-500">({r.host})</span></> : r.host) : <span className="text-slate-500">Sem resposta do host</span>}
                  {r.others?.length > 0 && <span className="text-[11px] text-slate-500" title={r.others.join(", ")}> +{r.others.length} caminho(s)</span>}</td>
                <td className="text-right px-2 text-slate-400">{r.nr}</td>
                <td className={`text-right px-2 ${lossCls(r.loss)}`}>{r.loss}</td>
                <td className="text-right px-2 text-slate-300">{r.sent}</td>
                <td className="text-right px-2 text-slate-300">{r.recv}</td>
                <td className="text-right px-2 text-slate-300">{num(r.best)}</td>
                <td className="text-right px-2 text-slate-100">{num(r.avg)}</td>
                <td className="text-right px-2 text-slate-300">{num(r.worst)}</td>
                <td className="text-right px-2 text-slate-300">{num(r.last)}</td>
                <td className="text-right px-2 text-slate-400">{num(r.jitter)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[11px] text-slate-500">Tempos em ms. Perda num salto do meio que não aparece nos seguintes costuma ser o roteador limitando resposta ICMP, não perda real — vale a perda do último salto.</div>
    </div>
  );
}

export default function Mtr() {
  const active = usePageActive();
  const [src, setSrc] = useState({ vpns: [], agents: [] });
  const [f, setF] = useState(() => { try { return { ...EMPTY, ...JSON.parse(localStorage.getItem("bastion_mtr_form") || "{}"), target: "" }; } catch { return EMPTY; } });
  const [list, setList] = useState([]);
  const [cur, setCur] = useState(null);
  const [busy, setBusy] = useState(false);
  const loadList = useCallback(() => api.get("/mtr").then((r) => { setList(r.data); return r.data; }).catch(() => []), []);
  useEffect(() => {
    api.get("/mtr/sources").then((r) => setSrc(r.data)).catch(() => {});
    loadList().then((l) => { if (l.length) setCur((c) => c || l[0].id); });
  }, [loadList]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") loadList(); }, 5000);
    return () => clearInterval(t);
  }, [active, loadList]);
  const isAgent = f.source.startsWith("agent:");
  const start = async () => {
    setBusy(true);
    try {
      const body = { ...f, port: Number(f.port) || 0, interval: Number(f.interval) || 1, size: Number(f.size) || 64, max_hops: Number(f.max_hops) || 30 };
      const r = await api.post("/mtr", body);
      localStorage.setItem("bastion_mtr_form", JSON.stringify({ ...f, target: "" }));
      await loadList(); setCur(r.data.id);
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="mtr-page">
      <div className="flex items-center gap-3">
        <Route className="w-5 h-5 text-slate-400" />
        <h1 className="text-xl font-semibold text-slate-100">MTR</h1>
        <span className="text-xs text-slate-500">rota e perda salto a salto, rodando até você parar</span>
      </div>
      <div className={`${box} p-4 space-y-3`}>
        <div className="grid gap-3 md:grid-cols-[2fr_2fr_auto]">
          <label className="text-xs text-slate-400">Destino<Input value={f.target} onChange={(e) => setF({ ...f, target: e.target.value.trim() })} onKeyDown={(e) => e.key === "Enter" && f.target && start()}
            placeholder="x.x.x.x ou exemplo.com.br" className={`mt-1 ${inp} font-mono`} data-testid="mtr-target" /></label>
          <label className="text-xs text-slate-400">Testar a partir de
            <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value, interval: e.target.value.startsWith("agent:") && f.interval < 1 ? 1 : f.interval })} className={`mt-1 w-full ${sel}`} data-testid="mtr-source">
              <option value="local">Este servidor (BastiON)</option>
              {src.vpns.length > 0 && <optgroup label="VPNs (sai pela interface da VPN)">{src.vpns.map((v) => <option key={v.id} value={`vpn:${v.id}`} disabled={!v.up}>{v.name}{v.up ? "" : " — desconectada"}</option>)}</optgroup>}
              {src.agents.length > 0 && <optgroup label="Jumps (agentes remotos)">{src.agents.map((a) => <option key={a.id} value={`agent:${a.id}`}>{a.name}</option>)}</optgroup>}
            </select></label>
          <div className="flex items-end"><Button onClick={start} disabled={busy || !f.target} className="w-full" data-testid="mtr-start">{busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Play className="w-4 h-4 mr-1" />}Iniciar</Button></div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-400">Protocolo<select value={f.proto} onChange={(e) => setF({ ...f, proto: e.target.value })} className={`mt-1 block ${sel}`}><option value="icmp">ICMP</option><option value="udp">UDP</option><option value="tcp">TCP</option></select></label>
          {f.proto !== "icmp" && <label className="text-xs text-slate-400">Porta<Input value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} placeholder={f.proto === "tcp" ? "80" : "33434"} className={`mt-1 ${inp} w-24 h-9 font-mono`} /></label>}
          <label className="text-xs text-slate-400">IP<select value={f.ipv} onChange={(e) => setF({ ...f, ipv: e.target.value })} className={`mt-1 block ${sel}`}><option value="">automático</option><option value="4">IPv4</option><option value="6">IPv6</option></select></label>
          <label className="text-xs text-slate-400">Intervalo (s)<Input type="number" step="0.1" min={isAgent ? 1 : 0.2} value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value })} className={`mt-1 ${inp} w-24 h-9`} /></label>
          <label className="text-xs text-slate-400">Tamanho (bytes)<Input type="number" value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} className={`mt-1 ${inp} w-24 h-9`} /></label>
          <label className="text-xs text-slate-400">Máx. saltos<Input type="number" value={f.max_hops} onChange={(e) => setF({ ...f, max_hops: e.target.value })} className={`mt-1 ${inp} w-20 h-9`} /></label>
          <label className="flex items-center gap-2 text-sm text-slate-300 pb-2"><input type="checkbox" checked={f.dns} onChange={(e) => setF({ ...f, dns: e.target.checked })} />resolver nomes (DNS)</label>
        </div>
        {isAgent && <div className="text-[11px] text-slate-500">No jump o BastiON roda o mtr por SSH (precisa do pacote mtr-tiny no jump). Intervalo mínimo de 1 s.</div>}
      </div>
      {list.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {list.map((s) => (
            <button key={s.id} onClick={() => setCur(s.id)} className={`text-left rounded-lg border px-3 py-1.5 ${s.id === cur ? "border-sky-500/60 bg-sky-500/10" : "border-line bg-panel hover:bg-slate-500/10"}`}>
              <div className="flex items-center gap-2 text-sm"><span className={s.state === "running" ? "text-emerald-500" : s.state === "error" ? "text-red-500" : "text-slate-500"}>●</span><span className="font-mono text-slate-100">{s.target}</span>
                {s.dest && <span className={`text-xs ${lossCls(s.dest.loss)}`}>{s.dest.loss}%</span>}{s.dest?.avg != null && <span className="text-xs text-slate-400">{s.dest.avg} ms</span>}</div>
              <div className="text-[11px] text-slate-500">{s.source_label} · {dur(s.elapsed)}</div>
            </button>
          ))}
        </div>
      )}
      {cur && list.some((s) => s.id === cur) && <Session key={cur} id={cur} onRemoved={(id) => { setCur(null); loadList().then((l) => setCur(l.find((x) => x.id !== id)?.id || null)); }} />}
    </div>
  );
}
