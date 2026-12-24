import React, { useEffect, useMemo, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { TagSelect } from "@/components/TagSelect";
import ZteDash from "@/components/dwdm/ZteDash";
import { Waves, RefreshCw, Settings2, Copy, Link2 } from "lucide-react";

// Monitoramento > DWDM: uma aba por fabricante. ZTE pronto; Padtec e Huawei entram depois.
const VENDORS = [["zte", "ZTE"], ["padtec", "Padtec"], ["huawei", "Huawei"]];
const TH = [["los", "Sem luz (Rx/Tx ≤ dBm)"], ["drop_db", "Queda de Rx que avisa (dB abaixo do normal)"], ["om_min", "Canal OM aceso acima de (dBm)"],
  ["boardtemp_max", "Temperatura máxima da placa (°C)"], ["modtemp_max", "Temperatura máxima do módulo (°C)"], ["ber_high", "BER pré-FEC crítico"]];

function Settings({ cfg, onSaved, onClose }) {
  const [devices, setDevices] = useState([]);
  const [f, setF] = useState({ zte: cfg.zte, interval_s: cfg.interval_s, keep_days: cfg.keep_days, th: { ...cfg.th } });
  useEffect(() => { api.get("/devices").then(r => setDevices(r.data)).catch(() => {}); }, []);
  const save = async () => {
    try {
      const th = Object.fromEntries(Object.entries(f.th).map(([k, v]) => [k, Number(v)]));
      await api.put("/dwdm/config", { ...cfg, zte: f.zte, interval_s: Number(f.interval_s), keep_days: Number(f.keep_days), th });
      toast.success("Salvo — lendo os DWDM agora"); onSaved();
    } catch (e) { toast.error(formatApiError(e)); }
  };
  return (
    <div className="rounded-lg border border-line bg-panel p-4 space-y-4" data-testid="dwdm-settings">
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="text-sm font-medium text-slate-200 mb-1">DWDM ZTE (Z7000 / C2D)</div>
          <div className="text-xs text-slate-500 mb-2">O equipamento precisa estar cadastrado com a community SNMP. A leitura usa a OTN-MIB e a tabela de alarmes da ZTE.</div>
          <TagSelect devices={devices} selected={f.zte} onChange={(ids) => setF({ ...f, zte: ids })} testid="dwdm-zte-devs" />
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-400">Ler a cada (s)<Input type="number" min={60} max={900} value={f.interval_s} onChange={e => setF({ ...f, interval_s: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
            <label className="text-xs text-slate-400">Guardar histórico (dias)<Input type="number" min={7} max={365} value={f.keep_days} onChange={e => setF({ ...f, keep_days: e.target.value })} className="mt-1 bg-sunken border-line" /></label>
          </div>
          {TH.map(([k, l]) => <label key={k} className="flex items-center justify-between gap-3 text-xs text-slate-400">{l}
            <Input value={f.th[k] ?? ""} onChange={e => setF({ ...f, th: { ...f.th, [k]: e.target.value } })} className="w-28 h-8 bg-sunken border-line font-mono text-right" /></label>)}
          <div className="text-[11px] text-slate-500">O "normal" de cada porta é a mediana do Rx nas últimas 24 h; a porta fica amarela quando cai mais que o limite acima. Porta que nunca teve luz aparece como "sem uso", não como alarme.</div>
        </div>
      </div>
      <div className="flex gap-2"><Button onClick={save}>Salvar</Button><Button variant="ghost" onClick={onClose}>Fechar</Button></div>
    </div>
  );
}

export default function Dwdm() {
  const [vendor, setVendor] = useState("zte");
  const [cfg, setCfg] = useState(null);
  const [edit, setEdit] = useState(false);
  const [rk, setRk] = useState(0);
  const load = () => api.get("/dwdm/config").then(r => setCfg(r.data)).catch(e => toast.error(formatApiError(e)));
  useEffect(() => { load(); }, []);
  const client = useMemo(() => ({ get: async (p, params) => (await api.get(`/dwdm${p}`, { params })).data }), []);
  const share = async (body) => { try { const r = (await api.post("/dwdm/share", body)).data; setCfg(c => ({ ...c, share: r })); } catch (e) { toast.error(formatApiError(e)); } };
  const url = cfg?.share?.token ? `${window.location.origin}/optico/${cfg.share.token}` : "";

  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="dwdm-page">
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-100 flex items-center gap-2"><Waves className="h-5 w-5" />DWDM</h1>
          <p className="text-sm text-slate-400 mt-1">Placas, potência de cada porta, histórico e alarmes dos equipamentos ópticos.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className="border-line" onClick={async () => { await api.post("/dwdm/poll"); toast.success("Lendo agora"); setTimeout(() => setRk(k => k + 1), 8000); }}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" />Ler agora</Button>
          {cfg?.is_admin && <>
            <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!cfg.share?.enabled} onChange={e => share({ enabled: e.target.checked })} data-testid="dwdm-share" />link sem login</label>
            {cfg.share?.enabled && url && <>
              <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard?.writeText(url); toast.success("Link copiado"); }} title={url}><Copy className="h-3.5 w-3.5 mr-1" />copiar link</Button>
              <Button size="sm" variant="ghost" onClick={() => window.open(url, "_blank")}><Link2 className="h-3.5 w-3.5 mr-1" />abrir</Button>
              <Button size="sm" variant="ghost" onClick={() => window.confirm("Gerar outro link? O atual para de funcionar.") && share({ new_link: true })}>novo link</Button>
            </>}
            <Button size="sm" variant="outline" className="border-line" onClick={() => setEdit(v => !v)}><Settings2 className="h-3.5 w-3.5 mr-1" />Configurar</Button>
          </>}
        </div>
      </div>
      <div className="flex gap-1 border-b border-line">
        {VENDORS.map(([v, l]) => <button key={v} onClick={() => setVendor(v)} data-testid={`dwdm-tab-${v}`}
          className={`px-4 py-2 text-sm -mb-px border-b-2 ${vendor === v ? "border-brand text-slate-100" : "border-transparent text-slate-400 hover:text-slate-200"}`}>
          {l}{v !== "zte" && <span className="ml-1.5 text-[10px] text-slate-500">em breve</span>}</button>)}
      </div>
      {edit && cfg && <Settings cfg={cfg} onSaved={() => { setEdit(false); load(); setTimeout(() => setRk(k => k + 1), 8000); }} onClose={() => setEdit(false)} />}
      {vendor === "zte" ? <ZteDash client={client} refreshKey={rk} />
        : <div className="rounded-lg border border-line bg-panel p-8 text-center text-sm text-slate-400">
          {vendor === "padtec" ? "Padtec" : "Huawei"} entra na próxima etapa. Mande o template do Zabbix ou as MIBs dele, como fez com a ZTE, que eu monto o mesmo painel.</div>}
    </div>
  );
}
