import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Link2, Loader2, MapPin, Maximize, Radar, RefreshCw, Settings as Cog, X } from "lucide-react";
import GeoMap, { pctColor } from "@/components/backbone/GeoMap";
import LinkDetail from "@/components/backbone/LinkDetail";
import Places from "@/components/backbone/Places";
import Settings from "@/components/backbone/Settings";
import { ago, fmtBps, fmtMbps } from "@/components/backbone/util";

const ROLES = ["P", "PE", "BORDA", "SW", "EDGE", "OUTRO"];
const panel = "rounded-lg border border-line bg-surface/90 backdrop-blur shadow-xl";

function Row({ r, th, onClick, right }) {
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <span className="font-mono text-sm font-bold w-12 shrink-0" style={{ color: pctColor(r.pct, th) }}>{r.pct != null ? `${r.pct}%` : "—"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-slate-100 truncate">{r.label}</div>
          {r.text ? <div className="text-[11px] text-amber-300">{r.text}</div>
            : <div className="text-[11px] text-slate-500 font-mono truncate">↓{fmtBps(r.ab_bps)} ↑{fmtBps(r.ba_bps)} · {fmtMbps(r.capacity_mbps)}</div>}
        </div>
        {right}
      </div>
      <div className="h-1 rounded bg-slate-800 mt-1"><div className="h-1 rounded" style={{ width: `${Math.min(100, r.pct || 0)}%`, background: pctColor(r.pct, th) }} /></div>
    </button>);
}

