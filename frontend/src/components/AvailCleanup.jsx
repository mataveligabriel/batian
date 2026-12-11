import React, { useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Loader2, Trash2, X, Star, RotateCcw } from "lucide-react";

// Organizar os mapas de disponibilidade: o que não está dentro do mapa principal (sobras de cópias) sai em massa,
// para a lixeira ou de vez; e a lixeira pode ser esvaziada.
const MAIN_KEY = "bastion_avail_main";

export function AvailCleanup({ list, onClose, onDone }) {
  const maps = list?.maps || [];
  const byId = useMemo(() => Object.fromEntries(maps.map(m => [m.id, m])), [maps]);
  const roots = maps.filter(m => !m.parents.length);
  const below = (id) => { const out = new Set(); const q = [id]; while (q.length) { for (const c of byId[q.pop()]?.children || []) if (!out.has(c) && byId[c]) { out.add(c); q.push(c); } } return out; };
  const biggest = roots.slice().sort((a, b) => below(b.id).size - below(a.id).size)[0]?.id || "";
  const [main, setMain] = useState(() => { try { const v = JSON.parse(localStorage.getItem(MAIN_KEY) || "[]"); return v.filter(i => byId[i]).length ? v.filter(i => byId[i]) : [biggest]; } catch { return [biggest]; } });
  const [q, setQ] = useState("");
  const [onlyCopies, setOnlyCopies] = useState(false);
  const [sel, setSel] = useState(new Set());
  const [subs, setSubs] = useState(true);
  const [busy, setBusy] = useState("");
  const [tsel, setTsel] = useState(new Set());
  const saveMain = (v) => { setMain(v); setSel(new Set()); try { localStorage.setItem(MAIN_KEY, JSON.stringify(v)); } catch { /* */ } };
  const inside = useMemo(() => { const s = new Set(main); main.forEach(m => below(m).forEach(x => s.add(x))); return s; }, [main, maps]); // eslint-disable-line react-hooks/exhaustive-deps
  const outside = maps.filter(m => !inside.has(m.id));
  const shown = outside.filter(m => (!onlyCopies || /c[óo]pia/i.test(m.name)) && (!q || m.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name));
  const toggle = (set, setter, id) => { const n = new Set(set); n.has(id) ? n.delete(id) : n.add(id); setter(n); };
  const del = async (permanent) => {
    const ids = [...sel];
    if (!ids.length) return;
    setBusy(permanent ? "perm" : "trash");
    try {
      const { data: pv } = await api.post("/avail/maps/delete", { ids, with_submaps: subs, dry_run: true });
      const names = pv.names.slice(0, 12).join("\n• ");
      const msg = `${permanent ? "APAGAR DE VEZ" : "Mandar para a lixeira"} ${pv.count} mapa(s)?\n\n• ${names}${pv.count > 12 ? `\n… e mais ${pv.count - 12}` : ""}\n\n${permanent ? "Não dá para desfazer." : "Dá para restaurar pela lixeira."}`;
      if (permanent ? window.prompt(`${msg}\n\nDigite EXCLUIR para confirmar:`) !== "EXCLUIR" : !window.confirm(msg)) return;
      const { data } = await api.post("/avail/maps/delete", { ids, with_submaps: subs, permanent });
      toast.success(permanent ? `${data.deleted} mapa(s) apagados de vez` : `${data.deleted} mapa(s) na lixeira`);
      setSel(new Set()); onDone();
    } catch (e) { toast.error(formatApiError(e)); } finally { setBusy(""); }
  };
  const empty = async (ids) => {
    const n = ids ? ids.length : (list?.trash || []).length;
    if (!n || !window.confirm(`Apagar de vez ${n} mapa(s) da lixeira? Não dá para desfazer.`)) return;
    setBusy("empty");
    try { const { data } = await api.post("/avail/trash/empty", { ids: ids || [] }); toast.success(`${data.deleted} mapa(s) apagados da lixeira`); setTsel(new Set()); onDone(); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(""); }
  };
  const restore = async (id) => { try { await api.post(`/avail/trash/${id}/restore`); toast.success("Mapa restaurado"); onDone(); } catch (e) { toast.error(formatApiError(e)); } };
  const trash = list?.trash || [];
  return (
    <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-3" role="dialog" aria-modal="true" aria-label="Organizar mapas" data-testid="av-cleanup">
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-line bg-surface p-4 space-y-4">
        <div className="flex items-center gap-2"><h2 className="text-lg font-semibold text-slate-100">Organizar mapas</h2>
          <button onClick={onClose} className="ml-auto p-1 text-slate-400 hover:text-slate-100" aria-label="Fechar"><X className="w-5 h-5" /></button></div>

        <section className="space-y-2">
          <div className="text-sm text-slate-300">Mapa(s) principal(is): o que está dentro dele(s) fica. O resto aparece abaixo para excluir.</div>
          <div className="flex flex-wrap gap-1.5">{roots.map(r => { const on = main.includes(r.id);
            return <button key={r.id} type="button" onClick={() => saveMain(on ? main.filter(x => x !== r.id) : [...main, r.id])}
              className={`text-xs px-2 py-1 rounded border flex items-center gap-1 ${on ? "border-amber-400/70 text-amber-200 bg-amber-400/10" : "border-line text-slate-400"}`}>
              {on && <Star className="w-3 h-3" />}{r.name} <span className="text-slate-500">{below(r.id).size}</span></button>; })}</div>
        </section>

        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-slate-100">Fora do principal: {outside.length}</span>
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="filtrar pelo nome" className="bg-sunken border-line h-8 w-48 ml-auto" />
            <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={onlyCopies} onChange={e => setOnlyCopies(e.target.checked)} />só "(cópia)"</label>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button size="sm" variant="outline" className="h-7" onClick={() => setSel(new Set([...sel, ...shown.map(m => m.id)]))}>Marcar {shown.length} visíveis</Button>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => setSel(new Set())}>Desmarcar</Button>
            <label className="flex items-center gap-1.5 text-slate-300"><input type="checkbox" checked={subs} onChange={e => setSubs(e.target.checked)} />levar junto os submapas que só eles usam</label>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line divide-y divide-line/60">
            {shown.map(m => (
              <label key={m.id} className="flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-white/5 cursor-pointer">
                <input type="checkbox" checked={sel.has(m.id)} onChange={() => toggle(sel, setSel, m.id)} />
                <span className="text-slate-100 truncate">{m.name}</span>
                {/c[óo]pia/i.test(m.name) && <span className="text-[10px] rounded border border-amber-500/40 text-amber-200 px-1">cópia</span>}
                <span className="ml-auto text-[11px] text-slate-500 whitespace-nowrap">{m.children.length} submapa(s){m.parents.length ? ` · dentro de ${m.parents.map(p => byId[p]?.name).filter(Boolean).slice(0, 2).join(", ")}` : " · solto"}</span>
              </label>))}
            {!shown.length && <div className="text-sm text-slate-500 p-4 text-center">{outside.length ? "Nada com esse filtro." : "Tudo está dentro do mapa principal."}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!sel.size || !!busy} onClick={() => del(false)} data-testid="av-clean-trash">{busy === "trash" ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Trash2 className="w-4 h-4 mr-1.5" />}Lixeira ({sel.size})</Button>
            <Button variant="outline" disabled={!sel.size || !!busy} onClick={() => del(true)} className="text-red-300 border-red-500/40" data-testid="av-clean-perm">{busy === "perm" ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Trash2 className="w-4 h-4 mr-1.5" />}Excluir de vez ({sel.size})</Button>
          </div>
        </section>

        <section className="space-y-2 border-t border-line pt-3" data-testid="av-trash">
          <div className="flex items-center gap-2"><span className="text-sm font-medium text-slate-100">Lixeira: {trash.length}</span>
            {trash.length > 0 && <>
              <Button size="sm" variant="ghost" className="h-7 ml-auto" disabled={!tsel.size || !!busy} onClick={() => empty([...tsel])}>Apagar marcados ({tsel.size})</Button>
              <Button size="sm" variant="outline" className="h-7 text-red-300 border-red-500/40" disabled={!!busy} onClick={() => empty(null)} data-testid="av-trash-empty">{busy === "empty" ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}Esvaziar lixeira</Button></>}</div>
          {trash.length > 0 && <div className="max-h-52 overflow-y-auto rounded-lg border border-line divide-y divide-line/60">{trash.map(t => (
            <label key={t.id} className="flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-white/5">
              <input type="checkbox" checked={tsel.has(t.id)} onChange={() => toggle(tsel, setTsel, t.id)} />
              <span className="text-slate-300 truncate">{t.name}</span>
              <span className="ml-auto text-[11px] text-slate-500 whitespace-nowrap">{t.deleted_at ? new Date(t.deleted_at).toLocaleDateString("pt-BR") : ""}</span>
              <button type="button" onClick={(e) => { e.preventDefault(); restore(t.id); }} className="text-[11px] text-brand-soft hover:underline flex items-center gap-1"><RotateCcw className="w-3 h-3" />restaurar</button>
            </label>))}</div>}
        </section>
      </div>
    </div>
  );
}
