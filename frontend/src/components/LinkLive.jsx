import React, { useCallback, useEffect, useState } from "react";
import { formatApiError } from "@/lib/api";
import { fmtBps, fmtSpeed } from "@/lib/netfmt";

// Ligação do mapa de disponibilidade: tráfego agora e sinal RX/TX de cada porta física (membros do LAG).
// fetcher(fresh) → promessa de {data}; C = cores do tema do mapa.
export default function LinkLive({ fetcher, C }) {
  const rxColor = (v) => (v == null ? C.dim : v <= -25 ? C.down : v <= -20 ? C.warn : C.up);
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (fresh) => {
    setBusy(true);
    try { setD((await fetcher(fresh)).data); }
    catch (e) { setD({ errors: [formatApiError(e)], members: [] }); } finally { setBusy(false); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [load]);
  const use = d && d.speed_mbps ? Math.round(100 * Math.max(d.in_bps || 0, d.out_bps || 0) / (d.speed_mbps * 1e6)) : null;
  return (
    <div className="rounded-md p-2.5 space-y-2" style={{ border: `1px solid ${C.line}` }} data-testid="av-link-live">
      <div className="flex items-center gap-2"><span className="text-xs font-semibold" style={{ color: C.ink || "#e2e8f0" }}>Agora</span>
        {busy && <span className="text-[11px]" style={{ color: C.dim }}>lendo tráfego e sinal…</span>}
        <button onClick={() => load(true)} disabled={busy} className="ml-auto text-[11px] hover:underline disabled:opacity-50" style={{ color: C.up }}>ler de novo</button></div>
      {d && (d.in_bps != null || d.out_bps != null) && <div className="grid grid-cols-2 gap-2">
        <div><div className="text-[10px]" style={{ color: C.dim }}>↓ entrada</div><div className="font-mono text-sm">{fmtBps(d.in_bps)}</div></div>
        <div><div className="text-[10px]" style={{ color: C.dim }}>↑ saída</div><div className="font-mono text-sm">{fmtBps(d.out_bps)}</div></div>
        {use != null && <div className="col-span-2 text-[11px]" style={{ color: C.dim }}>uso {use}% de {fmtSpeed(d.speed_mbps)}{d.lag ? ` (${d.members.filter(m => m.oper === "up").length} de ${d.members.length} membros no ar)` : ""}</div>}
      </div>}
      {d?.members?.length > 0 && <div className="space-y-1.5">
        {d.members.map(m => {
          const lanes = m.optics?.lanes || [];
          return (
            <div key={m.if_index} className="rounded px-2 py-1.5 text-xs" style={{ border: `1px solid ${C.line}` }}>
              <div className="flex items-center gap-2"><span className="font-mono truncate">{m.name}</span>
                <span className="ml-auto text-[10px]" style={{ color: m.oper === "up" ? C.up : m.oper === "down" ? C.down : C.dim }}>{m.oper === "up" ? "UP" : m.oper === "down" ? "DOWN" : ""}{m.speed_mbps ? ` · ${fmtSpeed(m.speed_mbps)}` : ""}</span></div>
              {d.lag && <div className="font-mono text-[11px]" style={{ color: C.dim }}>↓ {fmtBps(m.in_bps)} · ↑ {fmtBps(m.out_bps)}</div>}
              {lanes.length > 0 ? <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5 font-mono text-[11px]">
                {lanes.map((ln, k) => <span key={k}>{lanes.length > 1 ? `L${k + 1} ` : ""}RX <b style={{ color: rxColor(ln.rx) }}>{ln.rx != null ? `${ln.rx} dBm` : "—"}</b>{ln.tx != null ? <span style={{ color: C.dim }}> · TX {ln.tx}</span> : null}</span>)}
              </div> : m.optics_error ? <div className="text-[11px]" style={{ color: C.dim }}>{m.optics_error}</div> : null}
            </div>);
        })}
      </div>}
      {(d?.errors || []).map((e, i) => <div key={i} className="text-[11px]" style={{ color: C.warn }}>{e}</div>)}
    </div>);
}