export default function Backbone() {
  const [sp, setSp] = useSearchParams();
  const [v, setV] = useState(null);
  const [region, setRegion] = useState(sp.get("region") || "");
  const [roles, setRoles] = useState((sp.get("roles") || "").split(",").filter(Boolean));
  const [side, setSide] = useState(null);         // {kind: link|pair|city|places|settings, ...}
  const [tab, setTab] = useState("traffic");
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(null);
  const [busy, setBusy] = useState(false);
  const root = useRef(null);

  const load = useCallback(() => api.get("/backbone/view", { params: { region, roles: roles.join(",") } })
    .then(r => setV(r.data)).catch(e => toast.error(formatApiError(e))), [region, roles]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => { setSp(p => { const n = new URLSearchParams(p); region ? n.set("region", region) : n.delete("region"); roles.length ? n.set("roles", roles.join(",")) : n.delete("roles"); return n; }, { replace: true }); }, [region, roles, setSp]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 5000); return () => clearInterval(t); }, []);

  const th = v?.thresholds || { warn: 75, crit: 90 };
  const cityBy = useMemo(() => Object.fromEntries((v?.cities || []).map(c => [c.key, c])), [v]);
  const pollNow = async () => {
    setBusy(true);
    try { await api.post("/backbone/poll"); await load(); } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const discover = async () => { try { await api.post("/backbone/discover"); toast.info("Descobrindo a topologia — leva alguns minutos"); load(); } catch (e) { toast.error(formatApiError(e)); } };
  const search = () => {
    const k = q.trim().toLowerCase();
    if (!k || !v) return;
    const c = v.cities.find(x => x.name.toLowerCase().includes(k)) ||
      cityBy[Object.values(v.devices).find(d => d.name.toLowerCase().includes(k) || d.host.includes(k))?.city];
    if (!c) { toast.info("Nada encontrado no mapa (pode estar sem cidade)"); return; }
    setFocus({ lat: c.lat, lon: c.lon, z: 8, t: Date.now() });
    setSide({ kind: "city", key: c.key });
  };

  if (!v) return <div className="p-8 text-slate-400"><Loader2 className="w-5 h-5 animate-spin inline mr-2" />carregando…</div>;
  if (v.empty) return (
    <div className="p-6 max-w-3xl">
      <h1 className="text-xl font-semibold text-slate-100 mb-1">Backbone geográfico</h1>
      <p className="text-sm text-slate-400 mb-4">Mapa do Brasil com os POPs por cidade (sigla CNL ou nome da cidade no hostname), carga de todos os enlaces medida continuamente e alarmes de saturação, LAG, quedas e bordas.</p>
      {v.running ? <div className="text-sm text-slate-300"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Descobrindo a topologia… atualize em alguns minutos.</div>
        : <div className={`${panel} h-[560px]`}><Settings onClose={() => {}} onSaved={load} /></div>}
    </div>);

  const k = v.kpis;
  const alarms = { traffic: k.crit + k.warn ? v.alarms.traffic : v.alarms.top, trunk: v.alarms.trunk, flaps: v.alarms.flaps, borders: v.alarms.borders };
  const openLink = (id) => setSide({ kind: "link", id });
  return (
    <div ref={root} className="relative h-[calc(100vh-56px)] w-full overflow-hidden bg-[#0b1018]" data-testid="backbone">
      <GeoMap cities={v.cities} pairs={v.pairs} thresholds={th} focus={focus}
        selected={side?.kind === "pair" ? side.id : side?.kind === "city" ? side.key : null}
        onCity={(c) => setSide({ kind: "city", key: c.key })} onPair={(p) => setSide(p.links.length === 1 ? { kind: "link", id: p.links[0], pair: p.id } : { kind: "pair", id: p.id })} />

      {/* resumo */}
      <div className={`${panel} absolute top-3 left-3 w-72 p-3`}>
        <div className="font-semibold text-slate-100">Backbone</div>
        <div className="grid grid-cols-3 gap-1.5 mt-2">
          {[[fmtBps(k.traffic_bps), `tráfego (${k.traffic_src})`], [k.links, "enlaces"], [k.worst_pct != null ? `${k.worst_pct}%` : "—", "pior enlace"]].map(([a, b], i) => (
            <div key={i} className="rounded border border-line bg-sunken/60 px-2 py-1.5"><div className="font-mono text-sm font-semibold" style={i === 2 ? { color: pctColor(k.worst_pct, th) } : {}}>{a}</div><div className="text-[9px] text-slate-500 truncate">{b}</div></div>))}
        </div>
        <div className="text-[11px] mt-2 flex flex-wrap gap-x-2">
          <span className="text-red-300">{k.crit} crítico(s)</span><span className="text-amber-300">{k.warn} atenção</span><span className="text-slate-300">{k.trunk} LAG</span><span className="text-slate-300">{k.flaps} com quedas</span>
        </div>
        <div className="text-[11px] text-slate-400 mt-1"><span className={`inline-block w-2 h-2 rounded-full mr-1 ${v.load_at ? "bg-emerald-400" : "bg-slate-500"}`} />carga {ago(v.load_at)} · topologia {ago(v.topo_at)}{v.running ? " · redescobrindo…" : ""}</div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          <Button size="sm" variant="outline" onClick={pollNow} disabled={busy} className="h-7 border-line bg-transparent text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />}Atualizar agora</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "places" })} className="h-7 border-line bg-transparent text-xs"><MapPin className="w-3.5 h-3.5 mr-1" />Localidades{v.unplaced.length ? ` (${v.unplaced.length})` : ""}</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "settings" })} className="h-7 border-line bg-transparent text-xs"><Cog className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="outline" onClick={discover} disabled={v.running} title="Redescobrir a topologia agora" className="h-7 border-line bg-transparent text-xs"><Radar className="w-3.5 h-3.5" /></Button>
        </div>
        {!!v.errors.length && <details className="mt-2 text-[11px] text-amber-300"><summary className="cursor-pointer">{v.errors.length} equipamento(s) sem leitura</summary>
          {v.errors.map((e, i) => <div key={i} className="text-slate-400 truncate" title={e.error}>{e.name}: {e.error}</div>)}</details>}
      </div>

      {/* regiões e papéis */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-[50vw]">
        <div className={`${panel} flex flex-wrap gap-1 p-1`}>
          <button onClick={() => setRegion("")} className={`px-2 py-1 rounded text-xs ${!region ? "bg-brand/30 text-slate-100" : "text-slate-400"}`}>Brasil</button>
          {v.regions.map(r => (
            <button key={r.name} onClick={() => setRegion(region === r.name ? "" : r.name)} className={`px-2 py-1 rounded text-xs ${region === r.name ? "bg-brand/30 text-slate-100" : "text-slate-300 hover:bg-slate-800"}`}>
              {r.name} <span className="text-slate-500">{r.links}</span> <span style={{ color: pctColor(r.worst, th) }}>{r.worst != null ? `${Math.round(r.worst)}%` : ""}</span>
              {r.lags ? <span className="text-slate-500"> ⛓{r.lags}</span> : null}{r.flaps ? <span className="text-amber-300"> ⚡{r.flaps}</span> : null}</button>))}
        </div>
        <div className={`${panel} flex gap-1 p-1`}>
          {ROLES.filter(r => v.roles[r]).map(r => (
            <button key={r} onClick={() => setRoles(roles.includes(r) ? roles.filter(x => x !== r) : [...roles, r])}
              className={`px-2 py-0.5 rounded text-[11px] ${roles.includes(r) ? "bg-brand/30 text-slate-100" : "text-slate-400 hover:bg-slate-800"}`}>{r === "OUTRO" ? "sem papel" : r} <span className="text-slate-500">{v.roles[r]}</span></button>))}
        </div>
      </div>

      {/* alarmes */}
      <div className={`${panel} absolute top-3 right-3 w-80 max-h-[calc(100%-24px)] flex flex-col`}>
        <div className="flex border-b border-line text-xs">
          {[["traffic", "Tráfego", k.crit + k.warn], ["trunk", "LAG", k.trunk], ["flaps", "Quedas", k.flaps], ["borders", "Bordas", v.alarms.borders.length]].map(([key, l, n]) => (
            <button key={key} onClick={() => setTab(key)} className={`flex-1 py-2 ${tab === key ? "text-slate-100 border-b-2 border-brand" : "text-slate-400"}`}>{l}{n ? <span className="text-slate-500"> {n}</span> : null}</button>))}
        </div>
        {tab === "traffic" && <div className="flex gap-2 px-3 py-2 text-[11px]"><span className="text-red-300">● {k.crit} crítico(s) ≥{th.crit}%</span><span className="text-amber-300">● {k.warn} atenção ≥{th.warn}%</span></div>}
        {tab === "traffic" && !(k.crit + k.warn) && <div className="px-3 text-[11px] text-slate-500">Nenhum enlace acima de {th.warn}%. Os mais carregados:</div>}
        <div className="overflow-y-auto flex-1">
          {tab === "borders" ? alarms.borders.map(b => (
            <div key={b.id} className="px-3 py-2 border-b border-line/60">
              <div className="flex gap-2"><span className="font-mono text-sm font-bold w-12" style={{ color: pctColor(b.pct, th) }}>{b.pct ?? "—"}%</span>
                <div className="min-w-0 flex-1"><div className="text-[13px] text-slate-100 truncate">{b.dev_name} {b.if}</div>
                  <div className="text-[11px] text-slate-400 truncate">AS{[...new Set(b.peers.map(p => p.as))].join(", AS")} {b.alias ? `· ${b.alias}` : ""}{b.city ? ` · ${b.city}` : ""}</div>
                  <div className="text-[11px] text-slate-500 font-mono">↓{fmtBps(b.in_bps)} ↑{fmtBps(b.out_bps)} · {fmtMbps(b.capacity_mbps)}</div></div></div>
            </div>))
            : alarms[tab].map((r, i) => <Row key={`${r.link}-${i}`} r={r} th={th} onClick={() => openLink(r.link)}
              right={r.flaps ? <span className="text-amber-300 text-xs">⚡{r.flaps}</span> : null} />)}
          {!alarms[tab].length && <div className="p-4 text-xs text-slate-500">Nada aqui agora.</div>}
        </div>
        <div className="p-2 border-t border-line flex gap-1.5">
          <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === "Enter" && search()} placeholder="buscar host, IP ou cidade"
            className="flex-1 h-8 rounded border border-line bg-sunken px-2 text-xs" aria-label="Buscar" />
          <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(window.location.href); toast.success("Link da vista copiado"); }} title="Copiar link da vista" className="h-8 border-line bg-transparent"><Link2 className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="outline" onClick={() => root.current?.requestFullscreen?.()} title="Modo telão" className="h-8 border-line bg-transparent"><Maximize className="w-3.5 h-3.5" /></Button>
        </div>
      </div>

      {/* legenda */}
      <div className={`${panel} absolute bottom-3 left-3 px-3 py-2 text-[11px] text-slate-400 flex gap-3`}>
        {[["#22c55e", "< 50%"], ["#a3e635", `50–${th.warn}%`], ["#f59e0b", `${th.warn}–${th.crit}%`], ["#ef4444", `≥ ${th.crit}%`], ["#64748b", "sem leitura"]].map(([c, l]) => (
          <span key={l} className="flex items-center gap-1"><span className="w-3 h-1 rounded" style={{ background: c }} />{l}</span>))}
        <span>×n circuitos · ⚡ quedas na última hora</span>
      </div>

      {/* painel lateral */}
      {side && (
        <div className={`${panel} absolute top-3 bottom-3 right-[22rem] w-[30rem] max-w-[calc(100vw-24rem)] overflow-hidden`}>
          {side.kind === "link" && <LinkDetail id={side.id} onClose={() => setSide(null)} />}
          {side.kind === "places" && <Places tokens={v.unplaced_tokens} onClose={() => setSide(null)} onSaved={load} />}
          {side.kind === "settings" && <Settings onClose={() => setSide(null)} onSaved={load} />}
          {(side.kind === "pair" || side.kind === "city") && (() => {
            const p = side.kind === "pair" ? v.pairs.find(x => x.id === side.id) : null;
            const c = side.kind === "city" ? cityBy[side.key] : null;
            const ids = p ? p.links : Object.entries(v.links).filter(([, L]) => c && (v.devices[L.a]?.city === c.key || v.devices[L.b]?.city === c.key)).map(([id]) => id);
            const rows = ids.map(id => ({ id, ...v.links[id] })).filter(L => L.a).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
            const title = p ? `${cityBy[p.a]?.name} ↔ ${cityBy[p.b]?.name}` : `${c?.name}/${c?.uf}`;
            return (
              <div className="flex flex-col h-full">
                <div className="flex items-center p-4 border-b border-line"><div className="flex-1">
                  <div className="text-lg font-semibold text-slate-100">{title}</div>
                  <div className="text-[11px] text-slate-400">{p ? `${p.links.length} circuito(s) · ${fmtMbps(p.capacity_mbps)}` : `${c?.count} equipamento(s) · ${Object.entries(c?.roles || {}).map(([r, n]) => `${n} ${r}`).join(" · ")}`}</div></div>
                  <button onClick={() => setSide(null)} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
                <div className="overflow-y-auto">
                  {c && <div className="px-4 py-2 text-[11px] text-slate-400 border-b border-line">{c.devices.map(d => v.devices[d]?.name).join(" · ")}</div>}
                  {rows.map(L => (
                    <Row key={L.id} th={th} onClick={() => openLink(L.id)}
                      r={{ pct: L.pct, label: `${v.devices[L.a]?.name} ${L.a_if} ↔ ${v.devices[L.b]?.name} ${L.b_if}`, ab_bps: L.ab_bps, ba_bps: L.ba_bps, capacity_mbps: L.cap }}
                      right={L.lag ? <span className="text-[10px] text-slate-400">LAG ×{L.lag}</span> : null} />))}
                </div>
              </div>);
          })()}
        </div>)}
    </div>);
}
