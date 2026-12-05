import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";

// Abas da Rede de Acesso por operação (tags dos OLTs/BNGs/CGNATs: FLEX, NETDRP, HELP…). "" = todas as liberadas.
const KEY = "bastion_access_tag";
const read = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

export function useAccessTag() {
  const [ops, setOps] = useState([]);
  const [tag, setTagRaw] = useState(read);
  useEffect(() => {
    api.get("/accessnet/ops").then(r => {
      const o = r.data.ops || [];
      setOps(o);
      if (tag && !o.includes(tag)) setTagRaw("");
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const setTag = (t) => { setTagRaw(t); try { localStorage.setItem(KEY, t); } catch { /* ok */ } };
  return { ops, tag, setTag };
}

export function AccessTabs({ ops, tag, setTag }) {
  if (ops.length < 2) return null;
  return (
    <div className="flex gap-1 p-1 bg-sunken border border-line rounded-md text-sm w-fit max-w-full overflow-x-auto mb-4" role="tablist" aria-label="Operação" data-testid="access-tabs">
      {[["", "Todas"], ...ops.map(o => [o, o])].map(([k, l]) => (
        <button key={k || "all"} role="tab" aria-selected={tag === k} onClick={() => setTag(k)} data-testid={`access-tab-${k || "all"}`}
                className={`px-3 h-7 rounded shrink-0 ${tag === k ? "bg-brand/20 text-brand-soft" : "text-slate-400 hover:text-slate-200"}`}>{l}</button>
      ))}
    </div>
  );
}
