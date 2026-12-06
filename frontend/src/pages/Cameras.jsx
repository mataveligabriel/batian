import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Cctv, Plus, Pencil, Trash2, Loader2, Send, ScanEye, Undo2, Eraser, Upload, Footprints, Timer, WifiOff, Wifi, ShieldCheck, ShieldOff, Settings2, Images, X } from "lucide-react";
import { OpsPicker } from "@/components/OpsPicker";

// Câmeras com IA: imagem ao vivo, zona vigiada, pessoa passando ou parada, aviso no Telegram com foto.
const KIND = {
  passage: { label: "Passou na frente", icon: Footprints, tone: "text-sky-300 border-sky-500/40 bg-sky-500/10" },
  loiter: { label: "Parada muito tempo", icon: Timer, tone: "text-amber-200 border-amber-500/40 bg-amber-500/10" },
  offline: { label: "Câmera sem imagem", icon: WifiOff, tone: "text-red-300 border-red-500/40 bg-red-500/10" },
  online: { label: "Câmera voltou", icon: Wifi, tone: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10" },
};
const DAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
const SENS = [[0.6, "Baixa (menos alarmes falsos)"], [0.45, "Média"], [0.3, "Alta (pega mais, erra mais)"]];
const EMPTY = { name: "", location: "", url: "", username: "", password: "", enabled: true, armed: true, fps: 2, zone: [], tags: [],
  rules: { passage: true, loiter_s: 120, cooldown_s: 120, min_conf: 0.45, min_height: 0.08 },
  schedule: { mode: "always", start: "18:00", end: "06:00", days: [0, 1, 2, 3, 4, 5, 6] }, telegram: { enabled: true, chat_id: "" } };
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}` : `${s} s`);
const when = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${d.toLocaleTimeString("pt-BR")}`; };

// imagem que precisa do login (o <img> não manda o token): busca como blob e troca de tempos em tempos
function useAuthImage(url, everyMs) {
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!url) { setSrc(null); return undefined; }
    let alive = true, timer = null, cur = null;
    const tick = async () => {
      try {
        const r = await api.get(url, { responseType: "blob" });
        if (!alive) return;
        const u = URL.createObjectURL(r.data);
        setSrc(u); setErr("");
        if (cur) URL.revokeObjectURL(cur);
        cur = u;
      } catch (e) { if (alive) setErr(e?.response?.status === 503 ? "sem imagem agora" : "falhou"); }
      if (alive && everyMs && !document.hidden) timer = setTimeout(tick, everyMs);
      else if (alive && everyMs) timer = setTimeout(tick, everyMs * 3);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); if (cur) URL.revokeObjectURL(cur); };
  }, [url, everyMs]);
  return { src, err };
}

