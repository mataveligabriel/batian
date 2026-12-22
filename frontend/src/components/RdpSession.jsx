import React, { useEffect, useRef, useState } from "react";
import Guacamole from "guacamole-common-js";
import { wsUrl } from "@/lib/api";
import { usePageActive } from "@/lib/pageActive";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Loader2, X, Maximize2, ClipboardPaste, Keyboard, RefreshCw, FolderUp, Upload, Copy, Send } from "lucide-react";

const KEY = { ctrl: 0xffe3, alt: 0xffe9, del: 0xffff, win: 0xffeb };
const OK = Guacamole.Status.Code.SUCCESS;
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);

function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name || "arquivo";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/** Sessão RDP em tela cheia sobre o app. `ticket` vem de POST /rdp/connect (uso único). */
export function RdpSession({ ticket, name, target, onClose, onRetry }) {
  const boxRef = useRef(null);
  const clientRef = useRef(null);
  const active = usePageActive();                        // tela escondida (outro menu aberto): teclado não vai para o remoto
  const activeRef = useRef(active);
  activeRef.current = active;
  const panelRef = useRef(null);
  const remoteClipRef = useRef(null);
  const [phase, setPhase] = useState("connecting");      // connecting | on | ended
  const [error, setError] = useState("");
  const [panel, setPanel] = useState(null);             // null | "clip" | "files"
  const [remoteClip, setRemoteClip] = useState("");      // texto copiado no computador remoto
  const [localClip, setLocalClip] = useState("");        // texto para mandar ao computador remoto
  const [xfers, setXfers] = useState([]);                // {id, dir: "up"|"down", name, size, done, state, error}
  const [drag, setDrag] = useState(false);

  const upd = (id, patch) => setXfers(xs => xs.map(x => (x.id === id ? { ...x, ...patch } : x)));

  useEffect(() => {
    const box = boxRef.current;
    const sizeOf = () => ({ w: Math.max(640, Math.floor(box.clientWidth)), h: Math.max(480, Math.floor(box.clientHeight)) });
    const tunnel = new Guacamole.WebSocketTunnel(wsUrl(`/ws/rdp/${ticket}`));
    const client = new Guacamole.Client(tunnel);
    clientRef.current = client;
    const display = client.getDisplay();
    const el = display.getElement();
    el.style.margin = "0 auto";
    box.appendChild(el);

    const fit = () => {
      const dw = display.getWidth(), dh = display.getHeight();
      if (!dw || !dh) return;
      display.scale(Math.min(box.clientWidth / dw, box.clientHeight / dh, 1));
    };
    display.onresize = fit;
    let ended = false;
    const end = (msg) => { if (ended) return; ended = true; if (msg) setError(msg); setPhase("ended"); };
    client.onerror = (st) => end(st?.message || "A conexão falhou");
    tunnel.onerror = (st) => end(st?.message || "Perdi a ligação com o BastiON");
    client.onstatechange = (s) => { if (s === 3) setPhase("on"); else if (s === 5) end(""); };

    // área de transferência: remoto → aqui (fica no painel; em https também vai direto para a área de transferência do PC)
    client.onclipboard = (stream, mimetype) => {
      if (!/^text\//.test(mimetype)) return;
      const reader = new Guacamole.StringReader(stream);
      let data = "";
      reader.ontext = (t) => { data += t; };
      reader.onend = () => {
        setRemoteClip(data);
        try { navigator.clipboard?.writeText(data).catch(() => {}); } catch { /* http: sem permissão — usa o painel */ }
      };
    };

    // arquivo do computador remoto (copiado para BastiON\Download lá) → download no navegador
    client.onfile = (stream, mimetype, filename) => {
      const id = `d${Date.now()}${Math.random()}`;
      setXfers(xs => [{ id, dir: "down", name: filename, size: 0, done: 0, state: "baixando" }, ...xs]);
      setPanel("files");
      stream.sendAck("Ready", OK);
      const reader = new Guacamole.BlobReader(stream, mimetype || "application/octet-stream");
      reader.onprogress = (len) => { upd(id, { done: reader.getLength() }); stream.sendAck("Received", OK); };
      reader.onend = () => { saveBlob(reader.getBlob(), filename); upd(id, { state: "baixado", done: reader.getLength(), size: reader.getLength() }); };
    };

    const s = sizeOf();
    client.connect(`token=${encodeURIComponent(localStorage.getItem("bastion_token") || "")}&w=${s.w}&h=${s.h}`);

    const mouse = new Guacamole.Mouse(el);
    const sendMouse = (st) => {
      const sc = display.getScale() || 1;
      client.sendMouseState(new Guacamole.Mouse.State(st.x / sc, st.y / sc, st.left, st.middle, st.right, st.up, st.down));
    };
    mouse.onmousedown = mouse.onmouseup = mouse.onmousemove = sendMouse;
    el.oncontextmenu = (e) => e.preventDefault();

    // teclado vai para o computador remoto, menos quando estou digitando no painel (área de transferência)
    const typingHere = () => { if (!activeRef.current) return true; const a = document.activeElement; return !!(a && panelRef.current && panelRef.current.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName)); };
    const kbd = new Guacamole.Keyboard(document);
    kbd.onkeydown = (k) => { if (typingHere()) return true; client.sendKeyEvent(1, k); return false; };
    kbd.onkeyup = (k) => { if (typingHere()) return true; client.sendKeyEvent(0, k); return false; };

    let timer = null;
    const onResize = () => { fit(); clearTimeout(timer); timer = setTimeout(() => { const z = sizeOf(); try { client.sendSize(z.w, z.h); } catch { /* fechado */ } }, 400); };
    const ro = new ResizeObserver(onResize);
    ro.observe(box);
    const onUnload = () => client.disconnect();
    window.addEventListener("beforeunload", onUnload);

    return () => {
      ended = true;
      window.removeEventListener("beforeunload", onUnload);
      ro.disconnect(); clearTimeout(timer);
      kbd.onkeydown = kbd.onkeyup = null; try { kbd.reset(); } catch { /* noop */ }
      try { client.disconnect(); } catch { /* noop */ }
      try { box.removeChild(el); } catch { /* noop */ }
    };
  }, [ticket]);

  const keys = (...ks) => { const c = clientRef.current; if (!c) return; ks.forEach(k => c.sendKeyEvent(1, k)); [...ks].reverse().forEach(k => c.sendKeyEvent(0, k)); };
  const sendClip = (text) => {
    if (!text) return;
    const stream = clientRef.current.createClipboardStream("text/plain");
    const w = new Guacamole.StringWriter(stream); w.sendText(text); w.sendEnd();
    toast.success("Enviado — cole no computador remoto com Ctrl+V");
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return toast("Área de transferência vazia");
      sendClip(text);
    } catch { setPanel("clip"); toast("Cole o texto no painel (Ctrl+V) e clique em Enviar — em http o navegador não libera a leitura direta"); }
  };
  const copyRemote = () => {
    const ta = remoteClipRef.current;
    if (!ta) return;
    ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* noop */ }
    if (!ok && navigator.clipboard) navigator.clipboard.writeText(remoteClip).then(() => toast.success("Copiado")).catch(() => toast.error("Selecione o texto e use Ctrl+C"));
    else if (ok) toast.success("Copiado para a área de transferência deste computador");
  };

  // arquivo daqui → unidade "BastiON" do computador remoto
  const upload = (files) => {
    const c = clientRef.current;
    if (!c || phase !== "on") return;
    setPanel("files");
    Array.from(files || []).forEach(file => {
      const id = `u${Date.now()}${Math.random()}`;
      setXfers(xs => [{ id, dir: "up", name: file.name, size: file.size, done: 0, state: "enviando" }, ...xs]);
      const stream = c.createFileStream(file.type || "application/octet-stream", file.name);
      const w = new Guacamole.BlobWriter(stream);
      w.onprogress = (blob, offset) => upd(id, { done: offset });
      w.oncomplete = () => { w.sendEnd(); upd(id, { state: "enviado", done: file.size }); };
      // o BlobWriter cuida do controle de fluxo (ack do guacd a cada pedaço); erro = o guacd/computador recusou
      w.onerror = (blob, offset, err) => upd(id, { state: "erro", error: err?.message || "o computador remoto recusou (a unidade BastiON está ativa?)" });
      w.sendBlob(file);
    });
  };
  const full = () => { const b = boxRef.current?.parentElement; if (document.fullscreenElement) document.exitFullscreen(); else b?.requestFullscreen?.().catch(() => {}); };
  const tab = (p) => setPanel(cur => (cur === p ? null : p));

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col" data-testid="rdp-session">
      <div className="h-10 shrink-0 flex items-center gap-2 px-3 bg-panel border-b border-line text-sm">
        <span className={`w-2 h-2 rounded-full ${phase === "on" ? "bg-on" : phase === "connecting" ? "bg-amber-400 animate-pulse" : "bg-red-500"}`} />
        <span className="text-slate-100 truncate">{name}</span><span className="text-xs font-mono text-slate-500 truncate hidden sm:inline">{target}</span>
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-7 text-slate-300" disabled={phase !== "on"} onClick={() => keys(KEY.ctrl, KEY.alt, KEY.del)} title="Enviar Ctrl+Alt+Del" data-testid="rdp-cad"><Keyboard className="w-3.5 h-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Ctrl+Alt+Del</span></Button>
          <Button size="sm" variant="ghost" className={`h-7 ${panel === "clip" ? "text-brand-soft" : "text-slate-300"}`} disabled={phase !== "on"} onClick={() => tab("clip")} title="Copiar e colar texto entre este computador e o remoto" data-testid="rdp-clip">
            <ClipboardPaste className="w-3.5 h-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Área de transferência</span>{remoteClip && panel !== "clip" ? <span className="ml-1 w-1.5 h-1.5 rounded-full bg-amber-400" /> : null}</Button>
          <Button size="sm" variant="ghost" className={`h-7 ${panel === "files" ? "text-brand-soft" : "text-slate-300"}`} disabled={phase !== "on"} onClick={() => tab("files")} title="Enviar e receber arquivos" data-testid="rdp-files">
            <FolderUp className="w-3.5 h-3.5 sm:mr-1.5" /><span className="hidden sm:inline">Arquivos</span></Button>
          <Button size="sm" variant="ghost" className="h-7 text-slate-300" onClick={full} title="Tela cheia"><Maximize2 className="w-3.5 h-3.5" /></Button>
          <Button size="sm" variant="ghost" className="h-7 text-red-400" onClick={onClose} title="Desconectar" data-testid="rdp-close"><X className="w-4 h-4 sm:mr-1" /><span className="hidden sm:inline">Desconectar</span></Button>
        </div>
      </div>
      <div className="relative flex-1 min-h-0 flex">
        <div className="relative flex-1 min-w-0 overflow-hidden bg-black"
          onDragOver={e => { if (phase === "on" && e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDrag(true); } }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); upload(e.dataTransfer?.files); }}>
          <div ref={boxRef} className="absolute inset-0 overflow-hidden" style={{ cursor: phase === "on" ? "none" : "default" }} />
          {drag && <div className="absolute inset-4 rounded-lg border-2 border-dashed border-brand-soft bg-black/60 flex items-center justify-center text-slate-100 pointer-events-none">
            Solte para enviar ao computador remoto (unidade BastiON)</div>}
          {phase !== "on" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/80">
              <div className="text-center max-w-md px-6" data-testid="rdp-overlay">
                {phase === "connecting" ? <><Loader2 className="w-6 h-6 animate-spin text-brand-soft mx-auto mb-3" /><div className="text-slate-200">Conectando em {name}…</div><div className="text-xs text-slate-500 mt-1 font-mono">{target}</div></>
                  : <>
                    <div className={error ? "text-red-400" : "text-slate-200"}>{error ? "Não foi possível manter a sessão" : "Sessão encerrada"}</div>
                    {error && <div className="text-sm text-slate-300 mt-2" data-testid="rdp-error">{error}</div>}
                    <div className="flex gap-2 justify-center mt-4">
                      {onRetry && <Button size="sm" className="bg-brand hover:bg-brand-strong" onClick={onRetry}><RefreshCw className="w-3.5 h-3.5 mr-1.5" />Conectar de novo</Button>}
                      <Button size="sm" variant="outline" className="border-line text-slate-200" onClick={onClose}>Fechar</Button>
                    </div>
                  </>}
              </div>
            </div>
          )}
        </div>

        {panel && <div ref={panelRef} className="w-80 shrink-0 bg-panel border-l border-line p-3 overflow-y-auto text-xs space-y-3" data-testid="rdp-panel">
          {panel === "clip" && <>
            <div className="space-y-1.5">
              <div className="text-slate-200 text-sm">Copiado no computador remoto</div>
              <textarea ref={remoteClipRef} readOnly value={remoteClip} rows={6} placeholder="Copie algo no computador remoto (Ctrl+C) e ele aparece aqui."
                className="w-full rounded-md bg-sunken border border-line p-2 font-mono text-[11px] text-slate-200" />
              <Button size="sm" variant="secondary" disabled={!remoteClip} onClick={copyRemote}><Copy className="w-3.5 h-3.5 mr-1.5" />Copiar para este computador</Button>
            </div>
            <div className="space-y-1.5 pt-2 border-t border-line">
              <div className="text-slate-200 text-sm">Mandar para o computador remoto</div>
              <textarea value={localClip} onChange={e => setLocalClip(e.target.value)} rows={6} placeholder="Cole aqui (Ctrl+V) o texto deste computador"
                className="w-full rounded-md bg-sunken border border-line p-2 font-mono text-[11px] text-slate-200" data-testid="rdp-local-clip" />
              <div className="flex gap-2">
                <Button size="sm" disabled={!localClip} onClick={() => sendClip(localClip)}><Send className="w-3.5 h-3.5 mr-1.5" />Enviar</Button>
                <Button size="sm" variant="ghost" onClick={paste} title="Lê direto a área de transferência (só em https)">Ler da área de transferência</Button>
              </div>
              <div className="text-slate-500">Depois de enviar, cole no computador remoto com Ctrl+V. Enquanto o cursor está neste painel, o teclado fica aqui.</div>
            </div>
          </>}
          {panel === "files" && <>
            <div className="space-y-1.5">
              <div className="text-slate-200 text-sm">Enviar para o computador remoto</div>
              <label className="flex items-center justify-center gap-2 rounded-md border border-dashed border-line p-3 cursor-pointer hover:bg-white/5 text-slate-300">
                <Upload className="w-4 h-4" />Escolher arquivos
                <input type="file" multiple className="hidden" onChange={e => { upload(e.target.files); e.target.value = ""; }} data-testid="rdp-upload" />
              </label>
              <div className="text-slate-500">Ou arraste os arquivos para cima da tela remota. Eles aparecem no computador remoto em <b className="text-slate-300">Este Computador → BastiON</b>.</div>
            </div>
            <div className="space-y-1 pt-2 border-t border-line">
              <div className="text-slate-200 text-sm">Trazer do computador remoto</div>
              <div className="text-slate-400">No computador remoto, copie o arquivo para a pasta <b className="text-slate-200">Download</b> dentro da unidade <b className="text-slate-200">BastiON</b> (Este Computador → BastiON → Download). O download começa aqui sozinho.</div>
            </div>
            {xfers.length > 0 && <div className="space-y-1.5 pt-2 border-t border-line">
              {xfers.map(x => <div key={x.id} className="space-y-0.5">
                <div className="flex gap-2"><span className="text-slate-500">{x.dir === "up" ? "↑" : "↓"}</span><span className="truncate text-slate-200 flex-1" title={x.name}>{x.name}</span>
                  <span className={x.state === "erro" ? "text-red-400" : /enviado|baixado/.test(x.state) ? "text-emerald-400" : "text-slate-400"}>{x.state}</span></div>
                <div className="h-1 rounded bg-white/10 overflow-hidden"><div className={`h-full ${x.state === "erro" ? "bg-red-500" : "bg-brand-soft"}`} style={{ width: `${x.size ? Math.min(100, (100 * x.done) / x.size) : /baixado/.test(x.state) ? 100 : 30}%` }} /></div>
                <div className="text-slate-500">{size(x.done)}{x.size ? ` de ${size(x.size)}` : ""}{x.error ? ` · ${x.error}` : ""}</div>
              </div>)}
            </div>}
          </>}
        </div>}
      </div>
    </div>
  );
}
