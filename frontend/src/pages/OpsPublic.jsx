import React, { useEffect, useState } from "react";
import { OpsHeader, OpsGrid } from "@/components/ops/OpsView";
import { applyTheme } from "@/lib/theme";

// Painel de operação aberto por link (TV/celular): sem login, só leitura, atualiza sozinho.
const get = async (path, params) => {
  const q = params ? `?${new URLSearchParams(params)}` : "";
  const r = await fetch(`/api/public/ops/${path}${q}`, { cache: "no-store" });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
  return r.json();
};

export default function OpsPublic({ token }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { try { applyTheme({ mode: "dark" }); } catch (e) { /* */ } }, []);
  useEffect(() => {
    let alive = true, t = null;
    const tick = async () => {
      let wait = 30;
      try { const d = await get(token); if (alive) { setData(d); setErr(""); wait = d.panel.refresh_sec || 30; } }
      catch (e) { if (alive) setErr(e.message); }
      if (alive) t = setTimeout(tick, wait * 1000);
    };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [token]);
  const fetcher = (wid, m) => get(`${token}/traffic/${wid}`, { minutes: m }).then(d => ({ data: d }));
  const dashFetcher = (wid, did, gid, m) => get(`${token}/dash/${wid}/${did}/${gid}`, { minutes: m }).then(d => ({ data: d }));
  if (!data) return <div className="min-h-screen bg-canvas grid place-items-center text-slate-400">{err || "Carregando…"}</div>;
  return (
    <div className="min-h-screen bg-canvas p-4 md:p-6 space-y-4" data-testid="ops-public">
      <OpsHeader panel={data.panel} at={data.at}>{err && <span className="text-xs text-amber-300">sem conexão: mostrando a última leitura</span>}</OpsHeader>
      <OpsGrid data={data} fetcher={fetcher} dashFetcher={dashFetcher} isPublic />
    </div>
  );
}
