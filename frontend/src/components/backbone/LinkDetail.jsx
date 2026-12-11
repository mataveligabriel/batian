import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { pctColor } from "./GeoMap";
import { fmtBps, fmtMbps, ago } from "./util";

function Spark({ series, th }) {
  const pts = series.map(s => Math.max(s.ab ?? 0, s.ba ?? 0));
  if (pts.length < 2) return <div className="text-[11px] text-slate-500">A série começa a aparecer depois de duas leituras.</div>;
  const W = 460, H = 70, mx = Math.max(100, ...pts);
  const xy = pts.map((p, i) => `${(i / (pts.length - 1)) * W},${H - (p / mx) * H}`).join(" ");
  const line = (v, c) => <line x1={0} x2={W} y1={H - (v / mx) * H} y2={H - (v / mx) * H} stroke={c} strokeDasharray="3 3" strokeOpacity={0.6} />;
  const peak = Math.max(...pts), at = series[pts.indexOf(peak)]?.at;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-16">{line(th.warn, "#f59e0b")}{line(th.crit, "#ef4444")}
        <polyline points={xy} fill="none" stroke="#38bdf8" strokeWidth={1.5} /></svg>
      <div className="text-[10px] text-slate-500">pico {peak}% {at ? `em ${new Date(at).toLocaleString("pt-BR")}` : ""} · {pts.length} leituras</div>
    </div>);
}

const LOGICAL = /^(vlanif|vlan|irb|bdif|bvi|ve|svi|vbdif)/i;

