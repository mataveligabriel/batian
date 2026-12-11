import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Cable, Link2, Loader2, MapPin, Maximize, Move, Pencil, Plus, Radar, RefreshCw, RotateCcw, Settings as Cog, X } from "lucide-react";
import GeoMap, { BASEMAPS, pctColor } from "@/components/backbone/GeoMap";
import LinkDetail from "@/components/backbone/LinkDetail";
import Places, { CityPick } from "@/components/backbone/Places";
import Settings from "@/components/backbone/Settings";
import ManualLinks from "@/components/backbone/ManualLinks";
import Diag from "@/components/backbone/Diag";
import AddDevice from "@/components/backbone/AddDevice";
import { ago, fmtBps, fmtMbps } from "@/components/backbone/util";
import Alarms from "@/components/backbone/Alarms";

const panel = "rounded-lg border border-line bg-surface/90 backdrop-blur shadow-xl";

function Title({ value, onSave }) {
  const [ed, setEd] = useState(null);
  if (ed === null) return (
    <button onClick={() => setEd(value)} title="Clique para renomear" className="group flex items-center gap-1.5 font-semibold text-slate-100 text-left">
      {value}<Pencil className="w-3 h-3 text-slate-500 opacity-0 group-hover:opacity-100" /></button>);
  const done = (save) => { if (save && ed.trim() && ed.trim() !== value) onSave(ed.trim()); setEd(null); };
  return <input autoFocus value={ed} maxLength={60} onChange={e => setEd(e.target.value)} onBlur={() => done(true)}
    onKeyDown={e => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }}
    className="w-full h-7 rounded border border-brand bg-sunken px-2 text-sm font-semibold text-slate-100" aria-label="Nome do mapa" />;
}

