import React, { useEffect, useMemo, useState } from "react";
import { Server, AlertTriangle, Radio, Users, Zap, WifiOff, ArrowDown, Network, Activity, Clock, LayoutGrid } from "lucide-react";
import { TrafficWidget } from "@/components/dash/TrafficWidget";
import { WidgetBody } from "@/components/dash/WidgetBody";
import { fmtBps } from "@/lib/netfmt";

// Painel de operação: desenha os blocos com os dados que o servidor já juntou (BastiON logado ou link público).
const SEV = { critical: ["Crítica", "bg-red-500", "text-red-300 border-red-500/50 bg-red-500/10"], high: ["Alta", "bg-red-400", "text-red-300 border-red-400/40 bg-red-400/10"],
  medium: ["Média", "bg-orange-400", "text-orange-300 border-orange-400/40 bg-orange-400/10"], low: ["Atenção", "bg-amber-400", "text-amber-200 border-amber-400/40 bg-amber-400/10"],
  info: ["Informação", "bg-sky-400", "text-sky-300 border-sky-400/40 bg-sky-400/10"] };
const SEV_ORDER = ["critical", "high", "medium", "low", "info"];
const TYPE = { huawei: "Huawei", zte: "OLT ZTE", fiberhome: "OLT FiberHome", tplink: "OLT TP-Link", juniper: "Juniper", cisco: "Cisco", mikrotik: "MikroTik", datacom: "Datacom", a10: "CGNAT A10", linux: "Servidor", ubiquiti: "Ubiquiti" };
const n = (v) => (v == null ? "—" : Number(v).toLocaleString("pt-BR"));
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1).replace(".", ",")}%` : "—");
const dur = (iso) => {
  if (!iso) return "—";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s >= 86400 ? `${Math.floor(s / 86400)} d ${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min` : `${Math.max(1, Math.floor(s / 60))} min`;
};
const ago = (iso) => (iso ? `há ${dur(iso)}` : "sem leitura");
const W = { 3: "lg:col-span-3", 4: "lg:col-span-4", 6: "lg:col-span-6", 8: "lg:col-span-8", 12: "lg:col-span-12" };

function Block({ w, icon: I, title, right, children, testid }) {
  return (
    <section className={`col-span-12 ${W[w.w] || W[12]} rounded-2xl border border-line bg-surface p-4 min-w-0`} data-testid={testid}>
      <header className="flex items-center gap-2 mb-3">
        {I && <I className="w-4 h-4 text-amber-300" />}
        <h3 className="text-[13px] font-semibold tracking-wide text-slate-100 uppercase">{w.title || title}</h3>
        <div className="ml-auto text-xs text-slate-400">{right}</div>
      </header>
      {children}
    </section>
  );
}

function Spark({ points, className = "text-amber-300" }) {
  if (!points?.length || points.length < 2) return null;
  const vs = points.map(p => p.v), min = Math.min(...vs), max = Math.max(...vs), span = max - min || 1;
  const d = vs.map((v, i) => `${i ? "L" : "M"}${((i / (vs.length - 1)) * 100).toFixed(2)},${(28 - ((v - min) / span) * 24).toFixed(2)}`).join(" ");
  return <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={`w-full h-8 ${className}`} aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>;
}

function Kpi({ accent, icon: I, label, value, of, sub, children }) {
  return (
    <div className={`rounded-xl border border-line bg-surface pl-4 pr-3 py-3 relative overflow-hidden min-w-0`}>
      <span className={`absolute left-0 top-0 bottom-0 w-1 ${accent}`} />
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-400"><I className="w-3.5 h-3.5" />{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5"><span className="text-3xl font-semibold text-slate-100 tabular-nums">{value}</span>{of && <span className="text-sm text-slate-400">{of}</span>}</div>
      <div className="text-xs text-slate-400 truncate">{sub}</div>
      {children}
    </div>
  );
}

function Kpis({ w, d }) {
  const k = d.kpis || {}, items = w.opts.items || [];
  const trs = (d.traffic_list || {})[w.id] || [];
  const cards = {
    devices: k.devices && <Kpi accent="bg-emerald-400" icon={Server} label="Equipamentos online" value={n(k.devices.online)} of={`de ${n(k.devices.total)}`} sub="ping e SNMP respondendo" />,
    incidents: k.incidents && <Kpi accent="bg-red-500" icon={AlertTriangle} label="Problemas ativos" value={n(k.incidents.total)}
      sub={SEV_ORDER.filter(s => k.incidents.by_sev[s]).map(s => `${SEV[s][0].toLowerCase()} ${k.incidents.by_sev[s]}`).join(" · ") || "nada aberto"} />,
    onus: k.onus && <Kpi accent="bg-sky-400" icon={Radio} label="ONUs online" value={n(k.onus.online)} of={`de ${n(k.onus.total)}`} sub={`${pct(k.onus.online, k.onus.total)} · ${k.onus.olts} OLT(s)`} />,
    bng: k.bng && <Kpi accent="bg-amber-400" icon={Users} label="Assinantes PPPoE" value={n(k.bng.total)} sub={k.bng.bngs ? `${k.bng.bngs} BNG(s) · leitura ${ago(k.bng.at)}${k.bng.errors ? ` · ${k.bng.errors} sem ler` : ""}` : "nenhum BNG na Rede de Acesso"} />,
    pons: k.pons && <Kpi accent={k.pons.mass ? "bg-red-500" : "bg-emerald-400"} icon={Zap} label="PONs com queda" value={n(k.pons.mass)}
      sub={k.pons.mass ? `${k.pons.fibra} rompimento · ${k.pons.energia} energia` : "nenhuma queda em massa"} />,
    avail_down: k.avail_down && <Kpi accent={k.avail_down.down ? "bg-red-500" : "bg-emerald-400"} icon={WifiOff} label="Fora no mapa" value={n(k.avail_down.down)} of={`de ${n(k.avail_down.total)}`} sub="mapa de disponibilidade (ping)" />,
    traffic: trs.length ? trs.map((tr, i) => (
      <Kpi key={`tr${i}`} accent="bg-violet-400" icon={ArrowDown} label={tr.label || tr.title || "Tráfego"} value={tr.live ? fmtBps(tr.live.in_bps) : "—"}
        sub={tr.missing ? "gráfico do dashboard não encontrado" : tr.live ? `saída ${fmtBps(tr.live.out_bps)}${tr.label && tr.title ? ` · ${tr.title}` : ""}` : "sem leitura agora"} />)) : null,
  };
  const shown = items.flatMap(i => (Array.isArray(cards[i]) ? cards[i] : [cards[i]])).filter(Boolean);
  return (
    <div className={`col-span-12 ${W[w.w] || W[12]} grid gap-3`} style={{ gridTemplateColumns: `repeat(auto-fit, minmax(13rem, 1fr))` }} data-testid="ops-kpis">
      {shown.map((c, i) => <React.Fragment key={i}>{c}</React.Fragment>)}
    </div>
  );
}

const mine = (d, key, w) => ((d[`${key}_by`] || {})[w.id] ?? d[key] ?? []);

function Bng({ w, d }) {
  const all = mine(d, "bngs", w);
  const list = all.filter(b => !w.opts.only_alarms || b.error);
  const total = all.reduce((a, b) => a + (b.total || 0), 0);
  return (
    <Block w={w} icon={Users} title="Clientes no BNG" right={`${n(total)} no total`} testid="ops-bng">
      {!all.length ? <Empty>Nenhum BNG cadastrado em Rede de Acesso → BNGs e CGNATs.</Empty> :
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))" }}>
          {list.map(b => (
            <div key={b.id} className="rounded-xl border border-line p-3 min-w-0">
              <div className="flex items-center gap-2"><span className={`w-2 h-2 rounded-full ${b.error ? "bg-amber-400" : "bg-emerald-400"}`} /><span className="text-sm font-medium text-slate-100 truncate">{b.name}</span></div>
              <div className="text-2xl font-semibold text-slate-100 tabular-nums mt-1">{n(b.total)}</div>
              <div className="text-[11px] text-slate-400">{b.pppoe != null && b.pppoe !== b.total ? `PPPoE ${n(b.pppoe)} · ` : ""}leitura {ago(b.at)}</div>
              <Spark points={b.history} />
              {b.error && <div className="text-[11px] text-amber-300 truncate" title={b.error}>{b.total != null ? "última leitura falhou" : b.error}</div>}
            </div>))}
        </div>}
    </Block>
  );
}

function Olts({ w, d }) {
  const all = mine(d, "olts", w);
  const list = all.filter(o => !w.opts.only_alarms || o.alarms || o.offline);
  return (
    <Block w={w} icon={Radio} title="ONUs por OLT" right={`${n(all.reduce((a, o) => a + o.online, 0))} online`} testid="ops-olts">
      {!list.length ? <Empty>Nenhuma OLT monitorada nesta operação.</Empty> :
        <div className="space-y-2.5">{list.map(o => {
          const p = o.total ? (o.online / o.total) * 100 : 0;
          return (
            <div key={o.id}>
              <div className="flex text-sm"><span className="text-slate-100 truncate">{o.name}</span><span className="text-slate-400 ml-1.5">· {n(o.online)} de {n(o.total)}</span>
                {o.alarms > 0 && <span className="ml-2 text-[11px] text-red-300">{o.alarms} PON(s) em alarme</span>}<span className="ml-auto tabular-nums text-slate-200">{pct(o.online, o.total)}</span></div>
              <div className="h-1.5 mt-1 rounded-full bg-sunken"><div className={`h-1.5 rounded-full ${o.alarms ? "bg-red-400" : p < 50 ? "bg-amber-400" : "bg-sky-500"}`} style={{ width: `${p}%` }} /></div>
            </div>);
        })}</div>}
    </Block>
  );
}

const CAUSE = { fibra: "text-red-300 border-red-500/50 bg-red-500/10", energia: "text-amber-200 border-amber-500/50 bg-amber-500/10", misto: "text-orange-300 border-orange-500/40 bg-orange-500/10" };
function Pons({ w, d }) {
  const list = mine(d, "pons", w).filter(p => !w.opts.only_alarms || p.mass);
  const mass = list.filter(p => p.mass).length;
  const oltIds = new Set(mine(d, "olts", w).map(o => o.id));
  const stale = (d.gpon_stale || []).filter(x => !oltIds.size || oltIds.has(x.olt_id));
  return (
    <Block w={w} icon={Zap} title="PONs com queda" right={`${mass ? `${mass} em queda em massa` : "nenhuma queda em massa"} · últimas ${w.opts.max_hours || 72} h`} testid="ops-pons">
      {stale.map(x => (
        <div key={x.olt_id} className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-200" data-testid="ops-pons-stale">
          <b>{x.olt}</b>: a leitura da OLT está parada{x.state_at ? ` há ${dur(x.state_at)}` : ""} — as quedas dela saíram da lista porque não dá para saber se normalizaram{x.onus ? ` (${x.onus} ONU(s) estavam fora)` : ""}.
          {x.error ? <span className="block text-amber-300/80">último erro: {x.error}</span> : null}
        </div>))}
      {!list.length ? <Empty ok>Nenhuma PON com queda nas últimas {w.opts.max_hours || 72} h.</Empty> :
        <div className="overflow-auto max-h-[26rem]"><table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-500 text-left sticky top-0 bg-surface"><tr><th className="font-normal py-1.5">OLT</th><th className="font-normal">PON</th><th className="font-normal" title={`ONUs que caíram nas últimas ${w.opts.max_hours || 72} h`}>Fora ({w.opts.max_hours || 72}h)</th><th className="font-normal">Motivo</th><th className="font-normal text-right">Desde</th></tr></thead>
          <tbody>{list.map((p, i) => (
            <tr key={i} className="border-t border-line/60">
              <td className={`py-1.5 pl-2 border-l-2 ${p.mass ? "border-red-500" : "border-amber-400"} text-slate-100`}>{p.olt}</td>
              <td className="font-mono text-slate-300">{p.pon}</td>
              <td className="tabular-nums text-slate-200">{p.offline}/{p.total}</td>
              <td>{p.label ? <span className={`text-[11px] rounded-full border px-2 py-0.5 ${CAUSE[p.kind] || ""}`}>{p.label}</span> : <span className="text-[11px] text-slate-500">motivo não informado</span>}
                {p.rogue && <span className="ml-1 text-[11px] text-violet-300">ONU rogue?</span>}{p.degraded && <span className="ml-1 text-[11px] text-amber-300">sinal caiu</span>}
                {p.label && <span className="ml-1.5 text-[11px] text-slate-500">{p.los} LOS · {p.dying_gasp} energia</span>}</td>
              <td className="text-right text-slate-400 whitespace-nowrap" title={p.last_drop ? `última queda ${new Date(p.last_drop).toLocaleString("pt-BR")}` : ""}>{p.since ? dur(p.since) : "—"}</td>
            </tr>))}</tbody></table></div>}
    </Block>
  );
}

function Incidents({ w, d }) {
  const o = w.opts;
  const [sev, setSev] = useState("");
  const minR = SEV_ORDER.length - 1 - SEV_ORDER.indexOf(o.min_severity || "info");
  const rows = useMemo(() => {
    const base = mine(d, "incidents", w).filter(r => !o.sources?.length || o.sources.includes(r.source));
    return [...base, ...((d.avail_down || {})[w.id] || [])]
      .filter(r => SEV_ORDER.length - 1 - SEV_ORDER.indexOf(r.severity) >= minR)
      .sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || String(a.created_at).localeCompare(String(b.created_at)));
  }, [d, w.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = SEV_ORDER.map(s => [s, rows.filter(r => r.severity === s).length]).filter(([, c]) => c);
  const shown = rows.filter(r => !sev || r.severity === sev).slice(0, o.limit || 50);
  return (
    <Block w={w} icon={AlertTriangle} title="Problemas ativos" testid="ops-incidents"
      right={<div className="flex flex-wrap gap-1 justify-end">
        <button onClick={() => setSev("")} className={`rounded-full border px-2 py-0.5 ${!sev ? "border-amber-400 text-amber-200 bg-amber-400/10" : "border-line text-slate-400"}`}>Todos {rows.length}</button>
        {counts.map(([s, c]) => <button key={s} onClick={() => setSev(s)} className={`rounded-full border px-2 py-0.5 flex items-center gap-1 ${sev === s ? SEV[s][2] : "border-line text-slate-300"}`}><i className={`w-1.5 h-1.5 rounded-full ${SEV[s][1]}`} />{SEV[s][0]} {c}</button>)}
      </div>}>
      {!rows.length ? <Empty ok>Nenhum problema ativo.</Empty> :
        <div className="overflow-auto max-h-[30rem]"><table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-500 text-left sticky top-0 bg-surface"><tr><th className="font-normal py-1.5">Severidade</th><th className="font-normal">Equipamento</th><th className="font-normal">Problema</th><th className="font-normal text-right">Duração</th></tr></thead>
          <tbody>{shown.map(r => (
            <tr key={r.id} className="border-t border-line/60">
              <td className={`py-1.5 pl-2 border-l-2 ${r.severity === "critical" || r.severity === "high" ? "border-red-500" : r.severity === "medium" ? "border-orange-400" : "border-amber-400"}`}>
                <span className={`text-[11px] rounded-full border px-2 py-0.5 ${SEV[r.severity]?.[2] || ""}`}>{SEV[r.severity]?.[0] || r.severity}</span></td>
              <td className="text-slate-100 truncate max-w-[12rem]">{r.device_name || r.host_name || "—"}</td>
              <td className="text-slate-300 truncate max-w-[22rem]" title={r.title}>{r.title}<span className="text-[11px] text-slate-500"> · {r.source_label}</span></td>
              <td className="text-right text-slate-400 whitespace-nowrap tabular-nums">{dur(r.created_at)}</td>
            </tr>))}</tbody></table>
          <div className="text-[11px] text-slate-500 mt-2">{shown.length} de {rows.length} problemas</div></div>}
    </Block>
  );
}

function Devices({ w, d }) {
  const tiles = (d.devices || {})[w.id] || [];
  const groups = w.opts.group_by_type === false ? [["", tiles]] : Object.entries(tiles.reduce((a, t) => { const k = TYPE[t.type] || t.type || "Outros"; (a[k] = a[k] || []).push(t); return a; }, {}));
  const on = tiles.filter(t => t.state === "online").length;
  return (
    <Block w={w} icon={Network} title="Equipamentos" right={<span className={`rounded-full px-2 py-0.5 border ${on === tiles.length ? "border-emerald-500/40 text-emerald-300" : "border-red-500/40 text-red-300"}`}>{on} de {tiles.length} online</span>} testid="ops-devices">
      {!tiles.length ? <Empty>Nenhum equipamento nesta seleção.</Empty> : groups.map(([g, list]) => (
        <div key={g || "all"} className="mb-3 last:mb-0">
          {g && <div className="text-[11px] uppercase tracking-wide text-slate-500 mb-1.5">{g} · {list.length}</div>}
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(10.5rem, 1fr))" }}>
            {list.map(t => (
              <div key={t.id} className={`rounded-lg border p-2.5 min-w-0 ${t.state === "online" ? "border-line" : "border-red-500/50 bg-red-500/10"}`}>
                <div className="flex items-center gap-1.5"><span className="text-[13px] font-semibold text-slate-100 truncate uppercase">{t.name}</span>
                  <span className={`ml-auto w-2 h-2 rounded-full shrink-0 ${t.state === "online" ? "bg-emerald-400" : t.state === "offline" ? "bg-red-500 animate-pulse" : "bg-slate-500"}`} /></div>
                <div className="text-[11px] text-slate-400 truncate">{t.description || TYPE[t.type] || t.type}</div>
                <div className="text-[11px] text-slate-400 tabular-nums">{t.state === "offline" ? <span className="text-red-300">sem resposta</span> : <>lat. <b className="text-slate-200">{t.ms != null ? `${Number(t.ms).toFixed(2).replace(".", ",")} ms` : "—"}</b>{t.loss != null && <> · perda <b className="text-slate-200">{Math.round(t.loss)}%</b></>}</>}</div>
              </div>))}
          </div>
        </div>))}
    </Block>
  );
}

function Traffic({ w, d, fetcher }) {
  const t = (d.traffic_now || {})[w.id];
  return (
    <Block w={w} icon={Activity} title={t?.title || "Tráfego"} testid="ops-traffic">
      {t?.missing ? <Empty>O gráfico escolhido não existe mais no dashboard.</Empty>
        : <TrafficWidget widget={{ id: w.id, type: "traffic" }} minutes={w.opts.minutes || 1440} height={w.w >= 8 ? 260 : 180} fetcher={(m) => fetcher(w.id, m)} />}
    </Block>
  );
}

// Dashboards inteiros: todos os gráficos de cada dashboard escolhido, lado a lado (como no Painel NOC)
function Dashboards({ w, d, dashFetcher, isPublic }) {
  const blocks = (d.dash_blocks || {})[w.id] || [];
  const minutes = w.opts.minutes || 1440;
  const cols = w.opts.cols;
  const grid = cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : { gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 24rem), 1fr))" };
  return (
    <Block w={w} icon={LayoutGrid} title={w.title || (blocks.length === 1 ? blocks[0].name : "Dashboards")} testid="ops-dashboards">
      {!blocks.length && <Empty>Nenhum dashboard escolhido.</Empty>}
      <div className="space-y-4">
        {blocks.map(b => b.missing ? <Empty key={b.id}>Um dashboard escolhido não existe mais (ou não está mais compartilhado).</Empty> : (
          <div key={b.id}>
            {blocks.length > 1 && <div className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">{b.group ? `${b.group} · ` : ""}{b.name}</div>}
            {!b.widgets.length && <Empty>Dashboard sem gráficos.</Empty>}
            <div className="grid gap-3" style={grid}>
              {b.widgets.map(g => (
                <div key={g.id} className="rounded-md border border-line bg-panel p-3 min-w-0">
                  <div className="flex items-start gap-2 mb-1.5">
                    <div className="min-w-0 flex-1"><div className="text-sm font-semibold text-slate-100 truncate">{g.title}</div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">{g.sub}</div></div>
                    {g.live && <div className="text-right text-[11px] font-mono tabular-nums shrink-0"><div className="text-emerald-300">↓ {fmtRate(g.live.in_bps)}</div><div className="text-sky-300">↑ {fmtRate(g.live.out_bps)}</div></div>}
                  </div>
                  {g.type === "optics"
                    ? (isPublic ? <Empty>Gráfico óptico: abra no BastiON.</Empty>
                      : <WidgetBody w={{ ...g, title: g.title }} minutes={Math.max(minutes, 360)} height={160} readOnly />)
                    : <TrafficWidget widget={{ id: `${w.id}-${b.id}-${g.id}`, type: "traffic" }} minutes={minutes} height={160} fetcher={(m) => dashFetcher(w.id, b.id, g.id, m)} />}
                </div>))}
            </div>
          </div>))}
      </div>
    </Block>
  );
}

const fmtRate = (v) => {
  if (v == null) return "—";
  const u = [["G", 1e9], ["M", 1e6], ["K", 1e3]].find(([, x]) => Math.abs(v) >= x);
  return u ? `${(v / u[1]).toFixed(1)} ${u[0]}bps` : `${Math.round(v)} bps`;
};

function Empty({ children, ok }) {
  return <div className={`text-sm py-6 text-center ${ok ? "text-emerald-300" : "text-slate-500"}`}>{children}</div>;
}

export function OpsHeader({ panel, at, children }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return (
    <header className="rounded-2xl border border-line bg-surface px-5 py-4 flex flex-wrap items-center gap-4" data-testid="ops-header">
      <div className="min-w-0">
        {panel.tag && <div className="text-[11px] font-semibold tracking-[0.18em] text-amber-300 uppercase">{panel.tag}</div>}
        <h1 className="text-2xl font-semibold text-slate-100 leading-tight">{panel.name}</h1>
        {panel.subtitle && <p className="text-sm text-slate-400">{panel.subtitle}</p>}
      </div>
      <div className="ml-auto flex items-center gap-4">
        {children}
        <div className="text-right">
          <div className="text-2xl font-semibold text-slate-100 tabular-nums">{now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>
          <div className="text-xs text-slate-400">{now.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}</div>
          <div className="text-[11px] text-slate-500 flex items-center gap-1 justify-end"><Clock className="w-3 h-3" />{at ? `dados de ${new Date(at).toLocaleTimeString("pt-BR")}` : "carregando…"}</div>
        </div>
      </div>
    </header>
  );
}

export function OpsGrid({ data, fetcher, dashFetcher, isPublic = false }) {
  const ws = data.panel.widgets || [];
  return (
    <div className="grid grid-cols-12 gap-4 items-start" data-testid="ops-grid">
      {ws.map(w => {
        const C = { kpis: Kpis, bng: Bng, olts: Olts, pons: Pons, incidents: Incidents, devices: Devices, traffic: Traffic, dashboards: Dashboards }[w.type];
        return C ? <C key={w.id} w={w} d={data} fetcher={fetcher} dashFetcher={dashFetcher} isPublic={isPublic} /> : null;
      })}
      {!ws.length && <div className="col-span-12 text-center text-slate-500 py-16">Painel vazio. Clique em Editar para colocar os blocos.</div>}
    </div>
  );
}
