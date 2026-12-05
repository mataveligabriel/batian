import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Loader2, Play, Square, Search, ArrowDown, ArrowUp, RefreshCw } from "lucide-react";

// Tráfego do cliente na Ficha: flow (com quem fala, portas, no tempo) e captura das sessões no A10, estilo Wireshark.
const PORTS = { 20: "FTP-data", 21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS", 80: "HTTP", 110: "POP3", 123: "NTP", 143: "IMAP",
  443: "HTTPS", 445: "SMB", 465: "SMTPS", 587: "SMTP", 853: "DoT", 993: "IMAPS", 995: "POP3S", 1194: "OpenVPN", 1723: "PPTP", 1935: "RTMP",
  3074: "Xbox", 3389: "RDP", 3478: "STUN", 3479: "STUN", 4500: "IPsec", 5060: "SIP", 5222: "WhatsApp/XMPP", 5228: "Google Play", 8080: "HTTP-alt",
  8443: "HTTPS-alt", 9000: "Free Fire", 19302: "Google Meet", 27015: "Steam", 50000: "WhatsApp voz" };
const svc = (p) => PORTS[p] || "";
const bps = (v) => (v == null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(2)} Gbps` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} Mbps` : v >= 1e3 ? `${Math.round(v / 1e3)} kbps` : `${Math.round(v)} bps`);
const bytes = (b) => (b == null ? "—" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`);
const hhmm = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dt = (ms) => { const d = new Date(ms); const today = new Date().toDateString() === d.toDateString();
  return today ? hhmm(ms) : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hhmm(ms)}`; };
// quando a conversa aconteceu: primeiro e último intervalo com tráfego e o pico
function timing(values, ts, step) {
  if (!values?.length || !ts?.length) return {};
  let first = -1, last = -1, pk = 0;
  values.forEach((v, i) => { if (v > 0) { if (first < 0) first = i; last = i; } if (v > values[pk]) pk = i; });
  if (first < 0) return {};
  return { first: ts[first], last: ts[last] + step * 1000, peakAt: ts[pk], peak: values[pk] };
}
const errMsg = (e) => e?.response?.data?.detail || e?.message || "falhou";

export function useClientFlow(r) {
  const b = r.bng, cg = r.cgnat?.found ? r.cgnat : null;
  const [minutes, setMinutes] = useState(60);
  const [state, setState] = useState({ loading: false, data: null, error: "" });
  const ip = b?.online ? b.ip : null;
  const load = async (m = minutes) => {
    if (!ip) return;
    setState(s => ({ ...s, loading: true, error: "" }));
    try {
      const { data } = await api.post("/accessnet/client/flow", { ip, minutes: m, nat_ip: cg?.stats?.nat_ips?.[0] || cg?.quota?.nat_ip || null, ranges: cg?.stats?.port_ranges || [] });
      setState({ loading: false, data, error: "" });
    } catch (e) { setState({ loading: false, data: null, error: errMsg(e) }); }
  };
  useEffect(() => { setState({ loading: false, data: null, error: "" }); if (ip) load(minutes); }, [ip]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, minutes, setMinutes: (m) => { setMinutes(m); load(m); }, reload: () => load(minutes), ip };
}

// conversas do flow: upload (cliente → destino) e download (origem → cliente) numa lista só
function conversations(data) {
  if (!data) return [];
  const me = data.ip;
  const { ts, step } = data;
  const row = (dir) => (x) => {
    const [peer, proto, port] = x.parts;
    const p = Number(port?.value) || 0;
    return { id: `${dir}${x.id}`, dir, proto: proto?.label || "", peer: peer?.value, port: p, portLabel: p ? String(p) : "efêmera",
      src: dir === "up" ? me : `${peer?.value}${p ? `:${p}` : ""}`, dst: dir === "up" ? `${peer?.value}${p ? `:${p}` : ""}` : me,
      svc: svc(p), bytes: x.bytes, avg: x.avg_bps, max: x.max_bps, values: x.values, share: x.share, ...timing(x.values, ts, step) };
  };
  return [...data.up.peers.map(row("up")), ...data.down.peers.map(row("down"))].sort((a, b) => b.bytes - a.bytes);
}

