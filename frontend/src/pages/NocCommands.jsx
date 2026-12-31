import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { usePageActive } from "@/lib/pageActive";
import { MessagesSquare, Send, Trash2, Settings2, Loader2 } from "lucide-react";

// Comandos de NOC no app: os mesmos do Telegram e do Google Chat (/resumo, /quedas, /caixa…) e pergunta livre para a IA.
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const QUICK = ["/resumo", "/quedas", "/saturacoes", "/executivo", "/flaps", "/crc", "/bordas", "/comandos 6h", "/relatorio capacidade", "/lembretes"];

function Card({ c }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3 max-w-3xl">
      <div className="font-medium text-slate-100">{c.title}</div>
      {c.subtitle && <div className="text-xs text-slate-500">{c.subtitle}</div>}
      {(c.sections || []).map((s, i) => (
        <div key={i} className="mt-2">
          {s.header && <div className="text-xs font-medium text-sky-400">{s.header}</div>}
          {(s.lines || []).map((l, j) => <div key={j} className="text-sm text-slate-300 whitespace-pre-wrap">{l}</div>)}
        </div>))}
      {(c.buttons || []).map((b, i) => <a key={i} href={b.url} target="_blank" rel="noreferrer" className="inline-block mt-2 mr-2 text-xs text-sky-400 underline">{b.text}</a>)}
    </div>
  );
}

function GchatConfig() {
  const [d, setD] = useState(null);
  const [sa, setSa] = useState("");
  useEffect(() => { api.get("/noccmd/gchat").then((r) => setD(r.data)).catch(() => {}); }, []);
  if (!d) return null;
  const save = async (extra = {}) => { try { const r = await api.put("/noccmd/gchat", { enabled: d.enabled, audience: d.audience, service_account: sa || undefined, ...extra }); setD(r.data); setSa(""); toast.success("Salvo"); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className={`${box} p-4 space-y-3 max-w-3xl`}>
      <div className="text-sm font-medium text-slate-100">Google Chat</div>
      <ol className="text-xs text-slate-400 list-decimal pl-4 space-y-1">
        <li>No Google Cloud do Workspace, crie um projeto, ative a <b>Google Chat API</b> e, em "Configuração", crie o app com <b>URL do endpoint HTTP</b>: <span className="font-mono text-slate-200">{d.endpoint}</span> (o BastiON precisa estar acessível pela internet em HTTPS).</li>
        <li>Em "Público-alvo da autenticação" escolha <b>número do projeto</b> (cole o número abaixo) ou <b>URL do endpoint HTTP</b> (cole a mesma URL abaixo).</li>
        <li>Para lembretes, vigias, /ts e pergunta livre (respostas que chegam depois), crie uma <b>conta de serviço</b> no projeto, gere a chave JSON e cole abaixo. A chave fica criptografada no cofre do BastiON.</li>
        <li>Quem manda mensagem precisa ter o mesmo e-mail num usuário do BastiON.</li>
      </ol>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-400">Público-alvo (número do projeto ou URL do endpoint)<Input value={d.audience} onChange={(e) => setD({ ...d, audience: e.target.value })} className={`mt-1 ${inp} font-mono`} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-300 pt-5"><input type="checkbox" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />ligado</label>
      </div>
      <div className="text-xs text-slate-400">Conta de serviço: {d.has_service_account ? <span className="text-emerald-500">{d.service_account_email}</span> : "não configurada"}</div>
      <Textarea value={sa} onChange={(e) => setSa(e.target.value)} rows={3} placeholder='cole aqui o JSON da chave ({"type": "service_account", ...})' className={`${inp} font-mono text-xs`} />
      <div className="flex gap-2"><Button size="sm" onClick={() => save()}>Salvar</Button>{d.has_service_account && <Button size="sm" variant="ghost" className="text-red-400" onClick={() => save({ clear_service_account: true })}>Remover chave</Button>}</div>
    </div>
  );
}

export default function NocCommands() {
  const { user } = useAuth();
  const active = usePageActive();
  const [msgs, setMsgs] = useState([]);
  const [help, setHelp] = useState([]);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [cfg, setCfg] = useState(false);
  const end = useRef(null);
  const load = useCallback(() => api.get("/noccmd/messages").then((r) => { setMsgs(r.data.messages); setHelp(r.data.help); return r.data.messages; }).catch(() => []), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, pending ? 2500 : 20000);
    return () => clearInterval(t);
  }, [active, pending, load]);
  useEffect(() => {   // resposta da IA chegou: para de esperar
    if (pending && msgs.length && msgs[msgs.length - 1].from === "bastion" && !msgs[msgs.length - 1].card?.title?.startsWith("🔎")) setPending(false);
  }, [msgs, pending]);
  const send = async (t) => {
    const v = (t ?? text).trim();
    if (!v) return;
    setText("");
    try { const r = await api.post("/noccmd", { text: v }); setPending(!!r.data.pending); await load(); } catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 flex flex-col gap-3" data-testid="noccmd-page">
      <div className="flex items-center gap-3"><MessagesSquare className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Comandos</h1>
        <span className="text-xs text-slate-500">os mesmos do Telegram e do Google Chat · nada é alterado nos equipamentos</span>
        <span className="ml-auto flex gap-2">
          {user?.role === "admin" && <Button size="sm" variant="outline" onClick={() => setCfg(!cfg)}><Settings2 className="w-4 h-4 mr-1" />Google Chat</Button>}
          <Button size="sm" variant="ghost" onClick={async () => { await api.delete("/noccmd/messages"); load(); }}><Trash2 className="w-4 h-4 mr-1" />Limpar</Button></span></div>
      {cfg && <GchatConfig />}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
        {!msgs.length && <div className={`${box} p-4 space-y-1`}>{help.map(([c, d]) => <div key={c} className="text-sm"><span className="font-mono text-sky-400">{c}</span> <span className="text-slate-400">— {d}</span></div>)}</div>}
        {msgs.map((m, i) => (
          <div key={i} className={m.from === "me" ? "flex justify-end" : ""}>
            {m.from === "me" ? <div className="rounded-lg bg-sky-500/15 text-slate-100 px-3 py-2 text-sm whitespace-pre-wrap max-w-2xl font-mono">{m.text}</div>
              : m.card ? <Card c={m.card} /> : <div className="rounded-lg border border-line bg-surface p-3 text-sm text-slate-200 whitespace-pre-wrap max-w-3xl">{m.text}</div>}
          </div>))}
        {pending && <div className="text-xs text-slate-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />a IA está consultando os equipamentos…</div>}
        <div ref={end} />
      </div>
      <div className="flex flex-wrap gap-1">{QUICK.map((q) => <button key={q} onClick={() => send(q)} className="text-xs rounded-full border border-line px-2.5 py-1 text-slate-400 hover:text-slate-100 hover:border-sky-500/50 font-mono">{q}</button>)}</div>
      <div className="flex gap-2 items-end">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={text.includes("\n") ? 5 : 1}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !text.startsWith("/ts")) { e.preventDefault(); send(); } }}
          placeholder="/resumo, /caixa PE01, /lembra 03:00 conferir a janela… ou pergunte (Shift+Enter quebra linha; no /ts use Ctrl+Enter)"
          className={`${inp} font-mono text-sm`} data-testid="noccmd-input" onKeyUp={(e) => { if (e.key === "Enter" && e.ctrlKey) send(); }} />
        <Button onClick={() => send()} disabled={!text.trim()}><Send className="w-4 h-4" /></Button>
      </div>
    </div>
  );
}
