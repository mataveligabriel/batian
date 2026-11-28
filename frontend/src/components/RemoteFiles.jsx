import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Plug, Unplug, Save, Trash2, Server, Eye, EyeOff, X } from "lucide-react";
import { FilePanel } from "@/components/FilePanel";

// Cliente de arquivos estilo WinSCP: SFTP / SCP / FTP em equipamentos do cadastro ou em qualquer host, direto ou pelos jumps.
// A senha digitada fica só na memória do servidor enquanto a sessão está aberta (não é gravada); as conexões salvas guardam
// protocolo, host, porta, usuário e jump — sem senha.
const PORT = { sftp: 22, scp: 22, ftp: 21 };
const SITES_KEY = "bastion_xfer_sites";
const lsGet = () => { try { return JSON.parse(localStorage.getItem(SITES_KEY)) || []; } catch { return []; } };
const lsSet = (v) => { try { localStorage.setItem(SITES_KEY, JSON.stringify(v)); } catch { /* ok */ } };
const sel = "h-9 w-full rounded-md bg-sunken border border-line px-2 text-sm text-slate-200";
const lbl = "text-xs text-slate-400 mb-1 block";

export default function RemoteFiles() {
  const [devices, setDevices] = useState([]);
  const [agents, setAgents] = useState([]);
  const [src, setSrc] = useState("device");                 // device | manual
  const [f, setF] = useState({ protocol: "sftp", device_id: "", host: "", port: "", username: "", password: "", agent_id: "" });
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conns, setConns] = useState([]);                   // sessões abertas (abas)
  const [active, setActive] = useState("");
  const [sites, setSites] = useState(lsGet);
  const [q, setQ] = useState("");
  useEffect(() => {
    api.get("/devices").then(r => setDevices((r.data || []).filter(d => d.protocol !== "telnet"))).catch(() => {});
    api.get("/agents").then(r => setAgents(r.data || [])).catch(() => {});
  }, []);
  useEffect(() => () => { conns.forEach(c => api.delete(`/sftp/${c.sid}`).catch(() => {})); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const dev = devices.find(d => d.id === f.device_id);
  const qt = q.trim().toLowerCase();
  const devList = useMemo(() => (qt ? devices.filter(d => `${d.name} ${d.host} ${(d.tags || []).join(" ")}`.toLowerCase().includes(qt)) : devices).slice(0, 300), [devices, qt]);
  const agentName = (id) => agents.find(a => a.id === id)?.name;

  const connect = async (override) => {
    const b = { ...f, ...(override || {}) };
    const body = { protocol: b.protocol, port: b.port ? Number(b.port) : null, username: b.username, password: b.password };
    if ((override?.src || src) === "device") { if (!b.device_id) return toast.error("Escolha o equipamento"); body.device_id = b.device_id; }
    else { if (!b.host.trim()) return toast.error("Informe o host"); body.host = b.host.trim(); body.agent_id = b.agent_id; }
    setBusy(true);
    try {
      const { data } = await api.post("/sftp/open-manual", body);
      const name = data.name || b.host;
      const c = { sid: data.id, mode: data.mode, cwd: data.cwd, name, via: data.via, key: data.id, req: { ...b, src: override?.src || src } };     // fica só na memória desta aba (para reconectar)
      setConns(cs => [...cs, c]); setActive(c.key);
      toast.success(`${data.mode.toUpperCase()} conectado em ${name}`);
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  const disconnect = async (c) => {
    try { await api.delete(`/sftp/${c.sid}`); } catch { /* já fechada */ }
    setConns(cs => cs.filter(x => x.key !== c.key));
    if (active === c.key) setActive("");
  };
  const saveSite = () => {
    const name = window.prompt("Nome da conexão", src === "device" ? `${dev?.name || "equipamento"} (${f.protocol.toUpperCase()})` : `${f.host} (${f.protocol.toUpperCase()})`);
    if (!name) return;
    const site = { id: Date.now().toString(36), name, src, protocol: f.protocol, device_id: f.device_id, host: f.host, port: f.port, username: f.username, agent_id: f.agent_id };
    const v = [...sites, site]; setSites(v); lsSet(v); toast.success("Conexão salva (sem a senha)");
  };
  const loadSite = (st) => { setSrc(st.src); setF({ protocol: st.protocol, device_id: st.device_id || "", host: st.host || "", port: st.port || "", username: st.username || "", password: "", agent_id: st.agent_id || "" }); };
  const delSite = (st) => { const v = sites.filter(x => x.id !== st.id); setSites(v); lsSet(v); };

  const cur = conns.find(c => c.key === active);
  // FilePanel espera o mesmo formato do painel do terminal
  const fp = cur && {
    sess: { [cur.mode]: { sid: cur.sid, state: cur.lost ? "lost" : "on", cwd: cur.cwd } }, open: cur.mode, device: { id: cur.key, name: `${cur.name} · via ${cur.via}` },
    setOpen: () => {}, lost: () => setConns(cs => cs.map(x => (x.key === cur.key ? { ...x, lost: true } : x))),
    connect: async () => { await disconnect(cur); connect(cur.req); }, close: () => disconnect(cur),
  };

  return (
    <div className="grid lg:grid-cols-[22rem_1fr] gap-3" data-testid="remote-files">
      <div className="space-y-3">
        <div className="rounded-lg border border-line bg-surface p-3 space-y-3">
          <div className="text-sm font-semibold text-slate-100">Sessão</div>
          <div>
            <span className={lbl}>Protocolo de arquivo</span>
            <div className="flex gap-1 p-1 bg-sunken border border-line rounded-md">
              {["sftp", "scp", "ftp"].map(p => (
                <button key={p} onClick={() => set("protocol", p)} data-testid={`rf-proto-${p}`}
                        className={`flex-1 h-7 rounded text-xs font-mono font-semibold ${f.protocol === p ? "bg-brand/25 text-brand-soft" : "text-slate-400 hover:text-slate-200"}`}>{p.toUpperCase()}</button>
              ))}
            </div>
          </div>
          <div className="flex gap-1 text-xs">
            <button onClick={() => setSrc("device")} className={`flex-1 h-7 rounded border ${src === "device" ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`} data-testid="rf-src-device">Equipamento do cadastro</button>
            <button onClick={() => setSrc("manual")} className={`flex-1 h-7 rounded border ${src === "manual" ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`} data-testid="rf-src-manual">Outro host</button>
          </div>
          {src === "device" ? (
            <div className="space-y-1">
              <Input value={q} onChange={e => setQ(e.target.value)} placeholder="buscar nome, IP ou tag…" className="h-8 bg-sunken border-line text-sm" data-testid="rf-dev-search" />
              <select value={f.device_id} onChange={e => set("device_id", e.target.value)} size={6} className={`${sel} h-auto py-1`} data-testid="rf-device">
                {devList.map(d => <option key={d.id} value={d.id}>{d.name} · {d.host}</option>)}
              </select>
              {dev && <div className="text-[11px] text-slate-500">Vai pelo {dev.agent_id ? `jump ${agentName(dev.agent_id) || ""}` : "servidor direto"} com o usuário e a senha do cadastro (preencha abaixo só se quiser outros).</div>}
            </div>
          ) : (
            <div className="grid grid-cols-[1fr_5.5rem] gap-2">
              <div><span className={lbl}>Nome do host</span><Input value={f.host} onChange={e => set("host", e.target.value)} placeholder="x.x.x.x" className="h-9 bg-sunken border-line text-sm font-mono" data-testid="rf-host" /></div>
              <div><span className={lbl}>Porta</span><Input value={f.port} onChange={e => set("port", e.target.value.replace(/\D/g, ""))} placeholder={String(PORT[f.protocol])} className="h-9 bg-sunken border-line text-sm font-mono" data-testid="rf-port" /></div>
              <div className="col-span-2"><span className={lbl}>Via (jump)</span>
                <select value={f.agent_id} onChange={e => set("agent_id", e.target.value)} className={sel} data-testid="rf-jump">
                  <option value="">Direto do servidor do BastiON</option>
                  {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select></div>
            </div>
          )}
          {src === "device" && <div><span className={lbl}>Porta (vazio = {f.protocol === "ftp" ? "21" : "a do cadastro"})</span>
            <Input value={f.port} onChange={e => set("port", e.target.value.replace(/\D/g, ""))} className="h-9 bg-sunken border-line text-sm font-mono" /></div>}
          <div className="grid grid-cols-2 gap-2">
            <div><span className={lbl}>Usuário</span><Input value={f.username} onChange={e => set("username", e.target.value)} placeholder={src === "device" ? "do cadastro" : ""} autoComplete="off" className="h-9 bg-sunken border-line text-sm" data-testid="rf-user" /></div>
            <div><span className={lbl}>Senha</span>
              <div className="relative"><Input type={showPw ? "text" : "password"} value={f.password} onChange={e => set("password", e.target.value)} placeholder={src === "device" ? "do cadastro" : ""} autoComplete="new-password"
                     onKeyDown={e => e.key === "Enter" && connect()} className="h-9 bg-sunken border-line text-sm pr-8" data-testid="rf-pass" />
                <button type="button" onClick={() => setShowPw(v => !v)} className="absolute right-2 top-2.5 text-slate-500" aria-label="Mostrar senha">{showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button></div></div>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => connect()} disabled={busy} className="flex-1 h-9 bg-brand hover:bg-brand-strong" data-testid="rf-connect">{busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plug className="w-4 h-4 mr-1" />}Conectar</Button>
            <Button variant="outline" onClick={saveSite} className="h-9 border-line text-slate-200" title="Salvar conexão (sem a senha)"><Save className="w-4 h-4" /></Button>
          </div>
          <div className="text-[11px] text-slate-500">A senha não é gravada. SCP não lista pastas (informe o caminho do arquivo). FTP passa pelo jump também (modo passivo).</div>
        </div>
        {sites.length > 0 && (
          <div className="rounded-lg border border-line bg-surface p-2 space-y-1">
            <div className="text-xs text-slate-400 px-1">Conexões salvas</div>
            {sites.map(st => (
              <div key={st.id} className="group flex items-center gap-2 px-1 py-1 rounded hover:bg-white/5">
                <button onClick={() => loadSite(st)} onDoubleClick={() => { loadSite(st); connect({ ...st, password: "", port: st.port || "" }); }}
                        className="flex-1 min-w-0 text-left text-sm text-slate-200 truncate flex items-center gap-2" title="Clique: carregar · duplo clique: conectar">
                  <Server className="w-3.5 h-3.5 text-slate-500 shrink-0" /><span className="truncate">{st.name}</span>
                  <span className="ml-auto text-[10px] font-mono text-slate-500">{st.protocol.toUpperCase()}</span></button>
                <button onClick={() => delSite(st)} className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-red-300" aria-label="Apagar"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>))}
          </div>
        )}
      </div>
      <div className="rounded-lg border border-line bg-panel min-h-[32rem] flex flex-col overflow-hidden">
        {conns.length > 0 && (
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-line overflow-x-auto">
            {conns.map(c => (
              <div key={c.key} onClick={() => setActive(c.key)} className={`group flex items-center gap-2 pl-2.5 pr-1 py-1 rounded-md text-sm cursor-pointer shrink-0 border ${active === c.key ? "bg-surface border-line2 text-slate-100" : "border-transparent text-slate-400 hover:bg-white/5"}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${c.lost ? "bg-red-400" : "bg-emerald-400"}`} />
                <span className="font-mono text-[10px] text-slate-500">{c.mode.toUpperCase()}</span><span className="truncate max-w-[12rem]">{c.name}</span>
                <button onClick={(e) => { e.stopPropagation(); disconnect(c); }} className="p-0.5 text-slate-500 hover:text-red-300" aria-label="Desconectar"><X className="w-3.5 h-3.5" /></button>
              </div>))}
          </div>
        )}
        {fp ? <FilePanel key={cur.key} f={fp} wide />
          : <div className="flex-1 flex flex-col items-center justify-center text-sm text-slate-500 gap-2 p-6 text-center">
              <Unplug className="w-8 h-8 text-slate-600" />
              Escolha o protocolo, o equipamento (ou um host e o jump) e clique em Conectar. Dá para abrir várias sessões ao mesmo tempo (abas).
            </div>}
      </div>
    </div>
  );
}
