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
const axisFmt = (v) => {
  if (!v) return "0";
  const u = [["T", 1e12], ["G", 1e9], ["M", 1e6], ["K", 1e3]].find(([, d]) => Math.abs(v) >= d);
  return u ? `${+(v / u[1]).toFixed(1)} ${u[0]}b/s` : `${Math.round(v)} b/s`;
};
// escala "redonda" do eixo Y: topo e passo de 1, 2, 2,5 ou 5 × 10^n
export function niceScale(mx, n = 4) {
  if (!(mx > 0)) return { top: 1, ticks: [0, 1] };
  const raw = mx / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * p).find(x => x >= raw) || 10 * p;
  const top = Math.ceil(mx / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  return { top, ticks };
}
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

// quebra uma série onde o intervalo entre pontos passa de `gap` segundos
// períodos que dá para escolher (até 7 dias = o que a coleta normal guarda); ?janela=6h / 2d / 30m no link
const WINDOWS = [5, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080];
const winLabel = (n) => (n >= 2880 && n % 1440 === 0 ? `${n / 1440} dias` : n >= 60 ? `${n / 60} h` : `${n} min`);
const winCode = (n) => (n >= 1440 && n % 1440 === 0 ? `${n / 1440}d` : n >= 60 && n % 60 === 0 ? `${n / 60}h` : `${n}m`);
function winFromUrl() {
  const m = /^(\d+)\s*(m|min|h|d)?$/i.exec((new URLSearchParams(window.location.search).get("janela") || "").trim());
  if (!m) return null;
  const n = Number(m[1]) * ({ h: 60, d: 1440 }[(m[2] || "m").toLowerCase()] || 1);
  return WINDOWS.includes(n) ? n : null;
}

function splitGaps(arr, gap) {
  const out = [];
  let cur = [];
  for (const p of arr) {
    if (cur.length && p[0] - cur[cur.length - 1][0] > gap) { out.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out;
}

function Hover({ t, pts, hist, flaps, now, win, children, hstep }) {
  const [hv, setHv] = useState(null);
  const box = useRef(null);
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const ts = now - win + fx * win;
    const all = [...(hist || []).map(p => [...p, "hist"]), ...pts.map(p => [...p, "10s"])];
    let best = null;
    for (const p of all) if (!best || Math.abs(p[0] - ts) < Math.abs(best[0] - ts)) best = p;
    if (!best || Math.abs(best[0] - ts) > Math.max(90, win / 60, (hstep || 60) * 1.5)) { setHv(null); return; }
    const fl = (flaps || []).filter(f => Math.abs(f.t - best[0]) <= 15);
    setHv({ x: ((best[0] - (now - win)) / win) * 100, left: fx > 0.6, p: best, fl });
  };
  return (
    <div ref={box} className="absolute inset-0" onMouseMove={move} onMouseLeave={() => setHv(null)}>
      {children}
      {hv && <>
        <div className="absolute top-0 bottom-0 w-px pointer-events-none" style={{ left: `${hv.x}%`, background: t.ink, opacity: 0.5 }} />
        <div className="absolute top-1 z-10 pointer-events-none rounded px-1.5 py-1 text-[10px] font-mono leading-tight whitespace-nowrap shadow-lg"
          style={{ [hv.left ? "right" : "left"]: hv.left ? `${100 - hv.x + 1}%` : `${hv.x + 1}%`, background: t.tile, border: `1px solid ${t.line}`, color: t.ink }}>
          <div>{new Date(hv.p[0] * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })}{hv.p[3] === "hist" ? ` · média ${Math.round((hstep || 60) / 60)} min` : ""}</div>
          <div style={{ color: t.in }}>↓ {fmt(hv.p[1])}</div><div style={{ color: t.out }}>↑ {fmt(hv.p[2])}</div>
          {hv.fl.map((f, i) => <div key={i} style={{ color: t.down }}>{f.silent ? "caiu e voltou" : f.oper === "down" ? "caiu" : "voltou"} {new Date(f.t * 1000).toLocaleTimeString("pt-BR")}</div>)}
        </div>
      </>}
    </div>);
}

