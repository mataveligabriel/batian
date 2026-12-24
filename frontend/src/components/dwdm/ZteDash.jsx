import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Painel DWDM ZTE (Z7000/C2D): placas do chassi com potência por porta, espectro dos canais OM, histórico e alarmes.
// `client.get(caminho, params)` -> dados (logado: /api/dwdm…; sem login: /api/public/dwdm/<token>…).

const ST = {
  ok: { label: "normal", c: "#34d399" }, baixa: { label: "Rx abaixo do normal", c: "#fbbf24" }, ber: { label: "erro de bit (BER/FEC)", c: "#fbbf24" },
  alarme: { label: "alarme na placa", c: "#fb923c" }, quente: { label: "temperatura alta", c: "#fb923c" }, los: { label: "sem luz (LOS)", c: "#f87171" },
  tx_off: { label: "laser desligado", c: "#f87171" }, apagada: { label: "porta sem uso", c: "#475569" }, sem_leitura: { label: "sem leitura", c: "#64748b" },
};
const NE = { ok: ["#34d399", "normal"], atencao: ["#fbbf24", "atenção"], critico: ["#f87171", "crítico"], sem_leitura: ["#64748b", "sem leitura"] };
const SEV = { critical: ["#f87171", "crítico"], major: ["#fb923c", "erro"], minor: ["#fbbf24", "aviso"], info: ["#64748b", "info"] };
const dbm = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}`);
const ago = (iso) => {
  if (!iso) return "—";
  const s = (Date.now() - (typeof iso === "number" ? iso * 1000 : new Date(iso).getTime())) / 1000;
  if (s < 90) return "agora";
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return `há ${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
};
const PERIODS = [[6, "6 h"], [24, "24 h"], [168, "7 dias"], [720, "30 dias"]];

// barra de potência: escala fixa -40…+10 dBm, com marca do "normal" da porta
function PowerBar({ v, base, color }) {
  const pos = (x) => `${Math.max(0, Math.min(100, ((x + 40) / 50) * 100))}%`;
  return (
    <div className="relative h-1.5 w-full rounded-full bg-slate-500/15" aria-hidden>
      {v != null && <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: pos(v), background: color, opacity: 0.85 }} />}
      {base != null && <div className="absolute -top-1 -bottom-1 w-0.5 rounded bg-slate-300" style={{ left: pos(base) }} title={`normal ${dbm(base)} dBm`} />}
    </div>
  );
}