function AreaChart({ ts, down, up, height = 170 }) {
  const W = 700, H = height, P = 4;
  const n = ts?.length || 0;
  const max = Math.max(1e5, ...(down || []), ...(up || [])) * 1.12;
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, n - 1);
  const y = (v) => H - 16 - ((v || 0) / max) * (H - 24);
  const line = (vs) => vs.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = (vs) => `${line(vs)} L${x(n - 1)},${H - 16} L${x(0)},${H - 16} Z`;
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  if (n < 2) return <div className="h-40 grid place-items-center text-xs text-slate-500">Sem pontos no período.</div>;
  const ticks = [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1];
  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} preserveAspectRatio="none" role="img" aria-label="Tráfego do cliente no tempo"
           onMouseMove={(e) => { const r = ref.current.getBoundingClientRect(); setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))); }}
           onMouseLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75].map(f => <line key={f} x1="0" x2={W} y1={(H - 16) * f} y2={(H - 16) * f} stroke="currentColor" className="text-line" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />)}
        <path d={area(down)} className="text-brand" fill="currentColor" fillOpacity="0.16" />
        <path d={line(down)} className="text-brand" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d={area(up)} className="text-sky-400" fill="currentColor" fillOpacity="0.12" />
        <path d={line(up)} className="text-sky-400" fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H - 16} stroke="currentColor" className="text-slate-400" vectorEffect="non-scaling-stroke" />}
        {ticks.map(i => <text key={i} x={x(i)} y={H - 2} fontSize="11" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="fill-current text-slate-500">{hhmm(ts[i])}</text>)}
        <text x={W - 4} y="12" textAnchor="end" fontSize="11" className="fill-current text-slate-500">{bps(max)}</text>
      </svg>
      {hover != null && <div className="absolute top-1 left-2 rounded-md border border-line bg-panel/95 px-2 py-1 text-xs text-slate-200 pointer-events-none">
        {hhmm(ts[hover])} · <span className="text-brand">↓ {bps(down[hover])}</span> · <span className="text-sky-300">↑ {bps(up[hover])}</span></div>}
    </div>
  );
}

