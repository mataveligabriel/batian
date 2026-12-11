import React, { useState } from "react";
import { pctColor } from "./GeoMap";
import { fmtBps, fmtMbps } from "./util";

// Painel de alarmes: Tráfego · Trunk · Flaps · Bordas (cada aba com seus contadores no topo).
const sinceTs = (ts) => {
  if (!ts) return "—";
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 60 ? `${Math.round(s)}s atrás` : s < 3600 ? `${Math.floor(s / 60)}min atrás` : s < 86400 ? `${Math.floor(s / 3600)}h atrás` : `${Math.floor(s / 86400)}d atrás`;
};
const KIND_COLOR = { TRANSITO: "text-amber-300", IX: "text-sky-300", PNI: "text-violet-300", CDN: "text-emerald-300", ACESSO: "text-slate-300", CLIENTE: "text-slate-400" };
const BORDER_FILTERS = [["ALL", "Todas"], ["IXT", "IX+Trânsito"], ["IX", "IX"], ["TRANSITO", "Trânsito"], ["PNI", "PNI"], ["CDN", "CDN"], ["ACESSO", "Acesso"], ["CLIENTE", "Cliente/oper"]];

function Box({ dot, n, label, sub, on, onClick }) {
  return (
    <button onClick={onClick} className={`rounded border px-2 py-1.5 flex items-center gap-2 text-left ${on ? "border-brand bg-brand/10" : "border-line"}`}>
      <span className={`w-2.5 h-2.5 rounded-full ${dot}`} /><span className="font-mono font-bold text-slate-100">{n}</span>
      <span className="text-[10px] text-slate-400 leading-tight">{label}<br />{sub}</span>
    </button>);
}

function Bar({ pct, th }) {
  return <div className="h-1 rounded bg-slate-800 mt-1"><div className="h-1 rounded" style={{ width: `${Math.min(100, pct || 0)}%`, background: pctColor(pct, th) }} /></div>;
}

function TrafficRow({ r, th, onClick }) {
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <span className="font-mono text-sm font-bold w-11 shrink-0" style={{ color: pctColor(r.pct, th) }}>{r.pct != null ? `${Math.round(r.pct)}%` : "—"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-slate-100 truncate">{r.label}</div>
          {r.adj && <div className="text-[11px] text-teal-300 truncate" title={r.adj}>▲ {r.adj}</div>}
          <div className="text-[11px] text-slate-500 font-mono truncate">↓{fmtBps(r.ab_bps)} ↑{fmtBps(r.ba_bps)} · {fmtMbps(r.capacity_mbps)}</div>
        </div>
      </div>
      <Bar pct={r.pct} th={th} />
    </button>);
}

function TrunkRow({ r, th, onClick }) {
  const sev = r.sev === "grave" ? "text-red-300" : r.sev === "desbalanceado" ? "text-amber-300" : "text-slate-300";
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <span className="font-mono text-sm font-bold w-11 shrink-0" style={{ color: pctColor(r.pct, th) }}>{r.pct != null ? `${Math.round(r.pct)}%` : "—"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] truncate"><span className="text-teal-300 font-mono">{r.name}</span> <span className="text-slate-300">{r.kind === "lag" || r.kind === "down" ? r.label : ""}</span></div>
          <div className={`text-[11px] ${r.kind === "down" ? "text-red-300" : "text-slate-400"}`}>{r.text}</div>
          {r.kind === "unbalanced" && <div className="text-[11px] text-slate-500 font-mono">↓{fmtBps(r.member_in)} ↑{fmtBps(r.member_out)} · {r.label}</div>}
          <div className={`text-[10px] uppercase ${sev}`}>{r.sev}</div>
        </div>
      </div>
      <Bar pct={r.pct} th={th} />
    </button>);
}