function Chart({ t, pts, hist, flaps, now, win, top, ticks, h, hstep }) {
  const W = 600, H = Math.max(60, h);
  const x0 = now - win;
  const mx = top;
  const X = (s) => ((s - x0) / win) * W;
  const Y = (v) => H - ((v || 0) / mx) * (H - 4);
  // trechos contínuos da coleta rápida (quebra onde a tela ficou fechada) e, nos buracos, a coleta normal de 1 min
  const segs = [];
  for (const sg of splitGaps(pts.filter(p => p[0] >= x0 && p[1] != null), win > 10800 ? Math.max(35, ((hstep || 60) / 6) * 2.5) : 35)) {   // janela longa: 1ª carga vem em médias de 20–40 s
    // buraco de até 10 min sem coleta normal no meio (BastiON atualizando/reiniciando): emenda a linha
    const pv = segs[segs.length - 1], a = pv && pv[pv.length - 1][0], b = sg[0][0];
    if (pv && b - a <= 600 && !(hist || []).some(p => p[0] > a + 30 && p[0] < b - 30)) pv.push(...sg);
    else segs.push([...sg]);
  }
  const covered = (ts) => segs.some(sg => ts >= sg[0][0] - 30 && ts <= sg[sg.length - 1][0] + 30);
  // a coleta normal emenda na rápida (sem o vão de 1–2 min entre a última média de 1 min e o 1º ponto de 10 s)
  const joinGap = Math.max(180, (hstep || 60) * 3);
  const hsegs = splitGaps((hist || []).filter(p => p[0] >= x0 && !covered(p[0])), Math.max(150, (hstep || 60) * 2.5)).map(h => {
    const a = [...h], first = a[0][0], last = a[a.length - 1][0];
    const nx = segs.find(sg => sg[0][0] >= last && sg[0][0] - last <= joinGap);
    const pv = [...segs].reverse().find(sg => sg[sg.length - 1][0] <= first && first - sg[sg.length - 1][0] <= joinGap);
    if (nx) a.push(nx[0]);
    if (pv) a.unshift(pv[pv.length - 1]);
    return a;
  });
  const line = (arr, k) => arr.filter(p => p[k] != null).map(p => `${X(p[0]).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");
  const area = (arr, k = 1) => {
    const a = arr.filter(p => p[k] != null);
    return a.length ? `${X(a[0][0]).toFixed(1)},${H} ${line(a, k)} ${X(a[a.length - 1][0]).toFixed(1)},${H}` : "";
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
      {(ticks || []).slice(1, -1).map(v => <line key={v} x1={0} x2={W} y1={Y(v)} y2={Y(v)} stroke={t.grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      {Array.from({ length: 11 }, (_, i) => <line key={i} x1={(W / 12) * (i + 1)} x2={(W / 12) * (i + 1)} y1={0} y2={H} stroke={t.grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      {hsegs.filter(g => g.length > 1).map((hv, i) => <g key={`h${i}`}>
        <polygon points={area(hv)} fill={t.in} fillOpacity={0.22} />
        <polygon points={area(hv, 2)} fill={t.out} fillOpacity={0.14} />
        <polyline points={line(hv, 1)} fill="none" stroke={t.in} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
        <polyline points={line(hv, 2)} fill="none" stroke={t.out} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      </g>)}
      {segs.filter(g => g.length > 1).map((sg, i) => <g key={`f${i}`}>
        {X(sg[0][0]) > 2 && <line x1={X(sg[0][0])} x2={X(sg[0][0])} y1={0} y2={H} stroke={t.dim} strokeOpacity={0.6} strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke"><title>início da coleta de 10 s</title></line>}
        <polygon points={area(sg)} fill={t.in} fillOpacity={0.22} />
        <polygon points={area(sg, 2)} fill={t.out} fillOpacity={0.14} />
        <polyline points={line(sg, 1)} fill="none" stroke={t.in} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
        <polyline points={line(sg, 2)} fill="none" stroke={t.out} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      </g>)}
      {(flaps || []).filter(f => f.t >= x0).map((f, i) => <line key={i} x1={X(f.t)} x2={X(f.t)} y1={0} y2={H} stroke={t.down} strokeWidth={2} vectorEffect="non-scaling-stroke"><title>{`${f.silent ? "caiu e voltou entre leituras" : f.oper === "down" ? "caiu" : "voltou"} ${new Date(f.t * 1000).toLocaleTimeString("pt-BR")}`}</title></line>)}
    </svg>);
}

function Tile({ w, d, t, now, win, rowH, span, edit, onSize, drag, dropSide, dragging, narrow }) {
  const pts = d?.pts || [];
  const last = pts.filter(p => p[1] != null)[pts.filter(p => p[1] != null).length - 1] || (d?.hist || [])[(d?.hist || []).length - 1];
  const all = [...(d?.hist || []).filter(p => p[0] >= now - win), ...pts];
  const mxIn = Math.max(0, ...all.map(p => p[1] || 0)), mxOut = Math.max(0, ...all.map(p => p[2] || 0));
  const sc = niceScale(Math.max(mxIn, mxOut), span.h > 1 ? 6 : 4);
  const down = d?.oper === "down";
  const flapN = (d?.flaps || []).length;
  return (
    <div {...drag} className="relative flex flex-col min-w-0 rounded-sm" style={{ gridColumn: `span ${span.w}`, gridRow: `span ${span.h}`, background: t.tile, opacity: dragging ? 0.4 : 1,
      border: `1px solid ${down ? t.down : flapN ? "#f59e0b" : t.line}`, boxShadow: down ? `0 0 0 1px ${t.down}` : "none", cursor: edit ? "move" : "default" }}>
      {dropSide && <div className="absolute top-0 bottom-0 w-1 z-20 rounded-full pointer-events-none" style={{ background: t.in, [dropSide === "after" ? "right" : "left"]: -6 }} />}
      <div className="flex items-start gap-2 px-2 pt-1">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium uppercase truncate" style={{ color: down ? t.down : t.ink }} title={w.title}>{w.title || w.if_name}</div>
          {span.h > 1 || span.w > 1 ? <div className="text-[10px] truncate" style={{ color: t.dim }}>{d?.sub}</div> : null}
        </div>
        <div className="text-right text-[10px] font-mono leading-tight tabular-nums shrink-0">
          <div style={{ color: t.in }}>↓ {fmt(last?.[1])}</div><div style={{ color: t.out }}>↑ {fmt(last?.[2])}</div>
        </div>
      </div>
      <div className="flex flex-1 min-h-0 mr-1.5 mb-1.5">
      <div className={`relative ${narrow ? "w-10" : "w-12"} shrink-0 text-[9px] font-mono`} style={{ color: t.dim }} aria-hidden>
        {sc.ticks.map(v => <span key={v} className="absolute right-1 -translate-y-1/2 whitespace-nowrap" style={{ top: `${100 - (v / sc.top) * 100}%` }}>{axisFmt(v)}</span>)}
      </div>
      <div className="relative flex-1 min-w-0 min-h-0" style={{ border: `1px solid ${t.grid}` }}>
        <Hover t={t} pts={pts} hist={d?.hist} flaps={d?.flaps} now={now} win={win} hstep={d?.hstep}>
          <Chart t={t} pts={pts} hist={d?.hist} flaps={d?.flaps} now={now} win={win} top={sc.top} ticks={sc.ticks} h={rowH * span.h} hstep={d?.hstep} />
        </Hover>
        <div className="absolute left-1 bottom-0.5 text-[10px] font-mono px-1 rounded-sm pointer-events-none" style={{ color: t.ink, background: `${t.tile}cc` }}>Máx: {fmt(Math.max(mxIn, mxOut))}</div>
        {(down || flapN > 0 || d?.error) && <div className="absolute right-1 top-0.5 text-[10px] font-semibold px-1 rounded-sm pointer-events-none" title={d?.error || ""} style={{ color: "#fff", background: down ? t.down : d?.error ? "#6b7280" : "#d97706" }}>
          {down ? "DOWN" : d?.error ? "sem leitura" : `⚡ ${flapN} flap${flapN > 1 ? "s" : ""}`}</div>}
        {!pts.length && !d?.hist?.length && <div className="absolute inset-0 flex items-center justify-center text-[11px] pointer-events-none" style={{ color: t.dim }}>coletando…</div>}
      </div>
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
  const [dropAt, setDropAt] = useState(null);
  const sinceRef = useRef(0);
  const pollN = useRef(0);
  const root = useRef(null);

  useEffect(() => { apiGet(base, null, isPublic).then(c => { setCfg(c); setShare(c.share || null); document.title = `${c.name} · gráficos`; }).catch(e => setErr(e.message)); }, [base, isPublic]);
  const [viewWin, setViewWin] = useState(winFromUrl);       // período escolhido por quem está olhando (não muda a grade salva)
  const winMin = viewWin || cfg?.wall.window_min || 120;
  const win = winMin * 60;
  const pickWin = (n) => {
    setViewWin(n);
    try {
      const u = new URL(window.location.href);
      if (n) u.searchParams.set("janela", winCode(n)); else u.searchParams.delete("janela");
      window.history.replaceState(null, "", u.toString());
    } catch { /* ok */ }
  };
  const [tick, setTick] = useState(null);
  const poll = useCallback(async (first) => {
    try {
      pollN.current += 1;
      const wantHist = first || pollN.current % 30 === 0;       // a cada ~5 min recarrega a coleta normal (preenche buracos)
      const r = await apiGet(dataPath, { since: first ? 0 : sinceRef.current, hist: wantHist ? "true" : "false", window: winMin }, isPublic);
      sinceRef.current = r.now - 1;
      setTick({ at: r.last_tick, n: r.count });
      setNow(r.now);
      setErr("");
      setData(prev => {
        const out = {};
        for (const [id, x] of Object.entries(r.tiles)) {
          const p = prev[id] || {};
          const keep = (arr) => arr.filter(q => q[0] >= r.now - win);
          const pts = first ? x.pts : keep([...(p.pts || []), ...x.pts.filter(q => !(p.pts || []).length || q[0] > p.pts[p.pts.length - 1][0])]);
          const fl = first ? x.flaps : [...(p.flaps || []), ...x.flaps.filter(f => !(p.flaps || []).some(g => g.t === f.t && g.if_index === f.if_index))].filter(f => f.t >= r.now - win);
          out[id] = { ...x, pts, flaps: fl, hist: x.hist || p.hist, hstep: x.hist ? r.hist_step : p.hstep };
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
    const vis = () => { if (document.visibilityState === "visible") poll(true); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); clearInterval(c); document.removeEventListener("visibilitychange", vis); };
  }, [cfg?.id, winMin]); // eslint-disable-line react-hooks/exhaustive-deps

  const wall = draft || cfg?.wall;
  const t = THEMES[wall?.theme] || THEMES.dark;
  const byId = useMemo(() => Object.fromEntries((cfg?.widgets || []).map(w => [w.id, w])), [cfg]);
  // grade "cabe na tela": colunas × linhas; o que não cabe vira página (com troca automática opcional)
  const [vh, setVh] = useState(window.innerHeight);
  const [vw, setVw] = useState(window.innerWidth);
  const [page, setPage] = useState(0);
  const bar = useRef(null);
  const [barH, setBarH] = useState(40);
  useEffect(() => {
    const f = () => { setVh(window.innerHeight); setVw(window.innerWidth); if (bar.current) setBarH(bar.current.offsetHeight); };
    f(); window.addEventListener("resize", f); document.addEventListener("fullscreenchange", f);
    return () => { window.removeEventListener("resize", f); document.removeEventListener("fullscreenchange", f); };
  }, [cfg?.id, edit]);
  const phone = vw < 640 && !edit;
  const cols = !wall ? 1 : edit ? wall.cols : phone ? 1 : vw < 1024 ? Math.min(wall.cols, 2) : wall.cols;
  const fitOn = !!wall?.rows && !edit && !phone;
  const pages = useMemo(() => {
    if (!wall) return [[]];
    const ids = (wall.order || []).filter(id => byId[id] && byId[id].type !== "optics");
    if (!fitOn) return [ids];
    const cap = cols * wall.rows, out = [];
    let cur = [], used = 0;
    for (const id of ids) {
      const sp = (wall.tiles || {})[id] || { w: 1, h: 1 };
      const cells = Math.min(sp.w, cols) * Math.min(sp.h, wall.rows);
      if (cur.length && used + cells > cap) { out.push(cur); cur = []; used = 0; }
      cur.push(id); used += cells;
    }
    if (cur.length || !out.length) out.push(cur);
    return out;
  }, [wall, byId, fitOn, cols]);
  const nPages = pages.length;
  useEffect(() => { if (page >= nPages) setPage(0); }, [nPages, page]);
  useEffect(() => {
    if (!wall?.rotate_sec || nPages < 2 || edit) return undefined;
    const tm = setInterval(() => setPage(p => (p + 1) % nPages), wall.rotate_sec * 1000);
    return () => clearInterval(tm);
  }, [wall?.rotate_sec, nPages, edit]);
  if (err && !cfg) return <div className="fixed inset-0 flex items-center justify-center text-sm" style={{ background: "#1b1d20", color: "#e5e7eb" }}>{err}</div>;
  if (!cfg) return <div className="fixed inset-0 flex items-center justify-center text-sm" style={{ background: "#1b1d20", color: "#8b9099" }}>Carregando…</div>;
  const order = (wall.order || []).filter(id => byId[id] && byId[id].type !== "optics");
  const shown = pages[Math.min(page, nPages - 1)] || [];
  const fit = fitOn;
  const rowPx = fit ? Math.max(70, Math.floor((vh - barH - 16 - 8 * (wall.rows - 1)) / wall.rows)) : phone ? Math.max(wall.row_h || 0, 170) : wall.row_h;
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
  const drop = (target, after) => {
    if (!dragId || dragId === target) return;
    const o = order.filter(x => x !== dragId);
    const k = o.indexOf(target);
    o.splice(after ? k + 1 : k, 0, dragId);
    setW({ order: o });
  };
  const btn = { border: `1px solid ${t.line}`, color: t.ink };
  return (
    <div ref={root} className="min-h-screen" style={{ background: t.bg, color: t.ink }} data-testid="dash-wall">
      <div ref={bar} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs" style={{ borderBottom: `1px solid ${t.line}` }}>
        <span className="font-semibold text-sm">{cfg.name}</span>
        <span style={{ color: t.dim }}>{cfg.group} · {order.length} gráficos · coleta a cada 10 s{wall.always ? " (contínua)" : ""} · {tick?.at ? ` · última leitura há ${Math.max(0, Math.round(now - tick.at))} s (${tick.n} interfaces)` : " · aguardando a 1ª leitura rápida"}</span>
        <span className="flex items-center gap-2 ml-2"><span style={{ color: t.in }}>■ entrada</span><span style={{ color: t.out }}>■ saída</span><span style={{ color: t.dim }}>┆ antes = média de 1 min · depois = coleta de 10 s</span><span style={{ color: t.down }}>│ flap</span></span>
        {err && <span style={{ color: t.down }}>sem conexão: {err}</span>}
        <label className="ml-auto flex items-center gap-1" title="Período mostrado nos gráficos. Fica no endereço (?janela=6h) — dá para mandar o link já no período. Até 24 h com pontos de 10 s; acima disso, a coleta normal.">período
          <select value={winMin} onChange={e => pickWin(Number(e.target.value) === cfg.wall.window_min ? null : Number(e.target.value))} className="rounded px-1" style={{ ...btn, background: t.tile }} data-testid="wall-period">
            {WINDOWS.map(n => <option key={n} value={n}>{winLabel(n)}{n === cfg.wall.window_min ? " (padrão)" : ""}</option>)}</select></label>
        <span className="font-mono tabular-nums">{new Date(now * 1000).toLocaleTimeString("pt-BR")}</span>
        {!isPublic && !edit && <button onClick={() => { setEdit(true); setDraft(cfg.wall); }} className="px-2 py-0.5 rounded" style={btn}>Editar grade</button>}
        {!isPublic && edit && <>
          <label className="flex items-center gap-1">colunas<select value={wall.cols} onChange={e => setW({ cols: Number(e.target.value) })} className="rounded px-1" style={{ ...btn, background: t.tile }}>{Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          <label className="flex items-center gap-1">período padrão<select value={wall.window_min} onChange={e => { setW({ window_min: Number(e.target.value) }); pickWin(null); }} className="rounded px-1" style={{ ...btn, background: t.tile }}>{WINDOWS.map(n => <option key={n} value={n}>{winLabel(n)}</option>)}</select></label>
          <label className="flex items-center gap-1">linhas na tela<select value={wall.rows || 0} onChange={e => setW({ rows: Number(e.target.value) })} className="rounded px-1" style={{ ...btn, background: t.tile }}>
            <option value={0}>livre (rolar)</option>{Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          {!wall.rows && <label className="flex items-center gap-1">altura<input type="range" min={90} max={320} step={10} value={wall.row_h} onChange={e => setW({ row_h: Number(e.target.value) })} /></label>}
          {!!wall.rows && <label className="flex items-center gap-1">trocar página<select value={wall.rotate_sec || 0} onChange={e => setW({ rotate_sec: Number(e.target.value) })} className="rounded px-1" style={{ ...btn, background: t.tile }}>
            {[[0, "manual"], [10, "10 s"], [20, "20 s"], [30, "30 s"], [60, "1 min"], [120, "2 min"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
          {!!wall.rows && <span style={{ color: t.dim }}>{wall.cols}×{wall.rows} = {wall.cols * wall.rows} por tela</span>}
          <label className="flex items-center gap-1" title="Lê as interfaces a cada 10 s o tempo todo, mesmo sem ninguém com a tela aberta (guarda 24 h)"><input type="checkbox" checked={!!wall.always} onChange={e => setW({ always: e.target.checked })} />coleta contínua (10 s mesmo fechada)</label>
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
      {fit && nPages > 1 && <div className="flex items-center justify-center gap-2 py-1 text-xs" style={{ color: t.dim }}>
        <button onClick={() => setPage(p => (p - 1 + nPages) % nPages)} className="px-2 rounded" style={btn}>‹</button>
        {pages.map((_, i) => <button key={i} onClick={() => setPage(i)} className="w-2 h-2 rounded-full" style={{ background: i === page ? t.in : t.line }} aria-label={`página ${i + 1}`} />)}
        <button onClick={() => setPage(p => (p + 1) % nPages)} className="px-2 rounded" style={btn}>›</button>
        <span>página {page + 1} de {nPages}{wall.rotate_sec ? ` · troca a cada ${wall.rotate_sec} s` : ""}</span>
      </div>}
      <div className="grid gap-2 p-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${rowPx}px`, ...(fit ? { height: `${vh - barH - (nPages > 1 ? 28 : 0)}px`, overflow: "hidden" } : {}) }}>
        {(fit ? shown : order).map(id => {
          const span0 = (wall.tiles || {})[id] || { w: 1, h: 1 };
          const span = { w: Math.min(span0.w, cols), h: fit ? Math.min(span0.h, wall.rows) : phone ? 1 : span0.h };
          return <Tile key={id} w={byId[id]} d={data[id]} t={t} now={now} win={win} rowH={rowPx - 40} span={span} edit={edit} narrow={phone}
            onSize={(s) => setW({ tiles: { ...(wall.tiles || {}), [id]: s } })}
            dropSide={edit && dragId && dragId !== id && dropAt?.id === id ? (dropAt.after ? "after" : "before") : null} dragging={dragId === id}
            drag={edit ? { draggable: true, onDragStart: (e) => { setDragId(id); try { e.dataTransfer.setData("text/plain", id); } catch { /* ok */ } },
              onDragOver: (e) => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); const after = e.clientX > r.left + r.width / 2; if (dropAt?.id !== id || dropAt?.after !== after) setDropAt({ id, after }); },
              onDrop: (e) => { e.preventDefault(); drop(id, dropAt?.after); setDragId(null); setDropAt(null); }, onDragEnd: () => { setDragId(null); setDropAt(null); } } : {}} />;
        })}
      </div>
      {!order.length && <div className="p-10 text-center text-sm" style={{ color: t.dim }}>Esse dashboard não tem gráficos de tráfego.</div>}
    </div>);
}