function Spark({ values, ts }) {
  const [h, setH] = useState(null);
  if (!values?.length) return null;
  const n = values.length, max = Math.max(1, ...values);
  const x = (i) => (i / Math.max(1, n - 1)) * 120;
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${(22 - (v / max) * 20).toFixed(1)}`).join(" ");
  return (
    <div className="relative w-[120px]">
      <svg width="120" height="24" viewBox="0 0 120 24" className="text-brand-soft block"
           onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setH(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))); }}
           onMouseLeave={() => setH(null)}>
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.3" />
        {h != null && <line x1={x(h)} x2={x(h)} y1="0" y2="24" stroke="currentColor" className="text-slate-400" />}
      </svg>
      {h != null && ts && <div className="absolute z-10 right-full mr-2 top-0 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-0.5 text-[11px] text-slate-200 pointer-events-none">
        {dt(ts[h])} · {bps(values[h])}</div>}
    </div>
  );
}

// resumo curto para o Resumo da Ficha
export function TopTalkers({ flow, onOpen }) {
  const rows = useMemo(() => conversations(flow.data).slice(0, 6), [flow.data]);
  if (!flow.ip) return <div className="text-sm text-slate-400">Sem sessão PPPoE ativa.</div>;
  if (!flow.data && !flow.error) return <div className="text-sm text-slate-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Lendo o flow…</div>;
  if (flow.error) return <div className="text-sm text-slate-400">Flow indisponível: {flow.error}</div>;
  if (!rows.length) return <div className="text-sm text-slate-400">Nenhum tráfego deste cliente no flow na última hora.</div>;
  const top = rows[0].bytes || 1;
  return (
    <div className="space-y-1.5">
      {rows.map(c => (
        <div key={c.id} className="text-sm">
          <div className="flex items-baseline gap-2">
            {c.dir === "up" ? <ArrowUp className="w-3.5 h-3.5 text-sky-400 shrink-0 self-center" /> : <ArrowDown className="w-3.5 h-3.5 text-brand shrink-0 self-center" />}
            <span className="font-mono text-[13px] text-slate-200 truncate">{c.peer}</span>
            <span className="text-xs text-slate-400 shrink-0">{c.proto} {c.port || ""}{c.svc ? ` · ${c.svc}` : ""}</span>
            <span className="ml-auto text-xs text-slate-300 tabular-nums shrink-0">{bytes(c.bytes)}</span>
          </div>
          <div className="h-1 rounded-full bg-sunken mt-1"><div className={`h-1 rounded-full ${c.dir === "up" ? "bg-sky-400/70" : "bg-brand/70"}`} style={{ width: `${Math.max(2, (c.bytes / top) * 100)}%` }} /></div>
        </div>
      ))}
      <button onClick={onOpen} className="text-xs text-brand-soft hover:underline pt-1">ver tráfego completo</button>
    </div>
  );
}

// filtro no estilo Wireshark: "tcp", "udp", "port 443", "ip 1.2.3.4", "!dns" ou texto livre; vários termos = E
function matchFilter(row, f) {
  const terms = f.trim().toLowerCase().split(/\s+and\s+|&&/).map(t => t.trim()).filter(Boolean);
  return terms.every(t => {
    const neg = t.startsWith("!") || t.startsWith("not ");
    const q = t.replace(/^!|^not\s+/, "").trim();
    let m;
    if (q === "tcp" || q === "udp" || q === "icmp") m = row.proto.toLowerCase() === q;
    else if ((m = q.match(/^(?:tcp\.|udp\.)?port\s*(?:==\s*)?(\d+)$/))) m = [row.sport, row.dport, row.nat_port].includes(Number(m[1]));
    else if ((m = q.match(/^ip(?:\.addr)?\s*(?:==\s*)?([\d.]+)$/))) m = [row.src, row.dst, row.nat_ip].some(x => x.startsWith(m[1]));
    else m = JSON.stringify(row).toLowerCase().includes(q);
    return neg ? !m : !!m;
  });
}

// cores no estilo Wireshark: TCP lilás, UDP azul-claro, portas "suspeitas" em vermelho
const SUSPECT = new Set([23, 25, 445, 1433, 2323, 3389]);
const rowTone = (s) => (SUSPECT.has(s.dport) ? "bg-red-500/15 text-red-100" : s.proto === "TCP" ? "bg-violet-400/[0.08] text-slate-200" : s.proto === "UDP" ? "bg-sky-400/[0.09] text-slate-200" : "text-slate-300");

export function CaptureTable({ cg, clientIp }) {
  const toRows = (list, at) => (list || []).map((s) => ({ key: `${s.proto}|${s.src_port}|${s.dst}|${s.dport}`, proto: s.proto, src: clientIp || cg.ip, sport: s.src_port,
    nat_ip: s.nat_ip, nat_port: s.nat_port, dst: s.dst, dport: s.dport, age: s.age, flags: s.flags, type: s.type, seen: at }));
  const [rows, setRows] = useState(() => toRows(cg.sessions, 0));
  const [fresh, setFresh] = useState(new Set());
  const [filter, setFilter] = useState("");
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState(null);
  const [lastAt, setLastAt] = useState(null);
  const ticks = useRef(0);
  useEffect(() => { setRows(toRows(cg.sessions, 0)); }, [cg.sessions]); // eslint-disable-line react-hooks/exhaustive-deps
  const grab = async () => {
    try {
      const { data } = await api.post("/accessnet/cgnat/sessions", { cgnat_id: cg.cgnat_id, ip: cg.ip });
      setRows(prev => {
        const old = new Set(prev.map(x => x.key));
        const next = toRows(data.sessions, data.at);
        setFresh(new Set(next.filter(x => !old.has(x.key)).map(x => x.key)));
        return next;
      });
      setLastAt(data.at); setErr("");
    } catch (e) { setErr(errMsg(e)); setRunning(false); }
  };
  useEffect(() => {
    if (!running) return undefined;
    ticks.current = 0;
    let alive = true, t = null;
    const loop = async () => { await grab(); if (alive && ++ticks.current < 30) t = setTimeout(loop, 10000); else if (alive) setRunning(false); };
    loop();
    return () => { alive = false; clearTimeout(t); };
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (filter.trim() ? rows.filter(r => matchFilter(r, filter)) : rows), [rows, filter]);
  const counts = useMemo(() => rows.reduce((a, r) => ({ ...a, [r.proto]: (a[r.proto] || 0) + 1 }), {}), [rows]);
  const s = sel != null ? shown.find(x => x.key === sel) : null;
  return (
    <div className="rounded-2xl border border-line bg-surface overflow-hidden" data-testid="client-capture">
      <div className="flex flex-wrap items-center gap-2 p-3 border-b border-line">
        <button onClick={() => setRunning(v => !v)} disabled={!cg.cgnat_id}
                className={`h-8 px-3 rounded-lg text-sm flex items-center gap-1.5 ${running ? "bg-red-500/20 text-red-200 border border-red-500/40" : "bg-brand text-onbrand"}`} data-testid="capture-toggle">
          {running ? <><Square className="w-3.5 h-3.5" />Parar</> : <><Play className="w-3.5 h-3.5" />Capturar</>}</button>
        {!running && <button onClick={grab} className="h-8 px-2.5 rounded-lg border border-line text-sm text-slate-300 hover:border-line2 flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" />Ler agora</button>}
        <div className="relative flex-1 min-w-[14rem]">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-500" />
          <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filtro: tcp, udp, port 443, ip x.x.x.x, !port 53 (use and para juntar)"
                 className={`w-full h-8 pl-8 pr-2 rounded-lg bg-sunken border text-sm font-mono text-slate-100 ${filter && !shown.length ? "border-red-500/60" : filter ? "border-emerald-500/50" : "border-line"}`} data-testid="capture-filter" />
        </div>
        <span className="text-xs text-slate-400 tabular-nums">{running && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse mr-1.5" />}
          {shown.length}/{rows.length} sessões · TCP {counts.TCP || 0} · UDP {counts.UDP || 0}{lastAt ? ` · ${new Date(lastAt * 1000).toLocaleTimeString("pt-BR")}` : ""}</span>
      </div>
      {err && <div className="px-3 py-2 text-xs text-red-300 border-b border-line">{err}</div>}
      <div className="max-h-[26rem] overflow-auto">
        <table className="w-full text-[12px] font-mono">
          <thead className="sticky top-0 bg-panel text-slate-400 text-left">
            <tr>{["Nº", "Proto", "Origem (cliente)", "NAT (público)", "Destino", "Info", "Idade"].map(h => <th key={h} className="font-normal px-2 py-1.5 whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {shown.map((x, i) => (
              <tr key={x.key} onClick={() => setSel(x.key === sel ? null : x.key)}
                  className={`cursor-pointer border-t border-line/40 ${sel === x.key ? "bg-brand/30 text-slate-50" : rowTone(x)} ${fresh.has(x.key) ? "outline outline-1 -outline-offset-1 outline-emerald-400/60" : ""}`}>
                <td className="px-2 py-1 text-slate-500 tabular-nums">{i + 1}</td>
                <td className="px-2 py-1">{x.proto}</td>
                <td className="px-2 py-1 whitespace-nowrap">{x.src}:{x.sport}</td>
                <td className="px-2 py-1 whitespace-nowrap">{x.nat_ip}:{x.nat_port}</td>
                <td className="px-2 py-1 whitespace-nowrap">{x.dst}:{x.dport}</td>
                <td className="px-2 py-1 whitespace-nowrap font-sans">{svc(x.dport) || (x.dport >= 1024 ? "porta alta" : "")}{SUSPECT.has(x.dport) ? " · suspeita" : ""}{fresh.has(x.key) ? " · nova" : ""}</td>
                <td className="px-2 py-1 tabular-nums text-slate-400">{x.age}s</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-sm font-sans text-slate-500">{rows.length ? "Nenhuma sessão casa com o filtro." : "Nenhuma sessão aberta agora no CGNAT. Clique em Capturar para acompanhar."}</td></tr>}
          </tbody>
        </table>
      </div>
      {s && <div className="border-t border-line bg-sunken p-3 text-xs font-mono text-slate-300 space-y-0.5">
        <div><span className="text-slate-500">Sessão: </span>{s.proto} {s.src}:{s.sport} → {s.dst}:{s.dport}</div>
        <div><span className="text-slate-500">Tradução NAT: </span>{s.src}:{s.sport} ⇄ {s.nat_ip}:{s.nat_port} (o que aparece para quem está na internet)</div>
        <div><span className="text-slate-500">Serviço: </span>{svc(s.dport) || "desconhecido"} · <span className="text-slate-500">idade </span>{s.age}s · <span className="text-slate-500">flags </span>{s.flags} · <span className="text-slate-500">tipo </span>{s.type}</div>
      </div>}
      <div className="px-3 py-2 border-t border-line text-[11px] text-slate-500">Sessões lidas no {cg.cgnat} (show session). Capturando, a tabela atualiza a cada 10 s por até 5 min; sessões novas ficam contornadas em verde.</div>
    </div>
  );
}

export function TrafficTab({ r, flow }) {
  const cg = r.cgnat?.found ? r.cgnat : null;
  const [filter, setFilter] = useState("");
  const [dir, setDir] = useState("all");
  const conv = useMemo(() => conversations(flow.data), [flow.data]);
  const shown = conv.filter(c => (dir === "all" || c.dir === dir) && (!filter || `${c.peer} ${c.port} ${c.svc} ${c.proto}`.toLowerCase().includes(filter.toLowerCase())));
  const d = flow.data;
  const top = shown[0]?.bytes || 1;
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5" data-testid="client-flow">
        <header className="flex flex-wrap items-center gap-3 mb-3">
          <h3 className="text-[15px] font-semibold text-slate-100">Tráfego no flow</h3>
          {d && <span className="text-xs text-slate-400">{d.mode === "cgnat" ? `pelo IP público ${d.ip} e as portas do cliente no CGNAT` : `pelo IP ${d.ip}`}</span>}
          <div className="ml-auto flex items-center gap-1">
            {[[15, "15 min"], [60, "1 h"], [360, "6 h"], [1440, "24 h"]].map(([m, l]) => (
              <button key={m} onClick={() => flow.setMinutes(m)} className={`h-7 px-2.5 rounded-md text-xs ${flow.minutes === m ? "bg-brand/25 text-slate-100" : "text-slate-400 hover:text-slate-200"}`}>{l}</button>))}
            {flow.loading && <Loader2 className="w-4 h-4 animate-spin text-slate-400 ml-1" />}
          </div>
        </header>
        {!flow.ip ? <div className="text-sm text-slate-400">Sem sessão PPPoE ativa para buscar no flow.</div>
          : flow.error ? <div className="text-sm text-slate-400">Flow indisponível: {flow.error}</div>
          : !d ? <div className="h-40 grid place-items-center text-sm text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
          : <>
            <div className="flex flex-wrap gap-6 mb-2">
              <div><div className="flex items-center gap-1 text-xs text-slate-400"><ArrowDown className="w-3.5 h-3.5 text-brand" />Download médio / pico</div>
                <div className="text-xl font-semibold text-slate-100 tabular-nums">{bps(d.down.total.avg_bps)} <span className="text-sm text-slate-400 font-normal">/ {bps(d.down.total.max_bps)}</span></div></div>
              <div><div className="flex items-center gap-1 text-xs text-slate-400"><ArrowUp className="w-3.5 h-3.5 text-sky-400" />Upload médio / pico</div>
                <div className="text-xl font-semibold text-slate-100 tabular-nums">{bps(d.up.total.avg_bps)} <span className="text-sm text-slate-400 font-normal">/ {bps(d.up.total.max_bps)}</span></div></div>
              <div className="ml-auto text-right"><div className="text-xs text-slate-400">No período</div><div className="text-sm text-slate-200">↓ {bytes(d.down.total.bytes)} · ↑ {bytes(d.up.total.bytes)}</div></div>
            </div>
            <AreaChart ts={d.ts} down={d.down.total.bps} up={d.up.total.bps} />
            <div className="grid sm:grid-cols-2 gap-4 mt-4">
              {[["Serviços mais usados", [...d.down.svc, ...d.up.svc]], ["Redes (AS) com quem mais fala", [...d.down.as, ...d.up.as]]].map(([t, list]) => {
                const agg = Object.values(list.reduce((a, x) => { a[x.name] = { name: x.name, bytes: (a[x.name]?.bytes || 0) + x.bytes }; return a; }, {})).sort((a, b) => b.bytes - a.bytes).slice(0, 6);
                const m = agg[0]?.bytes || 1;
                return <div key={t}><div className="text-xs text-slate-400 mb-1.5">{t}</div>
                  {agg.length ? agg.map(x => <div key={x.name} className="mb-1.5"><div className="flex text-sm"><span className="truncate text-slate-200">{x.name}</span><span className="ml-auto text-xs text-slate-400 tabular-nums">{bytes(x.bytes)}</span></div>
                    <div className="h-1 rounded-full bg-sunken"><div className="h-1 rounded-full bg-brand/70" style={{ width: `${Math.max(2, (x.bytes / m) * 100)}%` }} /></div></div>) : <div className="text-xs text-slate-500">—</div>}</div>;
              })}
            </div>
          </>}
      </section>

      {d && <section className="rounded-2xl border border-line bg-surface overflow-hidden" data-testid="client-conversations">
        <header className="flex flex-wrap items-center gap-2 p-3 border-b border-line">
          <h3 className="text-[15px] font-semibold text-slate-100 mr-2">Conversas</h3>
          {[["all", "Todas"], ["down", "Download"], ["up", "Upload"]].map(([k, l]) => <button key={k} onClick={() => setDir(k)} className={`h-7 px-2.5 rounded-md text-xs ${dir === k ? "bg-brand/25 text-slate-100" : "text-slate-400 hover:text-slate-200"}`}>{l}</button>)}
          <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filtrar IP, porta ou serviço" className="ml-auto h-8 w-56 px-2 rounded-lg bg-sunken border border-line text-sm text-slate-100" />
        </header>
        <div className="max-h-[24rem] overflow-auto">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-slate-400 text-left"><tr>{["", "Origem", "Destino", "Proto", "Serviço", "Quando", "Volume", "Média", "No tempo"].map(h => <th key={h} className="font-normal px-2 py-1.5 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>{shown.map(c => (
              <tr key={c.id} className={`border-t border-line/40 ${c.proto === "TCP" ? "bg-violet-400/[0.05]" : c.proto === "UDP" ? "bg-sky-400/[0.06]" : ""}`}>
                <td className="px-2 py-1">{c.dir === "up" ? <ArrowUp className="w-3.5 h-3.5 text-sky-400" /> : <ArrowDown className="w-3.5 h-3.5 text-brand" />}</td>
                <td className="px-2 py-1 font-mono whitespace-nowrap text-slate-200">{c.src}</td>
                <td className="px-2 py-1 font-mono whitespace-nowrap text-slate-200">{c.dst}</td>
                <td className="px-2 py-1 text-slate-300">{c.proto}</td>
                <td className="px-2 py-1 text-slate-300 whitespace-nowrap">{c.svc || (c.port ? "" : "portas altas")}</td>
                <td className="px-2 py-1 whitespace-nowrap tabular-nums" title={c.first ? `de ${new Date(c.first).toLocaleString("pt-BR")} até ${new Date(c.last).toLocaleString("pt-BR")}` : undefined}>
                  {c.first ? <><div className="text-slate-200">{dt(c.first)} → {dt(c.last)}</div><div className="text-[11px] text-slate-500">pico {dt(c.peakAt)} · {bps(c.peak)}</div></> : "—"}</td>
                <td className="px-2 py-1 tabular-nums text-slate-100 whitespace-nowrap"><div>{bytes(c.bytes)}</div><div className="h-0.5 mt-0.5 rounded bg-sunken w-20"><div className="h-0.5 rounded bg-brand/70" style={{ width: `${Math.max(3, (c.bytes / top) * 100)}%` }} /></div></td>
                <td className="px-2 py-1 tabular-nums text-slate-300 whitespace-nowrap">{bps(c.avg)}</td>
                <td className="px-2 py-1"><Spark values={c.values} ts={d.ts} /></td>
              </tr>))}
              {!shown.length && <tr><td colSpan={9} className="px-3 py-6 text-center text-sm text-slate-500">{conv.length ? "Nada casa com o filtro." : "Sem conversas deste cliente no flow neste período."}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-2 border-t border-line text-[11px] text-slate-500">Portas acima de 1024 que não são de serviço conhecido aparecem como "portas altas" (o flow junta as portas efêmeras).</div>
      </section>}

      {cg ? <CaptureTable cg={cg} clientIp={r.bng?.ip} />
        : <div className="rounded-2xl border border-line bg-surface p-4 text-sm text-slate-400">A captura de sessões aparece quando o cliente está atrás de um CGNAT A10 cadastrado.</div>}
    </div>
  );
}
