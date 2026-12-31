import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { project } from "@/components/maps/geo";
import { Scissors, MapPin, Send } from "lucide-react";

// Rompimento de fibra: distância do OTDR → ponto provável na rota do cabo (KMZ).
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";

function RouteSvg({ path, point }) {
  const g = useMemo(() => {
    if (!path?.length) return null;
    const P = path.map(([lon, lat]) => project(lat, lon));
    const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
    const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
    const s = 560 / Math.max(maxx - minx, maxy - miny, 1e-6);
    const f = (p) => [20 + (p.x - minx) * s, 20 + (p.y - miny) * s];
    const pt = point ? f(project(point.lat, point.lon)) : null;
    return { d: P.map((p, i) => `${i ? "L" : "M"}${f(p).join(",")}`).join(" "), a: f(P[0]), b: f(P[P.length - 1]), pt, h: 40 + (maxy - miny) * s, w: 40 + (maxx - minx) * s };
  }, [path, point]);
  if (!g) return null;
  return (
    <svg viewBox={`0 0 ${g.w} ${g.h}`} className="w-full max-h-[420px] rounded bg-sunken border border-line">
      <path d={g.d} fill="none" stroke="#38bdf8" strokeWidth="3" strokeLinejoin="round" />
      <circle cx={g.a[0]} cy={g.a[1]} r="6" fill="#34d399" /><text x={g.a[0] + 8} y={g.a[1] - 8} fontSize="12" fill="#94a3b8">ponta (OTDR)</text>
      <circle cx={g.b[0]} cy={g.b[1]} r="4" fill="#94a3b8" />
      {g.pt && <><circle cx={g.pt[0]} cy={g.pt[1]} r="10" fill="#ef4444" opacity="0.35" /><circle cx={g.pt[0]} cy={g.pt[1]} r="5" fill="#ef4444" /><text x={g.pt[0] + 10} y={g.pt[1] + 4} fontSize="13" fill="#ef4444">rompimento provável</text></>}
    </svg>
  );
}

