import React, { useEffect, useMemo, useRef, useState } from "react";
import { GEO_Z, project, tileUrl, unproject } from "@/components/maps/geo";

// Mapa do Brasil (tiles escuros) com cidades e ligações entre cidades, pan e zoom próprios (roda = zoom, arrastar = mover).
// fundos sem chave de API (Esri e OpenStreetMap)
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
export const BASEMAPS = {
  satellite: { label: "Satélite", layers: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`], attr: "Imagens © Esri, Maxar · nomes © Esri", op: [0.85, 1] },
  dark: { label: "Escuro", layers: [`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`], attr: "© Esri", op: [1, 1] },
  streets: { label: "Ruas", layers: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], attr: "© colaboradores do OpenStreetMap", op: [0.9] },
};
const BR = { lat: -15.5, lon: -50, z: 4.4 };

export const pctColor = (p, th = { warn: 75, crit: 90 }) =>
  p == null ? "#64748b" : p >= th.crit ? "#ef4444" : p >= th.warn ? "#f59e0b" : p >= 50 ? "#a3e635" : "#22c55e";

export default function GeoMap({ cities, pairs, thresholds, selected, onCity, onPair, focus, initial, base = "satellite", editable = false, onMove }) {
  const [ghost, setGhost] = useState({});           // cidade sendo arrastada: {key: {x, y}} em pixels de mundo
  const nodeDrag = useRef(null);
  const bm = BASEMAPS[base] || BASEMAPS.satellite;
  const box = useRef(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const start = initial || BR;
  const [v, setV] = useState(() => { const p = project(start.lat, start.lon); return { cx: p.x, cy: p.y, z: start.z }; });
  const drag = useRef(null);
  const justDragged = useRef(false);            // solta de arrasto não vira clique
  // nunca deixa a vista virar NaN/infinito (era o que deixava o mapa todo preto)
  const safeV = (n, o) => (Number.isFinite(n.cx) && Number.isFinite(n.cy) && Number.isFinite(n.z) ? n : o);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {                       // foco numa cidade (busca/alarme)
    if (!focus) return;
    const p = project(focus.lat, focus.lon);
    setV(o => safeV({ cx: p.x, cy: p.y, z: Math.max(o.z, focus.z || 7) }, o));
  }, [focus]);

  const k = 2 ** (v.z - GEO_Z);
  const sx = (x) => (x - v.cx) * k + size.w / 2;
  const sy = (y) => (y - v.cy) * k + size.h / 2;
  const pos0 = useMemo(() => Object.fromEntries(cities.map(c => [c.key, project(c.lat, c.lon)])), [cities]);
  const pos = useMemo(() => ({ ...pos0, ...ghost }), [pos0, ghost]);
  useEffect(() => { setGhost({}); }, [cities]);

  const tiles = useMemo(() => {
    const tz = Math.max(2, Math.min(12, Math.round(v.z)));
    const unit = 256 * 2 ** (GEO_Z - tz);            // tamanho do tile em pixels de mundo (GEO_Z)
    const x0 = Math.floor((v.cx - size.w / 2 / k) / unit), x1 = Math.floor((v.cx + size.w / 2 / k) / unit);
    const y0 = Math.floor((v.cy - size.h / 2 / k) / unit), y1 = Math.floor((v.cy + size.h / 2 / k) / unit);
    const n = 2 ** tz, out = [];
    bm.layers.forEach((tpl, li) => {
      for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++)
        out.push({ key: `${li}/${tz}/${x}/${y}`, url: tileUrl(tpl, tz, ((x % n) + n) % n, y), x: x * unit, y: y * unit, s: unit, op: bm.op[li] ?? 1 });
    });
    return out;
  }, [v, size, k, bm]);

  const onWheel = (e) => {
    const r = box.current.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    setV(o => {
      const z = Math.max(3.5, Math.min(12, o.z - Math.sign(e.deltaY) * 0.35));
      const ko = 2 ** (o.z - GEO_Z), kn = 2 ** (z - GEO_Z);
      const wx = (mx - size.w / 2) / ko + o.cx, wy = (my - size.h / 2) / ko + o.cy;
      return safeV({ z, cx: wx - (mx - size.w / 2) / kn, cy: wy - (my - size.h / 2) / kn }, o);
    });
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const h = (e) => { e.preventDefault(); onWheel(e); };
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  });
  const down = (e) => {
    if (nodeDrag.current) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: v.cx, cy: v.cy, moved: false };
  };
  const worldAt = (e) => {
    const r = box.current.getBoundingClientRect();
    return { x: (e.clientX - r.left - size.w / 2) / k + v.cx, y: (e.clientY - r.top - size.h / 2) / k + v.cy };
  };
  const nodeDown = (c) => (e) => {
    if (!editable) return;
    e.stopPropagation();
    e.currentTarget.ownerSVGElement?.parentElement?.setPointerCapture?.(e.pointerId);
    nodeDrag.current = { c, x: e.clientX, y: e.clientY, moved: false };
  };
  const move = (e) => {
    const n = nodeDrag.current;
    if (n) {
      if (Math.abs(e.clientX - n.x) + Math.abs(e.clientY - n.y) > 3) n.moved = true;
      if (n.moved) setGhost(g => ({ ...g, [n.c.key]: worldAt(e) }));
      return;
    }
    const d = drag.current;
    if (!d || !Number.isFinite(d.cx)) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    setV(o => safeV({ ...o, cx: d.cx - (e.clientX - d.x) / k, cy: d.cy - (e.clientY - d.y) / k }, o));
  };
  const up = (e) => {
    const n = nodeDrag.current;
    if (n) {
      nodeDrag.current = null;
      if (n.moved && onMove) {
        const w = worldAt(e);
        const ll = unproject(w.x, w.y);
        if (Number.isFinite(ll.lat) && Number.isFinite(ll.lon)) onMove(n.c, ll.lat, ll.lon);
        else setGhost({});
      } else if (!n.moved) onCity(n.c);
      justDragged.current = true;
    } else if (drag.current?.moved) {
      justDragged.current = true;
    }
    drag.current = null;
    setTimeout(() => { justDragged.current = false; }, 0);
  };
  const click = (fn) => (e) => { e.stopPropagation(); if (!justDragged.current) fn(); };
  const showNames = v.z >= 5.2;

  return (
    <div ref={box} className="absolute inset-0 overflow-hidden select-none bg-[#0b1018] cursor-grab active:cursor-grabbing"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={(e) => { if (!nodeDrag.current) up(e); }} onPointerCancel={up} data-testid="bb-map">
      {tiles.map(t => <img key={t.key} src={t.url} alt="" draggable={false} className="absolute pointer-events-none"
        style={{ left: sx(t.x), top: sy(t.y), width: t.s * k + 0.5, height: t.s * k + 0.5, opacity: t.op }} />)}
      <svg className="absolute inset-0" width={size.w} height={size.h}>
        {pairs.map(p => {
          const a = pos[p.a], b = pos[p.b];
          if (!a || !b) return null;
          const col = pctColor(p.worst, thresholds), on = selected === p.id;
          const w = 1.5 + Math.log10((p.capacity_mbps || 1000) / 1000 + 1) * 1.6;
          const mx = (sx(a.x) + sx(b.x)) / 2, my = (sy(a.y) + sy(b.y)) / 2;
          return (
            <g key={p.id} onClick={click(() => onPair(p))} className="cursor-pointer">
              <line x1={sx(a.x)} y1={sy(a.y)} x2={sx(b.x)} y2={sy(b.y)} stroke="transparent" strokeWidth={14} />
              <line x1={sx(a.x)} y1={sy(a.y)} x2={sx(b.x)} y2={sy(b.y)} stroke={col} strokeWidth={on ? w + 2.5 : w} strokeOpacity={on ? 1 : 0.85} strokeLinecap="round" />
              {(p.links.length > 1 || p.flaps > 0) && v.z >= 5 && (
                <g transform={`translate(${mx},${my})`}>
                  <rect x={-15} y={-8} width={30} height={16} rx={8} fill="#0b1018" stroke={p.flaps ? "#f59e0b" : "#334155"} />
                  <text textAnchor="middle" y={4} fontSize={10} fill={p.flaps ? "#fbbf24" : "#cbd5e1"}>{p.flaps ? `⚡${p.flaps}` : `×${p.links.length}`}</text>
                </g>)}
            </g>);
        })}
        {cities.map(c => {
          const p = pos[c.key];
          const x = sx(p.x), y = sy(p.y), col = pctColor(c.worst, thresholds), on = selected === c.key;
          const r = 8 + Math.min(10, Math.log2(c.count + 1) * 2.2);
          const hot = c.worst != null && c.worst >= thresholds.warn;
          return (
            <g key={c.key} transform={`translate(${x},${y})`} onClick={editable ? undefined : click(() => onCity(c))} onPointerDown={nodeDown(c)}
              className={editable ? "cursor-move" : "cursor-pointer"}>
              {editable && <circle r={r + 7} fill="none" stroke="#38bdf8" strokeDasharray="3 3" strokeWidth={1.5} />}
              <circle r={r + (on ? 4 : 0)} fill="#0f172a" stroke={col} strokeWidth={on ? 4 : 2.5} />
              <text textAnchor="middle" y={4} fontSize={r > 12 ? 11 : 10} fontWeight={700} fill="#e2e8f0">{c.count}</text>
              {(showNames || hot || c.count >= 10 || editable) && <>
                <text x={r + 5} y={-2} fontSize={11} fontWeight={600} fill="#e2e8f0" stroke="#0b1018" strokeWidth={3} paintOrder="stroke">{c.name.toUpperCase()}</text>
                {hot && <text x={r + 5} y={11} fontSize={10} fill={col} stroke="#0b1018" strokeWidth={3} paintOrder="stroke">pior {c.worst}% · {c.worst_label}</text>}
              </>}
            </g>);
        })}
      </svg>
      <button onPointerDown={e => e.stopPropagation()} onClick={() => { const p = project(BR.lat, BR.lon); setGhost({}); setV({ cx: p.x, cy: p.y, z: BR.z }); }}
        className="absolute bottom-6 right-2 rounded bg-slate-900/80 border border-slate-700 text-slate-200 text-[11px] px-2 py-1 hover:bg-slate-800" title="Voltar para o Brasil inteiro">⌂ Brasil</button>
      <div className="absolute bottom-1 right-2 text-[10px] text-slate-500 pointer-events-none">{bm.attr} · roda = zoom · arrastar = mover</div>
    </div>
  );
}
