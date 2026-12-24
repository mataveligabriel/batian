import React, { useMemo } from "react";
import ZteDash from "@/components/dwdm/ZteDash";

// Tela de DWDM sem login (TV/NOC): /optico/<token>. Só leitura; sem IP dos equipamentos.
export default function DwdmPublic({ token }) {
  const client = useMemo(() => ({
    get: async (p, params) => {
      const q = params ? `?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}` : "";
      const r = await fetch(`/api/public/dwdm/${token}${p}${q}`);
      if (!r.ok) throw new Error(r.status === 404 ? "Link inválido ou desativado" : `erro ${r.status}`);
      return r.json();
    },
  }), [token]);
  return (
    <div className="min-h-screen bg-canvas p-4 md:p-6" data-testid="dwdm-public">
      <div className="flex items-baseline gap-3 mb-4">
        <h1 className="text-lg font-semibold text-slate-100">DWDM · ZTE</h1>
        <span className="text-xs text-slate-500">atualiza sozinho · BastiON</span>
      </div>
      <ZteDash client={client} publicView />
    </div>
  );
}
