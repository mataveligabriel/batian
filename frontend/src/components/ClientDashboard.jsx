import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { TrafficTab, TopTalkers, useClientFlow } from "@/components/ClientTraffic";
import { Router, Cable, Network, Activity, RefreshCw, Loader2, XCircle, AlertTriangle, CheckCircle2, Info, ArrowDown, ArrowUp, Radio, ChevronDown, ChevronRight, Sparkles, Clock, Zap } from "lucide-react";

// Ficha do cliente em formato de painel (estilo ACS): cabeçalho, abas e cartões grandes com os dados de OLT, BNG e CGNAT.
const SEV = {
  bad: { ring: "border-red-500/50", bg: "bg-red-500/10", text: "text-red-300", icon: XCircle, label: "Problema" },
  warn: { ring: "border-amber-500/50", bg: "bg-amber-500/10", text: "text-amber-200", icon: AlertTriangle, label: "Atenção" },
  info: { ring: "border-sky-500/40", bg: "bg-sky-500/10", text: "text-sky-200", icon: Info, label: "Info" },
  ok: { ring: "border-emerald-500/50", bg: "bg-emerald-500/10", text: "text-emerald-300", icon: CheckCircle2, label: "Normal" },
};
const dur = (s) => (s == null ? "—" : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}min` : `${Math.max(0, Math.floor(s / 60))}min`);
const bytes = (b) => (b == null ? "—" : b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(0)} MB`);
const bps = (v) => (v == null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(2)} Gbps` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} Mbps` : `${Math.round(v / 1e3)} kbps`);
const onuName = (o) => (o.platform === "tplink" ? `gpon 1/${o.slot}/${o.pon} ONU ${o.onu}` : o.platform === "fiberhome" ? `slot ${o.slot} pon ${o.pon} onu ${o.onu}` : o.platform === "huawei" ? `${o.frame ?? 0}/${o.slot}/${o.pon} ONT ${o.onu}` : `gpon-onu_1/${o.slot}/${o.pon}:${o.onu}`);

