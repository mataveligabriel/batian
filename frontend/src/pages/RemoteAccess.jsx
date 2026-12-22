import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { ScreenShare, Download, Trash2, Pencil, Search, ShieldCheck, Play } from "lucide-react";

// Acesso Remoto (estilo AnyDesk): o técnico manda o bastion-remote.exe, a pessoa executa e passa o ID.
const onlyDigits = (s) => (s || "").replace(/\D/g, "").slice(0, 9);
const fmtId = (s) => { const d = onlyDigits(s); return d.length > 6 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d; };
const ago = (iso) => {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "agora";
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("pt-BR");
};
const openView = (id) => window.open(`/remote/view/${onlyDigits(id)}`, `ra-${onlyDigits(id)}`);

export default function RemoteAccess() {
  const [data, setData] = useState(null);
  const [idIn, setIdIn] = useState("");
  const [q, setQ] = useState("");
  const [url, setUrl] = useState(window.location.origin);
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);

  const load = async () => { try { setData((await api.get("/remote/agents")).data); } catch (e) { toast.error(formatApiError(e)); } };
  useEffect(() => {
    load(); api.get("/remote/info").then(r => setInfo(r.data)).catch(() => {});
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.agents || []).filter(a => !t || `${a.name} ${a.id} ${a.host} ${a.user} ${a.ip} ${(a.tags || []).join(" ")}`.toLowerCase().includes(t));
  }, [data, q]);

  const download = async () => {
    setBusy(true);
    try {
      const r = await api.get("/remote/agent.exe", { params: { url }, responseType: "blob" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(r.data); a.download = "bastion-remote.exe"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      let m = formatApiError(e);
      try { m = JSON.parse(await e.response.data.text()).detail || m; } catch { /* ok */ }
      toast.error(m);
    } finally { setBusy(false); }
  };
  const save = async () => {
    try { await api.put(`/remote/agents/${edit.id}`, { name: edit.name, notes: edit.notes, tags: (edit.tags || "").split(",").map(s => s.trim()).filter(Boolean) }); setEdit(null); load(); }
    catch (e) { toast.error(formatApiError(e)); }
  };
  const autoOff = async (a) => {
    if (!window.confirm(`Desligar o acesso automático de ${a.name}? Cada acesso volta a precisar da permissão da pessoa.`)) return;
    try { await api.put(`/remote/agents/${a.id}`, { auto: false }); load(); } catch (e) { toast.error(formatApiError(e)); }
  };
  const remove = async (a) => {
    if (!window.confirm(`Tirar ${a.name} da lista?${a.online ? " O agente está aberto: ele remove o acesso automático e fecha." : ""}`)) return;
    try { await api.delete(`/remote/agents/${a.id}`); load(); } catch (e) { toast.error(formatApiError(e)); }
  };

  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="remote-page">
      <div>
        <h1 className="text-xl font-semibold text-slate-100 flex items-center gap-2"><ScreenShare className="h-5 w-5" />Acesso Remoto</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">Mande o agente para a pessoa, ela executa e passa o ID que aparece na tela. Cada acesso precisa da permissão dela,
          a não ser que ela autorize o acesso automático durante uma sessão. Enquanto alguém acessa, uma faixa vermelha avisa na tela dela.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-4 bg-panel border-line space-y-3">
          <div className="text-sm font-medium text-slate-200">Conectar por ID</div>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (onlyDigits(idIn).length === 9) openView(idIn); else toast.error("O ID tem 9 dígitos"); }}>
            <Input value={fmtId(idIn)} onChange={e => setIdIn(e.target.value)} placeholder="000 000 000" inputMode="numeric" className="bg-sunken border-line font-mono text-lg tracking-wider" data-testid="remote-id" />
            <Button type="submit" data-testid="remote-connect"><Play className="h-4 w-4 mr-1" />Conectar</Button>
          </form>
          <p className="text-xs text-slate-500">Abre numa aba nova. A pessoa vê seu nome e escolhe Permitir ou Negar. Depois do 1º acesso aceito, o computador aparece na lista abaixo.</p>
        </Card>
        <Card className="p-4 bg-panel border-line space-y-3">
          <div className="text-sm font-medium text-slate-200">Baixar o agente (Windows)</div>
          <div className="flex gap-2">
            <Input value={url} onChange={e => setUrl(e.target.value)} spellCheck={false} className="bg-sunken border-line font-mono text-xs" title="Endereço do BastiON que o computador da pessoa vai usar" />
            <Button onClick={download} disabled={busy || data?.exe === false} data-testid="remote-download"><Download className="h-4 w-4 mr-1" />bastion-remote.exe</Button>
          </div>
          <p className="text-xs text-slate-500">
            O endereço acima vai dentro do arquivo: use um que o computador da pessoa alcance (o IP público do BastiON, não um IP interno).
            O arquivo não leva senha nem token, só o endereço e a chave pública do seu BastiON
            {info?.fingerprint ? <> (<span className="font-mono">{info.fingerprint}</span>)</> : null}, que o agente confere a cada conexão.
            O Windows pode avisar "Windows protegeu o computador" porque o arquivo não é assinado: Mais informações → Executar assim mesmo.
          </p>
          {data?.exe === false && <p className="text-xs text-amber-400">O agente não está nesta instalação (backend/static/bastion-remote.exe).</p>}
        </Card>
      </div>

      <Card className="p-4 bg-panel border-line">
        <div className="flex items-center gap-2 mb-3">
          <div className="text-sm font-medium text-slate-200">Meus computadores</div>
          <span className="text-xs text-slate-500">{(data?.agents || []).filter(a => a.online).length} online de {(data?.agents || []).length}</span>
          <div className="ml-auto relative"><Search className="h-4 w-4 absolute left-2 top-2.5 text-slate-500" />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="nome, ID, usuário, IP, tag" className="pl-8 h-9 w-64 bg-sunken border-line" /></div>
        </div>
        {!data ? <div className="text-sm text-slate-500">Carregando…</div> : !shown.length ? <div className="text-sm text-slate-500 py-6 text-center">
          {(data.agents || []).length ? "Nada com esse filtro." : "Nenhum computador ainda. Baixe o agente, mande para a pessoa e conecte pelo ID."}</div> :
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 border-b border-line">
              <th className="py-2 pr-2 font-normal">Computador</th><th className="pr-2 font-normal">ID</th><th className="pr-2 font-normal">Usuário / sistema</th>
              <th className="pr-2 font-normal">Acesso</th><th className="pr-2 font-normal">Visto</th><th /></tr></thead>
            <tbody>{shown.map(a => <tr key={a.id} className="border-b border-line/60 align-top">
              <td className="py-2 pr-2">
                <div className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${a.online ? "bg-emerald-400" : "bg-slate-600"}`} title={a.online ? "online" : "offline"} />
                  <span className="text-slate-100">{a.name}</span>{a.busy && <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300">em uso por {a.busy_by}</span>}</div>
                {(a.tags || []).length > 0 && <div className="text-[11px] text-slate-500 ml-4">{a.tags.join(" · ")}</div>}
                {a.notes && <div className="text-[11px] text-slate-500 ml-4">{a.notes}</div>}
              </td>
              <td className="pr-2 font-mono text-slate-300 whitespace-nowrap">{a.id_fmt}</td>
              <td className="pr-2 text-slate-400 text-xs">{a.user}{a.host ? ` @ ${a.host}` : ""}<div className="text-slate-500">{a.os}{a.ip ? ` · ${a.ip}` : ""}</div></td>
              <td className="pr-2 text-xs">{a.auto
                ? <span className="inline-flex items-center gap-1 text-emerald-400"><ShieldCheck className="h-3.5 w-3.5" />automático{a.mode !== "auto" && a.online ? " (agente aberto à mão)" : ""}</span>
                : <span className="text-slate-400">pede permissão</span>}</td>
              <td className="pr-2 text-xs text-slate-500 whitespace-nowrap">{a.online ? "online" : ago(a.last_seen)}</td>
              <td className="py-1.5 text-right whitespace-nowrap">
                <Button size="sm" disabled={!a.online || a.busy} onClick={() => openView(a.id)} data-testid={`remote-open-${a.id}`}><Play className="h-3.5 w-3.5 mr-1" />Conectar</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit({ ...a, tags: (a.tags || []).join(", ") })} title="Renomear"><Pencil className="h-3.5 w-3.5" /></Button>
                {a.auto && <Button size="sm" variant="ghost" onClick={() => autoOff(a)} title="Desligar o acesso automático" className="text-amber-400">auto off</Button>}
                <Button size="sm" variant="ghost" onClick={() => remove(a)} title="Remover" className="text-red-400"><Trash2 className="h-3.5 w-3.5" /></Button>
              </td>
            </tr>)}</tbody>
          </table></div>}
      </Card>

      {edit && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setEdit(null)}>
        <Card className="p-4 bg-panel border-line w-[min(460px,92vw)] space-y-3" onClick={e => e.stopPropagation()}>
          <div className="text-sm font-medium text-slate-200">Computador {edit.id_fmt}</div>
          <label className="block text-xs text-slate-400">Nome<Input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
          <label className="block text-xs text-slate-400">Tags (vírgula)<Input value={edit.tags} onChange={e => setEdit({ ...edit, tags: e.target.value })} placeholder="cliente, financeiro" className="mt-1 bg-sunken border-line" /></label>
          <label className="block text-xs text-slate-400">Observação<Input value={edit.notes || ""} onChange={e => setEdit({ ...edit, notes: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button><Button onClick={save}>Salvar</Button></div>
        </Card>
      </div>}
    </div>
  );
}