function FlapRow({ r, onClick }) {
  const mx = Math.max(1, ...(r.hist || [0]));
  const cls = r.cls === "agudo" ? "text-red-300" : r.cls === "crônico" ? "text-orange-300" : "text-slate-400";
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <div className="w-11 shrink-0 text-center"><div className={`font-mono text-lg font-bold ${cls}`}>{r.d7}</div><div className="text-[9px] text-slate-500">7d</div></div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-slate-100 truncate">{r.dev} <span className="font-mono text-slate-300">{r.if}</span>{r.member ? <span className="text-[10px] text-slate-500"> (membro)</span> : null}</div>
          <div className="text-[11px] text-slate-400 truncate">{r.label}</div>
          <div className="flex items-end gap-[2px] h-5 my-1" title="7 dias, fatias de 12 h">
            {(r.hist || []).map((n, i) => <span key={i} className={`w-2 rounded-sm ${n ? (r.cls === "agudo" && i === r.hist.length - 1 ? "bg-red-400" : "bg-orange-400") : "bg-slate-800"}`} style={{ height: `${n ? 20 + (n / mx) * 80 : 12}%` }} />)}
          </div>
          <div className="text-[11px]"><span className={`font-semibold ${cls}`}>{r.cls}</span><span className="text-slate-400"> · {r.h24}×24h · {r.h1}×1h{r.capacity_mbps ? ` · ${fmtMbps(r.capacity_mbps)}` : ""}{r.pct != null ? ` · ${Math.round(r.pct)}%` : ""} · últ {sinceTs(r.last)}</span></div>
          {!!r.silent && <div className="text-[11px] text-teal-300">{r.silent}× caiu e voltou entre leituras — nenhum alarme viu</div>}
          {r.oper === "down" && <div className="text-[11px] text-red-300 font-semibold">FORA agora</div>}
        </div>
      </div>
    </button>);
}

function BorderRow({ b, th, onClick }) {
  const ases = [...new Set((b.peers || []).map(p => p.as))];
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <span className="font-mono text-sm font-bold w-11 shrink-0" style={{ color: pctColor(b.pct, th) }}>{b.pct != null ? `${Math.round(b.pct)}%` : "—"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] truncate"><span className={`font-semibold uppercase ${KIND_COLOR[b.kind] || ""}`}>{b.kind_label}</span> <span className="text-slate-100">{b.alias || b.dev_name}</span></div>
          <div className="text-[11px] text-slate-500 font-mono truncate">{b.if} · ↓{fmtBps(b.in_bps)} ↑{fmtBps(b.out_bps)} · {fmtMbps(b.capacity_mbps)}</div>
          <div className="text-[11px] text-slate-500 truncate">{b.dev_name}{b.city ? ` · ${b.city}` : ""}{ases.length ? ` · AS${ases.join(", AS")}` : ""}</div>
        </div>
      </div>
      <Bar pct={b.pct} th={th} />
    </button>);
}

