import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { usePageActive } from "@/lib/pageActive";
import { HardDrive, Plus, RefreshCw, Download, Trash2, KeyRound, Loader2, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";

// Operação > NAS: um Debian limpo vira NAS. O BastiON instala, monta RAID, cria pastas (SMB/NFS/FTP/SFTP), iSCSI,
// usuários e limpeza, e fica de olho nos HDs. Tudo roda no servidor NAS, nada no servidor do BastiON.

const fmt = (b) => {
  if (b == null) return "—";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"]; let i = 0; let v = Number(b);
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
};
const ago = (iso) => {
  if (!iso) return "nunca";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 90 ? "agora há pouco" : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : `há ${Math.round(s / 86400)} d`;
};
const upt = (s) => s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor(s % 86400 / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
const LEVELS = [["raid1", "RAID 1 — espelho", "metade do espaço; aguenta 1 disco queimado (2 discos ou mais)"],
  ["raid5", "RAID 5", "perde 1 disco de espaço; aguenta 1 disco queimado (3 ou mais)"],
  ["raid6", "RAID 6", "perde 2 discos de espaço; aguenta 2 queimados (4 ou mais)"],
  ["raid10", "RAID 10", "metade do espaço, mais rápido; número par de discos (4 ou mais)"],
  ["single", "Disco único", "sem RAID: se o disco queimar, perde os dados"],
  ["raid0", "RAID 0", "soma todos, sem proteção nenhuma"]];
const MIN = { single: 1, raid1: 2, raid5: 3, raid6: 4, raid10: 4, raid0: 2 };
const usable = (lv, sizes) => {
  if (!sizes.length) return 0; const n = sizes.length, m = Math.min(...sizes);
  return { single: sizes[0], raid0: m * n, raid1: m, raid5: m * (n - 1), raid6: m * (n - 2), raid10: (m * n) / 2 }[lv] || 0;
};
const VOL_STATE = { ok: ["ok", "text-emerald-500"], sincronizando: ["sincronizando", "text-sky-500"], degradado: ["DEGRADADO", "text-red-500"],
  sumiu: ["não aparece", "text-red-500"], desmontado: ["desmontado", "text-red-500"] };
const DISK_STATE = { free: ["livre", "text-emerald-500"], dirty: ["tem dados", "text-amber-500"], system: ["sistema", "text-slate-500"],
  nas: ["em uso no NAS", "text-sky-500"], used: ["em uso", "text-slate-500"] };
const box = "rounded-lg border border-line bg-panel p-4";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";

function Bar({ pct, warn = 85, crit = 95 }) {
  const c = pct >= crit ? "bg-red-500" : pct >= warn ? "bg-amber-500" : "bg-emerald-500";
  return <div className="h-2 w-full rounded-full bg-slate-500/20 overflow-hidden"><div className={`h-full ${c}`} style={{ width: `${Math.min(100, pct || 0)}%` }} /></div>;
}

function JobView({ jid, onDone }) {
  const [j, setJ] = useState(null);
  const pre = useRef(null);
  useEffect(() => {
    let alive = true, t;
    const tick = async () => {
      try {
        const r = await api.get(`/nas/jobs/${jid}`);
        if (!alive) return;
        setJ(r.data);
        if (r.data.state === "running") t = setTimeout(tick, 1000);
        else onDone && onDone(r.data);
      } catch { t = setTimeout(tick, 2000); }
    };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [jid]); // eslint-disable-line
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [j?.log]);
  if (!j) return null;
  return (
    <div className={box} data-testid="nas-job">
      <div className="flex items-center gap-2 text-sm mb-2">
        {j.state === "running" ? <Loader2 className="w-4 h-4 animate-spin text-sky-500" /> : j.state === "ok" ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <XCircle className="w-4 h-4 text-red-500" />}
        <span className="font-medium text-slate-100">{j.label}</span>
        <span className="text-slate-500 text-xs">{j.state === "running" ? "rodando no servidor…" : j.state === "ok" ? "concluída" : "falhou"}</span>
      </div>
      <pre ref={pre} className="max-h-72 overflow-auto rounded bg-sunken border border-line p-2 text-[11px] leading-relaxed font-mono text-slate-300 whitespace-pre-wrap">{j.log || "conectando…"}</pre>
    </div>
  );
}

function AddForm({ onAdded, onCancel }) {
  const [f, setF] = useState({ name: "", host: "", port: 22, username: "", password: "" });
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post("/nas", { ...f, port: Number(f.port) || 22 }); toast.success(`Conectado: ${r.data.os}`); onAdded(r.data); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  return (
    <div className={`${box} space-y-3 max-w-2xl`} data-testid="nas-add">
      <div className="text-sm font-medium text-slate-100">Adicionar servidor</div>
      <p className="text-xs text-slate-500">Instale um Debian limpo no servidor com os HDs, com SSH e um usuário que tenha sudo. O BastiON entra com esse usuário e faz o resto. O disco do sistema nunca é usado.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-slate-400">Nome<Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="NAS-BACKUP" className={`mt-1 ${inp}`} /></label>
        <div className="grid grid-cols-[1fr_5rem] gap-2">
          <label className="text-xs text-slate-400">IP<Input value={f.host} onChange={e => setF({ ...f, host: e.target.value })} placeholder="x.x.x.x" className={`mt-1 ${inp} font-mono`} /></label>
          <label className="text-xs text-slate-400">Porta<Input value={f.port} onChange={e => setF({ ...f, port: e.target.value })} className={`mt-1 ${inp} font-mono`} /></label>
        </div>
        <label className="text-xs text-slate-400">Usuário com sudo<Input value={f.username} onChange={e => setF({ ...f, username: e.target.value })} placeholder="usuário" className={`mt-1 ${inp}`} autoComplete="off" /></label>
        <label className="text-xs text-slate-400">Senha<Input type="password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} className={`mt-1 ${inp}`} autoComplete="new-password" /></label>
      </div>
      <p className="text-[11px] text-slate-500">A senha fica guardada criptografada no cofre do BastiON e serve para o SSH e o sudo.</p>
      <div className="flex gap-2">
        <Button onClick={go} disabled={busy || !f.name || !f.host || !f.username || !f.password} data-testid="nas-add-save">{busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}Testar e adicionar</Button>
        <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

function Overview({ d, onInstall, busy }) {
  const st = d.nas.settings;
  const svcNeed = { smbd: "Windows (SMB)", "nfs-server": "NFS", vsftpd: "FTP", "rtslib-fb-targetctl": "iSCSI", ssh: "SSH/SFTP" };
  return (
    <div className="space-y-4">
      {!d.installed && (
        <div className={`${box} flex flex-wrap items-center gap-3 border-amber-500/40`}>
          <AlertTriangle className="w-5 h-5 text-amber-500" />
          <div className="flex-1 min-w-[16rem] text-sm text-slate-300">O servidor ainda não foi preparado. O BastiON vai instalar o Samba, NFS, vsftpd, targetcli (iSCSI), mdadm, smartmontools e o que mais for preciso. Leva alguns minutos.</div>
          <Button onClick={onInstall} disabled={busy} data-testid="nas-install"><Download className="w-4 h-4 mr-1" />Preparar servidor</Button>
        </div>
      )}
      {d.alerts.length > 0 && (
        <div className={`${box} space-y-1.5`}>
          {d.alerts.map((a, i) => <div key={i} className="flex items-start gap-2 text-sm"><span className={a.level === "crit" ? "text-red-500" : "text-amber-500"}>●</span><span className="text-slate-200">{a.text.replace(`${d.nas.name}: `, "")}</span><span className="ml-auto text-xs text-slate-500 shrink-0">{ago(a.since)}</span></div>)}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className={`${box} space-y-1 text-sm`}>
          <div className="text-xs text-slate-500 mb-1">Servidor</div>
          <div className="text-slate-100">{d.sys.os || d.nas.os}</div>
          <div className="text-slate-400 text-xs">kernel {d.sys.kernel || "—"} · {d.sys.cpus || "?"} CPU · memória {fmt(d.sys.mem_total)} ({fmt(d.sys.mem_avail)} livre)</div>
          <div className="text-slate-400 text-xs">ligado há {d.sys.uptime_s ? upt(d.sys.uptime_s) : "—"} · carga {d.sys.load || "—"}</div>
          <div className="text-slate-400 text-xs font-mono">{(d.ips || []).map(x => x[1]).join("  ")}</div>
        </div>
        <div className={`${box} lg:col-span-2`}>
          <div className="text-xs text-slate-500 mb-2">Serviços</div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(svcNeed).map(([k, l]) => {
              const s = d.services[k];
              return <span key={k} className={`text-xs rounded-full border px-2.5 py-1 ${s === "active" ? "border-emerald-500/40 text-emerald-500" : "border-line text-slate-500"}`}>{l}: {s === "active" ? "ligado" : s ? "desligado" : "—"}</span>;
            })}
          </div>
          <div className="text-[11px] text-slate-500 mt-2">Cada serviço liga sozinho quando alguma pasta, usuário ou LUN usa ele.</div>
        </div>
      </div>
      <div className={box}>
        <div className="text-xs text-slate-500 mb-2">Volumes</div>
        {!d.volumes.length && <div className="text-sm text-slate-400">Nenhum volume ainda — crie um em <b>Discos e RAID</b>.</div>}
        <div className="grid gap-3 md:grid-cols-2">
          {d.volumes.map(v => {
            const [lbl, cls] = VOL_STATE[v.state] || [v.state, "text-slate-400"];
            return (
              <div key={v.name} className="rounded-md border border-line bg-sunken p-3 space-y-2">
                <div className="flex items-baseline gap-2"><span className="font-medium text-slate-100">{v.name}</span><span className="text-xs text-slate-500">{(d.levels || {})[v.level] || v.level} · {v.fs}</span><span className={`ml-auto text-xs font-medium ${cls}`}>{lbl}</span></div>
                {v.usage ? <>
                  <Bar pct={v.usage.pct} warn={st.warn_pct} crit={st.crit_pct} />
                  <div className="text-xs text-slate-400">{fmt(v.usage.used)} usados de {fmt(v.usage.size)} · {fmt(v.usage.avail)} livres ({v.usage.pct}%)</div>
                </> : <div className="text-xs text-red-500">não está montado em {v.mount}</div>}
                {v.md && <div className="text-xs text-slate-400 font-mono">[{v.md.status}] {v.md.members.join(" ")}{v.md.failed?.length ? <span className="text-red-500"> falhou: {v.md.failed.join(" ")}</span> : null}</div>}
                {v.md?.sync && <div className="text-xs text-sky-500">{v.md.sync.kind === "pendente" ? "sincronização na fila" : `${v.md.sync.kind === "recovery" ? "reconstruindo" : "sincronizando"} ${v.md.sync.pct}% — termina em ~${Math.round(v.md.sync.eta_min)} min`}</div>}
              </div>
            );
          })}
        </div>
      </div>
      <DiskTable d={d} />
    </div>
  );
}

function DiskTable({ d, pick, picked, onPick }) {
  const st = d.nas.settings;
  return (
    <div className={`${box} overflow-x-auto`}>
      <div className="text-xs text-slate-500 mb-2">Discos {d.smart_at ? <span>· SMART lido {ago(d.smart_at)}</span> : null}</div>
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-slate-500 text-left">{pick && <th className="w-6" />}<th className="py-1 pr-3">disco</th><th className="pr-3">modelo / serial</th><th className="pr-3 text-right">tamanho</th><th className="pr-3">situação</th><th className="pr-3 text-right">temp.</th><th className="pr-3 text-right">ligado</th><th>saúde</th></tr></thead>
        <tbody>
          {d.disks.map(x => {
            const s = x.smart || {}; const [lbl, cls] = DISK_STATE[x.state] || [x.state, ""];
            const ok = pick && (x.state === "free" || x.state === "dirty");
            const bad = s.passed === false; const warn = s.realloc || s.pending || s.uncorrectable || s.media_errors || s.critical_warning;
            return (
              <tr key={x.path} className="border-t border-line/60">
                {pick && <td><input type="checkbox" disabled={!ok} checked={!!picked[x.path]} onChange={e => onPick(x, e.target.checked)} data-testid={`nas-disk-${x.name}`} /></td>}
                <td className="py-1.5 pr-3 font-mono text-slate-200">{x.path}<span className="text-slate-500 text-xs ml-1">{x.rota ? "HD" : "SSD"}{x.tran ? ` ${x.tran}` : ""}</span></td>
                <td className="pr-3 text-xs text-slate-400">{x.model || "—"}<div className="font-mono text-slate-500">{x.serial}</div></td>
                <td className="pr-3 text-right tabular-nums text-slate-200">{fmt(x.size)}</td>
                <td className="pr-3 text-xs"><span className={cls}>{lbl}</span><div className="text-slate-500">{x.state !== "free" ? x.why : ""}</div></td>
                <td className={`pr-3 text-right tabular-nums ${s.temp >= st.temp_max ? "text-amber-500" : "text-slate-300"}`}>{s.temp != null ? `${s.temp} °C` : "—"}</td>
                <td className="pr-3 text-right tabular-nums text-slate-400 text-xs">{s.hours != null ? `${Math.round(s.hours / 24)} dias` : "—"}</td>
                <td className="text-xs">{!x.smart ? <span className="text-slate-500">{s.standby ? "dormindo" : "sem leitura"}</span> : bad ? <span className="text-red-500 font-medium">FALHANDO</span> : warn ? <span className="text-amber-500">{s.realloc ? `${s.realloc} realocados ` : ""}{s.pending ? `${s.pending} pendentes ` : ""}{s.uncorrectable ? `${s.uncorrectable} incorrigíveis` : ""}{s.media_errors ? `${s.media_errors} erros` : ""}</span> : s.available === false ? <span className="text-slate-500">sem SMART</span> : <span className="text-emerald-500">ok{s.wear_pct != null && s.nvme ? ` · desgaste ${s.wear_pct}%` : ""}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DisksTab({ d, run, busy }) {
  const [picked, setPicked] = useState({});
  const [f, setF] = useState({ name: "", level: "raid1", fs: "xfs", force: false, confirm: "" });
  const [rep, setRep] = useState({});
  const list = d.disks.filter(x => picked[x.path]);
  const dirty = list.some(x => x.state === "dirty");
  const cap = usable(f.level, list.map(x => x.size));
  const minOk = f.level === "single" ? list.length === 1 : list.length >= MIN[f.level] && (f.level !== "raid10" || list.length % 2 === 0);
  const free = d.disks.filter(x => x.state === "free" || x.state === "dirty");
  const create = () => run(() => api.post(`/nas/${d.nas.id}/arrays`, { ...f, disks: list.map(x => x.path) }), () => { setPicked({}); setF({ ...f, name: "", confirm: "" }); });
  return (
    <div className="space-y-4">
      <DiskTable d={d} pick picked={picked} onPick={(x, on) => setPicked({ ...picked, [x.path]: on })} />
      <div className={`${box} space-y-3`} data-testid="nas-raid-form">
        <div className="text-sm font-medium text-slate-100">Criar volume</div>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-xs text-slate-400">Nome do volume<Input value={f.name} onChange={e => setF({ ...f, name: e.target.value.toLowerCase() })} placeholder="dados" className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Tipo<select value={f.level} onChange={e => setF({ ...f, level: e.target.value })} className={`mt-1 w-full ${sel}`}>{LEVELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-xs text-slate-400">Sistema de arquivos<select value={f.fs} onChange={e => setF({ ...f, fs: e.target.value })} className={`mt-1 w-full ${sel}`}><option value="xfs">XFS (arquivos grandes, backup de VM)</option><option value="ext4">ext4</option></select></label>
        </div>
        <div className="text-xs text-slate-400">{LEVELS.find(l => l[0] === f.level)[2]}</div>
        <div className="text-sm text-slate-300">{list.length ? <>Discos: <span className="font-mono">{list.map(x => x.path).join(" ")}</span> → espaço útil <b>{fmt(cap)}</b></> : "Marque na tabela acima os discos livres que entram no volume."}</div>
        {dirty && <label className="flex items-center gap-2 text-xs text-amber-500"><input type="checkbox" checked={f.force} onChange={e => setF({ ...f, force: e.target.checked })} />apagar discos com dados (as partições e os dados deles serão perdidos)</label>}
        {list.length > 0 && <div className="rounded-md border border-red-500/40 p-3 space-y-2">
          <div className="text-xs text-red-500">Tudo o que existe em {list.map(x => `${x.path} (${x.model || "?"} ${x.serial})`).join(", ")} será apagado.</div>
          <label className="text-xs text-slate-400">Digite o nome do volume para confirmar<Input value={f.confirm} onChange={e => setF({ ...f, confirm: e.target.value })} className={`mt-1 ${inp} max-w-xs`} data-testid="nas-raid-confirm" /></label>
        </div>}
        <Button onClick={create} disabled={busy || !f.name || !minOk || f.confirm !== f.name || (dirty && !f.force)} data-testid="nas-raid-create"><HardDrive className="w-4 h-4 mr-1" />Formatar e criar volume</Button>
      </div>
      {d.volumes.length > 0 && <div className={`${box} space-y-3`}>
        <div className="text-sm font-medium text-slate-100">Volumes existentes</div>
        {d.volumes.map(v => (
          <div key={v.name} className="flex flex-wrap items-end gap-3 border-t border-line/60 pt-3 first:border-0 first:pt-0">
            <div className="min-w-[10rem]"><div className="text-slate-100">{v.name}</div><div className="text-xs text-slate-500">{(d.levels || {})[v.level]} · {(VOL_STATE[v.state] || [v.state])[0]}</div></div>
            {!["single", "raid0"].includes(v.level) && <>
              <label className="text-xs text-slate-400">Disco para repor/reserva<select value={rep[v.name]?.disk || ""} onChange={e => setRep({ ...rep, [v.name]: { ...rep[v.name], disk: e.target.value } })} className={`mt-1 block ${sel}`}><option value="">—</option>{free.map(x => <option key={x.path} value={x.path}>{x.path} {fmt(x.size)} {x.serial}</option>)}</select></label>
              <Button variant="outline" size="sm" disabled={busy || !rep[v.name]?.disk} onClick={() => { const c = window.prompt(`Adicionar ${rep[v.name].disk} ao RAID ${v.name}? O disco será apagado. Digite o nome do volume (${v.name}):`); if (c) run(() => api.post(`/nas/${d.nas.id}/arrays/${v.name}/disk`, { disk: rep[v.name].disk, confirm: c, force: true })); }}>Adicionar ao RAID</Button>
            </>}
            <Button variant="ghost" size="sm" className="text-red-500 ml-auto" disabled={busy} onClick={() => { const c = window.prompt(`Remover o volume ${v.name}? TODOS os dados dele serão perdidos. Digite o nome do volume (${v.name}):`); if (c) run(() => api.post(`/nas/${d.nas.id}/arrays/${v.name}/remove`, { confirm: c })); }}><Trash2 className="w-4 h-4 mr-1" />Remover volume</Button>
          </div>
        ))}
        <div className="text-[11px] text-slate-500">Quando um disco do RAID queimar: troque o disco no servidor, clique em Atualizar, escolha o disco novo e use "Adicionar ao RAID". A reconstrução aparece na visão geral.</div>
      </div>}
    </div>
  );
}

const emptyShare = (arr) => ({ name: "", array: arr || "", comment: "", smb: true, recycle: true, rw: [], ro: [], nfs: [] });

function SharesTab({ d, run, busy }) {
  const [list, setList] = useState(d.nas.shares || []);
  const [edit, setEdit] = useState(null);
  useEffect(() => setList(d.nas.shares || []), [d.nas.shares]);
  const users = d.nas.users || [];
  const ip = (d.ips || [])[0]?.[1]?.split("/")[0] || d.nas.host;
  const save = (next) => run(() => api.put(`/nas/${d.nas.id}/shares`, { shares: next }), () => setEdit(null));
  const setPerm = (s, u, v) => ({ ...s, rw: v === "rw" ? [...new Set([...s.rw, u])] : s.rw.filter(x => x !== u), ro: v === "ro" ? [...new Set([...s.ro, u])] : s.ro.filter(x => x !== u) });
  if (!d.volumes.length) return <div className={`${box} text-sm text-slate-400`}>Crie um volume em <b>Discos e RAID</b> antes das pastas.</div>;
  return (
    <div className="space-y-4">
      <div className="flex"><Button size="sm" onClick={() => setEdit({ ...emptyShare(d.volumes[0].name), _new: true })} disabled={busy}><Plus className="w-4 h-4 mr-1" />Nova pasta</Button></div>
      {edit && (
        <div className={`${box} space-y-3`} data-testid="nas-share-form">
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-xs text-slate-400">Nome da pasta<Input value={edit.name} disabled={!edit._new} onChange={e => setEdit({ ...edit, name: e.target.value.toLowerCase() })} placeholder="backups" className={`mt-1 ${inp}`} /></label>
            <label className="text-xs text-slate-400">Volume<select value={edit.array} disabled={!edit._new} onChange={e => setEdit({ ...edit, array: e.target.value })} className={`mt-1 w-full ${sel}`}>{d.volumes.map(v => <option key={v.name} value={v.name}>{v.name}</option>)}</select></label>
            <label className="text-xs text-slate-400">Descrição<Input value={edit.comment} onChange={e => setEdit({ ...edit, comment: e.target.value })} className={`mt-1 ${inp}`} /></label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-slate-300">
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.smb} onChange={e => setEdit({ ...edit, smb: e.target.checked })} />compartilhar para Windows (SMB)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.recycle} onChange={e => setEdit({ ...edit, recycle: e.target.checked })} />lixeira (o que for apagado pelo Windows vai para .lixeira)</label>
          </div>
          <div>
            <div className="text-xs text-slate-500 mb-1">Usuários (SMB, FTP e SFTP)</div>
            {!users.length && <div className="text-xs text-slate-500">Nenhum usuário ainda — crie na aba Usuários.</div>}
            <div className="grid gap-1 sm:grid-cols-2">
              {users.map(u => {
                const v = edit.rw.includes(u.name) ? "rw" : edit.ro.includes(u.name) ? "ro" : "";
                return <label key={u.name} className="flex items-center justify-between gap-2 text-sm text-slate-300 rounded border border-line px-2 py-1">{u.name}
                  <select value={v} onChange={e => setEdit(setPerm(edit, u.name, e.target.value))} className={`${sel} h-7 text-xs`}><option value="">sem acesso</option><option value="ro">só leitura</option><option value="rw">leitura e escrita</option></select></label>;
              })}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 mb-1">NFS (VMware ESXi, Proxmox, Linux) — liberado por IP, sem usuário</div>
            {edit.nfs.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3 mb-1">
                <Input value={c.net} onChange={e => { const n = [...edit.nfs]; n[i] = { ...c, net: e.target.value }; setEdit({ ...edit, nfs: n }); }} placeholder="x.x.x.x ou x.x.x.0/24" className={`${inp} w-52 h-8 font-mono`} />
                <label className="flex items-center gap-1 text-xs text-slate-400"><input type="checkbox" checked={c.rw} onChange={e => { const n = [...edit.nfs]; n[i] = { ...c, rw: e.target.checked }; setEdit({ ...edit, nfs: n }); }} />escrita</label>
                <label className="flex items-center gap-1 text-xs text-slate-400" title="O ESXi e o Proxmox gravam como root: deixe marcado"><input type="checkbox" checked={c.root} onChange={e => { const n = [...edit.nfs]; n[i] = { ...c, root: e.target.checked }; setEdit({ ...edit, nfs: n }); }} />root (ESXi/Proxmox)</label>
                <button className="text-xs text-red-500" onClick={() => setEdit({ ...edit, nfs: edit.nfs.filter((_, k) => k !== i) })}>remover</button>
              </div>
            ))}
            <button className="text-xs text-sky-500" onClick={() => setEdit({ ...edit, nfs: [...edit.nfs, { net: "", rw: true, root: true }] })}>+ liberar IP/rede no NFS</button>
          </div>
          <div className="flex gap-2">
            <Button disabled={busy || !edit.name} onClick={() => { const { _new, ...s } = edit; save(_new ? [...list, s] : list.map(x => x.name === s.name ? s : x)); }} data-testid="nas-share-save">Salvar e aplicar</Button>
            <Button variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
          </div>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map(s => (
          <div key={s.name} className={`${box} space-y-1.5`}>
            <div className="flex items-baseline gap-2"><span className="font-medium text-slate-100">{s.name}</span><span className="text-xs text-slate-500">volume {s.array}{s.comment ? ` · ${s.comment}` : ""}</span>
              <span className="ml-auto flex gap-1"><Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ ...emptyShare(), ...s })}>Editar</Button>
                <Button size="sm" variant="ghost" className="text-red-500" disabled={busy} onClick={() => { if (window.confirm(`Parar de compartilhar a pasta ${s.name}? Os arquivos continuam no volume.`)) save(list.filter(x => x.name !== s.name)); }}><Trash2 className="w-4 h-4" /></Button></span></div>
            <div className="text-xs text-slate-400">escrita: {s.rw.join(", ") || "ninguém"} · leitura: {s.ro.join(", ") || "ninguém"}</div>
            {s.smb && (s.rw.length + s.ro.length > 0) && <div className="text-xs font-mono text-slate-300">Windows: \\{ip}\{s.name}</div>}
            {s.nfs.length > 0 && <div className="text-xs font-mono text-slate-300">NFS: {ip}:/srv/nas/{s.array}/{s.name} <span className="text-slate-500">({s.nfs.map(c => c.net).join(", ")})</span></div>}
            {users.some(u => (u.ftp || u.sftp) && (s.rw.includes(u.name) || s.ro.includes(u.name))) && <div className="text-xs text-slate-400">FTP/SFTP: pasta /{s.name} de cada usuário liberado</div>}
          </div>
        ))}
      </div>
      {!list.length && !edit && <div className="text-sm text-slate-400">Nenhuma pasta ainda.</div>}
    </div>
  );
}

function UsersTab({ d, run, busy }) {
  const [f, setF] = useState({ name: "", password: "", password2: "", ftp: false, sftp: false });
  const users = d.nas.users || [];
  const shares = d.nas.shares || [];
  const add = () => run(() => api.post(`/nas/${d.nas.id}/users`, { name: f.name, password: f.password, ftp: f.ftp, sftp: f.sftp }), () => setF({ name: "", password: "", password2: "", ftp: false, sftp: false }));
  return (
    <div className="space-y-4">
      <div className={`${box} space-y-3 max-w-3xl`} data-testid="nas-user-form">
        <div className="text-sm font-medium text-slate-100">Novo usuário</div>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-xs text-slate-400">Usuário<Input value={f.name} onChange={e => setF({ ...f, name: e.target.value.toLowerCase() })} placeholder="usuário" className={`mt-1 ${inp}`} autoComplete="off" /></label>
          <label className="text-xs text-slate-400">Senha (8+)<Input type="password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} className={`mt-1 ${inp}`} autoComplete="new-password" /></label>
          <label className="text-xs text-slate-400">Repita a senha<Input type="password" value={f.password2} onChange={e => setF({ ...f, password2: e.target.value })} className={`mt-1 ${inp}`} autoComplete="new-password" /></label>
        </div>
        <div className="flex flex-wrap gap-4 text-sm text-slate-300">
          <span className="text-slate-400">Windows (SMB): sempre</span>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.ftp} onChange={e => setF({ ...f, ftp: e.target.checked })} />FTP</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.sftp} onChange={e => setF({ ...f, sftp: e.target.checked })} />SFTP</label>
        </div>
        <p className="text-[11px] text-slate-500">O BastiON não guarda a senha dos usuários do NAS: ela vai direto para o servidor. O usuário não entra no terminal do servidor; o SFTP fica preso nas pastas liberadas.</p>
        <Button disabled={busy || !f.name || f.password.length < 8 || f.password !== f.password2} onClick={add} data-testid="nas-user-add"><Plus className="w-4 h-4 mr-1" />Criar usuário</Button>
      </div>
      <div className={box}>
        {!users.length && <div className="text-sm text-slate-400">Nenhum usuário ainda.</div>}
        {users.map(u => {
          const acc = shares.filter(s => s.rw.includes(u.name) || s.ro.includes(u.name)).map(s => `${s.name} (${s.rw.includes(u.name) ? "escrita" : "leitura"})`);
          return (
            <div key={u.name} className="flex flex-wrap items-center gap-3 border-t border-line/60 py-2 first:border-0">
              <div className="min-w-[10rem]"><div className="text-slate-100">{u.name}</div><div className="text-xs text-slate-500">{acc.join(", ") || "sem pasta liberada"}</div></div>
              <label className="flex items-center gap-1 text-xs text-slate-400"><input type="checkbox" checked={!!u.ftp} disabled={busy} onChange={e => run(() => api.put(`/nas/${d.nas.id}/users/${u.name}`, { name: u.name, ftp: e.target.checked, sftp: !!u.sftp }))} />FTP</label>
              <label className="flex items-center gap-1 text-xs text-slate-400"><input type="checkbox" checked={!!u.sftp} disabled={busy} onChange={e => run(() => api.put(`/nas/${d.nas.id}/users/${u.name}`, { name: u.name, ftp: !!u.ftp, sftp: e.target.checked }))} />SFTP</label>
              <span className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => { const p = window.prompt(`Nova senha para ${u.name} (8+ caracteres):`); if (p) run(() => api.post(`/nas/${d.nas.id}/users/${u.name}/password`, { password: p })); }}><KeyRound className="w-4 h-4 mr-1" />Senha</Button>
                <Button size="sm" variant="ghost" className="text-red-500" disabled={busy} onClick={() => { if (window.confirm(`Apagar o usuário ${u.name}? Os arquivos dele continuam nas pastas.`)) run(() => api.delete(`/nas/${d.nas.id}/users/${u.name}`)); }}><Trash2 className="w-4 h-4" /></Button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function IscsiTab({ d, run, busy }) {
  const [list, setList] = useState(d.nas.iscsi || []);
  const [f, setF] = useState({ name: "", array: d.volumes[0]?.name || "", size_gb: 100, open: false, initiators: "" });
  useEffect(() => setList(d.nas.iscsi || []), [d.nas.iscsi]);
  const ip = (d.ips || [])[0]?.[1]?.split("/")[0] || d.nas.host;
  const iqn = (n) => `iqn.2026-12.br.bastion.${(d.nas.host || "nas").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}:${n}`;
  const save = (luns, del = {}) => run(() => api.put(`/nas/${d.nas.id}/iscsi`, { luns, delete_data: del }));
  if (!d.volumes.length) return <div className={`${box} text-sm text-slate-400`}>Crie um volume em <b>Discos e RAID</b> antes do iSCSI.</div>;
  const add = () => save([...list, { name: f.name, array: f.array, size_gb: Number(f.size_gb), open: f.open, initiators: f.initiators.split(/[\s,]+/).filter(Boolean) }]);
  return (
    <div className="space-y-4">
      <div className={`${box} space-y-3 max-w-3xl`}>
        <div className="text-sm font-medium text-slate-100">Novo LUN (disco em bloco para ESXi/Proxmox)</div>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-xs text-slate-400">Nome<Input value={f.name} onChange={e => setF({ ...f, name: e.target.value.toLowerCase() })} placeholder="datastore01" className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Volume<select value={f.array} onChange={e => setF({ ...f, array: e.target.value })} className={`mt-1 w-full ${sel}`}>{d.volumes.map(v => <option key={v.name} value={v.name}>{v.name} ({fmt(v.usage?.avail)} livres)</option>)}</select></label>
          <label className="text-xs text-slate-400">Tamanho (GB)<Input type="number" min={1} value={f.size_gb} onChange={e => setF({ ...f, size_gb: e.target.value })} className={`mt-1 ${inp}`} /></label>
        </div>
        <label className="text-xs text-slate-400 block">IQN dos iniciadores que podem usar (um por linha — no ESXi: Armazenamento › Adaptadores › iSCSI Software)
          <textarea value={f.initiators} disabled={f.open} onChange={e => setF({ ...f, initiators: e.target.value })} rows={2} placeholder="iqn.1998-01.com.vmware:NOME DO EQUIPAMENTO-00000000" className="mt-1 w-full rounded-md border border-line bg-sunken p-2 text-xs font-mono text-slate-200" /></label>
        <label className="flex items-center gap-2 text-xs text-amber-500"><input type="checkbox" checked={f.open} onChange={e => setF({ ...f, open: e.target.checked })} />qualquer iniciador pode usar (só em rede isolada de storage)</label>
        <p className="text-[11px] text-slate-500">O disco é um arquivo dentro do volume (cresce conforme o uso). O tamanho não muda depois de criado.</p>
        <Button disabled={busy || !f.name || !(Number(f.size_gb) > 0) || (!f.open && !f.initiators.trim())} onClick={add}><Plus className="w-4 h-4 mr-1" />Criar LUN</Button>
      </div>
      {list.map(l => (
        <div key={l.name} className={`${box} space-y-1`}>
          <div className="flex items-baseline gap-2"><span className="font-medium text-slate-100">{l.name}</span><span className="text-xs text-slate-500">{l.size_gb} GB · volume {l.array}</span>
            <Button size="sm" variant="ghost" className="ml-auto text-red-500" disabled={busy} onClick={() => {
              if (!window.confirm(`Remover o LUN ${l.name}? Os servidores que usam ele perdem o disco.`)) return;
              const del = window.confirm("Apagar também os dados do LUN? (OK = apagar o arquivo; Cancelar = manter o arquivo no volume)");
              save(list.filter(x => x.name !== l.name), { [l.name]: del });
            }}><Trash2 className="w-4 h-4" /></Button></div>
          <div className="text-xs font-mono text-slate-300">alvo: {iqn(l.name)}</div>
          <div className="text-xs font-mono text-slate-300">portal: {ip}:3260</div>
          <div className="text-xs text-slate-400">{l.open ? "qualquer iniciador" : `liberado para: ${l.initiators.join(", ")}`}</div>
        </div>
      ))}
    </div>
  );
}

function CleanupTab({ d, run, busy }) {
  const [rules, setRules] = useState(d.nas.cleanup || []);
  const [prev, setPrev] = useState({});
  useEffect(() => setRules(d.nas.cleanup || []), [d.nas.cleanup]);
  const shares = d.nas.shares || [];
  if (!shares.length) return <div className={`${box} text-sm text-slate-400`}>Crie uma pasta antes de configurar a limpeza.</div>;
  const upd = (i, k, v) => setRules(rules.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const preview = async (r, i) => {
    try { const x = await api.post(`/nas/${d.nas.id}/cleanup/preview`, r); setPrev({ ...prev, [i]: x.data }); }
    catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className="space-y-4">
      <div className={`${box} space-y-3`}>
        <div className="text-sm font-medium text-slate-100">Apagar arquivos antigos (todo dia às 03:30)</div>
        {rules.map((r, i) => (
          <div key={r.id || i} className="flex flex-wrap items-end gap-3 border-t border-line/60 pt-3 first:border-0 first:pt-0">
            <label className="text-xs text-slate-400">Pasta<select value={r.share} onChange={e => upd(i, "share", e.target.value)} className={`mt-1 block ${sel}`}>{shares.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}</select></label>
            <label className="text-xs text-slate-400">Subpasta (opcional)<Input value={r.sub || ""} onChange={e => upd(i, "sub", e.target.value)} placeholder="ex.: olt ou .lixeira" className={`mt-1 ${inp} w-40 h-9`} /></label>
            <label className="text-xs text-slate-400">Mais de (dias)<Input type="number" min={1} value={r.days} onChange={e => upd(i, "days", Number(e.target.value))} className={`mt-1 ${inp} w-24 h-9`} /></label>
            <label className="text-xs text-slate-400">Só arquivos (opcional)<Input value={r.pattern || ""} onChange={e => upd(i, "pattern", e.target.value)} placeholder="*.bak" className={`mt-1 ${inp} w-28 h-9 font-mono`} /></label>
            <label className="flex items-center gap-1 text-xs text-slate-400 pb-2"><input type="checkbox" checked={!!r.empty_dirs} onChange={e => upd(i, "empty_dirs", e.target.checked)} />apagar pastas vazias</label>
            <label className="flex items-center gap-1 text-xs text-slate-400 pb-2"><input type="checkbox" checked={r.on !== false} onChange={e => upd(i, "on", e.target.checked)} />ativa</label>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => preview(r, i)}>Prever</Button>
            {prev[i] && <span className="text-xs text-slate-300 pb-2">apagaria {prev[i].files} arquivo(s), {fmt(prev[i].bytes)}</span>}
            <button className="text-xs text-red-500 pb-2 ml-auto" onClick={() => setRules(rules.filter((_, j) => j !== i))}>remover</button>
          </div>
        ))}
        <button className="text-xs text-sky-500" onClick={() => setRules([...rules, { share: shares[0].name, sub: "", days: 30, pattern: "", empty_dirs: true, on: true }])}>+ regra</button>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => run(() => api.put(`/nas/${d.nas.id}/cleanup`, { rules }))}>Salvar e aplicar</Button>
          <Button variant="outline" disabled={busy || !(d.nas.cleanup || []).length} onClick={() => { if (window.confirm("Rodar a limpeza agora? Os arquivos que batem com as regras serão apagados.")) run(() => api.post(`/nas/${d.nas.id}/cleanup/run`)); }}>Rodar agora</Button>
        </div>
        <p className="text-[11px] text-slate-500">Conta a data de modificação do arquivo. Use "Prever" antes de salvar para ver quanto seria apagado. Para esvaziar a lixeira do Windows, use a subpasta .lixeira.</p>
      </div>
    </div>
  );
}

function JobsTab({ d, current }) {
  const [jobs, setJobs] = useState([]);
  const [open, setOpen] = useState(null);
  useEffect(() => { api.get(`/nas/${d.nas.id}/jobs`).then(r => setJobs(r.data)).catch(() => {}); }, [d.nas.id, current]);
  return (
    <div className="space-y-3">
      {open && <JobView key={open} jid={open} />}
      <div className={box}>
        {!jobs.length && <div className="text-sm text-slate-400">Nenhuma tarefa ainda.</div>}
        {jobs.map(j => (
          <button key={j.id} onClick={() => setOpen(j.id)} className="w-full flex items-center gap-2 text-left text-sm border-t border-line/60 py-1.5 first:border-0 hover:bg-slate-500/10 rounded px-1">
            {j.state === "running" ? <Loader2 className="w-4 h-4 animate-spin text-sky-500" /> : j.state === "ok" ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <XCircle className="w-4 h-4 text-red-500" />}
            <span className="text-slate-200">{j.label}</span><span className="ml-auto text-xs text-slate-500">{j.by} · {new Date(j.started_at).toLocaleString("pt-BR")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SettingsTab({ d, onSaved, onRemoved, run }) {
  const n = d.nas;
  const [f, setF] = useState({ name: n.name, host: n.host, port: n.port, username: n.username, password: "", ...n.settings });
  const [busy, setBusy] = useState(false);
  const save = async (extra = {}) => {
    setBusy(true);
    try {
      const r = await api.put(`/nas/${n.id}`, { name: f.name, host: f.host, port: Number(f.port), username: f.username, password: f.password || null, ...extra,
        settings: { workgroup: f.workgroup, ftp_tls: f.ftp_tls, warn_pct: Number(f.warn_pct), crit_pct: Number(f.crit_pct), temp_max: Number(f.temp_max), alerts: f.alerts !== false } });
      toast.success("Salvo"); setF({ ...f, password: "" }); onSaved(r.data.job_id);
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4 max-w-3xl">
      <div className={`${box} space-y-3`}>
        <div className="text-sm font-medium text-slate-100">Acesso ao servidor</div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs text-slate-400">Nome<Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={`mt-1 ${inp}`} /></label>
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <label className="text-xs text-slate-400">IP<Input value={f.host} onChange={e => setF({ ...f, host: e.target.value })} className={`mt-1 ${inp} font-mono`} /></label>
            <label className="text-xs text-slate-400">Porta<Input value={f.port} onChange={e => setF({ ...f, port: e.target.value })} className={`mt-1 ${inp} font-mono`} /></label>
          </div>
          <label className="text-xs text-slate-400">Usuário com sudo<Input value={f.username} onChange={e => setF({ ...f, username: e.target.value })} className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Nova senha (deixe vazio para manter)<Input type="password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} className={`mt-1 ${inp}`} autoComplete="new-password" /></label>
        </div>
        <div className="text-xs text-slate-500">sudo: {n.sudo === "root" ? "entra como root" : n.sudo === "nopass" ? "sem senha" : "com senha"} · chave SSH do servidor: <span className="font-mono">{n.hostkey}</span></div>
      </div>
      <div className={`${box} space-y-3`}>
        <div className="text-sm font-medium text-slate-100">Compartilhamento e alertas</div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs text-slate-400">Grupo de trabalho do Windows<Input value={f.workgroup} onChange={e => setF({ ...f, workgroup: e.target.value.toUpperCase() })} className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Criptografia do FTP<select value={f.ftp_tls} onChange={e => setF({ ...f, ftp_tls: e.target.value })} className={`mt-1 w-full ${sel}`}><option value="optional">opcional (aceita FTP e FTPS)</option><option value="required">obrigatória (só FTPS)</option><option value="off">desligada (só FTP)</option></select></label>
          <label className="text-xs text-slate-400">Avisar com volume em (%)<Input type="number" value={f.warn_pct} onChange={e => setF({ ...f, warn_pct: e.target.value })} className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Crítico com volume em (%)<Input type="number" value={f.crit_pct} onChange={e => setF({ ...f, crit_pct: e.target.value })} className={`mt-1 ${inp}`} /></label>
          <label className="text-xs text-slate-400">Temperatura máxima do disco (°C)<Input type="number" value={f.temp_max} onChange={e => setF({ ...f, temp_max: e.target.value })} className={`mt-1 ${inp}`} /></label>
          <label className="flex items-center gap-2 text-sm text-slate-300 pt-5"><input type="checkbox" checked={f.alerts !== false} onChange={e => setF({ ...f, alerts: e.target.checked })} />mandar alertas (Telegram)</label>
        </div>
        <p className="text-[11px] text-slate-500">Alerta quando um RAID degrada, um disco dá erro de SMART ou esquenta, um volume enche, um serviço para ou o servidor some. Avisa de novo quando normaliza.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => save()} data-testid="nas-settings-save">Salvar</Button>
        <Button variant="outline" disabled={busy} onClick={() => { if (window.confirm("Aceitar a chave SSH nova do servidor? Faça isso só se você reinstalou o Debian.")) save({ accept_new_key: true }); }}>Aceitar a chave nova</Button>
        <Button variant="ghost" className="text-red-500 ml-auto" disabled={busy} onClick={async () => {
          if (!window.confirm(`Tirar ${n.name} do BastiON? Nada é apagado no servidor: as pastas e os dados continuam funcionando.`)) return;
          try { await api.delete(`/nas/${n.id}`); onRemoved(); } catch (e) { toast.error(formatApiError(e)); }
        }}><Trash2 className="w-4 h-4 mr-1" />Tirar do BastiON</Button>
      </div>
    </div>
  );
}

const TABS = [["geral", "Visão geral"], ["discos", "Discos e RAID"], ["pastas", "Pastas"], ["usuarios", "Usuários"], ["iscsi", "iSCSI"], ["limpeza", "Limpeza"], ["tarefas", "Tarefas"], ["ajustes", "Ajustes"]];

export default function Nas() {
  const active = usePageActive();
  const [list, setList] = useState(null);
  const [selId, setSelId] = useState(() => localStorage.getItem("bastion_nas_sel") || "");
  const [d, setD] = useState(null);
  const [tab, setTab] = useState("geral");
  const [adding, setAdding] = useState(false);
  const [job, setJob] = useState(null);
  const [reading, setReading] = useState(false);

  const loadList = useCallback(async () => {
    try { const r = await api.get("/nas"); setList(r.data); return r.data; } catch (e) { toast.error(formatApiError(e)); return []; }
  }, []);
  const loadD = useCallback(async (id) => {
    if (!id) return;
    try { const r = await api.get(`/nas/${id}`); setD(r.data); if (r.data.running && !job) setJob(r.data.running.id); } catch { setD(null); }
  }, [job]);
  useEffect(() => { loadList().then(l => { if (l.length && !l.find(x => x.id === selId)) setSelId(l[0].id); }); }, []); // eslint-disable-line
  useEffect(() => { if (selId) { localStorage.setItem("bastion_nas_sel", selId); setD(null); setJob(null); loadD(selId); } }, [selId]); // eslint-disable-line
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") { loadList(); if (!job) loadD(selId); } }, 30000);
    return () => clearInterval(t);
  }, [active, selId, job, loadList, loadD]);

  const run = async (fn, ok) => {
    try { const r = await fn(); if (r.data?.job_id) setJob(r.data.job_id); ok && ok(); }
    catch (e) { toast.error(formatApiError(e)); }
  };
  const refresh = async () => {
    setReading(true);
    try { const r = await api.post(`/nas/${selId}/refresh`); setD(r.data); loadList(); } catch (e) { toast.error(formatApiError(e)); } finally { setReading(false); }
  };
  const busy = !!job;
  const sum = useMemo(() => (list || []).find(x => x.id === selId), [list, selId]);

  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="nas-page">
      <div className="flex flex-wrap items-center gap-3">
        <HardDrive className="w-5 h-5 text-slate-400" />
        <h1 className="text-xl font-semibold text-slate-100">NAS</h1>
        <span className="text-xs text-slate-500">servidores de arquivos montados e cuidados pelo BastiON</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAdding(true)} data-testid="nas-add-btn"><Plus className="w-4 h-4 mr-1" />Adicionar servidor</Button>
      </div>
      {adding && <AddForm onCancel={() => setAdding(false)} onAdded={(n) => { setAdding(false); loadList(); setSelId(n.id); }} />}
      {list && !list.length && !adding && (
        <div className={`${box} text-sm text-slate-300 space-y-2 max-w-2xl`}>
          <div className="font-medium text-slate-100">Como funciona</div>
          <div>Instale um Debian limpo no servidor que tem os HDs, com SSH e um usuário com sudo. Adicione ele aqui. O BastiON instala os programas, monta o RAID nos HDs vazios e cria as pastas para Windows (SMB), VMware/Proxmox (NFS e iSCSI) e FTP/SFTP.</div>
          <div>Ele também lê a saúde dos HDs (SMART), o RAID e o espaço a cada 5 minutos e avisa no Telegram.</div>
        </div>
      )}
      {list && list.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {list.map(n => {
            const bad = n.alerts.some(a => a.level === "crit") || n.error; const warn = n.alerts.length;
            const vol = n.volumes.reduce((a, v) => ({ s: a.s + (v.usage?.size || 0), u: a.u + (v.usage?.used || 0) }), { s: 0, u: 0 });
            return (
              <button key={n.id} onClick={() => { setSelId(n.id); setTab("geral"); }} className={`text-left rounded-lg border px-3 py-2 min-w-[12rem] ${n.id === selId ? "border-sky-500/60 bg-sky-500/10" : "border-line bg-panel hover:bg-slate-500/10"}`}>
                <div className="flex items-center gap-2"><span className={bad ? "text-red-500" : warn ? "text-amber-500" : "text-emerald-500"}>●</span><span className="font-medium text-slate-100">{n.name}</span></div>
                <div className="text-xs text-slate-500 font-mono">{n.host}</div>
                <div className="text-xs text-slate-400">{n.error ? "sem acesso" : !n.installed ? "não preparado" : vol.s ? `${fmt(vol.u)} de ${fmt(vol.s)}` : "sem volume"}{warn ? ` · ${warn} alerta(s)` : ""}</div>
              </button>
            );
          })}
        </div>
      )}
      {d && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-line">
            {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm border-b-2 -mb-px ${tab === k ? "border-sky-500 text-slate-100" : "border-transparent text-slate-400 hover:text-slate-200"}`}>{l}</button>)}
            <span className="ml-auto text-xs text-slate-500 pb-1">{d.error ? <span className="text-red-500">{d.error.slice(0, 120)}</span> : `lido ${ago(d.at)}`}</span>
            <Button size="sm" variant="ghost" disabled={reading || busy} onClick={refresh} className="mb-1"><RefreshCw className={`w-4 h-4 mr-1 ${reading ? "animate-spin" : ""}`} />Atualizar</Button>
          </div>
          {job && <JobView key={job} jid={job} onDone={(j) => { if (j.state === "ok") toast.success(`${j.label}: concluída`); else toast.error(`${j.label}: falhou — veja o registro`); setTimeout(() => { setJob(null); loadD(selId); loadList(); }, 600); }} />}
          {tab === "geral" && <Overview d={d} busy={busy} onInstall={() => run(() => api.post(`/nas/${selId}/install`))} />}
          {tab === "discos" && <DisksTab d={d} run={run} busy={busy || !d.installed} />}
          {tab === "pastas" && <SharesTab d={d} run={run} busy={busy} />}
          {tab === "usuarios" && <UsersTab d={d} run={run} busy={busy || !d.installed} />}
          {tab === "iscsi" && <IscsiTab d={d} run={run} busy={busy} />}
          {tab === "limpeza" && <CleanupTab d={d} run={run} busy={busy} />}
          {tab === "tarefas" && <JobsTab d={d} current={job} />}
          {tab === "ajustes" && <SettingsTab key={d.nas.id} d={d} run={run} onSaved={(jid) => { if (jid) setJob(jid); loadD(selId); loadList(); }} onRemoved={() => { setD(null); setSelId(""); localStorage.removeItem("bastion_nas_sel"); loadList().then(l => l[0] && setSelId(l[0].id)); }} />}
        </>
      )}
      {sum && !d && <div className="text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />carregando {sum.name}…</div>}
    </div>
  );
}
