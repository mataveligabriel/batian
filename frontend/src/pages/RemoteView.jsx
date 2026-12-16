import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { wsUrl } from "@/lib/api";

// Tela do computador remoto (agente bastion-remote.exe), numa aba própria: /remote/view/:id
// Quadros: u16 largura, u16 altura, u16 blocos; por bloco u16 x, y, w, h, u32 tamanho, JPEG.

// e.code do navegador -> tecla virtual do Windows (só o que não é caractere digitado)
const VK = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0D, NumpadEnter: 0x0D, Escape: 0x1B, Space: 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, PrintScreen: 0x2C, Insert: 0x2D, Delete: 0x2E,
  ContextMenu: 0x5D, CapsLock: 0x14, NumLock: 0x90, ScrollLock: 0x91, Pause: 0x13,
  NumpadMultiply: 0x6A, NumpadAdd: 0x6B, NumpadSubtract: 0x6D, NumpadDecimal: 0x6E, NumpadDivide: 0x6F,
};
for (let i = 1; i <= 12; i++) VK[`F${i}`] = 0x6F + i;
for (let i = 0; i <= 9; i++) { VK[`Digit${i}`] = 0x30 + i; VK[`Numpad${i}`] = 0x60 + i; }
for (let c = 65; c <= 90; c++) VK[`Key${String.fromCharCode(c)}`] = c;
const MOD = { ctrl: 0x11, alt: 0x12, shift: 0x10 };
const QUAL = [["baixa", 35], ["média", 60], ["alta", 80]];

