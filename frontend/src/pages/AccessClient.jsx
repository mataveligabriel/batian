import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { DeviceSelect } from "@/components/TagSelect";
import { AccessTabs, useAccessTag } from "@/components/AccessTabs";
import { ClientDashboard } from "@/components/ClientDashboard";
import { cleanMac, isMac } from "@/lib/mac";

// IPv4, IPv6 ou prefixo IPv6 (2804:…::/56): não pode virar "MAC" na limpeza do campo
const looksIp = (v) => /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(v || "")
  || (/^[0-9a-f:]+(\/\d{1,3})?$/i.test(v || "") && (v.includes("::") || (v.match(/:/g) || []).length === 7));   // MAC tem 5 ":"
import { Search, Loader2, UserSearch, Cable, Router, AlertTriangle, CheckCircle2, Info, XCircle, Settings2, RefreshCw, X, ChevronDown, ChevronRight, Network } from "lucide-react";

// Ficha do cliente (Rede de Acesso): acha a ONU pelo login PPPoE / serial / nome, consulta a OLT e o BNG agora
// e diz em português o que está acontecendo (fibra, energia, sinal, PPPoE) e o que fazer.
const onuName = (o) => (o.platform === "tplink" ? `gpon 1/${o.slot}/${o.pon} ONU ${o.onu}` : o.platform === "fiberhome" ? `slot ${o.slot} pon ${o.pon} onu ${o.onu}` : o.platform === "huawei" ? `${o.frame ?? 0}/${o.slot}/${o.pon} ONT ${o.onu}` : `gpon-onu_1/${o.slot}/${o.pon}:${o.onu}`);
const SEV = {
  bad: { cls: "border-red-500/50 bg-red-500/10 text-red-200", icon: XCircle, dot: "bg-red-400" },
  warn: { cls: "border-amber-500/50 bg-amber-500/10 text-amber-100", icon: AlertTriangle, dot: "bg-amber-400" },
  info: { cls: "border-sky-500/40 bg-sky-500/10 text-sky-100", icon: Info, dot: "bg-sky-400" },
  ok: { cls: "border-emerald-500/50 bg-emerald-500/10 text-emerald-100", icon: CheckCircle2, dot: "bg-emerald-400" },
};
const KIND = { fibra: "text-red-300", energia: "text-amber-300", outro: "text-slate-300", "": "text-slate-400" };
const dur = (s) => (s == null ? "—" : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}min` : `${Math.floor(s / 60)}min`);
const gb = (b) => (b == null ? "—" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);
const dbm = (v) => (v == null ? "—" : `${Number(v).toFixed(2)} dBm`);
const rxCls = (v, warn, bad) => (v == null ? "text-slate-500" : v < bad ? "text-red-300" : v < warn ? "text-amber-300" : "text-emerald-300");

function DevList({ title, hint, ids, devs, onChange, testid }) {
  const [pick, setPick] = useState("");
  const name = (id) => devs.find(d => d.id === id)?.name || id;
  return (
    <div className="space-y-1.5" data-testid={testid}>
      <div className="text-sm font-semibold text-slate-100">{title}</div>
      <div className="text-xs text-slate-400">{hint}</div>
      <div className="flex flex-wrap gap-1">
        {ids.map(id => <span key={id} className="inline-flex items-center gap-1 h-7 px-2 rounded-full border border-line text-xs text-slate-200">{name(id)}
          <button onClick={() => onChange(ids.filter(x => x !== id))} className="text-slate-500 hover:text-red-300" aria-label="Tirar"><X className="w-3 h-3" /></button></span>)}
        {!ids.length && <span className="text-xs text-slate-500">Nenhum ainda.</span>}
      </div>
      <div className="flex gap-2 items-end">
        <DeviceSelect devices={devs} value={pick} onChange={e => setPick(e.target.value)} className="h-9 rounded-md bg-sunken border border-line px-2 text-sm text-slate-200 flex-1">
          <option value="">Escolha o equipamento…</option>
        </DeviceSelect>
        <Button onClick={() => { if (pick && !ids.includes(pick)) onChange([...ids, pick]); setPick(""); }} disabled={!pick} className="h-9 bg-brand hover:bg-brand-strong">Adicionar</Button>
      </div>
    </div>
  );
}

function Settings({ onClose }) {
  const [devs, setDevs] = useState([]);
  const [cfg, setCfg] = useState({ bngs: [], cgnats: [] });
  useEffect(() => {
    api.get("/devices").then(r => setDevs(r.data || [])).catch(() => {});
    api.get("/accessnet/settings").then(r => setCfg({ bngs: r.data.bngs || [], cgnats: r.data.cgnats || [] })).catch(() => {});
  }, []);
  const save = async (v) => { try { const r = await api.put("/accessnet/settings", v); setCfg({ bngs: r.data.bngs, cgnats: r.data.cgnats }); toast.success("Salvo"); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className="rounded-lg border border-line bg-surface p-3 space-y-4" data-testid="access-settings">
      <div className="flex items-center"><div className="text-xs text-slate-400">Equipamentos que a Ficha consulta</div>
        <button onClick={onClose} className="ml-auto text-slate-500 hover:text-slate-200" aria-label="Fechar"><X className="w-4 h-4" /></button></div>
      <DevList title="BNGs (sessões PPPoE)" testid="access-bngs" devs={devs} ids={cfg.bngs} onChange={v => save({ ...cfg, bngs: v })}
               hint="Procura o login em todos ao mesmo tempo. Huawei NE8000/ME60, Juniper MX e MikroTik (conferidos com saídas reais) e Cisco ASR (leitura genérica)." />
      <DevList title="CGNATs" testid="access-cgnats" devs={devs} ids={cfg.cgnats} onChange={v => save({ ...cfg, cgnats: v })}
               hint="A10 Thunder CGN (cadastre o equipamento com o tipo 'A10 Thunder (CGNAT)'). Quando o cliente está com IP 100.64.x.x, a Ficha mostra o IP público, as portas e as sessões dele." />
    </div>
  );
}

function CgnatLookup({ tag }) {
  const [ip, setIp] = useState("");
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e?.preventDefault();
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip.trim())) { toast.error("Digite o IP do cliente (100.64.x.x)"); return; }
    setBusy(true); setR(null);
    try { setR((await api.post("/accessnet/cgnat/publics", { ip: ip.trim(), tag })).data); } catch (er) { toast.error(formatApiError(er)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2" data-testid="cgnat-lookup">
      <form onSubmit={go} className="flex gap-2 items-center">
        <span className="text-xs text-slate-400">IP do cliente no CGNAT → IP público:</span>
        <Input value={ip} onChange={e => setIp(e.target.value)} placeholder="100.64.x.x" className="h-8 w-44 bg-sunken border-line font-mono text-xs" />
        <Button type="submit" size="sm" disabled={busy} className="h-8 bg-brand hover:bg-brand-strong">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Consultar"}</Button>
      </form>
      {r && <div className="space-y-1.5">{r.items.map((it, k) => (
        <div key={k} className="rounded border border-line p-2 text-xs">
          <div className="flex gap-2 items-baseline"><span className="text-slate-400">{it.cgnat}</span>
            {it.error ? <span className="text-amber-300">{it.error}</span>
              : it.found ? <span className="text-slate-100">usa <b className="font-mono text-sky-200">{it.nat_ips.join(", ")}</b> {it.mode === "fixed" ? "(NAT fixo)" : `(LSN${it.pool ? ` · pool ${it.pool}` : ""}${it.sessions != null ? ` · ${it.sessions} sessões` : ""}${it.dests ? ` · ${it.dests} destinos` : ""})`}</span>
              : <span className="text-slate-500">{r.ip} não está nesse CGNAT agora</span>}</div>
          {!!it.port_ranges?.length && <div className="text-slate-400 font-mono mt-0.5">portas: {it.port_ranges.join(" · ")}</div>}
          {it.raw && <div className="mt-1"><Raw title="saída do A10" text={it.raw} /></div>}
        </div>))}</div>}
    </div>);
}

function CgnatPools({ tag }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); try { setD((await api.get("/accessnet/cgnat/pools", { params: { tag } })).data); } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); } };
  return (
    <div className="rounded-lg border border-line bg-surface p-3 space-y-3 max-w-5xl" data-testid="cgnat-pools">
      <div className="flex items-center gap-2">
        <div className="text-sm font-semibold text-slate-100 flex items-center gap-2"><Network className="w-4 h-4 text-brand-soft" />Pools do CGNAT</div>
        <Button size="sm" variant="outline" onClick={load} disabled={busy} className="ml-auto h-8 border-line text-slate-200">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}<span className="ml-1">{d ? "Atualizar" : "Consultar"}</span></Button>
      </div>
      <CgnatLookup tag={tag} />
      {!d && !busy && <div className="text-xs text-slate-500">Uso de cada pool público, clientes por IP e IPs que podem faltar porta se todos usarem o máximo.</div>}
      {d?.items?.map((it, i) => (
        <div key={i} className="space-y-2 border-t border-line pt-2">
          <div className="text-xs text-slate-400">{it.cgnat}{it.error ? <span className="text-amber-300"> · {it.error}</span> : ""}</div>
          {!!it.pools?.length && <table className="w-full text-xs"><thead><tr className="text-slate-500 text-left"><th className="font-normal py-1">Pool</th><th className="font-normal">IPs</th><th className="font-normal">Clientes</th><th className="font-normal">Clientes/IP</th><th className="font-normal">Portas em uso</th><th className="font-normal">Bloco</th><th className="font-normal">Máx/cliente</th></tr></thead>
            <tbody>{it.pools.map(p => (
              <tr key={p.name} className="border-t border-line/60 text-slate-200"><td className="py-1 font-mono">{p.name}</td><td>{p.used_ips}/{p.ips}{p.free_ips ? ` (${p.free_ips} livres)` : ""}</td><td>{p.users}</td>
                <td>{p.users_per_ip}</td><td className={p.ports_used_pct >= 80 ? "text-red-300" : p.ports_used_pct >= 60 ? "text-amber-300" : ""}>{p.ports_used_pct != null ? `${p.ports_used_pct}%` : "—"}</td>
                <td>{p.batch || "—"}</td><td>{p.max_per_user || "—"}</td></tr>))}</tbody></table>}
          {!it.pools?.length && !!it.config_pools?.length && <table className="w-full text-xs"><thead><tr className="text-slate-500 text-left"><th className="font-normal py-1">Pool (configuração)</th><th className="font-normal">Faixa pública</th><th className="font-normal">Bloco</th></tr></thead>
            <tbody>{it.config_pools.map(p => <tr key={p.name} className="border-t border-line/60 text-slate-200"><td className="py-1 font-mono">{p.name}</td><td className="font-mono">{p.prefix}</td><td>{p.batch || "—"}</td></tr>)}</tbody></table>}
          {!!it.fixed?.length && <table className="w-full text-xs"><thead><tr className="text-slate-500 text-left"><th className="font-normal py-1">NAT fixo: clientes (inside)</th><th className="font-normal">IPs públicos</th><th className="font-normal">Portas/cliente</th><th className="font-normal">Clientes/IP</th></tr></thead>
            <tbody>{it.fixed.map((f, k) => <tr key={k} className="border-t border-line/60 text-slate-200"><td className="py-1 font-mono">{f.inside}{f.inside_count ? ` (${f.inside_count})` : ""}</td><td className="font-mono">{f.nat}{f.nat_count ? ` (${f.nat_count})` : ""}</td><td>{f.ports_per_user || "—"}</td><td>{f.users_per_ip || "—"}</td></tr>)}</tbody></table>}
          {it.overbooked_ips?.length > 0 && <div className="text-xs text-amber-200">IPs com clientes demais se todos pegarem o máximo de portas: {it.overbooked_ips.slice(0, 10).map(x => `${x.ip} (${x.users} clientes, ${x.worst_pct}%)`).join(", ")}{it.overbooked_ips.length > 10 ? "…" : ""}</div>}
          {it.raw && <div className="text-xs text-amber-300">O BastiON não reconheceu os pools nessa saída do A10 — abra abaixo e me mande para eu ajustar a leitura.<div className="mt-1"><Raw title="saída do A10" text={it.raw} /></div></div>}
        </div>))}
    </div>
  );
}

function Finding({ f }) {
  const s = SEV[f.sev] || SEV.info;
  const I = s.icon;
  return (
    <div className={`rounded-md border p-2.5 flex gap-2 ${s.cls}`}>
      <I className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="min-w-0">
        <div className="text-sm font-medium">{f.title}</div>
        {f.detail && <div className="text-xs opacity-80">{f.detail}</div>}
        {f.action && <div className="text-xs mt-0.5"><span className="opacity-70">O que fazer:</span> {f.action}</div>}
      </div>
    </div>
  );
}

function Raw({ title, text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div>
      <button onClick={() => setOpen(v => !v)} className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1">{open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{title}</button>
      {open && <pre className="mt-1 max-h-72 overflow-auto rounded bg-sunken border border-line p-2 text-[11px] text-slate-300 whitespace-pre">{text}</pre>}
    </div>
  );
}

export function Ficha({ r, onRefresh, busy }) {
  const d = r.diag;
  const s = SEV[d.status] || SEV.ok;
  const o = r.onu || {};
  const b = r.bng;
  const p = r.power || {};
  const nb = r.neighbors || {};
  const st = d.history_stats || {};
  return (
    <div className="space-y-3" data-testid="access-ficha">
      <div className={`rounded-lg border p-4 ${s.cls}`}>
        <div className="flex items-start gap-3">
          <s.icon className="w-6 h-6 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="text-lg font-semibold leading-snug">{d.headline}</div>
            <div className="text-xs opacity-80 mt-0.5">{r.login ? `PPPoE ${r.login}` : "sem login PPPoE"}{o.olt_name ? ` · ${o.olt_name} ${onuName(o)}` : ""}{o.sn ? ` · ${o.sn}` : ""}</div>
          </div>
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={busy} className="h-8 border-white/20 bg-transparent text-current">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}</Button>
        </div>
      </div>
      {d.findings.length > 0 && <div className="space-y-1.5">{d.findings.map((f, i) => <Finding key={i} f={f} />)}</div>}

      <div className="grid md:grid-cols-2 gap-3">
        {r.onu && (
          <div className="rounded-lg border border-line bg-surface p-3 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Cable className="w-4 h-4 text-brand-soft" />Fibra (ONU)</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <span className="text-slate-400">Estado</span><span className={r.onu_now?.off ? "text-red-300" : "text-emerald-300"}>{r.onu_now?.off ? `fora${r.onu_now.cause ? ` (${r.onu_now.cause})` : ""}` : "online"}</span>
              <span className="text-slate-400">Modelo / nome</span><span className="text-slate-200 truncate">{o.type || "—"} · {o.name || o.description || "—"}</span>
              <span className="text-slate-400">Online há</span><span className="text-slate-200">{dur(r.onu_now?.online_s)}</span>
              <span className="text-slate-400">Distância</span><span className="text-slate-200">{r.onu_now?.distance_m != null ? `${(r.onu_now.distance_m / 1000).toFixed(2)} km` : "—"}</span>
              <span className="text-slate-400">ONU recebe (descida)</span><span className={`font-mono ${rxCls(p.onu_rx, -25, -27)}`}>{dbm(p.onu_rx)}</span>
              <span className="text-slate-400">OLT recebe (subida)</span><span className={`font-mono ${rxCls(p.olt_rx, -28, -30)}`}>{dbm(p.olt_rx)}</span>
              {p.down_att != null && <><span className="text-slate-400">Atenuação desc./sub.</span><span className="font-mono text-slate-200">{p.down_att} / {p.up_att} dB</span></>}
              <span className="text-slate-400">Quedas 7 dias</span><span className="text-slate-200">{Object.entries(st.d7 || {}).map(([k, v]) => `${v} ${k}`).join(", ") || "nenhuma"}</span>
              <span className="text-slate-400">Quedas 30 dias</span><span className="text-slate-200">{Object.entries(st.d30 || {}).map(([k, v]) => `${v} ${k}`).join(", ") || "nenhuma"}</span>
            </div>
            {nb.total > 0 && <div className="text-xs text-slate-400 pt-1 border-t border-line">PON: {nb.total - nb.offline}/{nb.total} online{nb.offline ? ` · fora: ${nb.offline_list.map(x => `${x.onu}${x.name ? ` (${x.name})` : ""}`).slice(0, 12).join(", ")}` : ""}</div>}
          </div>
        )}
        <div className="rounded-lg border border-line bg-surface p-3 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Router className="w-4 h-4 text-brand-soft" />PPPoE (BNG)</div>
          {!b ? <div className="text-xs text-slate-500">{r.login ? "Não consultado." : "Sem login PPPoE ligado a essa ONU (informe o login na busca)."}</div>
            : !b.configured ? <div className="text-xs text-amber-300">Nenhum BNG cadastrado: clique na engrenagem e adicione os BNGs.</div>
            : b.online ? (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <span className="text-slate-400">Estado</span><span className="text-emerald-300">online em {b.bng}</span>
                <span className="text-slate-400">Conectado há</span><span className="text-slate-200">{dur(b.uptime_s)}{b.start ? ` (desde ${b.start})` : ""}</span>
                <span className="text-slate-400">IP / IPv6 PD</span><span className="font-mono text-slate-200 truncate">{b.ip || "—"} · {b.ipv6_pd || "sem PD"}</span>
                <span className="text-slate-400">MAC do roteador</span><span className="font-mono text-slate-200">{b.mac || "—"}</span>
                <span className="text-slate-400">Interface / VLAN</span><span className="font-mono text-slate-200 truncate">{b.interface || "—"}{b.vlan ? ` · VLAN ${b.vlan}` : ""}</span>
                <span className="text-slate-400">Tráfego da sessão</span><span className="text-slate-200">↓ {gb(b.down_bytes)} · ↑ {gb(b.up_bytes)}</span>
                {b.speed_kbyte_min != null && <><span className="text-slate-400">Agora</span><span className="text-slate-200">{Math.round(b.speed_kbyte_min * 8 / 60)} kbit/s</span></>}
                {b.mtu != null && <><span className="text-slate-400">MTU</span><span className="text-slate-200">{b.mtu}</span></>}
              </div>
            ) : (
              <div className="space-y-1 text-xs">
                <div className="text-red-300">Não está conectado em nenhum BNG ({(b.bngs || []).join(", ")}).</div>
                {(b.reasons || []).slice(-6).reverse().map((x, i) => <div key={i} className="text-slate-300"><span className="text-slate-500">{x.time} · {x.kind}:</span> {x.reason}</div>)}
                {b.errors?.length > 0 && b.errors.map((e, i) => <div key={i} className="text-amber-300">{e.bng}: {e.error}</div>)}
                {b.raw && <div className="pt-1">
                  <div className="text-slate-400">O que o BNG respondeu:</div>
                  <pre className="mt-1 max-h-64 overflow-auto rounded bg-sunken border border-line p-2 text-[11px] text-slate-300 whitespace-pre" data-testid="bng-raw-inline">{b.raw.slice(0, 4000)}</pre>
                </div>}
              </div>
            )}
        </div>
      </div>

      {r.cgnat && (
        <div className="rounded-lg border border-line bg-surface p-3 space-y-2" data-testid="access-cgnat">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Network className="w-4 h-4 text-brand-soft" />CGNAT</div>
          {!r.cgnat.configured ? <div className="text-xs text-amber-300">Cliente com IP {b?.ip} (CGNAT), mas nenhum CGNAT cadastrado: adicione em BNGs/CGNATs.</div>
            : !r.cgnat.found ? <div className="text-xs text-slate-400">Não achei sessões do {r.cgnat.ip} nos CGNATs ({(r.cgnat.cgnats || []).join(", ")}).{r.cgnat.errors?.map((e, i) => <span key={i} className="block text-amber-300">{e.cgnat}: {e.error}</span>)}</div>
            : (() => { const c = r.cgnat, st = c.stats, q = c.quota; return (
              <div className="grid md:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <span className="text-slate-400">IP público</span><span className="font-mono text-slate-200">{st.nat_ips.join(", ") || q.nat_ip} <span className="text-slate-500">({c.pool} · {c.cgnat})</span></span>
                <span className="text-slate-400">Faixas de porta</span><span className="font-mono text-slate-200">{st.port_ranges.join(" · ") || "—"}</span>
                <span className="text-slate-400">Portas em uso</span><span className="text-slate-200">TCP {st.by_proto.TCP || 0}{c.limit.tcp ? ` de ${c.limit.tcp}` : ""} · UDP {st.by_proto.UDP || 0}{c.limit.udp ? ` de ${c.limit.udp}` : ""}</span>
                <span className="text-slate-400">Blocos pegos</span><span className="text-slate-200">{st.blocks}{c.batch && c.limit.tcp ? ` de ${Math.floor(c.limit.tcp / c.batch)}` : ""} (de {c.batch || "?"} portas)</span>
                <span className="text-slate-400">Sessões abertas</span><span className="text-slate-200">{q.sessions} (TCP {q.tcp_sessions} · UDP {q.udp_sessions})</span>
                <span className="text-slate-400">Portas de destino mais usadas</span><span className="font-mono text-slate-200">{st.top_dst_ports.map(([p, n]) => `${p}×${n}`).join("  ")}</span>
                {st.p2p?.length > 0 && <><span className="text-slate-400">P2P</span><span className="text-slate-200">{st.p2p.map(x => `porta ${x.port} → ${x.peers} IPs`).join(", ")}</span></>}
              </div>); })()}
        </div>
      )}
      {r.history?.length > 0 && (
        <div className="rounded-lg border border-line bg-surface p-3">
          <div className="text-sm font-semibold text-slate-100 mb-2">Histórico de quedas da ONU</div>
          <table className="w-full text-xs"><thead><tr className="text-slate-500 text-left"><th className="font-normal py-1">Conectou</th><th className="font-normal">Caiu</th><th className="font-normal">Motivo</th></tr></thead>
            <tbody>{r.history.map((h, i) => (
              <tr key={i} className="border-t border-line/60"><td className="py-1 font-mono text-slate-300">{h.up || "—"}</td><td className="font-mono text-slate-300">{h.down || "online"}</td>
                <td className={KIND[h.kind] || "text-slate-300"}>{h.cause || "—"}{h.kind === "fibra" ? " · sinal" : h.kind === "energia" ? " · energia" : ""}</td></tr>))}</tbody></table>
        </div>
      )}
      <div className="space-y-1">
        <Raw title="Saída da OLT (detail-info)" text={r.live?.detail_raw} />
        <Raw title="Saída da OLT (sinal)" text={r.live?.attenuation} />
        <Raw title="Saída do BNG" text={b?.raw} />
        <Raw title="Saída do CGNAT" text={r.cgnat?.raw} />
      </div>
    </div>
  );
}

export default function AccessClient() {
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") || "");
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState("");
  const [res, setRes] = useState(null);
  const [cur, setCur] = useState(null);
  const [cfg, setCfg] = useState(false);
  const [idx, setIdx] = useState(null);
  const [fq, setFq] = useState("");
  const at = useAccessTag();
  useEffect(() => { setFound(null); setRes(null); setCur(null); }, [at.tag]);
  const search = async (text) => {
    const raw = (text ?? q).trim();
    const t = looksIp(raw) ? raw : cleanMac(raw);
    if (!t) return;
    if (!looksIp(t) && isMac(t)) {                       // MAC do roteador: acha a ONU direto nas OLTs
      setQ(t); setSp({ q: t }); setFound([]); setRes(null);
      setCur({ o: null, login: "", mac: t }); setBusy("diag");
      try { setRes((await api.post("/accessnet/client", { tag: at.tag, mac: t })).data); }
      catch (e) { toast.error(formatApiError(e)); } finally { setBusy(""); }
      return;
    }
    setBusy("search"); setRes(null); setCur(null); setSp({ q: t }); setFq("");
    try {
      // parte do login/nome: lista os clientes (ONUs + logins vistos nos BNGs) para escolher
      const r = (await api.get("/accessnet/find", { params: { q: t, tag: at.tag } })).data;
      setFound(r.items || []); setIdx(r);
      if (r.hint) toast(r.hint, { duration: 9000 });
      if (r.exact) pickItem(r.exact, t);
      else if ((r.items || []).length === 1) pickItem(r.items[0], t);
      else if (!(r.items || []).length && !r.by_ip && /^[\w.@+-]{1,64}$/.test(t)) open(null, t);       // nada no índice: consulta o PPPoE exato
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(b => (b === "search" ? "" : b)); }
  };
  const pickItem = (it, t) => (it.onu ? open(it.onu, it.login || t) : open(null, it.login || t));
  const open = async (o, login) => {
    setCur({ o, login }); setBusy("diag");
    const lg = o ? ((o.pppoe || []).includes(login) ? login : (o.pppoe || [])[0] || "") : login;
    try { setRes((await api.post("/accessnet/client", o ? { tag: at.tag, olt_id: o.olt_id, slot: o.slot, pon: o.pon, onu: o.onu, login: lg || "" } : { tag: at.tag, login: lg })).data); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(""); }
  };
  useEffect(() => { if (sp.get("q")) search(sp.get("q")); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="p-4 md:p-6 flex-1 overflow-y-auto" data-testid="access-client-page">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="font-heading text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-slate-100 flex items-center gap-2"><UserSearch className="w-6 h-6 text-brand-soft" />Ficha do cliente</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">Digite o login PPPoE, o IP (IPv4 ou IPv6), o serial, o nome da ONU ou o MAC do roteador. O BastiON consulta a OLT e o BNG agora e diz o que está acontecendo: fibra, energia, sinal ou PPPoE.</p>
        </div>
        {admin && <Button variant="outline" onClick={() => setCfg(v => !v)} className="h-9 border-line text-slate-200" data-testid="access-cfg-btn"><Settings2 className="w-4 h-4 mr-1" />BNGs e CGNATs</Button>}
      </div>
      <AccessTabs {...at} />
      {cfg && <div className="mb-3"><Settings onClose={() => setCfg(false)} /></div>}
      <form onSubmit={e => { e.preventDefault(); search(); }} className="flex gap-2 mb-4 max-w-2xl">
        <div className="relative flex-1"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <Input value={q} onChange={e => setQ(looksIp(e.target.value.trim()) ? e.target.value : cleanMac(e.target.value))} placeholder="login PPPoE, IP do cliente, serial (ZTEG…), nome da ONU ou MAC do roteador" className="h-10 pl-9 bg-sunken border-line" autoFocus data-testid="access-q" /></div>
        <Button type="submit" disabled={!!busy} className="h-10 bg-brand hover:bg-brand-strong" data-testid="access-go">{busy === "search" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Diagnosticar"}</Button>
      </form>
      {found && found.length > 1 && !cur && (() => {
        const list = found.filter(it => !fq || `${it.login} ${it.onu?.name || ""} ${it.onu?.description || ""} ${it.onu?.sn || ""} ${it.ip || ""}`.toLowerCase().includes(fq.toLowerCase()));
        return (
          <div className="rounded-lg border border-line bg-surface max-w-4xl mb-4" data-testid="access-matches">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-line">
              <span className="text-sm text-slate-200 flex-1">{found.length} cliente(s) {idx?.by_ip ? `que usaram o IP ${idx.by_ip} (o conectado agora vem primeiro)` : `com "${q.trim()}"`} — escolha um</span>
              {found.length > 8 && <Input value={fq} onChange={e => setFq(e.target.value)} placeholder="filtrar a lista…" className="h-8 w-48 bg-sunken border-line text-xs" />}
            </div>
            <div className="max-h-[26rem] overflow-y-auto divide-y divide-line">
              {list.map((it, k) => {
                const o = it.onu;
                const dot = it.online ? "bg-emerald-400" : it.online === false ? "bg-slate-500" : o ? (o.off ? "bg-red-400" : "bg-emerald-400") : "bg-slate-500";
                return (
                  <button key={`${it.login}-${o ? `${o.olt_id}-${o.slot}-${o.pon}-${o.onu}` : k}`} onClick={() => pickItem(it, q.trim())} className="w-full text-left px-3 py-2 hover:bg-white/5 flex items-start gap-3">
                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${dot}`} />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-sm font-medium text-slate-100">{it.login || o?.name || o?.sn || "sem login"}</span>
                        {it.online === true && <span className="text-[11px] text-emerald-300">PPPoE conectado</span>}
                        {it.online === false && <span className="text-[11px] text-slate-500">PPPoE fora{it.last_seen ? ` · visto ${new Date(it.last_seen).toLocaleString("pt-BR")}` : ""}</span>}
                      </span>
                      {o && <span className="block text-xs text-slate-400 truncate">{[o.name, o.description].filter(Boolean).join(" · ") || o.sn} <span className="font-mono text-slate-500">· {o.olt_name} · {onuName(o)}{o.off ? " · ONU fora" : ""}</span></span>}
                      {(it.bng || it.ip || it.mac) && <span className="block text-[11px] text-slate-500 font-mono truncate">{[it.bng, it.ip, it.mac].filter(Boolean).join(" · ")}</span>}
                    </span>
                  </button>);
              })}
              {!list.length && <div className="px-3 py-3 text-xs text-slate-500">Nada com esse filtro.</div>}
            </div>
            {idx && <div className="px-3 py-1.5 border-t border-line text-[10px] text-slate-500 flex items-center gap-2">
              <span className="flex-1">Logins vindos da lista dos BNGs ({idx.index_count} no índice{idx.index_at ? `, atualizada ${new Date(idx.index_at).toLocaleString("pt-BR")}` : ""}) e das ONUs (nome/descrição/PPPoE).</span>
              <button onClick={async () => { try { await api.post("/accessnet/logins/refresh"); toast.info("Lendo a lista de PPPoE dos BNGs — leva alguns minutos"); } catch (e) { toast.error(formatApiError(e)); } }}
                className="text-brand-soft hover:underline">atualizar índice</button></div>}
          </div>);
      })()}
      {found && found.length > 1 && cur && <button onClick={() => { setCur(null); setRes(null); }} className="mb-3 text-xs text-brand-soft hover:underline">← voltar à lista ({found.length} clientes com "{q.trim()}")</button>}
      {busy === "diag" && <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="w-4 h-4 animate-spin" />Consultando a OLT e o BNG…</div>}
      {res && <div className="max-w-7xl"><ClientDashboard r={res} busy={busy === "diag"} onRefresh={() => cur && (cur.mac ? search(cur.mac) : open(cur.o, cur.login))} /></div>}
      <div className="mt-6"><CgnatPools key={at.tag} tag={at.tag} /></div>
      {found && !found.length && !res && busy !== "diag" && <div className="text-sm text-slate-500">Nenhum cliente com esse login/serial/nome nas OLTs e nos BNGs{idx && !idx.index_count ? " (o índice de logins dos BNGs ainda está vazio — ele enche sozinho a cada 30 min)" : ""}.</div>}
    </div>
  );
}
