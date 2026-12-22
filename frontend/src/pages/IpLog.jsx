import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Search, RefreshCw, Copy, History, Settings2 } from "lucide-react";

// Registro de IPs: quem estava com o IP (BNG) e, para IP público do CGNAT, qual cliente tinha a porta (A10), por data e hora.
const pad = (n) => String(n).padStart(2, "0");
const nowLocal = () => { const d = new Date(); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }; };
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");
const isPublicV4 = (ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
const ago = (iso) => { if (!iso) return "—"; const s = (Date.now() - new Date(iso).getTime()) / 1000; return s < 90 ? "agora" : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : fmt(iso); };

function Session({ s }) {
  const sure = s.match === "certo";
  return (
    <div className="rounded-md border border-line bg-sunken/40 p-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-base font-semibold text-slate-100">{s.user}{s.user_truncated ? "…" : ""}</span>
        {s.match && <span className={`text-[11px] px-1.5 rounded ${sure ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}
          title={sure ? "O IP estava com este login neste instante." : "O instante cai entre duas leituras do BNG: o IP pode ter mudado de dono nesse intervalo."}>
          {sure ? "estava com o IP" : "na margem entre leituras"}</span>}
        {s.online && <span className="text-[11px] px-1.5 rounded bg-sky-500/15 text-sky-300">conectado agora</span>}
        <span className="text-xs text-slate-500 ml-auto">{s.bng}</span>
      </div>
      <div className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 text-xs">
        <div><span className="text-slate-500">IPv4 </span><span className="font-mono text-slate-200">{s.ipv4 || "—"}</span></div>
        <div><span className="text-slate-500">MAC </span><span className="font-mono text-slate-200">{s.mac || "—"}</span></div>
        <div><span className="text-slate-500">IPv6 delegado (LAN) </span><span className="font-mono text-slate-200">{(s.pds || []).join(", ") || "—"}</span></div>
        <div><span className="text-slate-500">IPv6 da WAN </span><span className="font-mono text-slate-200">{s.wan6 || "—"}</span></div>
        <div><span className="text-slate-500">Entrou </span><span className="text-slate-200">{fmt(s.start)}</span>
          <span className="text-slate-500">{s.start_exact ? " (hora do BNG)" : s.prev_poll ? ` (entre ${fmt(s.prev_poll)} e ${fmt(s.first_seen)})` : " (já estava conectado no início do registro)"}</span></div>
        <div><span className="text-slate-500">Saiu </span><span className="text-slate-200">{s.online ? "—" : `entre ${fmt(s.last_seen)} e ${fmt(s.end_seen)}`}</span></div>
        <div><span className="text-slate-500">Interface/VLAN </span><span className="font-mono text-slate-300">{s.interface} {s.vlan}</span></div>
        {s.acct_session && <div><span className="text-slate-500">Sessão RADIUS </span><span className="font-mono text-slate-300">{s.acct_session}</span></div>}
      </div>
    </div>
  );
}

function Near({ list }) {
  if (!list?.length) return <div className="text-xs text-slate-500">Nenhum registro deste IP perto desse horário.</div>;
  return <div className="space-y-2"><div className="text-xs text-slate-400">Ninguém estava com o IP nesse instante. Mais próximos, antes e depois:</div>
    {list.map((s, i) => <Session key={i} s={s} />)}</div>;
}

export default function IpLog() {
  const n0 = nowLocal();
  const [ip, setIp] = useState("");
  const [date, setDate] = useState(n0.date);
  const [time, setTime] = useState(n0.time);
  const [port, setPort] = useState("");
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState(null);
  const [login, setLogin] = useState("");
  const [hist, setHist] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [line, setLine] = useState("");
  const [lineRes, setLineRes] = useState(undefined);
  const [live, setLive] = useState(null);           // consulta ao A10 agora (IP privado -> IP público)
  const askA10 = async (addr) => {
    setLive({ busy: true });
    try { setLive((await api.post("/accessnet/cgnat/publics", { ip: addr })).data); }
    catch (er) { setLive(null); toast.error(formatApiError(er)); }
  };
  const pub = useMemo(() => isPublicV4(ip.trim()), [ip]);

  const loadSt = async () => { try { const r = (await api.get("/iplog/status")).data; setSt(r); setCfg(c => c || { ...r.settings, cgn_allow: (r.settings.cgn_allow || []).join(", ") }); } catch (e) { toast.error(formatApiError(e)); } };
  useEffect(() => { loadSt(); const t = setInterval(loadSt, 30000); return () => clearInterval(t); }, []);

  const search = async (e) => {
    e?.preventDefault();
    if (!ip.trim()) return;
    setBusy(true);
    setLive(null);
    try { setRes((await api.get("/iplog/search", { params: { ip: ip.trim(), at: `${date}T${time.length === 5 ? `${time}:00` : time}`, port: pub && port ? Number(port) : 0 } })).data); }
    catch (er) { toast.error(formatApiError(er)); setRes(null); } finally { setBusy(false); }
  };
  const searchLogin = async (e) => {
    e.preventDefault();
    try { setHist((await api.get("/iplog/login", { params: { q: login } })).data.sessions); } catch (er) { toast.error(formatApiError(er)); }
  };
  const saveCfg = async () => {
    try {
      await api.put("/iplog/settings", { ...cfg, poll_min: Number(cfg.poll_min), verbose_budget: Number(cfg.verbose_budget), retention_days: Number(cfg.retention_days),
        cgn_port: Number(cfg.cgn_port), cgn_allow: String(cfg.cgn_allow || "").split(/[,\s]+/).filter(Boolean) });
      toast.success("Configuração salva (o receptor do A10 aplica em até 30 s)"); loadSt();
    } catch (er) { toast.error(formatApiError(er)); }
  };
  const cgn = st?.cgn || {};
  const a10cfg = `cgnv6 server SYSLOG-BASTION ${window.location.hostname}\n  health-check-disable\n  port ${cfg?.cgn_port || 65014} tcp\n    health-check-disable\n!\ncgnv6 service-group SYSLOG tcp\n  member SYSLOG-BASTION ${cfg?.cgn_port || 65014}`;

  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="iplog-page">
      <div>
        <h1 className="text-xl font-semibold text-slate-100">Registro de IPs</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">Quem estava com um IP numa data e hora. IP privado ou IPv6: direto pelas sessões do BNG.
          IP público do CGNAT: informe a porta — o BastiON acha o bloco de portas no A10, o IP privado e, por ele, o cliente no BNG. Toda busca fica registrada (quem, quando, qual IP).</p>
      </div>

      <Card className="p-4 bg-panel border-line">
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-400 flex-1 min-w-[220px]">IP (IPv4 ou IPv6)
            <Input value={ip} onChange={e => setIp(e.target.value)} placeholder="x.x.x.x ou 2804:…" spellCheck={false} className="mt-1 bg-sunken border-line font-mono" data-testid="iplog-ip" /></label>
          <label className="text-xs text-slate-400">Data<Input type="date" value={date} onChange={e => setDate(e.target.value)} className="mt-1 bg-sunken border-line" /></label>
          <label className="text-xs text-slate-400">Hora<Input type="time" step="1" value={time} onChange={e => setTime(e.target.value)} className="mt-1 bg-sunken border-line" /></label>
          {pub && <label className="text-xs text-slate-400 w-28">Porta de origem<Input value={port} onChange={e => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="ex.: 51234" className="mt-1 bg-sunken border-line font-mono" data-testid="iplog-port" /></label>}
          <Button type="submit" disabled={busy || !ip.trim()} data-testid="iplog-search"><Search className="h-4 w-4 mr-1" />{busy ? "Buscando…" : "Buscar"}</Button>
          <span className="text-[11px] text-slate-500 w-full">Hora no fuso {st?.settings?.tz || "America/Sao_Paulo"}. Ofício com hora em UTC/GMT: converta antes (Brasília = UTC−3).</span>
        </form>
      </Card>

      {res && <Card className="p-4 bg-panel border-line space-y-3" data-testid="iplog-result">
        <div className="text-sm text-slate-300"><span className="font-mono">{res.ip}</span>{res.port ? <> porta <span className="font-mono">{res.port}</span></> : null} em {fmt(res.at)}</div>
        {res.sessions.length > 0 && <div className="space-y-2">{res.kind === "ipv4-public" && <div className="text-xs text-slate-400">IP público direto no cliente (sem CGNAT):</div>}
          {res.sessions.map((s, i) => <Session key={i} s={s} />)}</div>}
        {res.kind !== "ipv4-public" && !res.sessions.length && <Near list={res.near} />}
        {(res.kind === "ipv4-private" || (res.nat || []).length > 0) && <div className="rounded-md border border-line p-3 space-y-2 text-xs" data-testid="iplog-nat">
          <div className="text-sm text-slate-200">Saía para a internet por (CGNAT)</div>
          {(res.nat || []).length ? (res.nat || []).map((b, i) => <div key={i} className="text-slate-300">
            IP público <span className="font-mono text-slate-100">{b.nat_ip}</span> · portas <span className="font-mono text-slate-100">{b.ports}</span> {b.proto}
            <span className="text-slate-500"> · {b.cgnat || "A10"} · bloco de {fmt(b.alloc_at)} até {b.free_at ? fmt(b.free_at) : "agora"}</span></div>)
            : <div className="text-slate-500">Nenhum bloco de portas registrado para este IP nesse horário{res.cgn_first ? ` (o registro do CGNAT começa em ${fmt(res.cgn_first)})` : " — o BastiON ainda não está gravando o log de CGN do A10"}.</div>}
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" variant="secondary" disabled={live?.busy} onClick={() => askA10(res.ip)} data-testid="iplog-a10-now">{live?.busy ? "Consultando o A10…" : "Consultar o A10 agora"}</Button>
            <span className="text-slate-500">mostra o IP público e as portas que ele usa neste momento (não serve para horário passado)</span></div>
          {live && !live.busy && (live.items || []).map((it, i) => <div key={i} className="text-slate-300">
            <span className="text-slate-500">{it.cgnat}: </span>{it.error ? <span className="text-red-400">{it.error}</span>
              : it.found ? <>IP público <span className="font-mono text-slate-100">{(it.nat_ips || []).join(", ")}</span>
                {(it.port_ranges || []).length ? <> · portas <span className="font-mono text-slate-100">{it.port_ranges.join(" · ")}</span></> : null}
                {it.sessions != null ? <span className="text-slate-500"> · {it.sessions} sessões</span> : null}</>
              : <span className="text-slate-500">não está neste CGNAT</span>}</div>)}
        </div>}
        {res.kind === "ipv4-public" && <div className="space-y-3">
          {!res.port && res.blocks.length > 0 && <div className="text-xs text-amber-300">Sem a porta, aparecem todos os clientes que usavam este IP público nesse instante ({res.blocks_total}). Informe a porta de origem para chegar a um só.</div>}
          {res.blocks.map((b, i) => <div key={i} className="rounded-md border border-line p-3 space-y-2">
            <div className="text-xs text-slate-400">CGNAT <span className="text-slate-200">{b.cgnat || "A10"}</span> · portas <span className="font-mono text-slate-200">{b.nat_ip}:{b.ports}</span> {b.proto}
              {" "}→ IP privado <span className="font-mono text-slate-100">{b.inside}</span> · bloco de {fmt(b.alloc_at)} até {b.free_at ? fmt(b.free_at) : "agora"}{b.free_implicit ? " (fim pela realocação do bloco)" : ""}</div>
            {b.sessions.length ? b.sessions.map((s, j) => <Session key={j} s={s} />) : <Near list={b.near} />}
          </div>)}
          {!res.blocks.length && !res.sessions.length && !(res.nat || []).length && <div className="text-sm text-slate-400">Nenhum bloco de portas registrado para este IP público nesse instante.
            {res.cgn_first ? ` O registro do CGNAT começa em ${fmt(res.cgn_first)}.` : " O BastiON ainda não recebeu log de CGN do A10 (veja abaixo como ligar)."}</div>}
        </div>}
      </Card>}

      <Card className="p-4 bg-panel border-line space-y-2">
        <div className="text-sm font-medium text-slate-200 flex items-center gap-2"><History className="h-4 w-4" />Histórico de IPs de um login</div>
        <form onSubmit={searchLogin} className="flex gap-2"><Input value={login} onChange={e => setLogin(e.target.value)} placeholder="login PPPoE" className="bg-sunken border-line max-w-xs" />
          <Button type="submit" variant="secondary">Ver</Button></form>
        {hist && (hist.length ? <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr className="text-left text-slate-500 border-b border-line"><th className="py-1.5 pr-2 font-normal">Login</th><th className="pr-2 font-normal">IPv4</th><th className="pr-2 font-normal">IPv6 (PD)</th><th className="pr-2 font-normal">Entrou</th><th className="pr-2 font-normal">Saiu</th><th className="font-normal">BNG</th></tr></thead>
          <tbody>{hist.map((s, i) => <tr key={i} className="border-b border-line/50"><td className="py-1 pr-2 text-slate-200">{s.user}</td><td className="pr-2 font-mono">{s.ipv4}</td>
            <td className="pr-2 font-mono">{(s.pds || []).join(", ")}</td><td className="pr-2">{fmt(s.start)}{s.start_exact ? "" : " ≈"}</td>
            <td className="pr-2">{s.online ? <span className="text-sky-300">conectado</span> : fmt(s.end_seen)}</td><td className="text-slate-500">{s.bng}</td></tr>)}</tbody></table></div>
          : <div className="text-xs text-slate-500">Nenhuma sessão registrada para esse login.</div>)}
      </Card>

      <Card className="p-4 bg-panel border-line space-y-3">
        <div className="flex items-center gap-2"><div className="text-sm font-medium text-slate-200">Coleta</div>
          {st?.first_seen && <span className="text-xs text-slate-500">registro desde {fmt(st.first_seen)} · {st.open_sessions?.toLocaleString("pt-BR")} sessões abertas · {st.blocks_open?.toLocaleString("pt-BR")} blocos de CGN ativos</span>}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => { await api.post("/iplog/poll"); toast.success("Lendo os BNGs agora"); setTimeout(loadSt, 5000); }}><RefreshCw className="h-3.5 w-3.5 mr-1" />Ler agora</Button></div>
        {!st?.bng_configured && <div className="text-xs text-amber-300">Nenhum BNG escolhido: cadastre em Rede de Acesso (Ficha do cliente → configurações).</div>}
        <div className="grid gap-2 md:grid-cols-2">{(st?.bngs || []).map(b => <div key={b.key} className="rounded border border-line p-2 text-xs">
          <div className="text-slate-200">{b.bng} <span className="text-slate-500">· lido {ago(b.last_ok)}{b.took ? ` em ${b.took} s` : ""}</span></div>
          <div className="text-slate-400">{b.users?.toLocaleString("pt-BR")} conectados · {b.new} entraram · {b.gone} saíram na última leitura
            {b.backlog ? ` · ${b.backlog.toLocaleString("pt-BR")} aguardando hora exata de entrada` : ""}</div>
          {b.error && <div className="text-red-400">{b.error} ({ago(b.error_at)})</div>}</div>)}</div>
        <div className="rounded border border-line p-2 text-xs space-y-1">
          <div className="text-slate-200">Log de CGN do A10 (TCP {cgn.port || "—"}) <span className="text-slate-500">· {cgn.last_at ? `último bloco ${ago(cgn.last_at)}` : "nenhum bloco recebido ainda"}</span></div>
          {cgn.error && <div className="text-red-400">{cgn.error}</div>}
          {cgn.stats && <div className="text-slate-400">{(cgn.stats.lines || 0).toLocaleString("pt-BR")} linhas · {(cgn.stats.alloc || 0).toLocaleString("pt-BR")} alocações · {(cgn.stats.free || 0).toLocaleString("pt-BR")} liberações · {(cgn.stats.unparsed || 0).toLocaleString("pt-BR")} não entendidas
            {Object.keys(cgn.peers || {}).length ? ` · conectados: ${Object.keys(cgn.peers).join(", ")}` : ""}</div>}
          {(cgn.rejected || []).length > 0 && <div className="text-amber-300">Conexões recusadas de: {cgn.rejected.join(", ")} — se for o A10 (IP de saída diferente do cadastro), libere o IP abaixo.</div>}
          {(cgn.samples_bad || []).length > 0 && <details><summary className="cursor-pointer text-amber-300">Linhas que o BastiON não entendeu ({cgn.samples_bad.length}) — me mande para ajustar a leitura</summary>
            <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-slate-400 max-h-48 overflow-auto">{cgn.samples_bad.join("\n")}</pre></details>}
          {(cgn.samples_ok || []).length > 0 && <details><summary className="cursor-pointer text-slate-400">Exemplos entendidos</summary>
            <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-slate-400 max-h-48 overflow-auto">{cgn.samples_ok.join("\n")}</pre></details>}
        </div>
        <details className="text-xs"><summary className="cursor-pointer text-slate-300">Como o A10 manda o log para o BastiON</summary>
          <div className="mt-2 space-y-2 text-slate-400">
            <p>Inclua o BastiON como mais um membro do service-group de logging que já existe (com <span className="font-mono">mirror-ip-repl</span> todos os membros recebem a mesma cópia; os servidores atuais continuam iguais).
              Troque o IP se o A10 alcançar o BastiON por outro endereço, e libere a TCP {cfg?.cgn_port || 65014} no firewall do servidor do BastiON.</p>
            <pre className="rounded bg-black/40 p-2 font-mono text-[11px] text-slate-300">{a10cfg}</pre>
            <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard?.writeText(a10cfg); toast.success("Copiado"); }}><Copy className="h-3.5 w-3.5 mr-1" />Copiar</Button>
            <div className="flex gap-2 items-center"><Input value={line} onChange={e => setLine(e.target.value)} placeholder="cole uma linha do log de CGN para testar" className="bg-sunken border-line font-mono text-xs" />
              <Button size="sm" variant="secondary" onClick={async () => setLineRes((await api.post("/iplog/test-line", { line })).data.result)}>Testar</Button></div>
            {lineRes !== undefined && <div className={lineRes ? "text-emerald-300" : "text-amber-300"}>{lineRes ? `${lineRes.action === "alloc" ? "alocação" : "liberação"}: ${lineRes.inside} → ${lineRes.nat_ip}:${lineRes.p1}-${lineRes.p2} ${lineRes.proto}` : "não entendi esta linha — me mande ela para ajustar"}</div>}
          </div></details>
        {st?.is_admin && cfg && <details className="text-xs"><summary className="cursor-pointer text-slate-300 flex items-center gap-1"><Settings2 className="h-3.5 w-3.5" />Configuração</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <label className="text-slate-400 flex items-center gap-2"><input type="checkbox" checked={!!cfg.enabled} onChange={e => setCfg({ ...cfg, enabled: e.target.checked })} />ler os BNGs</label>
            <label className="text-slate-400">Ler a cada (min)<Input type="number" min={2} max={60} value={cfg.poll_min} onChange={e => setCfg({ ...cfg, poll_min: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
            <label className="text-slate-400" title="Quantos usuários por leitura recebem o 'verbose' (hora exata de entrada, login inteiro, IPv6 da WAN). Primeiro os que acabaram de entrar.">Detalhes por leitura<Input type="number" min={0} max={1000} value={cfg.verbose_budget} onChange={e => setCfg({ ...cfg, verbose_budget: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
            <label className="text-slate-400">Guardar (dias, mínimo 365)<Input type="number" min={365} max={1825} value={cfg.retention_days} onChange={e => setCfg({ ...cfg, retention_days: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
            <label className="text-slate-400">Fuso do relógio dos BNGs<Input value={cfg.tz} onChange={e => setCfg({ ...cfg, tz: e.target.value })} className="mt-1 bg-sunken border-line font-mono" /></label>
            <label className="text-slate-400 flex items-center gap-2"><input type="checkbox" checked={!!cfg.cgn_enabled} onChange={e => setCfg({ ...cfg, cgn_enabled: e.target.checked })} />receber log do A10</label>
            <label className="text-slate-400">Porta TCP do log do A10<Input type="number" value={cfg.cgn_port} onChange={e => setCfg({ ...cfg, cgn_port: e.target.value })} className="mt-1 bg-sunken border-line font-mono" /></label>
            <label className="text-slate-400 sm:col-span-2">IPs extras de onde o A10 manda o log (além do IP cadastrado)<Input value={cfg.cgn_allow} onChange={e => setCfg({ ...cfg, cgn_allow: e.target.value })} placeholder="x.x.x.x, x.x.x.x" className="mt-1 bg-sunken border-line font-mono" /></label>
          </div>
          <Button size="sm" className="mt-3" onClick={saveCfg}>Salvar</Button></details>}
      </Card>
    </div>
  );
}
