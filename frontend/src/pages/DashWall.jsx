import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "@/lib/api";

// Tela de gráficos estilo PRTG: todos os gráficos de um dashboard em grade, coleta de 10 s, flaps marcados.
// Logado: /wall/d/:id (edita a grade). Sem login: /wall/:token (só leitura, para TV).
const THEMES = {
  dark: { bg: "#1b1d20", tile: "#26282c", grid: "#33363b", ink: "#e5e7eb", dim: "#8b9099", in: "#22c55e", out: "#38bdf8", hist: "#64748b", down: "#ef4444", line: "#3a3d42" },
  light: { bg: "#eef0f3", tile: "#ffffff", grid: "#e3e6ea", ink: "#111827", dim: "#6b7280", in: "#16a34a", out: "#0284c7", hist: "#9ca3af", down: "#dc2626", line: "#d1d5db" },
};
const fmt = (v) => {
  if (v == null) return "—";
  const u = [["T", 1e12], ["G", 1e9], ["M", 1e6], ["K", 1e3]].find(([, d]) => Math.abs(v) >= d);
  return u ? `${(v / u[1]).toFixed(v / u[1] >= 100 ? 0 : 2)} ${u[0]}bit/s` : `${Math.round(v)} bit/s`;
};
const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.floor(s / 60)}min` : `${Math.floor(s / 3600)}h`; };

async function apiGet(path, params, isPublic) {
  if (!isPublic) {
    try { return (await api.get(`/${path}`, { params })).data; }
    catch (e) { throw new Error(e?.response?.data?.detail || e.message); }
  }
  const q = new URLSearchParams(params || {}).toString();
  const r = await fetch(`/api/${path}${q ? `?${q}` : ""}`, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || `erro ${r.status}`);
  return j;
}

function Chart({ t, pts, hist, flaps, now, win, cap, h }) {
  const W = 600, H = Math.max(60, h);
  const x0 = now - win;
  const all = [...(hist || []), ...pts];
  const mx = Math.max(1, cap || 0, ...all.map(p => Math.max(p[1] || 0, p[2] || 0)));
  const X = (s) => ((s - x0) / win) * W;
  const Y = (v) => H - ((v || 0) / mx) * (H - 4);
  const first = pts.length ? pts[0][0] : now;
  const hv = (hist || []).filter(p => p[0] >= x0 && p[0] < first);
  const line = (arr, k) => arr.filter(p => p[k] != null).map(p => `${X(p[0]).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");
  const area = (arr) => (arr.length ? `${X(arr[0][0]).toFixed(1)},${H} ${line(arr, 1)} ${X(arr[arr.length - 1][0]).toFixed(1)},${H}` : "");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
      {[0.25, 0.5, 0.75].map(f => <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke={t.grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      {Array.from({ length: 11 }, (_, i) => <line key={i} x1={(W / 12) * (i + 1)} x2={(W / 12) * (i + 1)} y1={0} y2={H} stroke={t.grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      {hv.length > 1 && <polyline points={line(hv, 1)} fill="none" stroke={t.hist} strokeWidth={1.2} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />}
      {hv.length > 1 && <polyline points={line(hv, 2)} fill="none" stroke={t.hist} strokeWidth={1} strokeDasharray="1 2" vectorEffect="non-scaling-stroke" />}
      {pts.length > 1 && <polygon points={area(pts)} fill={t.in} fillOpacity={0.22} />}
      {pts.length > 1 && <polyline points={line(pts, 1)} fill="none" stroke={t.in} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}
      {pts.length > 1 && <polyline points={line(pts, 2)} fill="none" stroke={t.out} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}
      {(flaps || []).filter(f => f.t >= x0).map((f, i) => <line key={i} x1={X(f.t)} x2={X(f.t)} y1={0} y2={H} stroke={t.down} strokeWidth={2} vectorEffect="non-scaling-stroke"><title>{`${f.silent ? "caiu e voltou entre leituras" : f.oper === "down" ? "caiu" : "voltou"} ${new Date(f.t * 1000).toLocaleTimeString("pt-BR")}`}</title></line>)}
    </svg>);
}

function Tile({ w, d, t, now, win, rowH, span, edit, onSize, drag }) {
  const pts = d?.pts || [];
  const last = pts[pts.length - 1];
  const mxIn = Math.max(0, ...pts.map(p => p[1] || 0)), mxOut = Math.max(0, ...pts.map(p => p[2] || 0));
  const down = d?.oper === "down";
  const flapN = (d?.flaps || []).length;
  return (
    <div {...drag} className="flex flex-col min-w-0 rounded-sm overflow-hidden" style={{ gridColumn: `span ${span.w}`, gridRow: `span ${span.h}`, background: t.tile,
      border: `1px solid ${down ? t.down : flapN ? "#f59e0b" : t.line}`, boxShadow: down ? `0 0 0 1px ${t.down}` : "none", cursor: edit ? "move" : "default" }}>
      <div className="flex items-start gap-2 px-2 pt-1">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium uppercase truncate" style={{ color: down ? t.down : t.ink }} title={w.title}>{w.title || w.if_name}</div>
          {span.h > 1 || span.w > 1 ? <div className="text-[10px] truncate" style={{ color: t.dim }}>{d?.sub}</div> : null}
        </div>
        <div className="text-right text-[10px] font-mono leading-tight tabular-nums shrink-0">
          <div style={{ color: t.in }}>↓ {fmt(last?.[1])}</div><div style={{ color: t.out }}>↑ {fmt(last?.[2])}</div>
        </div>
      </div>
      <div className="relative flex-1 min-h-0 mx-1.5 mb-1.5" style={{ border: `1px solid ${t.grid}` }}>
        <Chart t={t} pts={pts} hist={d?.hist} flaps={d?.flaps} now={now} win={win} cap={w.capacity_mbps ? w.capacity_mbps * 1e6 : 0} h={rowH * span.h} />
        <div className="absolute left-1 bottom-0.5 text-[10px] font-mono px-1 rounded-sm" style={{ color: t.ink, background: `${t.tile}cc` }}>Máx: {fmt(Math.max(mxIn, mxOut))}</div>
        {(down || flapN > 0 || d?.error) && <div className="absolute right-1 top-0.5 text-[10px] font-semibold px-1 rounded-sm" style={{ color: "#fff", background: down ? t.down : d?.error ? "#6b7280" : "#d97706" }}>
          {down ? "DOWN" : d?.error ? "sem leitura" : `⚡ ${flapN} flap${flapN > 1 ? "s" : ""}`}</div>}
        {!pts.length && !d?.hist?.length && <div className="absolute inset-0 flex items-center justify-center text-[11px]" style={{ color: t.dim }}>coletando…</div>}
      </div>
      {edit && <div className="flex items-center gap-1 px-2 pb-1 text-[10px]" style={{ color: t.dim }}>
        <span>largura</span>{[1, 2, 3, 4].map(n => <button key={n} onClick={() => onSize({ ...span, w: n })} className="px-1 rounded" style={{ border: `1px solid ${t.line}`, background: span.w === n ? t.in : "transparent", color: span.w === n ? "#000" : t.dim }}>{n}</button>)}
        <span className="ml-2">altura</span>{[1, 2, 3].map(n => <button key={n} onClick={() => onSize({ ...span, h: n })} className="px-1 rounded" style={{ border: `1px solid ${t.line}`, background: span.h === n ? t.in : "transparent", color: span.h === n ? "#000" : t.dim }}>{n}</button>)}
      </div>}
    </div>);
}

export default function DashWall({ token }) {
  const params = useParams();
  const isPublic = !!token;
  const base = isPublic ? `public/wall/${token}` : `dashboards/${params.id}/wall`;
  const dataPath = isPublic ? `public/wall/${token}/data` : `dashboards/${params.id}/wall-data`;
  const [cfg, setCfg] = useState(null);
  const [data, setData] = useState({});
  const [now, setNow] = useState(Date.now() / 1000);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(null);
  const [share, setShare] = useState(null);
  const [dragId, setDragId] = useState(null);
  const sinceRef = useRef(0);
  const root = useRef(null);

  useEffect(() => { apiGet(base, null, isPublic).then(c => { setCfg(c); setShare(c.share || null); document.title = `${c.name} · gráficos`; }).catch(e => setErr(e.message)); }, [base, isPublic]);
  const win = (cfg?.wall.window_min || 30) * 60;
  const poll = useCallback(async (first) => {
    try {
      const r = await apiGet(dataPath, { since: first ? 0 : sinceRef.current, hist: first ? "true" : "false" }, isPublic);
      sinceRef.current = r.now - 1;
      setNow(r.now);
      setErr("");
      setData(prev => {
        const out = {};
        for (const [id, x] of Object.entries(r.tiles)) {
          const p = prev[id] || {};
          const keep = (arr) => arr.filter(q => q[0] >= r.now - win);
          const pts = first ? x.pts : keep([...(p.pts || []), ...x.pts.filter(q => !(p.pts || []).length || q[0] > p.pts[p.pts.length - 1][0])]);
          const fl = first ? x.flaps : [...(p.flaps || []), ...x.flaps.filter(f => !(p.flaps || []).some(g => g.t === f.t && g.if_index === f.if_index))].filter(f => f.t >= r.now - win);
          out[id] = { ...x, pts, flaps: fl, hist: first ? x.hist : p.hist };
        }
        return out;
      });
    } catch (e) { setErr(e.message); }
  }, [dataPath, isPublic, win]);
  useEffect(() => {
    if (!cfg) return undefined;
    poll(true);
    const t = setInterval(() => poll(false), 10000);
    const c = setInterval(() => setNow(n => n + 1), 1000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [cfg?.id, cfg?.wall.window_min]); // eslint-disable-line react-hooks/exhaustive-deps

  const wall = draft || cfg?.wall;
  const t = THEMES[wall?.theme] || THEMES.dark;
  const byId = useMemo(() => Object.fromEntries((cfg?.widgets || []).map(w => [w.id, w])), [cfg]);
  if (err && !cfg) return <div className="fixed inset-0 flex items-center justify-center text-sm" style={{ background: "#1b1d20", color: "#e5e7eb" }}>{err}</div>;
  if (!cfg) return <div className="fixed inset-0 flex items-center justify-center text-sm" style={{ background: "#1b1d20", color: "#8b9099" }}>Carregando…</div>;
  const order = (wall.order || []).filter(id => byId[id] && byId[id].type !== "optics");
  const setW = (p) => setDraft(d => ({ ...(d || cfg.wall), ...p }));
  const save = async () => {
    try {
      const j = (await api.put(`/dashboards/${params.id}/wall`, draft)).data;
      setCfg(c => ({ ...c, wall: j.wall })); setDraft(null); setEdit(false);
    } catch (e) { alert(`Não salvou: ${e?.response?.data?.detail || e.message}`); }
  };
  const doShare = async (body) => {
    try { setShare((await api.post(`/dashboards/${params.id}/wall/share`, body)).data); } catch (e) { alert(e?.response?.data?.detail || e.message); }
  };
  const url = share?.token ? `${window.location.origin}/wall/${share.token}` : "";
  const drop = (target) => {
    if (!dragId || dragId === target) return;
    const o = order.filter(x => x !== dragId);
    o.splice(o.indexOf(target), 0, dragId);
    setW({ order: o });
  };
  const btn = { border: `1px solid ${t.line}`, color: t.ink };
  return (
    <div ref={root} className="min-h-screen" style={{ background: t.bg, color: t.ink }} data-testid="dash-wall">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs" style={{ borderBottom: `1px solid ${t.line}` }}>
        <span className="font-semibold text-sm">{cfg.name}</span>
        <span style={{ color: t.dim }}>{cfg.group} · {order.length} gráficos · coleta a cada 10 s · janela {wall.window_min} min</span>
        <span className="flex items-center gap-2 ml-2"><span style={{ color: t.in }}>■ entrada</span><span style={{ color: t.out }}>■ saída</span><span style={{ color: t.hist }}>┄ antes de abrir (1 min)</span><span style={{ color: t.down }}>│ flap</span></span>
        {err && <span style={{ color: t.down }}>sem conexão: {err}</span>}
        <span className="ml-auto font-mono tabular-nums">{new Date(now * 1000).toLocaleTimeString("pt-BR")}</span>
        {!isPublic && !edit && <button onClick={() => { setEdit(true); setDraft(cfg.wall); }} className="px-2 py-0.5 rounded" style={btn}>Editar grade</button>}
        {!isPublic && edit && <>
          <label className="flex items-center gap-1">colunas<select value={wall.cols} onChange={e => setW({ cols: Number(e.target.value) })} className="rounded px-1" style={{ ...btn, background: t.tile }}>{Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          <label className="flex items-center gap-1">janela<select value={wall.window_min} onChange={e => setW({ window_min: Number(e.target.value) })} className="rounded px-1" style={{ ...btn, background: t.tile }}>{[5, 15, 30, 60, 180].map(n => <option key={n} value={n}>{n} min</option>)}</select></label>
          <label className="flex items-center gap-1">altura<input type="range" min={90} max={320} step={10} value={wall.row_h} onChange={e => setW({ row_h: Number(e.target.value) })} /></label>
          <label className="flex items-center gap-1">tema<select value={wall.theme} onChange={e => setW({ theme: e.target.value })} className="rounded px-1" style={{ ...btn, background: t.tile }}><option value="dark">escuro</option><option value="light">claro</option></select></label>
          <span style={{ color: t.dim }}>arraste os gráficos para trocar de lugar</span>
          <button onClick={save} className="px-2 py-0.5 rounded font-semibold" style={{ background: t.in, color: "#000" }}>Salvar</button>
          <button onClick={() => { setDraft(null); setEdit(false); }} className="px-2 py-0.5 rounded" style={btn}>Cancelar</button>
        </>}
        {!isPublic && share !== null && <span className="flex items-center gap-1">
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!share?.enabled} onChange={e => doShare({ enabled: e.target.checked })} />link sem login</label>
          {share?.enabled && url && <><button onClick={() => navigator.clipboard?.writeText(url)} className="px-2 py-0.5 rounded" style={btn} title={url}>copiar link</button>
            <button onClick={() => window.confirm("Gerar outro link? O atual para de funcionar.") && doShare({ new_link: true })} className="px-2 py-0.5 rounded" style={btn}>novo link</button></>}
        </span>}
        <button onClick={() => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen?.())} className="px-2 py-0.5 rounded" style={btn}>tela cheia</button>
      </div>
      <div className="grid gap-2 p-2" style={{ gridTemplateColumns: `repeat(${wall.cols}, minmax(0, 1fr))`, gridAutoRows: `${wall.row_h}px` }}>
        {order.map(id => {
          const span0 = (wall.tiles || {})[id] || { w: 1, h: 1 };
          const span = { w: Math.min(span0.w, wall.cols), h: span0.h };
          return <Tile key={id} w={byId[id]} d={data[id]} t={t} now={now} win={win} rowH={wall.row_h - 40} span={span} edit={edit}
            onSize={(s) => setW({ tiles: { ...(wall.tiles || {}), [id]: s } })}
            drag={edit ? { draggable: true, onDragStart: () => setDragId(id), onDragOver: (e) => e.preventDefault(), onDrop: () => drop(id), onDragEnd: () => setDragId(null) } : {}} />;
        })}
      </div>
      {!order.length && <div className="p-10 text-center text-sm" style={{ color: t.dim }}>Esse dashboard não tem gráficos de tráfego.</div>}
    </div>);
}