export default function Alarms({ v, th, openLink, focusDevice, footer, initialTab = "traffic" }) {
  const [tab, setTab] = useState(initialTab);
  const [tf, setTf] = useState("");          // filtro de cada aba (crit/warn, grave/desbalanceado, crônico/agudo)
  const [bf, setBf] = useState("ALL");
  const k = v.kpis, a = v.alarms;
  const go = (t) => { setTab(t); setTf(""); };

  let rows = [], body;
  if (tab === "traffic") {
    rows = k.crit + k.warn ? a.traffic : a.top;
    if (tf) rows = rows.filter(r => (tf === "crit" ? r.pct >= th.crit : r.pct < th.crit));
    body = rows.map((r, i) => <TrafficRow key={i} r={r} th={th} onClick={() => openLink(r.link)} />);
  } else if (tab === "trunk") {
    rows = tf ? a.trunk.filter(r => r.sev === tf) : a.trunk;
    body = rows.map((r, i) => <TrunkRow key={i} r={r} th={th} onClick={() => openLink(r.link)} />);
  } else if (tab === "flaps") {
    rows = tf ? a.flaps.filter(r => r.cls === tf) : a.flaps;
    body = rows.map((r, i) => <FlapRow key={i} r={r} onClick={() => (r.link ? openLink(r.link) : focusDevice(r.dev))} />);
  } else {
    rows = a.borders.filter(b => bf === "ALL" || (bf === "IXT" ? ["IX", "TRANSITO"].includes(b.kind) : b.kind === bf));
    if (tf) rows = rows.filter(b => (tf === "crit" ? (b.pct || 0) >= th.crit : (b.pct || 0) >= th.warn && b.pct < th.crit));
    body = rows.map(b => <BorderRow key={b.id} b={b} th={th} onClick={() => focusDevice(b.dev_name)} />);
  }
  const head = { traffic: `${k.links} enlaces`, trunk: `${k.circuits} circuitos`, flaps: `${k.flaps7} flapando 7d`, borders: `${k.borders} bordas` }[tab];
  const flip = (x) => setTf(tf === x ? "" : x);
  const bk = k.b_kinds || {};
  const bcount = (f) => (f === "ALL" ? k.borders : f === "IXT" ? (bk.IX || 0) + (bk.TRANSITO || 0) : bk[f] || 0);

  return (
    <div className="flex flex-col min-h-0 flex-1" data-testid="bb-alarms">
      <div className="flex items-center px-3 pt-2 pb-1"><span className="text-xs font-bold tracking-wider text-slate-200 flex-1">ALARMES</span><span className="text-[11px] text-slate-500 font-mono">{head}</span></div>
      <div className="grid grid-cols-4 gap-1 px-2 pb-2">
        {[["traffic", "Tráfego"], ["trunk", "Trunk"], ["flaps", "Flaps"], ["borders", "Bordas"]].map(([key, l]) => (
          <button key={key} onClick={() => go(key)} className={`relative rounded py-2 text-xs ${tab === key ? "bg-teal-400/90 text-slate-900 font-semibold" : "border border-line text-slate-300 hover:bg-slate-800"}`}>
            {key === "flaps" && <span className="block text-[10px] text-amber-400">⚡</span>}{key === "borders" && <span className="block text-[10px]">⇄</span>}{l}
            {key === "flaps" && k.flaps > 0 && <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-slate-400" />}
          </button>))}
      </div>
      <div className="grid grid-cols-2 gap-2 px-3 pb-2">
        {tab === "traffic" && <><Box dot="bg-red-500" n={k.crit} label="CRÍTICOS" sub={`≥${th.crit}%`} on={tf === "crit"} onClick={() => flip("crit")} />
          <Box dot="bg-amber-400" n={k.warn} label="ATENÇÃO" sub={`≥${th.warn}%`} on={tf === "warn"} onClick={() => flip("warn")} /></>}
        {tab === "trunk" && <><Box dot="bg-red-500" n={k.trunk_grave} label="GRAVES" sub={`≥${v.settings.trunk_crit}pts (quente ≥${v.settings.trunk_hot}%)`} on={tf === "grave"} onClick={() => flip("grave")} />
          <Box dot="bg-amber-400" n={k.trunk_unbal} label="DESBALANCEADO" sub={`≥${v.settings.trunk_warn}pts`} on={tf === "desbalanceado"} onClick={() => flip("desbalanceado")} /></>}
        {tab === "flaps" && <><Box dot="bg-red-500" n={k.chronic} label="CRÔNICOS" sub="3+ dias ou 10+ na semana" on={tf === "crônico"} onClick={() => flip("crônico")} />
          <Box dot="bg-orange-400" n={k.acute} label="AGUDOS" sub="3+ na última hora" on={tf === "agudo"} onClick={() => flip("agudo")} /></>}
        {tab === "borders" && <><Box dot="bg-red-500" n={k.b_crit} label="CRÍTICAS" sub={`≥${th.crit}%`} on={tf === "crit"} onClick={() => flip("crit")} />
          <Box dot="bg-amber-400" n={k.b_warn} label="ATENÇÃO" sub={`≥${th.warn}%`} on={tf === "warn"} onClick={() => flip("warn")} /></>}
      </div>
      {tab === "borders" && <div className="flex flex-wrap gap-1 px-3 pb-2">
        {BORDER_FILTERS.filter(([f]) => f === "ALL" || bcount(f)).map(([f, l]) => (
          <button key={f} onClick={() => setBf(f)} className={`px-2 py-0.5 rounded border text-[11px] ${bf === f ? "border-teal-400 text-teal-200" : "border-line text-slate-400"}`}>{l} {bcount(f)}</button>))}
      </div>}
      {tab === "flaps" && !!k.silent && <div className="px-3 pb-2 text-[11px] text-teal-300">{k.silent} queda(s) em 24h voltaram antes de qualquer alarme</div>}
      {tab === "traffic" && !(k.crit + k.warn) && <div className="px-3 pb-1 text-[11px] text-slate-500">Nenhum enlace acima de {th.warn}%. Os mais carregados:</div>}
      <div className="overflow-y-auto flex-1 min-h-0">{body}{!rows.length && <div className="p-4 text-xs text-slate-500">Nada aqui agora.</div>}</div>
      {footer}
    </div>);
}