export default function FiberLocate() {
  const [maps, setMaps] = useState([]);
  const [mapId, setMapId] = useState("");
  const [q, setQ] = useState("");
  const [routes, setRoutes] = useState([]);
  const [picked, setPicked] = useState([]);
  const [f, setF] = useState({ otdr_m: "", slack_pct: 3, reserves_m: 0, reverse: false, note: "" });
  const [res, setRes] = useState(null);
  const [hist, setHist] = useState([]);
  const [routesTg, setRoutesTg] = useState([]);
  const [tg, setTg] = useState("");
  useEffect(() => {
    api.get("/fiber/maps").then((r) => { setMaps(r.data); if (r.data[0]) setMapId(r.data[0].id); }).catch(() => {});
    api.get("/fiber/history").then((r) => setHist(r.data)).catch(() => {});
    api.get("/status/config").then((r) => setRoutesTg(r.data.routes || [])).catch(() => {});
  }, []);
  useEffect(() => { if (!mapId) return; const t = setTimeout(() => api.get(`/fiber/maps/${mapId}/routes`, { params: { q } }).then((r) => setRoutes(r.data.routes)).catch(() => {}), 300); return () => clearTimeout(t); }, [mapId, q]);
  const locate = async () => {
    try { const r = await api.post("/fiber/locate", { map_id: mapId, line_ids: picked.map((p) => p.id), ...f, otdr_m: Number(f.otdr_m), slack_pct: Number(f.slack_pct), reserves_m: Number(f.reserves_m) }); setRes(r.data); api.get("/fiber/history").then((x) => setHist(x.data)); }
    catch (e) { toast.error(formatApiError(e)); }
  };
  const send = async () => { try { await api.post(`/fiber/history/${res.id}/send`, { route_id: tg }); toast.success("Enviado"); } catch (e) { toast.error(formatApiError(e)); } };
  const gmaps = (p) => `https://maps.google.com/?q=${p.lat},${p.lon}`;
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="fiber-page">
      <div className="flex items-center gap-3"><Scissors className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Rompimento de fibra</h1>
        <span className="text-xs text-slate-500">distância do OTDR → ponto provável na rota do cabo (Mapas KMZ)</span></div>
      {!maps.length && <div className={`${box} p-4 text-sm text-slate-400`}>Importe primeiro o KMZ da rede em Monitoramento → Mapas KMZ: as linhas viram as rotas dos cabos.</div>}
      {maps.length > 0 && <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <div className={`${box} p-4 space-y-3`}>
          <label className="text-xs text-slate-400">Mapa<select value={mapId} onChange={(e) => { setMapId(e.target.value); setPicked([]); }} className={`mt-1 w-full ${sel}`}>{maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="procurar cabo pelo nome…" className={inp} />
          <div className="max-h-48 overflow-y-auto border border-line rounded">{routes.map((r) => (
            <button key={r.id} onClick={() => !picked.find((p) => p.id === r.id) && setPicked([...picked, r])} className="w-full text-left px-2 py-1 text-sm hover:bg-slate-500/10 flex justify-between"><span className="truncate text-slate-200">{r.name}</span><span className="text-xs text-slate-500">{r.km} km</span></button>))}</div>
          <div className="text-xs text-slate-400">Trechos na ordem, a partir da ponta onde está o OTDR:</div>
          {picked.map((p, i) => <div key={p.id} className="flex items-center gap-2 text-sm"><span className="text-slate-500">{i + 1}.</span><span className="flex-1 truncate text-slate-200">{p.name}</span><span className="text-xs text-slate-500">{p.km} km</span><button className="text-xs text-red-400" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>×</button></div>)}
          <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={f.reverse} onChange={(e) => setF({ ...f, reverse: e.target.checked })} />o OTDR está na outra ponta</label>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs text-slate-400">OTDR (m)<Input type="number" value={f.otdr_m} onChange={(e) => setF({ ...f, otdr_m: e.target.value })} className={`mt-1 ${inp}`} data-testid="fiber-otdr" /></label>
            <label className="text-xs text-slate-400" title="o cabo é mais comprido que o traçado (catenária, subidas)">Folga do cabo (%)<Input type="number" value={f.slack_pct} onChange={(e) => setF({ ...f, slack_pct: e.target.value })} className={`mt-1 ${inp}`} /></label>
            <label className="text-xs text-slate-400" title="sobras enroladas nas caixas e postes até o rompimento">Reservas técnicas (m)<Input type="number" value={f.reserves_m} onChange={(e) => setF({ ...f, reserves_m: e.target.value })} className={`mt-1 ${inp}`} /></label>
          </div>
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="observação (opcional)" className={inp} />
          <Button onClick={locate} disabled={!picked.length || !f.otdr_m}><MapPin className="w-4 h-4 mr-1" />Localizar</Button>
        </div>
        <div className={`${box} p-4 space-y-3`}>
          {!res ? <div className="text-sm text-slate-500">Escolha a rota, informe a distância do OTDR e clique em Localizar.</div> : <>
            <div className="text-sm text-slate-200">OTDR {res.otdr_m} m → <b>~{res.ground_m} m pelo traçado</b> a partir da ponta (rota com {res.route_m} m){res.beyond && <span className="text-amber-400"> — a distância passa do fim da rota escolhida; acrescente o próximo trecho</span>}</div>
            <div className="flex flex-wrap items-center gap-2"><a href={gmaps(res)} target="_blank" rel="noreferrer" className="text-sky-400 text-sm underline">{res.lat}, {res.lon} — abrir no Google Maps</a>
              <select value={tg} onChange={(e) => setTg(e.target.value)} className={`${sel} ml-auto`}><option value="">grupo do Telegram…</option>{routesTg.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
              <Button size="sm" variant="outline" disabled={!tg} onClick={send}><Send className="w-4 h-4 mr-1" />Mandar para a equipe</Button></div>
            <RouteSvg path={res.path} point={res} />
            <p className="text-[11px] text-slate-500">É uma estimativa: a precisão depende da folga e das reservas reais. Confira com a caixa/poste mais próximo do ponto.</p>
          </>}
        </div>
      </div>}
      {hist.length > 0 && <div className={`${box} p-4`}><div className="text-xs text-slate-500 mb-2">Localizações anteriores</div>
        {hist.slice(0, 20).map((h) => <div key={h.id} className="text-sm flex flex-wrap gap-3 py-0.5"><span className="text-xs text-slate-500">{new Date(h.at).toLocaleString("pt-BR")}</span><span className="text-slate-300">{h.routes.join(" + ")}</span><span className="text-slate-400">OTDR {h.otdr_m} m</span><a className="text-sky-400 underline" href={gmaps(h)} target="_blank" rel="noreferrer">{h.lat}, {h.lon}</a></div>)}</div>}
    </div>
  );
}