export default function RemoteView() {
  const { id } = useParams();
  const canvas = useRef(null);
  const wsRef = useRef(null);
  const size = useRef({ w: 0, h: 0 });
  const lastMove = useRef(0);
  const [phase, setPhase] = useState("connecting");     // connecting | waiting | live | ended | error
  const [msg, setMsg] = useState("Conectando…");
  const [info, setInfo] = useState(null);
  const [note, setNote] = useState("");
  const [q, setQ] = useState(60);
  const [mon, setMon] = useState(0);
  const [gen, setGen] = useState(0);
  const [paste, setPaste] = useState(null);
  const [stats, setStats] = useState({ fps: 0, kbps: 0 });

  const send = useCallback((o) => { const ws = wsRef.current; if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); }, []);

  useEffect(() => {
    const token = localStorage.getItem("bastion_token");
    const ws = new WebSocket(`${wsUrl(`/ws/ra/view/${id}`)}?token=${encodeURIComponent(token || "")}`);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;
    setPhase("connecting"); setMsg("Conectando ao BastiON…"); setInfo(null);
    let frames = 0, bytes = 0, alive = true;
    const tick = setInterval(() => { setStats({ fps: frames, kbps: Math.round(bytes * 8 / 1000) }); frames = 0; bytes = 0; }, 1000);
    let queue = Promise.resolve();
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const m = JSON.parse(ev.data);
        if (m.type === "status") { setPhase("waiting"); setMsg(m.message); }
        else if (m.type === "ready") { setInfo(m); setPhase("live"); document.title = `${m.name} · acesso remoto`; setTimeout(() => canvas.current?.focus(), 50); }
        else if (m.type === "note" || m.type === "auto") { setNote(m.message); if (m.type === "auto" && m.ok) setInfo(i => i && { ...i, auto: true }); setTimeout(() => setNote(""), 9000); }
        else if (m.type === "error" || m.type === "ended") { setPhase(m.type); setMsg(m.message); }
        return;
      }
      const buf = ev.data;
      bytes += buf.byteLength;
      queue = queue.then(async () => {        // desenha na ordem em que chegou e só então pede o próximo quadro
        if (!alive) return;
        const dv = new DataView(buf);
        const w = dv.getUint16(0), h = dv.getUint16(2), n = dv.getUint16(4);
        const c = canvas.current;
        if (!c) return;
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; size.current = { w, h }; }
        const ctx = c.getContext("2d");
        let off = 6;
        const tiles = [];
        for (let i = 0; i < n; i++) {
          const x = dv.getUint16(off), y = dv.getUint16(off + 2), len = dv.getUint32(off + 8);
          tiles.push([x, y, new Blob([new Uint8Array(buf, off + 12, len)], { type: "image/jpeg" })]);
          off += 12 + len;
        }
        const imgs = await Promise.all(tiles.map(([, , b]) => createImageBitmap(b).catch(() => null)));
        imgs.forEach((im, i) => { if (im) { ctx.drawImage(im, tiles[i][0], tiles[i][1]); im.close?.(); } });
        frames++;
        send({ t: "ack" });
      });
    };
    ws.onclose = () => { setPhase(p => (p === "error" || p === "ended" ? p : "ended")); setMsg(m => (m && m !== "Conectando ao BastiON…" ? m : "Conexão encerrada")); };
    return () => { alive = false; clearInterval(tick); try { ws.send(JSON.stringify({ t: "stop" })); } catch { /* ok */ } ws.close(); };
  }, [id, gen, send]);

  // mouse: posição relativa à imagem (0..65535), botões do navegador (1 esq, 2 dir, 4 meio)
  const pos = (e) => {
    const r = canvas.current.getBoundingClientRect();
    const { w, h } = size.current;
    if (!w || !h) return null;
    // a imagem é desenhada "contida" no canvas: desconta as faixas
    const s = Math.min(r.width / w, r.height / h), dw = w * s, dh = h * s;
    const ox = r.left + (r.width - dw) / 2, oy = r.top + (r.height - dh) / 2;
    const x = Math.max(0, Math.min(65535, Math.round(((e.clientX - ox) / dw) * 65535)));
    const y = Math.max(0, Math.min(65535, Math.round(((e.clientY - oy) / dh) * 65535)));
    return { x, y };
  };
  const mouse = (e, force) => {
    if (phase !== "live") return;
    const now = performance.now();
    if (!force && now - lastMove.current < 33) return;
    lastMove.current = now;
    const p = pos(e);
    if (p) send({ t: "m", ...p, b: e.buttons & 7 });
  };
  const wheel = (e) => { if (phase !== "live") return; e.preventDefault(); const p = pos(e); if (p) send({ t: "m", ...p, b: e.buttons & 7, w: e.deltaY > 0 ? -1 : 1 }); };

  // teclado: caractere digitado vai como texto (respeita o layout de quem opera); atalhos e teclas especiais como tecla
  const key = (e, down) => {
    if (phase !== "live" || paste !== null) return;
    if (["Control", "Shift", "Alt", "AltGraph", "Meta", "OS"].includes(e.key)) { e.preventDefault(); return; }
    e.preventDefault();
    const ctrlCombo = e.ctrlKey && !e.altKey;                     // Ctrl+C etc. (Ctrl+Alt juntos no Windows = AltGr)
    if (e.key.length === 1 && !ctrlCombo && !e.metaKey && !(e.altKey && !e.ctrlKey)) { if (down) send({ t: "u", ch: e.key }); return; }
    const vk = VK[e.code];
    if (!vk || !down) return;
    const mods = [];
    if (e.ctrlKey && !(e.altKey && e.key.length === 1)) mods.push(MOD.ctrl);
    if (e.altKey && !(e.ctrlKey && e.key.length === 1)) mods.push(MOD.alt);
    if (e.shiftKey) mods.push(MOD.shift);
    mods.forEach(m => send({ t: "k", vk: m, down: true }));
    send({ t: "k", vk, down: true });
    send({ t: "k", vk, down: false });
    mods.reverse().forEach(m => send({ t: "k", vk: m, down: false }));
  };

  const combo = (...vks) => { vks.forEach(v => send({ t: "k", vk: v, down: true })); [...vks].reverse().forEach(v => send({ t: "k", vk: v, down: false })); canvas.current?.focus(); };
  const btn = "px-2 py-1 rounded border border-white/15 text-slate-200 hover:bg-white/10 text-xs";
  const sendClipboard = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { send({ t: "type", text: t }); setNote("Texto da sua área de transferência digitado no computador remoto."); return; } }
    catch { /* http: o navegador não deixa ler; abre a caixa */ }
    setPaste("");
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-[#0f1115] text-slate-200" data-testid="remote-view">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-white/10 text-xs">
        <span className="font-semibold text-sm">{info?.name || `ID ${id}`}</span>
        {info && <span className="text-slate-400">{info.user ? `${info.user} @ ` : ""}{info.host} · {info.os}</span>}
        {phase === "live" && <span className="text-slate-500 font-mono tabular-nums">{stats.fps} q/s · {stats.kbps} kbit/s</span>}
        {note && <span className="text-amber-300">{note}</span>}
        <span className="ml-auto" />
        {phase === "live" && <>
          {(info?.monitors || 1) > 1 && <select value={mon} onChange={e => { const n = Number(e.target.value); setMon(n); send({ t: "monitor", n }); }} className="bg-transparent border border-white/15 rounded px-1 py-1">
            {Array.from({ length: info.monitors }, (_, i) => <option key={i} value={i} className="bg-[#0f1115]">Monitor {i + 1}</option>)}</select>}
          <select value={q} onChange={e => { const v = Number(e.target.value); setQ(v); send({ t: "q", q: v }); }} className="bg-transparent border border-white/15 rounded px-1 py-1" title="Qualidade da imagem (baixa = mais rápido em link fraco)">
            {QUAL.map(([l, v]) => <option key={v} value={v} className="bg-[#0f1115]">qualidade {l}</option>)}</select>
          <button className={btn} onClick={sendClipboard} title="Digita no computador remoto o texto da sua área de transferência">Colar meu texto</button>
          <button className={btn} onClick={() => combo(0x5B)} title="Tecla Windows (menu Iniciar)">Win</button>
          <button className={btn} onClick={() => combo(0x11, 0x10, 0x1B)} title="Gerenciador de Tarefas">Ctrl+Shift+Esc</button>
          <button className={btn} onClick={() => combo(0x12, 0x09)}>Alt+Tab</button>
          <button className={btn} onClick={() => combo(0x5B, 0x44)} title="Mostrar a área de trabalho">Win+D</button>
          {info?.mine && !info?.auto && <button className={btn} onClick={() => send({ t: "auto" })} title="A pessoa precisa aceitar na tela dela e confirmar o administrador (UAC)">Ativar acesso automático</button>}
          {info?.auto && <span className="text-emerald-400">acesso automático ativo</span>}
          <button className={btn} onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}>Tela cheia</button>
          <button className="px-2 py-1 rounded bg-red-600 hover:bg-red-500 text-white text-xs" onClick={() => { send({ t: "stop" }); wsRef.current?.close(); setPhase("ended"); setMsg("Você encerrou o acesso"); }}>Encerrar</button>
        </>}
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center">
        <canvas ref={canvas} tabIndex={0} className="max-w-full max-h-full w-full h-full object-contain outline-none cursor-default" style={{ imageRendering: "auto" }}
          onMouseMove={e => mouse(e)} onMouseDown={e => { canvas.current.focus(); mouse(e, true); }} onMouseUp={e => mouse(e, true)} onWheel={wheel}
          onContextMenu={e => e.preventDefault()} onKeyDown={e => key(e, true)} onKeyUp={e => key(e, false)} data-testid="remote-canvas" />
        {phase !== "live" && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f1115]/90 text-sm px-6 text-center">
          <div className={phase === "error" ? "text-red-400" : "text-slate-300"}>{msg}</div>
          {(phase === "connecting" || phase === "waiting") && <div className="text-slate-500 text-xs">A pessoa vê na tela dela quem está pedindo o acesso e pode recusar.</div>}
          {(phase === "ended" || phase === "error") && <div className="flex gap-2">
            <button className={btn} onClick={() => setGen(g => g + 1)}>Conectar de novo</button>
            <button className={btn} onClick={() => window.close()}>Fechar aba</button></div>}
        </div>}
        {paste !== null && <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <div className="w-[min(560px,92vw)] rounded-md border border-white/15 bg-[#161a20] p-3 space-y-2">
            <div className="text-sm">Texto para digitar no computador remoto</div>
            <textarea autoFocus value={paste} onChange={e => setPaste(e.target.value)} rows={6} className="w-full rounded bg-black/40 border border-white/15 p-2 font-mono text-xs" />
            <div className="flex justify-end gap-2">
              <button className={btn} onClick={() => { setPaste(null); canvas.current?.focus(); }}>Cancelar</button>
              <button className="px-2 py-1 rounded bg-emerald-600 text-white text-xs" onClick={() => { send({ t: "type", text: paste }); setPaste(null); canvas.current?.focus(); }}>Digitar</button>
            </div>
          </div>
        </div>}
      </div>
    </div>
  );
}