function Spectrum({ chans, onPick, sel }) {
  const groups = useMemo(() => {
    const m = new Map();
    chans.forEach(c => { if (!m.has(c.om)) m.set(c.om, []); m.get(c.om).push(c); });
    return [...m.entries()];
  }, [chans]);
  if (!chans.length) return null;
  return (
    <div className="mt-2 space-y-2">
      {groups.map(([om, list]) => {
        const lo = Math.min(...list.map(c => c.rx)) - 2, hi = Math.max(...list.map(c => c.rx)) + 1;
        return (
          <div key={om}>
            <div className="text-[10px] text-slate-500 mb-1">Monitor OM{om} · {list.length} canais acesos · {dbm(Math.min(...list.map(c => c.rx)))} a {dbm(Math.max(...list.map(c => c.rx)))} dBm</div>
            <div className="flex items-end gap-px h-12">
              {list.map(c => (
                <button key={c.idx} onClick={() => onPick({ idx: c.idx, name: `OM${om} canal ${c.chan}` })} title={`canal ${c.chan}: ${dbm(c.rx)} dBm`}
                  className="flex-1 min-w-[3px] rounded-t-sm" style={{ height: `${Math.max(8, ((c.rx - lo) / Math.max(1, hi - lo)) * 100)}%`, background: sel === c.idx ? "#f59e0b" : "#38bdf8", opacity: 0.85 }} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Board({ b, sel, onPick }) {
  const st = ST[b.state] || ST.ok;
  const visible = b.ports.filter(p => p.state !== "apagada");
  const hidden = b.ports.length - visible.length;
  return (
    <div className="rounded-lg border border-line bg-panel/70 overflow-hidden" style={{ borderLeft: `3px solid ${st.c}` }} data-testid={`dwdm-board-${b.slot}`}>
      <div className="flex items-baseline gap-2 px-3 pt-2.5">
        <span className="text-[13px] font-semibold text-slate-100">Slot {b.slot}</span>
        <span className="text-[13px] text-slate-300">{b.type}</span>
        <span className="text-[11px] text-slate-500 truncate">{b.role}</span>
        <span className="ml-auto text-[11px] font-mono tabular-nums" style={{ color: b.state === "quente" ? ST.quente.c : "#94a3b8" }}>{b.temp != null ? `${b.temp.toFixed(0)} °C` : ""}</span>
      </div>
      {b.state !== "ok" && <div className="px-3 text-[11px]" style={{ color: st.c }}>{st.label}{b.alarms ? ` · ${b.alarms} alarme(s)` : ""}</div>}
      <div className="px-3 pb-2.5 pt-1.5">
        {visible.length > 0 && <div className="grid grid-cols-[4.5rem_1fr_3.6rem_3.6rem] gap-x-2 items-center text-[10px] text-slate-500 pb-1">
          <span>porta</span><span>Rx</span><span className="text-right">Rx dBm</span><span className="text-right">Tx dBm</span></div>}
        {visible.map(p => {
          const ps = ST[p.state] || ST.ok;
          const on = sel === p.idx;
          return (
            <button key={p.idx} onClick={() => onPick(p)} title={`${ps.label}${p.base_rx != null ? ` · normal ${dbm(p.base_rx)} dBm` : ""}${p.temp != null ? ` · módulo ${p.temp} °C` : ""}${p.ber != null ? ` · BER pré-FEC ${p.ber.toExponential(1)}` : ""}`}
              className={`w-full grid grid-cols-[4.5rem_1fr_3.6rem_3.6rem] gap-x-2 items-center py-1 rounded text-left ${on ? "bg-slate-500/15" : "hover:bg-slate-500/10"}`}>
              <span className="text-[12px] font-mono text-slate-200 truncate flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: ps.c }} />{p.name}</span>
              <PowerBar v={p.rx} base={p.base_rx} color={ps.c} />
              <span className={`text-right text-[12px] font-mono tabular-nums ${p.state === "ok" ? "text-slate-100" : ""}`} style={p.state === "ok" ? undefined : { color: ps.c }}>{dbm(p.rx)}</span>
              <span className="text-right text-[12px] font-mono tabular-nums text-slate-300">{dbm(p.tx)}</span>
            </button>
          );
        })}
        {!b.ports.length && !(b.om || []).length && <div className="text-[11px] text-slate-500">sem portas ópticas (controle, energia ou ventilação) — só a temperatura</div>}
        {hidden > 0 && <div className="text-[10px] text-slate-600 pt-1">{hidden} porta(s) sem uso (nunca tiveram luz)</div>}
        <Spectrum chans={b.om || []} onPick={onPick} sel={sel} />
      </div>
    </div>
  );
}

function Chart({ data, th, base, hours }) {
  const [hv, setHv] = useState(null);
  const ref = useRef(null);
  const pts = data || [];
  const W = 900, H = 220, L = 44, B = 22;
  const vals = pts.flatMap(p => [p[1], p[2]]).filter(v => v != null).concat(base != null ? [base] : []);
  if (!pts.length) return <div className="h-[220px] flex items-center justify-center text-sm text-slate-500">Sem histórico ainda para esta porta (o BastiON guarda uma leitura a cada 5 min).</div>;
  const lo = Math.floor(Math.min(...vals) - 1.5), hi = Math.ceil(Math.max(...vals) + 1.5);
  const t0 = pts[0][0], t1 = Math.max(pts[pts.length - 1][0], t0 + 60);
  const X = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - 8);
  const Y = (v) => 8 + ((hi - v) / Math.max(1, hi - lo)) * (H - B - 8);
  const line = (k) => pts.filter(p => p[k] != null).map(p => `${X(p[0]).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const tfmt = (t) => new Date(t * 1000).toLocaleString("pt-BR", hours > 48 ? { day: "2-digit", month: "2-digit", hour: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  const move = (e) => {
    const r = ref.current.getBoundingClientRect();
    const t = t0 + (((e.clientX - r.left) / r.width) * W - L) / (W - L - 8) * (t1 - t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
    setHv(best);
  };
  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full h-[220px]" onMouseMove={move} onMouseLeave={() => setHv(null)}>
        {ticks.map(v => <g key={v}><line x1={L} x2={W - 8} y1={Y(v)} y2={Y(v)} stroke="#94a3b8" strokeOpacity="0.25" />
          <text x={L - 6} y={Y(v) + 3} textAnchor="end" fontSize="10" fill="#64748b">{v.toFixed(0)}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map(f => { const t = t0 + (t1 - t0) * f; return <text key={f} x={X(t)} y={H - 6} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} fontSize="10" fill="#64748b">{tfmt(t)}</text>; })}
        {th?.los >= lo && th?.los <= hi && <line x1={L} x2={W - 8} y1={Y(th.los)} y2={Y(th.los)} stroke="#f87171" strokeDasharray="4 4" opacity="0.7" />}
        {base != null && <line x1={L} x2={W - 8} y1={Y(base)} y2={Y(base)} stroke="#94a3b8" strokeDasharray="3 3" opacity="0.9" />}
        {base != null && th && <line x1={L} x2={W - 8} y1={Y(base - th.drop_db)} y2={Y(base - th.drop_db)} stroke="#fbbf24" strokeDasharray="2 4" opacity="0.5" />}
        <polyline points={line(2)} fill="none" stroke="#38bdf8" strokeWidth="1.5" opacity="0.8" />
        <polyline points={line(1)} fill="none" stroke="#34d399" strokeWidth="2" />
        {hv && <line x1={X(hv[0])} x2={X(hv[0])} y1={8} y2={H - B} stroke="#94a3b8" opacity="0.5" />}
      </svg>
      {hv && <div className="absolute top-1 right-2 rounded border border-line bg-panel px-2 py-1 text-[11px] font-mono">
        <div className="text-slate-400">{new Date(hv[0] * 1000).toLocaleString("pt-BR")}</div>
        <div style={{ color: "#34d399" }}>Rx {dbm(hv[1])} dBm{hv[3] != null && hv[3] !== hv[1] ? ` (mín ${dbm(hv[3])})` : ""}</div>
        <div style={{ color: "#38bdf8" }}>Tx {dbm(hv[2])} dBm</div></div>}
      <div className="flex flex-wrap gap-4 text-[11px] text-slate-500 mt-1">
        <span><span style={{ color: "#34d399" }}>━</span> Rx (recepção)</span><span><span style={{ color: "#38bdf8" }}>━</span> Tx (transmissão)</span>
        {base != null && <span><span style={{ color: "#94a3b8" }}>┅</span> normal ({dbm(base)} dBm)</span>}
        {base != null && th && <span><span style={{ color: "#fbbf24" }}>┅</span> queda de {th.drop_db} dB</span>}
        <span><span style={{ color: "#f87171" }}>┅</span> sem luz ({th?.los} dBm)</span>
      </div>
    </div>
  );
}

export default function ZteDash({ client, publicView = false, refreshKey = 0 }) {
  const [devs, setDevs] = useState(null);
  const [cur, setCur] = useState(null);
  const [data, setData] = useState(null);
  const [port, setPort] = useState(null);
  const [hours, setHours] = useState(24);
  const [hist, setHist] = useState(null);
  const [err, setErr] = useState("");
  const [showCleared, setShowCleared] = useState(false);

  const loadDevs = useCallback(async () => {
    try { const r = await client.get("/overview", { vendor: "zte" }); setDevs(r.devices); setErr(""); setCur(c => c || r.devices[0]?.device_id || null); }
    catch (e) { setErr(e.message || "sem conexão"); }
  }, [client]);
  const loadDev = useCallback(async () => {
    if (!cur) return;
    try { setData(await client.get(`/device/${cur}`)); } catch (e) { setErr(e.message || "sem conexão"); }
  }, [client, cur]);
  useEffect(() => { loadDevs(); const t = setInterval(loadDevs, 30000); return () => clearInterval(t); }, [loadDevs, refreshKey]);
  useEffect(() => { setData(null); setPort(null); loadDev(); const t = setInterval(loadDev, 30000); return () => clearInterval(t); }, [loadDev, refreshKey]);
  // porta escolhida: a 1ª linha com problema, senão a primeira LINHA
  useEffect(() => {
    if (!data?.boards || port) return;
    const all = data.boards.flatMap(b => b.ports.map(p => ({ ...p, slot: b.slot })));
    const pick = all.find(p => ["los", "baixa", "ber", "tx_off"].includes(p.state)) || all.find(p => p.name === "LINHA") || all.find(p => p.state === "ok");
    if (pick) setPort(pick);
  }, [data, port]);
  useEffect(() => {
    if (!cur || !port) return undefined;
    let alive = true;
    const go = () => client.get(`/device/${cur}/history`, { idx: port.idx, hours }).then(r => alive && setHist(r)).catch(() => {});
    setHist(null); go();
    const t = setInterval(go, 120000);
    return () => { alive = false; clearInterval(t); };
  }, [client, cur, port, hours]);

  const s = data?.summary || {};
  const ac = data?.alarm_count || {};
  const boards = data?.boards || [];
  const slotOf = (idx) => boards.find(b => b.ports.some(p => p.idx === idx) || (b.om || []).some(c => c.idx === idx))?.slot;

  if (devs && !devs.length) return <div className="rounded-lg border border-line bg-panel p-8 text-center text-sm text-slate-400">
    Nenhum DWDM ZTE escolhido. {publicView ? "" : "Clique em Configurar e escolha os equipamentos (precisam ter a community SNMP no cadastro)."}</div>;
  return (
    <div className="space-y-4" data-testid="dwdm-zte">
      {err && <div className="text-xs text-red-400">{err}</div>}
      {devs && devs.length > 1 && <div className="flex gap-2 overflow-x-auto pb-1">
        {devs.map(d => { const [c, l] = NE[d.state] || NE.sem_leitura; const on = d.device_id === cur; return (
          <button key={d.device_id} onClick={() => setCur(d.device_id)} className={`shrink-0 rounded-lg border px-3 py-2 text-left min-w-[13rem] ${on ? "border-brand bg-brand/10" : "border-line bg-panel hover:border-line2"}`}>
            <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full" style={{ background: c }} /><span className="text-sm font-medium text-slate-100 truncate">{d.name}</span></div>
            <div className="text-[11px] text-slate-500 mt-0.5">{l} · {d.summary?.boards ?? "—"} placas · {(d.alarm_count?.critical || 0) + (d.alarm_count?.major || 0)} alarmes</div>
          </button>); })}
      </div>}

      {data && <>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold text-slate-100">{data.name}</h2>
          <span className="text-xs text-slate-500">{data.pending ? "aguardando a 1ª leitura…" : `lido ${ago(data.at)}`}{data.error ? "" : " · a cada 2 min"}</span>
          {data.error && <span className="text-xs text-red-400">sem leitura: {data.error}{data.error_at ? ` (${ago(data.error_at)})` : ""}</span>}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          {[["Placas", s.boards ?? "—", ""], ["Portas com luz", s.lit ?? "—", ""],
            ["Problemas de potência", s.problems ?? 0, s.problems ? "#f87171" : ""],
            ["Alarmes ativos", `${ac.critical || 0} · ${ac.major || 0} · ${ac.minor || 0}`, ac.critical ? "#f87171" : ac.major ? "#fb923c" : "", "crítico · erro · aviso"],
            ["Placa mais quente", s.max_board_temp != null ? `${s.max_board_temp.toFixed(0)} °C` : "—", s.hot ? "#fb923c" : ""]].map(([l, v, c, sub]) => (
            <div key={l} className="rounded-lg border border-line bg-panel px-3 py-2">
              <div className="text-[11px] text-slate-500">{l}</div>
              <div className={`text-xl font-semibold tabular-nums ${c ? "" : "text-slate-100"}`} style={c ? { color: c } : undefined}>{v}</div>
              {sub && <div className="text-[10px] text-slate-600">{sub}</div>}
            </div>))}
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2 grid gap-3 md:grid-cols-2 content-start items-start">
            {boards.map(b => <Board key={`${b.shelf}-${b.slot}`} b={b} sel={port?.idx} onPick={(p) => setPort(p)} />)}
            {!boards.length && !data.error && <div className="text-sm text-slate-500">Lendo as placas…</div>}
          </div>
          <div className="space-y-3">
            <div className="rounded-lg border border-line bg-panel" data-testid="dwdm-alarms">
              <div className="px-3 py-2 border-b border-line text-sm font-medium text-slate-200">Alarmes ativos <span className="text-slate-500 font-normal">({(data.alarms || []).length})</span></div>
              <div className="max-h-[28rem] overflow-y-auto divide-y divide-line/60">
                {!(data.alarms || []).length && <div className="px-3 py-4 text-xs text-slate-500">Nenhum alarme ativo no equipamento.</div>}
                {(data.alarms || []).map(a => { const [c, l] = SEV[a.sev] || SEV.info; return (
                  <div key={a.flow} className="px-3 py-2 text-xs">
                    <div className="flex items-center gap-2"><span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />
                      <span className="font-medium" style={{ color: c }}>{l}</span><span className="text-slate-300 truncate">{a.comment}</span>
                      <span className="ml-auto text-slate-500 shrink-0">{a.since ? ago(a.since) : ""}</span></div>
                    {a.desc && <div className="text-slate-400 mt-0.5 break-words">{a.desc}</div>}
                  </div>); })}
              </div>
              {(data.cleared || []).length > 0 && <div className="border-t border-line">
                <button onClick={() => setShowCleared(v => !v)} className="w-full px-3 py-1.5 text-left text-[11px] text-slate-400 hover:text-slate-200">
                  {showCleared ? "▾" : "▸"} Resolvidos nas últimas 48 h ({data.cleared.length})</button>
                {showCleared && <div className="max-h-60 overflow-y-auto divide-y divide-line/40">
                  {data.cleared.map((a, i) => <div key={i} className="px-3 py-1.5 text-[11px] text-slate-500">
                    <span className="text-slate-400">{a.comment || a.level_name}</span> · {a.desc} <span className="block">voltou {ago(a.cleared_at)}</span></div>)}</div>}
              </div>}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-line bg-panel p-3" data-testid="dwdm-history">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="text-sm font-medium text-slate-200">Histórico de potência{port ? ` — Slot ${port.slot ?? slotOf(port.idx) ?? "?"} ${port.name}` : ""}</div>
            <span className="text-[11px] text-slate-500">clique numa porta (ou num canal do espectro) para ver aqui</span>
            <div className="ml-auto flex gap-1">
              {PERIODS.map(([h, l]) => <button key={h} onClick={() => setHours(h)}
                className={`px-2 py-0.5 rounded text-xs border ${hours === h ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400 hover:text-slate-200"}`}>{l}</button>)}
            </div>
          </div>
          {port ? <Chart data={hist?.series?.[port.idx]} th={data.th} base={port.base_rx} hours={hours} /> : <div className="text-sm text-slate-500">Escolha uma porta.</div>}
        </div>
      </>}
    </div>
  );
}