function PortPick({ id, a, b, onSaved }) {
  const [p, setP] = useState(null);
  const [sel, setSel] = useState("");
  useEffect(() => { api.get(`/backbone/link/${id}/ports`).then(r => { setP(r.data); if (r.data.override) setSel(`${r.data.override.side}:${r.data.override.idx}`); }).catch(() => setP({ a: [], b: [] })); }, [id]);
  if (!p) return <div className="text-[11px] text-slate-500">lendo as portas dos dois equipamentos…</div>;
  if (!p.a.length && !p.b.length) return <div className="text-[11px] text-red-300">Não consegui ler as portas por SNMP de nenhum dos dois lados.</div>;
  const save = async (v) => {
    try {
      const [side, idx] = v ? v.split(":") : [null, null];
      await api.put(`/backbone/link/${id}/port`, { side, idx: idx ? Number(idx) : null });
      toast.success(v ? "Porta salva — o tráfego aparece na próxima leitura" : "Voltou para a detecção automática");
      onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className="flex gap-2 items-center">
      <select value={sel} onChange={e => setSel(e.target.value)} className="flex-1 h-8 rounded border border-line bg-sunken text-xs px-1" aria-label="Porta física">
        <option value="">detecção automática (ARP/MAC → LLDP)</option>
        {[["a", a, p.a], ["b", b, p.b]].map(([sd, name, list]) => (
          <optgroup key={sd} label={name}>{list.map(x => <option key={x.idx} value={`${sd}:${x.idx}`}>{x.name}{x.lag ? " (LAG)" : ""} · {fmtMbps(x.speed)}</option>)}</optgroup>))}
      </select>
      <button onClick={() => save(sel)} className="h-8 px-3 rounded bg-brand text-white text-xs">Salvar</button>
    </div>);
}

export default function LinkDetail({ id, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [hours, setHours] = useState(24);
  const [rev, setRev] = useState(0);
  const [pick, setPick] = useState(false);
  useEffect(() => {
    let alive = true;
    setD(null);
    api.get(`/backbone/link/${id}`, { params: { hours } }).then(r => alive && setD(r.data)).catch(e => alive && setD({ error: formatApiError(e) }));
    return () => { alive = false; };
  }, [id, hours, rev]);
  if (!d) return <div className="p-6 text-slate-400 text-sm"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />carregando…</div>;
  if (d.error) return <div className="p-4 text-sm text-red-300">{d.error}</div>;
  const L = d.link, th = d.thresholds;
  const city = (x) => x?.place?.name || x?.name || "?";
  const lagName = L.phys_port || (L.members_side === "a" ? L.a_if : L.b_if);
  const up = (L.members || []).filter(m => m.oper === "up");
  return (
    <div className="flex flex-col h-full" data-testid="bb-link-detail">
      <div className="flex items-start gap-2 p-4 border-b border-line">
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold text-slate-100 truncate">{city(d.a)} ↔ {city(d.b)}</div>
          <div className="text-[11px] font-mono text-slate-400 truncate">{d.a?.name} {L.a_if} ↔ {d.b?.name} {L.b_if}</div>
        </div>
        <div className="text-right"><div className="text-2xl font-bold" style={{ color: pctColor(L.pct, th) }}>{L.pct ?? "—"}%</div>
          <div className="text-[10px] text-slate-500">utilização</div></div>
        <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-100" aria-label="Fechar"><X className="w-5 h-5" /></button>
      </div>
      <div className="overflow-y-auto p-4 space-y-4 text-sm">
        <div className="grid grid-cols-3 gap-2">
          {[[fmtBps(L.ab_bps), `${city(d.a)} → ${city(d.b)} · ${L.ab_pct ?? "—"}%`, "text-emerald-300"],
            [fmtBps(L.ba_bps), `${city(d.b)} → ${city(d.a)} · ${L.ba_pct ?? "—"}%`, "text-sky-300"],
            [fmtMbps(L.capacity_mbps), L.members?.length && L.capacity_up_mbps !== L.capacity_mbps ? `ativa: ${fmtMbps(L.capacity_up_mbps)}` : "capacidade", "text-slate-100"]].map(([v, l, c], i) => (
            <div key={i} className="rounded border border-line bg-sunken/60 p-2"><div className={`font-mono font-semibold ${c}`}>{v}</div><div className="text-[10px] text-slate-500 truncate">{l}</div></div>))}
        </div>
        {L.trunk_pct != null && <div className="rounded border border-line bg-sunken/60 p-2 text-[12px] text-slate-300">
          Este enlace passa por <b>{L.members_side === "a" ? L.a_if : L.b_if}</b>, que divide o trunk com outras VLANs: este enlace usa <b style={{ color: pctColor(L.own_pct, th) }}>{L.own_pct ?? "—"}%</b>, o trunk inteiro está a <b style={{ color: pctColor(L.trunk_pct, th) }}>{L.trunk_pct}%</b> de {fmtMbps(L.capacity_up_mbps)} no ar. A utilização do enlace é o maior dos dois.</div>}
        {(L.phys || LOGICAL.test(L.a_if) || LOGICAL.test(L.b_if)) && (
          <div className="rounded border border-line p-2 text-[12px] space-y-1.5">
            <div className="flex items-center gap-2"><span className="flex-1 text-slate-300">
              {L.phys ? <>Medido na porta física <b className="font-mono">{L.phys_port}</b> ({L.phys_via === "manual" ? "escolhida à mão" : `achada por ${L.phys_via || "LLDP"}`})</>
                : <span className="text-amber-300">Enlace em interface de VLAN e a porta física não foi achada (ARP/MAC nem LLDP) — o tráfego é o da Vlanif.</span>}</span>
              <button onClick={() => setPick(x => !x)} className="text-[11px] text-brand-soft hover:underline shrink-0">{pick ? "fechar" : "escolher porta"}</button></div>
            {pick && <PortPick id={id} a={d.a?.name} b={d.b?.name} onSaved={() => { setPick(false); setRev(x => x + 1); }} />}
          </div>)}
        {L.cap_suspect && <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[12px] text-amber-200">O tráfego medido passou da velocidade que a interface informa ({fmtMbps(L.capacity_mbps)}) — a interface é lógica ou o ifHighSpeed está errado, então o % foi escondido. Redescobrir a topologia usa as portas físicas do LLDP quando o enlace está numa Vlanif/irb.</div>}
        <div className="text-[11px] text-slate-500">{2 + (L.members?.length || 0)} porta(s) lida(s) {ago(d.load_at)} · enlace {L.method === "manual" ? "criado à mão" : L.method === "lldp" ? "LLDP (L2)" : `L3 ${L.net || ""}`}{L.phys ? ` · medido na porta física ${L.phys_port || ""} (achada por ${L.phys_via || "LLDP"})` : ""}{L.alias ? ` · ${L.alias}` : ""}</div>

        <div>
          <div className="flex items-center gap-2 mb-1"><span className="text-xs uppercase tracking-wide text-slate-400">Utilização</span>
            {[24, 168, 720].map(h => <button key={h} onClick={() => setHours(h)} className={`text-[11px] px-1.5 rounded border ${hours === h ? "border-brand text-slate-100" : "border-line text-slate-400"}`}>{h === 24 ? "24h" : h === 168 ? "7d" : "30d"}</button>)}</div>
          <Spark series={d.series} th={th} />
        </div>

        <div className="rounded border border-line">
          <div className="px-3 py-1.5 text-xs uppercase tracking-wide text-slate-400 border-b border-line">Roteamento</div>
          <div className="divide-y divide-line/60 text-[13px]">
            <div className="flex px-3 py-1.5"><span className="text-slate-400 flex-1">custo OSPF{L.cost_src === "CLI" ? <span className="text-[10px] text-slate-500"> (lido pela CLI)</span> : null}</span>
              {L.method === "lldp" ? <span className="text-slate-500 text-[12px]">enlace L2 (LLDP) — sem IGP</span>
                : L.method === "manual" ? <span className="text-slate-500 text-[12px]">enlace criado à mão</span>
                : L.cost_a == null && L.cost_b == null ? <span className="text-slate-500 text-[12px]">sem OSPF nessa interface (IS-IS?)</span>
                : <span className="font-mono">{L.cost_a ?? "—"} → / {L.cost_b ?? "—"} ←{L.cost_a != null && L.cost_b != null && L.cost_a !== L.cost_b ? <span className="text-amber-300 ml-2">assimétrico</span> : null}</span>}</div>
            <div className="flex px-3 py-1.5"><span className="text-slate-400 flex-1">livre (capacidade − tráfego)</span>
              <span className="font-mono">{L.capacity_up_mbps ? fmtBps(L.capacity_up_mbps * 1e6 - Math.max(L.ab_bps || 0, L.ba_bps || 0)) : "—"}</span></div>
          </div>
          <div className="px-3 py-1.5 text-[10px] text-slate-500 border-t border-line">RSVP/LDP por túnel entra com a coleta dos túneis (SSH nos head-ends).</div>
        </div>

        {!!L.members?.length && (
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Circuitos — {L.members.length} no LAG</div>
            <div className="rounded border border-brand/40 bg-brand/5 p-3 mb-2">
              <div className="flex"><span className="font-semibold text-slate-100 flex-1">LAG {lagName}</span><span className="font-mono" style={{ color: pctColor(L.trunk_pct ?? L.pct, th) }}>{L.trunk_pct ?? L.pct ?? "—"}%</span></div>
              <div className="text-[11px] text-slate-400">{up.length} de {L.members.length} circuito(s) no ar · {fmtMbps(L.capacity_up_mbps)} de {fmtMbps(L.capacity_mbps)} ·{" "}
                {L.hash_spread == null ? "hash: sem leitura" : L.hash_spread <= 20 ? <span className="text-emerald-300">hash entre {up.length} membros ✓ equilibrado</span>
                  : <span className="text-amber-300">hash desequilibrado ({L.hash_spread} pontos de diferença)</span>}</div>
            </div>
            <div className="space-y-1.5">{L.members.map(m => (
              <div key={m.idx} className="rounded border border-line p-2">
                <div className="flex text-[13px]"><span className={`font-mono flex-1 ${m.oper === "up" ? "text-amber-200" : "text-red-300"}`}>{m.name}{m.oper && m.oper !== "up" ? " · fora" : ""}</span>
                  <span className="font-mono" style={{ color: pctColor(m.pct, th) }}>{m.pct ?? "—"}%</span></div>
                <div className="h-1.5 rounded bg-slate-800 mt-1"><div className="h-1.5 rounded" style={{ width: `${Math.min(100, m.pct || 0)}%`, background: pctColor(m.pct, th) }} /></div>
                <div className="text-[10px] text-slate-500 mt-0.5">↓{fmtBps(m.in_bps)} ↑{fmtBps(m.out_bps)} · {fmtMbps(m.speed)}</div>
              </div>))}</div>
          </div>)}

        {!!d.flaps.length && <div><div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Flaps (7 dias)</div>
          {d.flaps.map((f, i) => <div key={i} className="text-[12px] text-slate-300">{new Date(f.at).toLocaleString("pt-BR")} · <span className="font-mono">{(L.members || []).find(m => f.key.endsWith(`:${m.idx}`))?.name || (f.key.endsWith(`:${L.a_idx}`) ? L.a_if : L.b_if)}</span> · {f.silent ? <span className="text-teal-300">caiu e voltou entre leituras (não alarmou)</span> : f.oper === "up" ? "voltou" : <span className="text-red-300">caiu</span>}</div>)}</div>}
        <div className="pt-2 border-t border-line flex justify-end">
          {L.manual
            ? <button onClick={async () => { try { await api.delete(`/backbone/manual-links/${L.id}`); toast.success("Enlace excluído"); onChanged?.(); } catch (e) { toast.error(formatApiError(e)); } }}
                className="text-[12px] text-red-300 hover:underline">Excluir este enlace (criado à mão)</button>
            : <button onClick={async () => { try { await api.post(`/backbone/link/${L.id}/hide`, { hidden: true }); toast.success("Enlace ocultado", { action: { label: "Desfazer", onClick: () => api.post(`/backbone/link/${L.id}/hide`, { hidden: false }).then(() => onChanged?.()) } }); onChanged?.(); } catch (e) { toast.error(formatApiError(e)); } }}
                className="text-[12px] text-slate-400 hover:text-red-300 hover:underline">Ocultar este enlace (descoberta errada)</button>}
        </div>
        {!!d.events.length && <div><div className="text-xs uppercase tracking-wide text-slate-400 mb-1">Mudanças na topologia</div>
          {d.events.map((e, i) => <div key={i} className="text-[12px] text-slate-300">{new Date(e.at).toLocaleString("pt-BR")} · {e.text}</div>)}</div>}
      </div>
    </div>);
}