function Row({ r, th, onClick, right }) {
  return (
    <button onClick={onClick} className="w-full text-left px-3 py-2 hover:bg-slate-800/50 border-b border-line/60">
      <div className="flex gap-2 items-start">
        <span className="font-mono text-sm font-bold w-12 shrink-0" style={{ color: pctColor(r.pct, th) }}>{r.pct != null ? `${r.pct}%` : "—"}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-slate-100 truncate">{r.label}</div>
          {r.text && <div className="text-[11px] text-amber-300">{r.text}</div>}
          {r.adj && <div className="text-[11px] text-teal-300 truncate" title={r.adj}>▲ {r.adj}</div>}
          {!r.text && <div className="text-[11px] text-slate-500 font-mono truncate">↓{fmtBps(r.ab_bps)} ↑{fmtBps(r.ba_bps)} · {r.cap_suspect ? <span className="text-amber-300">velocidade da interface errada</span> : fmtMbps(r.capacity_mbps)}</div>}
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
  const [groups, setGroups] = useState((sp.get("groups") || "").split(",").filter(Boolean));
  const [base, setBase] = useState(() => { try { return localStorage.getItem("bb_base") || "satellite"; } catch { return "satellite"; } });
  const pickBase = (b) => { setBase(b); try { localStorage.setItem("bb_base", b); } catch { /* sem storage */ } };
  const [side, setSide] = useState(null);         // {kind: link|pair|city|places|settings, ...}
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);
  const [movingDev, setMovingDev] = useState(null);
  const [split, setSplit] = useState(null);        // {dev, name}: separar o equipamento da cidade (distrito)
  const doSplit = async (c) => {
    const name = (split?.name || "").trim();
    if (!name) { toast.error("Dê um nome ao local (ex.: Bom Jesus)"); return; }
    const n = c.devices.indexOf(split.dev) + 1;
    const ang = (n * 2.4) % (2 * Math.PI);           // espalha em volta da cidade para não ficar um em cima do outro
    try {
      await api.put("/backbone/device-place", { dev: split.dev, name, uf: c.uf, lat: c.lat + 0.03 * Math.sin(ang), lon: c.lon + 0.03 * Math.cos(ang) });
      toast.success(`${name} separado de ${c.name} — com "Mover" ligado, arraste para o lugar exato`);
      setSplit(null); setEdit(true); load();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const moveCity = async (c, lat, lon) => {
    try {
      await api.put("/backbone/city-pos", { key: c.key, lat, lon });
      toast.success(`${c.name} movida`, { action: { label: "Desfazer", onClick: () => api.put("/backbone/city-pos", { key: c.key }).then(load) } });
      load();
    } catch (e) { toast.error(formatApiError(e)); load(); }
  };
  const resetCity = async (c) => { try { await api.put("/backbone/city-pos", { key: c.key }); load(); } catch (e) { toast.error(formatApiError(e)); } };
  const placeDev = async (dev, m) => {
    try {
      await api.put("/backbone/device-place", m ? { dev, name: m.name, uf: m.uf, lat: m.lat, lon: m.lon } : { dev });
      toast.success(m ? `Movido para ${m.name}/${m.uf}` : "Voltou para a cidade do hostname");
      setMovingDev(null); load();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  const root = useRef(null);

  const load = useCallback(() => api.get("/backbone/view", { params: { region, groups: groups.join(",") } })
    .then(r => setV(r.data)).catch(e => toast.error(formatApiError(e))), [region, groups]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => { setSp(p => { const n = new URLSearchParams(p); region ? n.set("region", region) : n.delete("region"); groups.length ? n.set("groups", groups.join(",")) : n.delete("groups"); return n; }, { replace: true }); }, [region, groups, setSp]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 5000); return () => clearInterval(t); }, []);

  const th = v?.thresholds || { warn: 75, crit: 90 };
  const cityBy = useMemo(() => Object.fromEntries((v?.cities || []).map(c => [c.key, c])), [v]);
  const pollNow = async () => {
    setBusy(true);
    try { await api.post("/backbone/poll"); await load(); } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const discover = async () => { try { await api.post("/backbone/discover"); toast.info("Descobrindo a topologia — leva alguns minutos"); load(); } catch (e) { toast.error(formatApiError(e)); } };
  const focusName = (name) => {
    const d = Object.values(v?.devices || {}).find(x => x.name === name);
    const c = d && cityBy[d.city];
    if (c) { setFocus({ lat: c.lat, lon: c.lon, z: 8, t: Date.now() }); setSide({ kind: "city", key: c.key }); }
    else toast.info(`${name} está sem cidade (veja Localidades)`);
  };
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
  const openLink = (id) => setSide({ kind: "link", id });
  return (
    <div ref={root} className="relative h-[calc(100vh-56px)] w-full overflow-hidden bg-[#0b1018]" data-testid="backbone">
      <GeoMap cities={v.cities} pairs={v.pairs} thresholds={th} focus={focus} base={base} editable={edit} onMove={moveCity}
        selected={side?.kind === "pair" ? side.id : side?.kind === "city" ? side.key : null}
        onCity={(c) => setSide({ kind: "city", key: c.key })} onPair={(p) => setSide(p.links.length === 1 ? { kind: "link", id: p.links[0], pair: p.id } : { kind: "pair", id: p.id })} />

      {/* resumo */}
      <div className={`${panel} absolute top-3 left-3 w-72 p-3`}>
        <Title value={v.settings.title || "Backbone"} onSave={async (title) => { try { await api.put("/backbone/settings", { title }); load(); } catch (e) { toast.error(formatApiError(e)); } }} />
        <div className="grid grid-cols-3 gap-1.5 mt-2">
          {[[fmtBps(k.traffic_bps), `tráfego (${k.traffic_src})`], [k.links, "enlaces"], [k.worst_pct != null ? `${k.worst_pct}%` : "—", "pior enlace"]].map(([a, b], i) => (
            <div key={i} className="rounded border border-line bg-sunken/60 px-2 py-1.5"><div className="font-mono text-sm font-semibold" style={i === 2 ? { color: pctColor(k.worst_pct, th) } : {}}>{a}</div><div className="text-[9px] text-slate-500 truncate">{b}</div></div>))}
        </div>
        <div className="text-[11px] mt-2 flex flex-wrap gap-x-2">
          <span className="text-red-300">{k.crit} crítico(s)</span><span className="text-amber-300">{k.warn} atenção</span><span className="text-slate-300">{k.trunk} trunk</span><span className="text-slate-300">⚡{k.flaps} flap(s) 1h</span>
        </div>
        <div className="text-[11px] text-slate-400 mt-1"><span className={`inline-block w-2 h-2 rounded-full mr-1 ${v.load_at ? "bg-emerald-400" : "bg-slate-500"}`} />carga {ago(v.load_at)} · topologia {ago(v.topo_at)}{v.running ? " · redescobrindo…" : ""}</div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          <Button size="sm" variant="outline" onClick={pollNow} disabled={busy} className="h-7 border-line bg-transparent text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />}Atualizar agora</Button>
          <Button size="sm" variant={edit ? "default" : "outline"} onClick={() => setEdit(x => !x)} title="Arrastar as cidades no mapa"
            className={`h-7 text-xs ${edit ? "bg-sky-600 hover:bg-sky-700 text-white" : "border-line bg-transparent"}`}><Move className="w-3.5 h-3.5 mr-1" />{edit ? "Concluir" : "Mover"}</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "adddev" })} title="Colocar no mapa um equipamento que não entrou sozinho" className="h-7 border-line bg-transparent text-xs"><Plus className="w-3.5 h-3.5 mr-1" />Equipamento</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "manual" })} title="Criar enlace que a descoberta não achou" className="h-7 border-line bg-transparent text-xs"><Cable className="w-3.5 h-3.5 mr-1" />Enlace</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "places" })} className="h-7 border-line bg-transparent text-xs"><MapPin className="w-3.5 h-3.5 mr-1" />Localidades{v.unplaced.length ? ` (${v.unplaced.length})` : ""}</Button>
          <Button size="sm" variant="outline" onClick={() => setSide({ kind: "settings" })} className="h-7 border-line bg-transparent text-xs"><Cog className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="outline" onClick={discover} disabled={v.running} title="Redescobrir a topologia agora" className="h-7 border-line bg-transparent text-xs"><Radar className="w-3.5 h-3.5" /></Button>
        </div>
        <button onClick={() => setSide({ kind: "diag" })} className={`mt-2 text-[11px] hover:underline ${v.errors.length ? "text-amber-300" : "text-slate-400"}`}>
          Diagnóstico da coleta{v.errors.length ? ` · ${v.errors.length} sem leitura` : ""}</button>
      </div>

      {edit && <div className="absolute bottom-14 left-1/2 -translate-x-1/2 rounded-full bg-sky-600 text-white text-xs px-4 py-1.5 shadow-lg">
        Arraste a cidade para o lugar certo e solte — fica salvo. Equipamento na cidade errada: clique na cidade e use "mudar cidade".</div>}

      {/* regiões e papéis */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-[50vw]">
        <div className={`${panel} flex flex-wrap gap-1 p-1`}>
          <button onClick={() => setRegion("")} className={`px-2 py-1 rounded text-xs ${!region ? "bg-brand/30 text-slate-100" : "text-slate-400"}`}>Brasil</button>
          {v.regions.map(r => (
            <button key={r.name} onClick={() => setRegion(region === r.name ? "" : r.name)} className={`px-2 py-1 rounded text-xs ${region === r.name ? "bg-brand/30 text-slate-100" : "text-slate-300 hover:bg-slate-800"}`}>
              {r.name} <span className="text-slate-500">{r.links}</span> <span style={{ color: pctColor(r.worst, th) }}>{r.worst != null ? `${Math.round(r.worst)}%` : ""}</span>
              {r.lags ? <span className="text-slate-500"> ⛓{r.lags}</span> : null}{r.flaps ? <span className="text-amber-300"> ⚡{r.flaps}</span> : null}</button>))}
        </div>
        <div className={`${panel} flex flex-wrap justify-center gap-1 p-1`}>
          {Object.entries(v.groups || {}).filter(([g]) => !v.settings.tags?.length || v.settings.tags.includes(g) || groups.includes(g)).slice(0, 14).map(([g, n]) => (
            <button key={g} onClick={() => setGroups(groups.includes(g) ? groups.filter(x => x !== g) : [...groups, g])}
              className={`px-2 py-0.5 rounded text-[11px] ${groups.includes(g) ? "bg-brand/30 text-slate-100" : "text-slate-400 hover:bg-slate-800"}`}>{g} <span className="text-slate-500">{n}</span></button>))}
          <span className="w-px bg-line mx-1" />
          {Object.entries(BASEMAPS).map(([b, m]) => (
            <button key={b} onClick={() => pickBase(b)} className={`px-2 py-0.5 rounded text-[11px] ${base === b ? "bg-slate-700 text-slate-100" : "text-slate-400 hover:bg-slate-800"}`}>{m.label}</button>))}
        </div>
      </div>

      {/* alarmes */}
      <div className={`${panel} absolute top-3 right-3 bottom-3 w-80 flex flex-col`}>
        <Alarms v={v} th={th} openLink={openLink} focusDevice={focusName} footer={(
        <div className="p-2 border-t border-line flex gap-1.5">
          <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === "Enter" && search()} placeholder="buscar host, IP ou cidade"
            className="flex-1 h-8 rounded border border-line bg-sunken px-2 text-xs" aria-label="Buscar" />
          <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(window.location.href); toast.success("Link da vista copiado"); }} title="Copiar link da vista" className="h-8 border-line bg-transparent"><Link2 className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="outline" onClick={() => root.current?.requestFullscreen?.()} title="Modo telão" className="h-8 border-line bg-transparent"><Maximize className="w-3.5 h-3.5" /></Button>
        </div>
        )} />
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
          {side.kind === "link" && <LinkDetail id={side.id} onClose={() => setSide(null)} onChanged={() => { setSide(null); load(); }} />}
          {side.kind === "diag" && <Diag onClose={() => setSide(null)} />}
          {side.kind === "adddev" && <AddDevice onClose={() => setSide(null)} onSaved={load} />}
          {side.kind === "manual" && <ManualLinks onClose={() => setSide(null)} onSaved={load} />}
          {side.kind === "places" && <Places tokens={v.unplaced_tokens} unplaced={v.unplaced} onClose={() => setSide(null)} onSaved={load} />}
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
                  <div className="text-[11px] text-slate-400">{p ? `${p.links.length} circuito(s) · ${fmtMbps(p.capacity_mbps)}` : `${c?.count} equipamento(s)`}</div></div>
                  <button onClick={() => setSide(null)} aria-label="Fechar" className="text-slate-400 hover:text-slate-100"><X className="w-5 h-5" /></button></div>
                <div className="overflow-y-auto">
                  {c?.moved && <div className="px-4 py-1.5 text-[11px] text-sky-300 border-b border-line flex items-center gap-2">Posição ajustada à mão
                    <button onClick={() => resetCity(c)} className="ml-auto flex items-center gap-1 text-slate-400 hover:text-slate-100"><RotateCcw className="w-3 h-3" />voltar à original</button></div>}
                  {c && <div className="px-4 py-2 border-b border-line space-y-1">{c.devices.map(d => (
                    <div key={d} className="text-[12px]">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-200 truncate flex-1">{v.devices[d]?.name}</span>
                        {v.devices[d]?.how === "manual" && <button onClick={() => placeDev(d, null)} className="text-[10px] text-slate-500 hover:text-slate-200">automático</button>}
                        <button onClick={() => { setSplit(split?.dev === d ? null : { dev: d, name: "" }); setMovingDev(null); }} className="text-[10px] text-sky-300 hover:underline" title="Distrito/localidade: vira um ponto próprio perto da cidade">separar</button>
                        <button onClick={() => { setMovingDev(movingDev === d ? null : d); setSplit(null); }} className="text-[10px] text-brand-soft hover:underline">mudar cidade</button>
                      </div>
                      {movingDev === d && <div className="mt-1"><CityPick onPick={(m) => placeDev(d, m)} /></div>}
                      {split?.dev === d && <div className="mt-1 flex gap-1.5">
                        <input autoFocus value={split.name} onChange={e => setSplit({ ...split, name: e.target.value })} onKeyDown={e => e.key === "Enter" && doSplit(c)}
                          placeholder="nome do distrito/local (ex.: Bom Jesus)" className="flex-1 h-8 rounded border border-line bg-sunken px-2 text-xs" />
                        <button onClick={() => doSplit(c)} className="h-8 px-3 rounded bg-sky-600 text-white text-xs">Separar</button>
                      </div>}
                    </div>))}</div>}
                  {rows.map(L => (
                    <Row key={L.id} th={th} onClick={() => openLink(L.id)}
                      r={{ pct: L.pct, label: `${v.devices[L.a]?.name} ${L.a_if} ↔ ${v.devices[L.b]?.name} ${L.b_if}`, ab_bps: L.ab_bps, ba_bps: L.ba_bps, capacity_mbps: L.cap, cap_suspect: L.cap_suspect }}
                      right={L.lag ? <span className="text-[10px] text-slate-400">LAG ×{L.lag}</span> : null} />))}
                </div>
              </div>);
          })()}
        </div>)}
    </div>);
}