function StateChip({ c }) {
  const st = c.status?.state;
  const map = { online: ["online", "border-emerald-500/40 text-emerald-300", "bg-emerald-400"], offline: ["sem imagem", "border-red-500/40 text-red-300", "bg-red-400"],
    starting: ["conectando", "border-line text-slate-300", "bg-slate-400"], disabled: ["desligada", "border-line text-slate-400", "bg-slate-500"] };
  const [l, cls, dot] = map[st] || map.starting;
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${cls}`}><i className={`w-1.5 h-1.5 rounded-full ${dot}`} />{l}</span>;
}

export function CameraTile({ c, canEdit, onEdit, onArm, onOpen, onTgTest }) {
  const live = c.enabled && c.status?.state === "online";
  const img = useAuthImage(live ? `/cameras/${c.id}/snapshot` : null, 1500);
  const st = c.status || {};
  return (
    <article className="rounded-2xl border border-line bg-surface overflow-hidden flex flex-col" data-testid={`camera-${c.id}`}>
      <button onClick={() => onOpen(c)} className="relative aspect-video bg-sunken grid place-items-center group" aria-label={`Ver ${c.name} em tela grande`}>
        {img.src ? <img src={img.src} alt={`Imagem ao vivo de ${c.name}`} className="w-full h-full object-cover" />
          : <div className="text-xs text-slate-500 flex flex-col items-center gap-1"><Cctv className="w-7 h-7" />{!c.enabled ? "Câmera desligada" : st.state === "offline" ? (st.error || "sem imagem") : "conectando…"}</div>}
        {st.people > 0 && <span className="absolute top-2 left-2 rounded-md bg-red-600/90 text-white text-xs px-2 py-0.5">{st.people} pessoa{st.people > 1 ? "s" : ""}{st.present_s ? ` · ${dur(st.present_s)}` : ""}</span>}
        {live && <span className="absolute top-2 right-2 rounded-md bg-black/60 text-white text-[11px] px-1.5 py-0.5 flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />ao vivo</span>}
      </button>
      <div className="p-3 flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0"><div className="font-semibold text-slate-100 truncate">{c.name}</div>{c.location && <div className="text-xs text-slate-400 truncate">{c.location}</div>}</div>
          <div className="ml-auto"><StateChip c={c} /></div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-400">
          {c.rules.passage && <span className="rounded border border-line px-1.5 py-0.5">passagem</span>}
          {c.rules.loiter_s > 0 && <span className="rounded border border-line px-1.5 py-0.5">parada &gt; {dur(c.rules.loiter_s)}</span>}
          {c.schedule.mode === "window" && <span className="rounded border border-line px-1.5 py-0.5">{c.schedule.start}–{c.schedule.end}</span>}
          {c.zone?.length >= 3 && <span className="rounded border border-line px-1.5 py-0.5">zona desenhada</span>}
          {c.telegram.enabled && <span className="rounded border border-line px-1.5 py-0.5">Telegram</span>}
        </div>
        <div className="flex items-center gap-2 pt-1">
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <Switch checked={c.armed} disabled={!canEdit} onCheckedChange={(v) => onArm(c, v)} data-testid={`camera-arm-${c.id}`} />
            {c.armed ? <><ShieldCheck className="w-4 h-4 text-emerald-300" />Vigiando</> : <><ShieldOff className="w-4 h-4 text-slate-400" />Desarmada</>}
          </label>
          {canEdit && <div className="ml-auto flex gap-1">
            <Button size="icon" variant="ghost" title="Mandar foto de teste no Telegram" onClick={() => onTgTest(c)} disabled={!live}><Send className="w-4 h-4" /></Button>
            <Button size="icon" variant="ghost" title="Editar" onClick={() => onEdit(c)} data-testid={`camera-edit-${c.id}`}><Pencil className="w-4 h-4" /></Button>
          </div>}
        </div>
      </div>
    </article>
  );
}

// zona vigiada: clique na imagem para marcar os cantos; vale onde os pés da pessoa pisam
export function ZoneEditor({ image, zone, onChange }) {
  const ref = useRef(null);
  const add = (e) => {
    const r = ref.current.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * 1000) / 1000, y = Math.round(((e.clientY - r.top) / r.height) * 1000) / 1000;
    if (zone.length < 24) onChange([...zone, [x, y]]);
  };
  const pts = zone.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
  return (
    <div>
      <div ref={ref} onClick={add} className="relative rounded-lg overflow-hidden border border-line cursor-crosshair select-none" role="img" aria-label="Clique para marcar a zona vigiada">
        <img src={image} alt="Quadro da câmera" className="w-full block pointer-events-none" />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
          {zone.length >= 3 && <polygon points={pts} fill="rgb(56 189 248 / 0.18)" stroke="rgb(56 189 248)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />}
          {zone.length > 0 && zone.length < 3 && <polyline points={pts} fill="none" stroke="rgb(56 189 248)" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
        </svg>
        {zone.map(([x, y], i) => <span key={i} className="absolute w-2.5 h-2.5 -ml-[5px] -mt-[5px] rounded-full bg-sky-400 ring-2 ring-black/40" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />)}
      </div>
      <div className="flex items-center gap-2 mt-2 text-xs text-slate-400">
        <span>{zone.length >= 3 ? `Zona com ${zone.length} pontos.` : zone.length ? "Marque pelo menos 3 pontos." : "Sem zona: vigia o quadro inteiro. Clique na imagem para marcar só uma área (calçada, portão, corredor)."}</span>
        <Button type="button" size="sm" variant="ghost" className="ml-auto h-7" disabled={!zone.length} onClick={() => onChange(zone.slice(0, -1))}><Undo2 className="w-3.5 h-3.5 mr-1" />Desfazer</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7" disabled={!zone.length} onClick={() => onChange([])}><Eraser className="w-3.5 h-3.5 mr-1" />Limpar</Button>
      </div>
    </div>
  );
}

const Field = ({ label, hint, children }) => (
  <label className="block"><span className="text-xs text-slate-400">{label}</span><div className="mt-1">{children}</div>{hint && <span className="text-[11px] text-slate-500">{hint}</span>}</label>
);

export function CameraDialog({ open, onOpenChange, cam, isAdmin, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [frame, setFrame] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setF(cam ? { ...EMPTY, ...cam, password: "" } : EMPTY); setFrame(null); } }, [open, cam]);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const setR = (k, v) => setF(p => ({ ...p, rules: { ...p.rules, [k]: v } }));
  const setS = (k, v) => setF(p => ({ ...p, schedule: { ...p.schedule, [k]: v } }));
  const setT = (k, v) => setF(p => ({ ...p, telegram: { ...p.telegram, [k]: v } }));
  const test = async () => {
    setTesting(true);
    try {
      const { data } = await api.post("/cameras/test", { url: f.url, username: f.username, password: f.password, id: cam?.id });
      if (data.ok) { setFrame(data.image); toast.success(`Imagem recebida (${data.w}×${data.h})`); } else toast.error(`Não veio imagem: ${data.error}`);
    } catch (e) { toast.error(formatApiError(e)); } finally { setTesting(false); }
  };
  const save = async () => {
    setSaving(true);
    try {
      const body = { ...f, rules: { ...f.rules, loiter_s: Number(f.rules.loiter_s) || 0, cooldown_s: Number(f.rules.cooldown_s) || 120 } };
      if (!body.password) delete body.password;
      delete body.status; delete body.has_password;
      if (cam) await api.put(`/cameras/${cam.id}`, body); else await api.post("/cameras", body);
      toast.success(cam ? "Câmera salva" : "Câmera adicionada"); onSaved(); onOpenChange(false);
    } catch (e) { toast.error(formatApiError(e)); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!cam || !window.confirm(`Remover a câmera ${cam.name}?`)) return;
    try { await api.delete(`/cameras/${cam.id}`); toast.success("Câmera removida"); onSaved(); onOpenChange(false); } catch (e) { toast.error(formatApiError(e)); }
  };
  const loiterMin = f.rules.loiter_s ? Math.round(f.rules.loiter_s / 60 * 10) / 10 : 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto bg-surface border-line">
        <DialogHeader><DialogTitle>{cam ? `Editar ${cam.name}` : "Nova câmera"}</DialogTitle></DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Nome"><Input value={f.name} onChange={e => set("name", e.target.value)} placeholder="NOME DA CÂMERA" data-testid="cam-name" /></Field>
          <Field label="Local (opcional)"><Input value={f.location} onChange={e => set("location", e.target.value)} placeholder="ex.: POP, portão, sala de equipamentos" /></Field>
          <div className="sm:col-span-2"><Field label="Endereço do vídeo" hint="Prefira o substream (menos peso): Intelbras/Dahua rtsp://x.x.x.x:554/cam/realmonitor?channel=1&subtype=1 · Hikvision rtsp://x.x.x.x:554/Streaming/Channels/102 · também http(s) MJPEG e rtmp.">
            <Input value={f.url} onChange={e => set("url", e.target.value)} placeholder="rtsp://x.x.x.x:554/..." className="font-mono" data-testid="cam-url" /></Field></div>
          <Field label="Usuário"><Input value={f.username} onChange={e => set("username", e.target.value)} autoComplete="off" /></Field>
          <Field label="Senha" hint={cam?.has_password ? "Em branco mantém a senha guardada (cifrada)." : "Guardada cifrada; nunca aparece de novo."}>
            <Input type="password" value={f.password} onChange={e => set("password", e.target.value)} autoComplete="new-password" placeholder={cam?.has_password ? "•••••• (mantida)" : ""} /></Field>
        </div>

        <div className="mt-2">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-sm font-medium text-slate-100">Zona vigiada</span>
            <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={test} disabled={testing || !f.url} data-testid="cam-test">
              {testing ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <ScanEye className="w-4 h-4 mr-1.5" />}Testar e pegar imagem</Button>
          </div>
          {frame ? <ZoneEditor image={frame} zone={f.zone || []} onChange={z => set("zone", z)} />
            : <div className="rounded-lg border border-dashed border-line p-4 text-sm text-slate-400">Clique em <b>Testar e pegar imagem</b> para conferir o vídeo e desenhar a área vigiada.{f.zone?.length >= 3 && " (Esta câmera já tem zona marcada.)"}</div>}
        </div>

        <div className="grid sm:grid-cols-2 gap-x-4 gap-y-3 mt-3">
          <div className="sm:col-span-2 text-sm font-medium text-slate-100">Alarmes</div>
          <label className="flex items-center gap-2 text-sm text-slate-200"><Switch checked={f.rules.passage} onCheckedChange={v => setR("passage", v)} />Avisar quando alguém passar na frente</label>
          <Field label="Avisar se alguém ficar parado mais de (minutos, 0 = não)"><Input type="number" min="0" step="0.5" value={loiterMin} onChange={e => setR("loiter_s", Math.round(Number(e.target.value || 0) * 60))} /></Field>
          <Field label="Intervalo mínimo entre avisos (minutos)" hint="Evita uma mensagem por segundo quando tem gente passando o tempo todo.">
            <Input type="number" min="0.5" step="0.5" value={Math.round(f.rules.cooldown_s / 60 * 10) / 10} onChange={e => setR("cooldown_s", Math.max(10, Math.round(Number(e.target.value || 2) * 60)))} /></Field>
          <Field label="Sensibilidade"><select value={f.rules.min_conf} onChange={e => setR("min_conf", Number(e.target.value))} className="w-full h-9 rounded-md bg-sunken border border-line px-2 text-sm text-slate-100">
            {SENS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Tamanho mínimo da pessoa (% da altura do quadro)" hint="Aumente para ignorar quem passa longe, no fundo da imagem.">
            <Input type="number" min="2" max="90" value={Math.round(f.rules.min_height * 100)} onChange={e => setR("min_height", Math.max(0.02, Math.min(0.9, Number(e.target.value || 8) / 100)))} /></Field>
          <Field label="Análises por segundo" hint="2 é suficiente; mais gasta CPU do servidor.">
            <Input type="number" min="0.5" max="5" step="0.5" value={f.fps} onChange={e => set("fps", Number(e.target.value || 2))} /></Field>

          <div className="sm:col-span-2 text-sm font-medium text-slate-100 mt-1">Horário de vigilância</div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
            {[["always", "Sempre"], ["window", "Só num horário"]].map(([v, l]) => <button key={v} type="button" onClick={() => setS("mode", v)}
              className={`h-8 px-3 rounded-md text-sm border ${f.schedule.mode === v ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`}>{l}</button>)}
            {f.schedule.mode === "window" && <>
              <Input type="time" value={f.schedule.start} onChange={e => setS("start", e.target.value)} className="w-28 h-8" aria-label="Início" />
              <span className="text-slate-400 text-sm">até</span>
              <Input type="time" value={f.schedule.end} onChange={e => setS("end", e.target.value)} className="w-28 h-8" aria-label="Fim" />
              <div className="flex gap-1">{DAYS.map((d, i) => <button key={d} type="button" onClick={() => setS("days", f.schedule.days.includes(i) ? f.schedule.days.filter(x => x !== i) : [...f.schedule.days, i].sort())}
                className={`h-8 w-10 rounded-md text-xs border ${f.schedule.days.includes(i) ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-500"}`}>{d}</button>)}</div>
            </>}
          </div>

          <div className="sm:col-span-2 text-sm font-medium text-slate-100 mt-1">Telegram</div>
          <label className="flex items-center gap-2 text-sm text-slate-200"><Switch checked={f.telegram.enabled} onCheckedChange={v => setT("enabled", v)} />Mandar o aviso com a foto</label>
          <Field label="Chat (opcional)" hint="Em branco usa o grupo do BastiON. Pode ser outro grupo, ex.: -1001234567890.">
            <Input value={f.telegram.chat_id} onChange={e => setT("chat_id", e.target.value)} placeholder="grupo padrão" className="font-mono" /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-200"><Switch checked={f.enabled} onCheckedChange={v => set("enabled", v)} />Câmera ligada (lendo o vídeo)</label>
          {isAdmin && <div className="sm:col-span-2"><OpsPicker value={f.tags} onChange={v => set("tags", v)} label="Operação (quem pode ver esta câmera)" hint="Sem operação: só quem vê todas." /></div>}
        </div>
        <DialogFooter className="mt-4 gap-2">
          {cam && <Button variant="ghost" className="mr-auto text-red-400" onClick={remove}><Trash2 className="w-4 h-4 mr-1.5" />Remover</Button>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={save} disabled={saving || !f.name || !f.url} data-testid="cam-save">{saving && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}{cam ? "Salvar" : "Adicionar câmera"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BigView({ cam, onClose }) {
  const img = useAuthImage(cam ? `/cameras/${cam.id}/snapshot` : null, 700);
  return (
    <Dialog open={!!cam} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-5xl bg-surface border-line p-3">
        <DialogHeader><DialogTitle className="flex items-center gap-2">{cam?.name}{cam && <StateChip c={cam} />}</DialogTitle></DialogHeader>
        <div className="aspect-video bg-sunken rounded-lg grid place-items-center overflow-hidden">
          {img.src ? <img src={img.src} alt={`Imagem ao vivo de ${cam?.name}`} className="w-full h-full object-contain" /> : <span className="text-sm text-slate-500">{img.err || "carregando…"}</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EventThumb({ e, onOpen }) {
  const img = useAuthImage(e.image ? `/camera-events/${e.id}/image` : null, 0);
  const k = KIND[e.kind] || KIND.passage;
  return (
    <button onClick={() => onOpen(e, img.src)} className="text-left rounded-xl border border-line bg-surface overflow-hidden hover:border-line2">
      <div className="aspect-video bg-sunken grid place-items-center">{img.src ? <img src={img.src} alt={`${k.label} em ${e.camera_name}`} className="w-full h-full object-cover" /> : <k.icon className="w-6 h-6 text-slate-500" />}</div>
      <div className="p-2">
        <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] ${k.tone}`}><k.icon className="w-3 h-3" />{k.label}{e.duration_s ? ` · ${dur(e.duration_s)}` : ""}</span>
        <div className="text-sm text-slate-100 mt-1 truncate">{e.camera_name}</div>
        <div className="text-xs text-slate-400 flex gap-2"><span>{when(e.at)}</span><span className={`ml-auto ${e.telegram === "ok" ? "text-emerald-400" : "text-slate-500"}`} title={e.telegram === "ok" ? "enviado no Telegram" : `Telegram: ${e.telegram}`}>{e.telegram === "ok" ? "Telegram ✓" : e.telegram === "desligado" ? "" : "Telegram ✗"}</span></div>
      </div>
    </button>
  );
}

function Events({ cams }) {
  const [cam, setCam] = useState("");
  const [kind, setKind] = useState("");
  const [data, setData] = useState(null);
  const [big, setBig] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = async () => { try { const r = await api.get("/camera-events", { params: { camera_id: cam, kind, limit: 120 } }); if (alive) setData(r.data); } catch (e) { if (alive) toast.error(formatApiError(e)); } };
    load(); const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [cam, kind]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select value={cam} onChange={e => setCam(e.target.value)} className="h-9 rounded-md bg-surface border border-line px-2 text-sm text-slate-100" aria-label="Câmera">
          <option value="">Todas as câmeras</option>{cams.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {[["", "Tudo"], ["passage", "Passagens"], ["loiter", "Paradas"], ["offline", "Sem imagem"]].map(([v, l]) => <button key={v} onClick={() => setKind(v)}
          className={`h-9 px-3 rounded-md text-sm border ${kind === v ? "border-brand bg-brand/15 text-slate-100" : "border-line text-slate-400"}`}>{l}</button>)}
        {data && <span className="ml-auto text-sm text-slate-400">{data.today} evento{data.today === 1 ? "" : "s"} nas últimas 24 h</span>}
      </div>
      {!data ? <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
        : data.events.length ? <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">{data.events.map(e => <EventThumb key={e.id} e={e} onOpen={(ev, src) => setBig({ ev, src })} />)}</div>
        : <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-slate-400">Nenhum evento ainda. Quando alguém passar ou ficar parado numa câmera vigiando, a foto aparece aqui e no Telegram.</div>}
      <Dialog open={!!big} onOpenChange={v => !v && setBig(null)}>
        <DialogContent className="max-w-5xl bg-surface border-line p-3">
          <DialogHeader><DialogTitle>{big && `${(KIND[big.ev.kind] || KIND.passage).label} · ${big.ev.camera_name} · ${when(big.ev.at)}`}</DialogTitle></DialogHeader>
          {big?.src ? <img src={big.src} alt="Foto do evento" className="w-full rounded-lg" /> : <div className="text-sm text-slate-400 p-6">{big?.ev.detail || "Sem foto neste evento."}</div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SettingsPanel({ info, onChanged }) {
  const [days, setDays] = useState(info.retention_days);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => setDays(info.retention_days), [info.retention_days]);
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try { const fd = new FormData(); fd.append("file", file); await api.post("/camera-model", fd); toast.success("Modelo carregado: as câmeras passam a usar a rede neural"); onChanged(); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2 max-w-5xl">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold text-slate-100 mb-1">Detector de pessoas</h3>
        <p className="text-sm text-slate-400 mb-3">{info.detector === "yolo" ? "Usando o modelo YOLO enviado (rede neural, mais preciso)." : "Usando o detector HOG que vem no OpenCV: funciona sem nada extra, mas erra mais com pouca luz, de costas ou de longe."}</p>
        <p className="text-xs text-slate-500 mb-3">Para mais precisão, envie um YOLOv8n (ou v5) exportado em ONNX 640×640: <span className="font-mono">yolo export model=yolov8n.pt format=onnx imgsz=640</span>. A detecção só roda quando há movimento na zona, para poupar CPU.</p>
        <div className="flex gap-2">
          <input ref={fileRef} type="file" accept=".onnx" className="hidden" onChange={e => upload(e.target.files?.[0])} />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Upload className="w-4 h-4 mr-1.5" />}Enviar modelo .onnx</Button>
          {info.detector === "yolo" && <Button variant="ghost" onClick={async () => { await api.delete("/camera-model"); toast.success("Voltou para o detector HOG"); onChanged(); }}>Voltar para o HOG</Button>}
        </div>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h3 className="font-semibold text-slate-100 mb-1">Fotos dos eventos</h3>
        <p className="text-sm text-slate-400 mb-3">As fotos ficam no servidor do BastiON e são apagadas depois de:</p>
        <div className="flex items-center gap-2"><Input type="number" min="1" max="365" value={days} onChange={e => setDays(e.target.value)} className="w-24" /><span className="text-sm text-slate-400">dias</span>
          <Button className="ml-2" onClick={async () => { try { await api.put("/camera-settings", { retention_days: Number(days) }); toast.success("Salvo"); onChanged(); } catch (e) { toast.error(formatApiError(e)); } }}>Salvar</Button></div>
      </section>
    </div>
  );
}

export default function Cameras() {
  const [info, setInfo] = useState(null);
  const [tab, setTab] = useState("live");
  const [edit, setEdit] = useState(null);           // null fechado, {} nova, câmera para editar
  const [big, setBig] = useState(null);
  const load = async () => { try { setInfo((await api.get("/cameras")).data); } catch (e) { toast.error(formatApiError(e)); } };
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
  const cams = info?.cameras || [];
  const arm = async (c, v) => { try { await api.post(`/cameras/${c.id}/arm`, { armed: v }); toast.success(v ? `${c.name} vigiando` : `${c.name} desarmada`); load(); } catch (e) { toast.error(formatApiError(e)); } };
  const tgTest = async (c) => { try { await api.post(`/cameras/${c.id}/telegram-test`); toast.success("Foto enviada no Telegram"); } catch (e) { toast.error(formatApiError(e)); } };
  const bigCam = big ? cams.find(c => c.id === big.id) || big : null;
  const counts = useMemo(() => ({ on: cams.filter(c => c.status?.state === "online").length, armed: cams.filter(c => c.armed && c.enabled).length, people: cams.reduce((a, c) => a + (c.status?.people || 0), 0) }), [cams]);
  return (
    <div className="p-4 md:p-6 flex-1 overflow-y-auto" data-testid="cameras-page">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="font-heading text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-slate-100 flex items-center gap-2"><Cctv className="w-6 h-6 text-brand-soft" />Câmeras</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">O BastiON assiste às câmeras e avisa no Telegram, com foto, quando alguém passa na frente ou fica parado tempo demais na área vigiada.</p>
        </div>
        {info?.can_edit && <Button onClick={() => setEdit({})} data-testid="camera-add"><Plus className="w-4 h-4 mr-1.5" />Nova câmera</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <nav className="flex gap-1 p-1 rounded-xl border border-line bg-surface" role="tablist">
          {[["live", "Ao vivo", Cctv], ["events", "Eventos", Images], ...(info?.is_admin ? [["settings", "Configurações", Settings2]] : [])].map(([k, l, I]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-4 h-9 rounded-lg text-sm flex items-center gap-1.5 ${tab === k ? "bg-brand/20 text-slate-100 font-medium" : "text-slate-400 hover:text-slate-200"}`}><I className="w-4 h-4" />{l}</button>))}
        </nav>
        {cams.length > 0 && <span className="text-sm text-slate-400">{counts.on}/{cams.length} com imagem · {counts.armed} vigiando{counts.people ? ` · ${counts.people} pessoa(s) agora` : ""} · detector {info?.detector === "yolo" ? "YOLO" : "HOG"}</span>}
      </div>
      {!info ? <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
        : tab === "live" ? (cams.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{cams.map(c => <CameraTile key={c.id} c={c} canEdit={info.can_edit} onEdit={setEdit} onArm={arm} onOpen={setBig} onTgTest={tgTest} />)}</div>
          : <div className="rounded-2xl border border-line bg-surface p-10 text-center">
              <Cctv className="w-10 h-10 mx-auto text-slate-500" />
              <div className="text-slate-100 font-medium mt-2">Nenhuma câmera ainda</div>
              <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">Adicione o endereço RTSP da câmera ou do DVR/NVR, desenhe a área que importa e escolha os alarmes.</p>
              {info.can_edit && <Button className="mt-4" onClick={() => setEdit({})}><Plus className="w-4 h-4 mr-1.5" />Adicionar câmera</Button>}
            </div>)
        : tab === "events" ? <Events cams={cams} />
        : <SettingsPanel info={info} onChanged={load} />}
      <CameraDialog open={edit !== null} onOpenChange={v => !v && setEdit(null)} cam={edit && edit.id ? edit : null} isAdmin={info?.is_admin} onSaved={load} />
      <BigView cam={bigCam} onClose={() => setBig(null)} />
    </div>
  );
}