function Card({ title, icon: I, right, children, className = "", testid }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface p-4 sm:p-5 ${className}`} data-testid={testid}>
      {(title || right) && <header className="flex items-center gap-2 mb-3">
        {I && <I className="w-4 h-4 text-brand-soft" />}<h3 className="text-[15px] font-semibold text-slate-100">{title}</h3>
        <div className="ml-auto">{right}</div></header>}
      {children}
    </section>
  );
}

function KV({ rows }) {
  return (
    <dl className="divide-y divide-line/70 text-sm">
      {rows.filter(x => x && x[1] != null && x[1] !== "").map(([k, v, mono]) => (
        <div key={k} className="flex items-baseline gap-3 py-1.5"><dt className="text-slate-400 shrink-0">{k}</dt>
          <dd className={`ml-auto text-right text-slate-100 truncate ${mono ? "font-mono text-[13px]" : ""}`} title={typeof v === "string" ? v : undefined}>{v ?? "—"}</dd></div>
      ))}
    </dl>
  );
}

// régua de sinal óptico: vermelho (fraco) → verde → âmbar (forte demais)
function SignalTile({ label, sub, value, warn, bad, hot = -8, min = -32, max = -5, testid }) {
  const tone = value == null ? "text-slate-500" : value < bad ? "text-red-300" : value < warn ? "text-amber-200" : value > hot ? "text-amber-200" : "text-emerald-300";
  const pct = value == null ? null : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  const W = (v) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="rounded-2xl border border-line bg-surface p-4" data-testid={testid}>
      <div className="flex items-center gap-1.5 text-xs text-slate-400">{label}<span className="text-slate-500">· {sub}</span></div>
      <div className={`mt-1 flex items-baseline gap-1 ${tone}`}>
        {value != null && (value < bad || value > hot) && <AlertTriangle className="w-5 h-5 self-center" />}
        <span className="text-4xl font-semibold tabular-nums tracking-tight">{value == null ? "—" : Number(value).toFixed(1)}</span><span className="text-sm text-slate-400">dBm</span>
      </div>
      <div className="relative mt-3 h-1.5 rounded-full overflow-hidden flex">
        <div className="bg-red-500/60" style={{ width: W(bad) }} /><div className="bg-amber-400/60" style={{ width: `calc(${W(warn)} - ${W(bad)})` }} />
        <div className="bg-emerald-500/60" style={{ width: `calc(${W(hot)} - ${W(warn)})` }} /><div className="bg-amber-400/60 flex-1" />
      </div>
      {pct != null && <div className="relative h-2"><div className="absolute -top-2.5 w-0.5 h-3 rounded bg-slate-100" style={{ left: `${pct}%` }} /></div>}
      <div className="flex justify-between text-[10px] text-slate-500 font-mono"><span>{min}</span><span>{bad}</span><span>{warn}</span><span>{max}</span></div>
    </div>
  );
}

function Ring({ value, max, label, sub }) {
  const pct = max ? Math.min(1, (value || 0) / max) : 0;
  const R = 34, C = 2 * Math.PI * R;
  const tone = pct >= 0.9 ? "text-red-400" : pct >= 0.7 ? "text-amber-300" : "text-brand";
  return (
    <div className="flex items-center gap-3">
      <svg width="84" height="84" viewBox="0 0 84 84" className="shrink-0" aria-hidden>
        <circle cx="42" cy="42" r={R} fill="none" stroke="currentColor" strokeWidth="8" className="text-sunken" />
        <circle cx="42" cy="42" r={R} fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" className={tone}
                strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 42 42)" />
        <text x="42" y="47" textAnchor="middle" className="fill-current text-slate-100" fontSize="15" fontWeight="600">{Math.round(pct * 100)}%</text>
      </svg>
      <div className="min-w-0"><div className="text-sm text-slate-100">{label}</div><div className="text-xs text-slate-400">{sub}</div></div>
    </div>
  );
}

// gráfico de área (download e upload) com os pontos lidos ao vivo do BNG
function UsageChart({ points }) {
  const W = 600, H = 150, P = 4;
  const max = Math.max(1e6, ...points.map(p => Math.max(p.down || 0, p.up || 0))) * 1.15;
  const x = (i) => (points.length < 2 ? W / 2 : P + (i * (W - 2 * P)) / (points.length - 1));
  const y = (v) => H - P - ((v || 0) / max) * (H - 2 * P);
  const path = (k) => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const area = (k) => (points.length < 2 ? "" : `${path(k)} L${x(points.length - 1)},${H - P} L${x(0)},${H - P} Z`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-40" preserveAspectRatio="none" role="img" aria-label="Uso da conexão">
      {[0.25, 0.5, 0.75].map(f => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="currentColor" className="text-line" strokeDasharray="3 5" />)}
      <path d={area("down")} className="text-brand" fill="currentColor" fillOpacity="0.15" />
      <path d={path("down")} className="text-brand" fill="none" stroke="currentColor" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
      <path d={area("up")} className="text-sky-400" fill="currentColor" fillOpacity="0.12" />
      <path d={path("up")} className="text-sky-400" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <text x={W - 4} y="12" textAnchor="end" fontSize="11" className="fill-current text-slate-500">{bps(max)}</text>
    </svg>
  );
}

// quedas dos últimos 30 dias, por dia, separadas em sinal (fibra) e energia
function DropsChart({ history }) {
  const days = useMemo(() => {
    const out = [];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    for (let i = 29; i >= 0; i--) { const d = new Date(today); d.setDate(d.getDate() - i); out.push({ key: d.toISOString().slice(0, 10), f: 0, e: 0, o: 0 }); }
    const idx = Object.fromEntries(out.map((d, i) => [d.key, i]));
    (history || []).forEach(h => { const k = (h.down || "").slice(0, 10); if (k in idx) out[idx[k]][h.kind === "fibra" ? "f" : h.kind === "energia" ? "e" : "o"] += 1; });
    return out;
  }, [history]);
  const max = Math.max(1, ...days.map(d => d.f + d.e + d.o));
  const total = days.reduce((a, d) => a + d.f + d.e + d.o, 0);
  return (
    <div>
      <div className="flex items-end gap-[3px] h-24" role="img" aria-label="Quedas por dia">
        {days.map(d => (
          <div key={d.key} className="flex-1 flex flex-col justify-end h-full" title={`${d.key.split("-").reverse().join("/")}: ${d.f} sinal, ${d.e} energia${d.o ? `, ${d.o} outro` : ""}`}>
            {d.o > 0 && <div className="bg-slate-500/70 rounded-sm" style={{ height: `${(d.o / max) * 100}%` }} />}
            {d.e > 0 && <div className="bg-amber-400/80 rounded-sm" style={{ height: `${(d.e / max) * 100}%` }} />}
            {d.f > 0 && <div className="bg-red-400/80 rounded-sm" style={{ height: `${(d.f / max) * 100}%` }} />}
            {d.f + d.e + d.o === 0 && <div className="bg-line/60 rounded-sm h-[3px]" />}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-400">
        <span>{total ? `${total} queda(s) em 30 dias` : "Nenhuma queda em 30 dias"}</span>
        <span className="ml-auto flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-red-400/80 inline-block" />sinal</span>
        <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-amber-400/80 inline-block" />energia</span>
      </div>
    </div>
  );
}

function Finding({ f }) {
  const s = SEV[f.sev] || SEV.info;
  return (
    <div className={`rounded-xl border p-3 flex gap-2.5 ${s.ring} ${s.bg}`}>
      <s.icon className={`w-4 h-4 mt-0.5 shrink-0 ${s.text}`} />
      <div className="min-w-0"><div className={`text-sm font-medium ${s.text}`}>{f.title}</div>
        {f.detail && <div className="text-xs text-slate-300 mt-0.5">{f.detail}</div>}
        {f.action && <div className="text-xs text-slate-200 mt-1"><span className="text-slate-400">O que fazer: </span>{f.action}</div>}</div>
    </div>
  );
}

// quais BNGs foram consultados e o que cada um respondeu (para entender quando não acha)
function BngQueried({ b }) {
  if (!b) return null;
  const errs = b.errors || [];
  return (
    <div className="mt-2 text-xs text-slate-400 space-y-1">
      {b.bngs?.length > 0 && <div>Consultei: {b.bngs.join(", ")}</div>}
      {errs.map((e, i) => <div key={i} className="text-red-300">{e.bng}: {e.error}</div>)}
      {!b.bngs?.length && <div className="text-amber-200">Nenhum BNG cadastrado para esta operação (botão "BNGs e CGNATs").</div>}
      {b.raw && <Raw title="O que o BNG respondeu" text={b.raw} />}
    </div>
  );
}

// por que não tem ONU: mostra a busca pelo MAC do roteador nas OLTs
function NoOnu({ r, long }) {
  const m = r.mac_search;
  if (m && !m.found) return <div className="text-sm text-slate-400">Procurei o MAC <span className="font-mono text-slate-300">{m.mac}</span> do roteador nas OLTs{m.olts?.length ? ` (${m.olts.join(", ")})` : ""} e não achei. A ONU pode estar numa OLT que não é monitorada, ou o MAC ainda não foi aprendido. {long && "Busque pelo serial ou nome da ONU para ver o sinal."}</div>;
  if (m?.error) return <div className="text-sm text-slate-400">Achei a ONU pelo MAC, mas a consulta na OLT falhou: {m.error}</div>;
  return <div className="text-sm text-slate-400">ONU não localizada na OLT por este login{r.bng?.online ? "" : " e sem PPPoE online para procurar pelo MAC"}. Busque pelo serial ou nome da ONU para ver o sinal{long ? ", o histórico de quedas e a PON" : ""}.</div>;
}

function Raw({ title, text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div className="rounded-xl border border-line">
      <button onClick={() => setOpen(v => !v)} className="w-full flex items-center gap-1.5 px-3 py-2 text-sm text-slate-300 hover:text-slate-100">{open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}{title}</button>
      {open && <pre className="max-h-[28rem] overflow-auto border-t border-line bg-sunken p-3 text-[11px] text-slate-300 whitespace-pre">{text}</pre>}
    </div>
  );
}

// lê a sessão do BNG a cada 20 s enquanto a ficha está aberta e calcula a velocidade pelos contadores
function useLive(r) {
  const b = r.bng;
  const [pts, setPts] = useState([]);
  const [state, setState] = useState("off");
  const prev = useRef(null);
  useEffect(() => {
    setPts([]); prev.current = null;
    if (!b?.online || !b.bng_id || !r.login) { setState("off"); return undefined; }
    let alive = true, n = 0, timer = null;
    const tick = async () => {
      try {
        const { data } = await api.post("/accessnet/client/speed", { bng_id: b.bng_id, login: r.login, index: b.index || null });
        if (!alive) return;
        if (!data.online) { setState("down"); return; }
        const p = prev.current;
        if (p && data.down_bytes != null && data.at > p.at) {
          const dt = data.at - p.at;
          setPts(v => [...v.slice(-29), { t: data.at, down: Math.max(0, (data.down_bytes - p.down_bytes) * 8 / dt), up: Math.max(0, (data.up_bytes - p.up_bytes) * 8 / dt) }]);
        } else if (!p && data.speed_out != null) {
          setPts([{ t: data.at, down: data.speed_out * 8000 / 60, up: (data.speed_in || 0) * 8000 / 60 }]);
        }
        prev.current = data; setState("on");
        if (++n < 30 && alive) timer = setTimeout(tick, 20000); else setState("paused");
      } catch (e) { if (alive) setState(e?.response?.status === 400 ? "unsupported" : "error"); }
    };
    setState("loading"); tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [b?.bng_id, b?.online, r.login]); // eslint-disable-line react-hooks/exhaustive-deps
  return { pts, state };
}

const TABS = [["resumo", "Resumo"], ["trafego", "Tráfego"], ["conect", "Conectividade"], ["fibra", "Fibra"], ["diag", "Diagnóstico"], ["saidas", "Saídas"]];

export function ClientDashboard({ r, onRefresh, busy, initialTab = "resumo" }) {
  const [tab, setTab] = useState(initialTab);
  const d = r.diag, s = SEV[d.status] || SEV.ok;
  const o = r.onu || null, on = r.onu_now || {}, p = r.power || {}, b = r.bng, cg = r.cgnat?.found ? r.cgnat : null, nb = r.neighbors || {};
  const live = useLive(r);
  const flow = useClientFlow(r);
  const last = live.pts[live.pts.length - 1];
  const online = b?.online;
  const fibra = o ? (on.off ? "fora" : "ok") : null;
  return (
    <div className="space-y-4" data-testid="client-dashboard">
      {/* cabeçalho */}
      <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5 flex flex-wrap items-center gap-4">
        <div className={`w-14 h-14 rounded-2xl grid place-items-center border ${s.ring} ${s.bg}`}><Router className={`w-7 h-7 ${s.text}`} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-slate-100 truncate">{r.login || o?.name || o?.sn || "Cliente"}</h2>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${online ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : b ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-line text-slate-400"}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${online ? "bg-emerald-400" : b ? "bg-red-400" : "bg-slate-500"}`} />{online ? "PPPoE online" : b ? "PPPoE fora" : "sem PPPoE"}</span>
            {fibra && <span className={`rounded-full px-2 py-0.5 text-xs border ${fibra === "ok" ? "border-emerald-500/40 text-emerald-300" : "border-red-500/40 text-red-300"}`}>fibra {fibra === "ok" ? "ok" : `fora${on.cause ? ` (${on.cause})` : ""}`}</span>}
            {r.onu_via === "mac" && <span className="rounded-full px-2 py-0.5 text-xs border border-line text-slate-300" title={`MAC ${r.mac_search?.mac} aprendido na ONU`}>ONU achada pelo MAC</span>}
            {cg && <span className="rounded-full px-2 py-0.5 text-xs border border-sky-500/40 text-sky-200">CGNAT {cg.stats.nat_ips[0] || cg.quota.nat_ip}</span>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-slate-400 font-mono">
            {b?.ip && <span>{b.ip}</span>}{b?.ipv6_pd && <span>{b.ipv6_pd}</span>}{b?.vlan && <span>VLAN {b.vlan}</span>}
            {b?.bng && <span className="font-sans">{b.bng}</span>}{o && <span>{o.type || ""} {o.sn || ""}</span>}
          </div>
        </div>
        <button onClick={onRefresh} disabled={busy} className="h-9 px-3 rounded-lg border border-line text-sm text-slate-200 hover:border-line2 flex items-center gap-1.5" data-testid="client-refresh">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Atualizar</button>
      </section>

      <nav className="flex gap-1 p-1 rounded-xl border border-line bg-surface w-fit max-w-full overflow-x-auto" role="tablist">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`client-tab-${k}`}
                  className={`px-4 h-9 rounded-lg text-sm shrink-0 ${tab === k ? "bg-brand/20 text-slate-100 font-medium" : "text-slate-400 hover:text-slate-200"}`}>
            {l}{k === "diag" && d.findings.filter(f => f.sev !== "info").length > 0 && <span className="ml-1.5 text-[11px] px-1.5 rounded-full bg-red-500/20 text-red-300">{d.findings.filter(f => f.sev !== "info").length}</span>}
          </button>
        ))}
      </nav>

      {tab === "resumo" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Análise do BastiON" icon={Sparkles} className="lg:col-span-2" testid="client-analysis">
            <div className={`flex items-start gap-3 rounded-xl border p-3 ${s.ring} ${s.bg}`}>
              <s.icon className={`w-6 h-6 shrink-0 ${s.text}`} />
              <div><div className={`text-lg font-semibold leading-snug ${s.text}`}>{d.headline}</div>
                <div className="text-xs text-slate-400 mt-0.5">Consultado agora {[o && "na OLT", b && "no BNG", cg && "no CGNAT"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " e $1") || "nos equipamentos"}.</div></div>
            </div>
            <div className="mt-3 space-y-2">{d.findings.filter(f => f.title !== d.headline).slice(0, 3).map((f, i) => <Finding key={i} f={f} />)}</div>
            {d.findings.length > 4 && <button onClick={() => setTab("diag")} className="mt-2 text-xs text-brand-soft hover:underline">ver todos ({d.findings.length})</button>}
          </Card>
          <div className="grid gap-4 content-start">
            {o ? <>
              <SignalTile label="RX" sub="ONU recebe" value={p.onu_rx} warn={-25} bad={-27} testid="client-rx" />
              <SignalTile label="TX" sub={p.onu_tx != null ? "ONU transmite" : "OLT recebe"} value={p.onu_tx ?? p.olt_rx} warn={p.onu_tx != null ? 0.5 : -28} bad={p.onu_tx != null ? 0 : -30}
                          hot={p.onu_tx != null ? 5 : -8} min={p.onu_tx != null ? -2 : -34} max={p.onu_tx != null ? 7 : -6} testid="client-tx" />
            </> : (
              <Card title="Fibra" icon={Cable}><NoOnu r={r} /></Card>
            )}
          </div>

          <Card title="Uso da conexão" icon={Activity} className="lg:col-span-2" testid="client-usage"
                right={<span className="flex items-center gap-1.5 text-xs text-slate-400">
                  {live.state === "on" && <><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />ao vivo (20 s)</>}
                  {live.state === "loading" && <><Loader2 className="w-3 h-3 animate-spin" />lendo</>}
                  {live.state === "paused" && "pausado (10 min)"}{live.state === "unsupported" && "ao vivo só no BNG Huawei"}{live.state === "error" && "falhou a leitura"}</span>}>
            {online ? <>
              <div className="flex flex-wrap gap-6 mb-2">
                <div><div className="flex items-center gap-1 text-xs text-slate-400"><ArrowDown className="w-3.5 h-3.5 text-brand" />Download</div><div className="text-2xl font-semibold text-slate-100 tabular-nums">{bps(last?.down)}</div></div>
                <div><div className="flex items-center gap-1 text-xs text-slate-400"><ArrowUp className="w-3.5 h-3.5 text-sky-400" />Upload</div><div className="text-2xl font-semibold text-slate-100 tabular-nums">{bps(last?.up)}</div></div>
                <div className="ml-auto text-right"><div className="text-xs text-slate-400">Na sessão</div><div className="text-sm text-slate-200">↓ {bytes(b.down_bytes)} · ↑ {bytes(b.up_bytes)}</div></div>
              </div>
              {live.pts.length > 1 ? <UsageChart points={live.pts} /> : <div className="h-40 grid place-items-center text-xs text-slate-500">{live.state === "unsupported" ? "Gráfico ao vivo disponível para BNG Huawei." : "Juntando leituras para o gráfico…"}</div>}
            </> : <div className="text-sm text-slate-400">Sem sessão PPPoE ativa.</div>}
          </Card>
          <Card title="Com quem está falando" icon={Network} className="lg:col-span-1 lg:row-span-1" testid="client-talkers"
                right={<span className="text-xs text-slate-500">flow · 1 h</span>}>
            <TopTalkers flow={flow} onOpen={() => setTab("trafego")} />
          </Card>
          <Card title="Sessão PPPoE" icon={Router} testid="client-session">
            {online ? <>
              <div className="flex items-center gap-2"><Clock className="w-4 h-4 text-slate-400" /><span className="text-2xl font-semibold text-slate-100">{dur(b.uptime_s)}</span></div>
              <div className="text-xs text-slate-400 mb-2">{b.brief ? "achado pela lista de usuários do BNG (o detalhe não respondeu)" : `conectado desde ${b.start || "—"}`}</div>
              <KV rows={[["BNG", b.bng], ["IP", b.ip, true], ["MAC", b.mac, true], ["Interface", b.brief ? b.interface : null, true], ["VLAN", b.vlan, true], b.plan ? ["Plano", b.plan] : null, ["MTU", b.mtu]]} />
            </> : b ? <div className="text-sm text-red-300">Não conectado em nenhum BNG.{(b.reasons || []).slice(-2).reverse().map((x, i) => <div key={i} className="text-xs text-slate-400 mt-1">{x.time} · {x.reason}</div>)}
                <BngQueried b={b} /></div>
              : <div className="text-sm text-slate-400">Sem login PPPoE.</div>}
          </Card>

          {(cg || r.cgnat) && <Card title="CGNAT" icon={Network} className="lg:col-span-2" testid="client-cgnat">
            {cg ? <div className="grid sm:grid-cols-3 gap-4 items-center">
              <Ring value={cg.stats.by_proto.TCP || 0} max={cg.limit.tcp} label="Portas TCP" sub={`${cg.stats.by_proto.TCP || 0} de ${cg.limit.tcp || "?"}`} />
              <Ring value={cg.stats.by_proto.UDP || 0} max={cg.limit.udp} label="Portas UDP" sub={`${cg.stats.by_proto.UDP || 0} de ${cg.limit.udp || "?"}`} />
              <KV rows={[["IP público", cg.stats.nat_ips.join(", ") || cg.quota.nat_ip, true], ["Sessões", cg.quota.sessions], ["Blocos", `${cg.stats.blocks}${cg.batch && cg.limit.tcp ? ` de ${Math.floor(cg.limit.tcp / cg.batch)}` : ""}`]]} />
            </div> : <div className="text-sm text-slate-400 space-y-1">{!r.cgnat.configured ? "Cliente em CGNAT, mas nenhum CGNAT cadastrado." : <>
              <div>Sem sessões do {r.cgnat.ip} nos CGNATs consultados: <b className="text-slate-200">{(r.cgnat.cgnats || []).join(", ") || "—"}</b>.</div>
              {(r.cgnat.errors || []).map((e, i) => <div key={i} className="text-xs text-amber-300">{e.cgnat}: {e.error}</div>)}
              <div className="text-xs text-slate-500">Se o A10 deste cliente não está nessa lista, cadastre-o em "BNGs e CGNATs" (e confira a aba/grupo selecionado lá em cima).</div></>}</div>}
          </Card>}
          {o && <Card title="Quedas da ONU" icon={Zap} className={cg || r.cgnat ? "lg:col-span-3" : "lg:col-span-2"} testid="client-drops">
            <DropsChart history={r.history} />
          </Card>}
        </div>
      )}

      {tab === "trafego" && <TrafficTab r={r} flow={flow} />}

      {tab === "conect" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Sessão PPPoE" icon={Router}>
            {online ? <KV rows={[["BNG", b.bng], ["Estado", "online"], ["Conectado há", `${dur(b.uptime_s)} (desde ${b.start || "—"})`], ["IPv4", b.ip, true], ["Gateway", b.gateway, true],
              ["IPv6 PD", b.ipv6_pd || "sem PD", true], ["IPv6 LAN", b.ipv6_lan, true], ["MAC do roteador", b.mac, true], ["Interface", b.interface, true], ["Porta física", b.phys, true],
              ["VLAN", b.vlan, true], ["Grupo", b.user_group], ["RADIUS", b.radius], ["Autenticação", b.authen], ["Contabilização", b.acct], ["MTU", b.mtu], ["DNS", (b.dns || []).join(", "), true],
              ["Tráfego na sessão", `↓ ${bytes(b.down_bytes)} · ↑ ${bytes(b.up_bytes)}`]]} />
              : <div className="text-sm text-slate-400">{b ? "PPPoE não conectado." : "Sem login PPPoE."}{(b?.reasons || []).slice().reverse().map((x, i) => <div key={i} className="text-xs mt-1"><span className="text-slate-500">{x.time} · {x.kind}:</span> {x.reason}</div>)}</div>}
          </Card>
          <Card title="CGNAT" icon={Network}>
            {cg ? <KV rows={[["Equipamento", cg.cgnat], ["Pool", cg.pool], ["IP público", cg.stats.nat_ips.join(", "), true], ["Faixas de porta", cg.stats.port_ranges.join(" · "), true],
              ["Portas TCP", `${cg.stats.by_proto.TCP || 0} de ${cg.limit.tcp || "?"}`], ["Portas UDP", `${cg.stats.by_proto.UDP || 0} de ${cg.limit.udp || "?"}`],
              ["Sessões abertas", `${cg.quota.sessions} (TCP ${cg.quota.tcp_sessions} · UDP ${cg.quota.udp_sessions})`], ["Destinos mais usados", cg.stats.top_dst_ports.map(([pt, n]) => `${pt}×${n}`).join("  "), true],
              cg.stats.p2p?.length ? ["P2P", cg.stats.p2p.map(x => `porta ${x.port} → ${x.peers} IPs`).join(", ")] : null]} />
              : <div className="text-sm text-slate-400">{r.cgnat ? (r.cgnat.configured ? "Cliente não encontrado nos CGNATs agora." : "Nenhum CGNAT cadastrado.") : online ? "Cliente com IP público (fora do CGNAT)." : "—"}</div>}
          </Card>
        </div>
      )}

      {tab === "fibra" && (
        o ? <div className="grid gap-4 lg:grid-cols-3">
          <Card title="ONU" icon={Cable} className="lg:col-span-1">
            <KV rows={[r.onu_via === "mac" ? ["Achada por", `MAC ${r.mac_search?.mac}${r.mac_search?.vlan ? ` · VLAN ${r.mac_search.vlan}` : ""}`] : null, ["Estado", on.off ? `fora${on.cause ? ` (${on.cause})` : ""}` : "online"], ["OLT", o.olt_name], ["Posição", onuName(o), true], ["Modelo", o.type], ["Serial", o.sn, true],
              ["Nome", o.name || o.description], ["Online há", dur(on.online_s)], ["Distância", on.distance_m != null ? `${(on.distance_m / 1000).toFixed(2)} km` : "—"],
              ["ONU recebe", p.onu_rx != null ? `${p.onu_rx} dBm` : "—"], ["ONU transmite", p.onu_tx != null ? `${p.onu_tx} dBm` : "—"], ["OLT recebe", p.olt_rx != null ? `${p.olt_rx} dBm` : "—"],
              p.down_att != null ? ["Atenuação desc./sub.", `${p.down_att} / ${p.up_att} dB`] : null]} />
          </Card>
          <Card title={`PON · ${nb.total ? `${nb.total - nb.offline}/${nb.total} online` : ""}`} icon={Radio} className="lg:col-span-2">
            <DropsChart history={r.history} />
            {nb.offline > 0 && <div className="mt-3 text-sm"><div className="text-slate-400 mb-1">ONUs fora nesta PON:</div>
              <div className="flex flex-wrap gap-1.5">{nb.offline_list.map(x => <span key={x.onu} className="text-xs rounded-md border border-red-500/30 bg-red-500/10 text-red-200 px-2 py-0.5">{x.onu}{x.name ? ` · ${x.name}` : ""}{x.phase ? ` · ${x.phase}` : ""}</span>)}</div></div>}
            {r.history?.length > 0 && <table className="w-full text-xs mt-4"><thead><tr className="text-slate-500 text-left"><th className="font-normal py-1">Conectou</th><th className="font-normal">Caiu</th><th className="font-normal">Motivo</th></tr></thead>
              <tbody>{r.history.map((h, i) => <tr key={i} className="border-t border-line/60"><td className="py-1 font-mono text-slate-300">{h.up || "—"}</td><td className="font-mono text-slate-300">{h.down || "online"}</td>
                <td className={h.kind === "fibra" ? "text-red-300" : h.kind === "energia" ? "text-amber-200" : "text-slate-300"}>{h.cause || "—"}{h.kind === "fibra" ? " · sinal" : h.kind === "energia" ? " · energia" : ""}</td></tr>)}</tbody></table>}
          </Card>
        </div> : <Card title="Fibra" icon={Cable}><NoOnu r={r} long /></Card>
      )}

      {tab === "diag" && <Card title="Diagnóstico" icon={Sparkles}>{d.findings.length ? <div className="space-y-2">{d.findings.map((f, i) => <Finding key={i} f={f} />)}</div> : <div className="text-sm text-emerald-300">Nada fora do normal.</div>}</Card>}

      {tab === "saidas" && <div className="space-y-2">
        <Raw title="OLT · detail-info" text={r.live?.detail_raw} /><Raw title="OLT · sinal" text={r.live?.attenuation} />
        <Raw title="BNG" text={b?.raw} /><Raw title="CGNAT" text={r.cgnat?.raw} />
        {!r.live && !b?.raw && !r.cgnat?.raw && <div className="text-sm text-slate-500">Sem saídas.</div>}
      </div>}
    </div>
  );
}
