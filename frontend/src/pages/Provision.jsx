import React, { useEffect, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Workflow, Plus, Loader2, Eye, Play, Trash2, Settings2 } from "lucide-react";

// Provisionamento L2/L3: VPWS, VPLS e L3VPN nos PEs a partir de modelos por fabricante (editáveis).
const box = "rounded-lg border border-line bg-panel";
const inp = "bg-sunken border-line";
const sel = "h-9 rounded-md border border-line bg-sunken px-2 text-sm text-slate-200";
const KINDS = { vpws: "VPWS (ponto a ponto)", vpls: "VPLS (multiponto)", l3vpn: "L3VPN (VRF)" };
const STATE = { applied: ["aplicado", "text-emerald-500"], failed: ["falhou (desfeito)", "text-red-400"], applying: ["aplicando", "text-sky-400"], removed: ["removido", "text-slate-500"], remove_failed: ["falha ao remover", "text-red-400"] };
const EP = { device_id: "", iface: "", vlan: "", peer_ip: "", ip: "", _g: "" };

function Templates({ onClose }) {
  const [d, setD] = useState(null);
  const [vendor, setVendor] = useState("huawei");
  useEffect(() => { api.get("/prov/config").then((r) => setD(r.data)); }, []);
  if (!d) return null;
  const t = d.templates[vendor];
  const set = (path, val) => {
    const x = JSON.parse(JSON.stringify(d.templates));
    if (path.length === 2) x[vendor][path[0]][path[1]] = val; else x[vendor][path[0]] = val;
    setD({ ...d, templates: x });
  };
  const save = async () => { try { await api.put("/prov/config", { templates: d.templates, vc_start: Number(d.vc_start), vc_end: Number(d.vc_end) }); toast.success("Modelos salvos"); onClose(); } catch (e) { toast.error(formatApiError(e)); } };
  return (
    <div className={`${box} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <select value={vendor} onChange={(e) => setVendor(e.target.value)} className={sel}>{Object.keys(d.templates).map((v) => <option key={v} value={v}>{v}</option>)}</select>
        <label className="text-xs text-slate-400 flex items-center gap-2">VC-ID de<Input value={d.vc_start} onChange={(e) => setD({ ...d, vc_start: e.target.value })} className={`${inp} h-8 w-24`} />até<Input value={d.vc_end} onChange={(e) => setD({ ...d, vc_end: e.target.value })} className={`${inp} h-8 w-24`} /></label>
      </div>
      <div className="text-[11px] text-slate-500">Variáveis: {"{{iface}} {{vlan}} {{desc}} {{vc_id}} {{vsi}} {{vrf}} {{peer_ip}} {{ip_mask}} {{ip_mask_cidr}} {{peers_huawei}} {{peers_datacom}} {{peers_juniper}} {{peers_cisco}}"}. Ajuste para o padrão de vocês (nomes de VSI, descrição, MTU…).</div>
      <div className="grid gap-3 md:grid-cols-3">{["vpws", "vpls", "l3vpn"].map((k) => (
        <div key={k} className="space-y-1"><div className="text-xs text-slate-300">{KINDS[k]}</div>
          <Textarea value={t[k].apply} onChange={(e) => set([k, "apply"], e.target.value)} rows={9} className={`${inp} font-mono text-xs`} />
          <div className="text-[11px] text-slate-500">desfazer</div><Textarea value={t[k].rollback} onChange={(e) => set([k, "rollback"], e.target.value)} rows={3} className={`${inp} font-mono text-xs`} /></div>))}</div>
      <div className="grid gap-3 md:grid-cols-4">{[["mode", "entrar no modo de configuração"], ["commit", "confirmar (commit)"], ["save", "salvar no fim"], ["pre", "conferir antes (show)"]].map(([k, l]) => (
        <label key={k} className="text-xs text-slate-400">{l}<Input value={t[k] || ""} onChange={(e) => set([k], e.target.value)} className={`mt-1 ${inp} font-mono text-xs`} /></label>))}</div>
      <div className="flex gap-2"><Button size="sm" onClick={save}>Salvar modelos</Button><Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button></div>
    </div>
  );
}

export default function Provision() {
  const { user } = useAuth();
  const [devs, setDevs] = useState([]);
  const [f, setF] = useState({ kind: "vpws", desc: "", vsi: "", vrf: "", endpoints: [{ ...EP }, { ...EP }] });
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState("");
  const [force, setForce] = useState(false);
  const [list, setList] = useState([]);
  const [tpl, setTpl] = useState(false);
  const [open, setOpen] = useState(null);
  const [ifs, setIfs] = useState({});           // id do PE -> interfaces (SNMP, cache do BastiON)
  const loadIfs = (id, refresh = false) => {
    if (!id || (ifs[id] && !refresh)) return;
    setIfs((p) => ({ ...p, [id]: "loading" }));
    api.get(`/devices/${id}/interfaces${refresh ? "?refresh=true" : ""}`)
      .then((r) => setIfs((p) => ({ ...p, [id]: (r.data.interfaces || []).filter((x) => x.name && !/^(null|inloopback|loopback|lo\d|vlanif|nve|tunnel)/i.test(x.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) })))
      .catch((e) => { setIfs((p) => ({ ...p, [id]: [] })); toast.error(`Interfaces do PE: ${formatApiError(e)}`); });
  };
  const loadList = () => api.get("/prov/services").then((r) => setList(r.data)).catch(() => {});
  useEffect(() => { api.get("/devices").then((r) => setDevs(r.data.filter((d) => ["huawei", "datacom", "juniper", "cisco"].includes(d.device_type)))).catch(() => {}); loadList(); }, []);
  const body = () => ({ ...f, endpoints: f.endpoints.map(({ _g, ...e }) => ({ ...e, vlan: Number(e.vlan) })) });
  const groups = [...new Set(devs.flatMap((d) => d.tags || []))].sort((a, b) => a.localeCompare(b));
  const inGroup = (g) => devs.filter((d) => !g || (d.tags || []).includes(g)).sort((a, b) => a.name.localeCompare(b.name));
  const preview = async () => { setBusy("preview"); try { setPlan((await api.post("/prov/preview", body())).data); } catch (e) { toast.error(formatApiError(e)); setPlan(null); } finally { setBusy(""); } };
  const apply = async () => {
    if (!window.confirm("Aplicar nos equipamentos agora? Se uma ponta falhar, as que já foram são desfeitas.")) return;
    setBusy("apply");
    try { const r = await api.post("/prov/services", { ...body(), vc_id: plan?.vc_id, force }); r.data.state === "applied" ? toast.success("Serviço aplicado") : toast.error("Falhou — desfeito nas pontas já aplicadas; veja o registro"); setOpen(r.data.id); setPlan(null); loadList(); }
    catch (e) { toast.error(formatApiError(e)); } finally { setBusy(""); }
  };
  const updEp = (i, k, v) => { setPlan(null); setF({ ...f, endpoints: f.endpoints.map((e, j) => (j === i ? { ...e, [k]: v } : e)) }); };
  return (
    <div className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-4" data-testid="prov-page">
      <div className="flex items-center gap-3"><Workflow className="w-5 h-5 text-slate-400" /><h1 className="text-xl font-semibold text-slate-100">Provisionamento L2/L3</h1>
        {user?.role === "admin" && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setTpl(!tpl)}><Settings2 className="w-4 h-4 mr-1" />Modelos por fabricante</Button>}</div>
      {tpl && <Templates onClose={() => setTpl(false)} />}
      <div className={`${box} p-4 space-y-3`}>
        <div className="grid gap-3 md:grid-cols-4">
          <label className="text-xs text-slate-400">Serviço<select value={f.kind} onChange={(e) => { setPlan(null); setF({ ...f, kind: e.target.value, endpoints: e.target.value === "vpws" ? f.endpoints.slice(0, 2).concat(f.endpoints.length < 2 ? [{ ...EP }] : []) : f.endpoints }); }} className={`mt-1 w-full ${sel}`}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-xs text-slate-400">Cliente / descrição<Input value={f.desc} onChange={(e) => { setPlan(null); setF({ ...f, desc: e.target.value }); }} placeholder="CLIENTE-EXEMPLO" className={`mt-1 ${inp}`} /></label>
          {f.kind === "vpls" && <label className="text-xs text-slate-400">Nome da VSI (vazio = VSI-&lt;VC&gt;)<Input value={f.vsi} onChange={(e) => setF({ ...f, vsi: e.target.value })} className={`mt-1 ${inp}`} /></label>}
          {f.kind === "l3vpn" && <label className="text-xs text-slate-400">VRF (vpn-instance)<Input value={f.vrf} onChange={(e) => setF({ ...f, vrf: e.target.value })} className={`mt-1 ${inp}`} /></label>}
        </div>
        <div className="text-xs text-slate-400">Pontas (grupo · PE · porta do cliente · VLAN)</div>
        {f.endpoints.map((e, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <select value={e._g || ""} onChange={(x) => { setPlan(null); setF({ ...f, endpoints: f.endpoints.map((y, j) => (j === i ? { ...y, _g: x.target.value, device_id: x.target.value && y.device_id && !(devs.find((d) => d.id === y.device_id)?.tags || []).includes(x.target.value) ? "" : y.device_id } : y)) }); }}
              className={`${sel} w-44`} title="filtrar os PEs pelo grupo" data-testid={`prov-group-${i}`}><option value="">todos os grupos</option>{groups.map((g) => <option key={g} value={g}>{g} ({inGroup(g).length})</option>)}</select>
            <select value={e.device_id} onChange={(x) => { updEp(i, "device_id", x.target.value); loadIfs(x.target.value); }} className={`${sel} w-56`}><option value="">— PE{e._g ? ` de ${e._g}` : ""} —</option>{inGroup(e._g).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            {e.device_id && Array.isArray(ifs[e.device_id]) && ifs[e.device_id].length > 0 ? (
              <select value={e.iface} onChange={(x) => updEp(i, "iface", x.target.value)} className={`${sel} w-64 font-mono text-xs`} data-testid={`prov-iface-${i}`}>
                <option value="">— interface —</option>
                {ifs[e.device_id].map((x) => <option key={x.index} value={x.name}>{x.name}{x.alias ? ` — ${x.alias}` : ""}{x.speed_mbps ? ` · ${x.speed_mbps >= 1000 ? `${x.speed_mbps / 1000}G` : `${x.speed_mbps}M`}` : ""}{x.oper && x.oper !== "up" ? ` · ${x.oper}` : ""}</option>)}
              </select>
            ) : (
              <Input value={e.iface} onChange={(x) => updEp(i, "iface", x.target.value)} placeholder={ifs[e.device_id] === "loading" ? "lendo interfaces…" : "GigabitEthernet0/3/1"} className={`${inp} h-9 w-56 font-mono`} />
            )}
            {e.device_id && <button type="button" title="ler as interfaces de novo (SNMP)" className="text-xs text-slate-500 hover:text-slate-200" onClick={() => loadIfs(e.device_id, true)}>↻</button>}
            <Input value={e.vlan} onChange={(x) => updEp(i, "vlan", x.target.value)} placeholder="VLAN" className={`${inp} h-9 w-24`} />
            {f.kind !== "l3vpn" && <Input value={e.peer_ip} onChange={(x) => updEp(i, "peer_ip", x.target.value)} placeholder="loopback do outro PE (vazio = IP cadastrado)" className={`${inp} h-9 w-72 font-mono`} />}
            {f.kind === "l3vpn" && <Input value={e.ip} onChange={(x) => updEp(i, "ip", x.target.value)} placeholder="IP/máscara (ex.: x.x.x.1/30)" className={`${inp} h-9 w-56 font-mono`} />}
            {f.kind !== "vpws" && f.endpoints.length > 1 && <button className="text-xs text-red-400" onClick={() => setF({ ...f, endpoints: f.endpoints.filter((_, j) => j !== i) })}>×</button>}
          </div>))}
        {f.kind !== "vpws" && <button className="text-xs text-sky-500" onClick={() => setF({ ...f, endpoints: [...f.endpoints, { ...EP }] })}><Plus className="w-3 h-3 inline" /> ponta</button>}
        <div className="flex gap-2"><Button variant="outline" onClick={preview} disabled={!!busy}>{busy === "preview" ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Eye className="w-4 h-4 mr-1" />}Gerar e conferir</Button></div>
        {plan && <div className="space-y-3 border-t border-line pt-3">
          {plan.vc_id && <div className="text-sm text-slate-300">VC-ID reservado: <b>{plan.vc_id}</b>{plan.kind === "vpls" ? ` · VSI ${plan.vsi || `VSI-${plan.vc_id}`}` : ""}</div>}
          <div className="grid gap-3 md:grid-cols-2">{plan.endpoints.map((e, i) => (
            <div key={i} className="space-y-1">
              <div className="text-sm text-slate-200">{e.device} <span className="text-xs text-slate-500">({e.vendor})</span>
                {e.vlan_conflict && <span className="ml-2 text-xs text-amber-400">⚠ a VLAN {e.vlan} já aparece na configuração desta porta (último backup)</span>}
                {!e.has_backup && <span className="ml-2 text-xs text-slate-500">sem backup para conferir a VLAN</span>}</div>
              <pre className="text-[11px] font-mono bg-sunken border border-line rounded p-2 whitespace-pre-wrap text-slate-300">{e.apply}</pre>
              <details className="text-xs text-slate-500"><summary className="cursor-pointer">desfazer</summary><pre className="font-mono whitespace-pre-wrap">{e.rollback}</pre></details>
            </div>))}</div>
          <div className="flex flex-wrap items-center gap-3">
            {plan.endpoints.some((e) => e.vlan_conflict) && <label className="flex items-center gap-2 text-sm text-amber-400"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />aplicar mesmo assim</label>}
            <Button onClick={apply} disabled={!!busy || (plan.endpoints.some((e) => e.vlan_conflict) && !force)} data-testid="prov-apply">{busy === "apply" ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}Aplicar nos equipamentos</Button>
            <span className="text-[11px] text-slate-500">Passa pela política de comandos. Ponta que der erro → as já aplicadas são desfeitas.</span>
          </div>
        </div>}
      </div>
      <div className={`${box} p-4`}>
        <div className="text-xs text-slate-500 mb-2">Serviços provisionados</div>
        {!list.length && <div className="text-sm text-slate-500">Nenhum ainda.</div>}
        {list.map((s) => {
          const [lbl, cls] = STATE[s.state] || [s.state, ""];
          return (
            <div key={s.id} className="border-t border-line/60 py-2 first:border-0">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-slate-100">{s.desc || s.name || "—"}</span><span className="text-xs text-slate-400">{KINDS[s.kind]}{s.vc_id ? ` · VC ${s.vc_id}` : ""}{s.vrf ? ` · VRF ${s.vrf}` : ""}</span>
                <span className="text-xs text-slate-400">{s.endpoints.map((e) => `${e.device} ${e.iface}.${e.vlan}`).join(" ⇄ ")}</span>
                <span className={`text-xs ${cls}`}>{lbl}</span>
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === s.id ? null : s.id)}>registro</Button>
                  {s.state === "applied" && <Button size="sm" variant="ghost" className="text-red-400" onClick={async () => { if (!window.confirm("Remover o serviço dos equipamentos (roda o 'desfazer')?")) return; try { await api.post(`/prov/services/${s.id}/remove`); toast.success("Removido"); loadList(); } catch (e) { toast.error(formatApiError(e)); } }}><Trash2 className="w-4 h-4" /></Button>}
                </span>
              </div>
              {open === s.id && <div className="mt-2 space-y-2">{(s.log || []).map((l, i) => (
                <div key={i}><div className={`text-xs ${l.ok === false ? "text-red-400" : "text-slate-400"}`}>{l.device} · {l.step}{l.ok === false ? " — erro" : ""}</div>
                  <pre className="text-[11px] font-mono bg-sunken border border-line rounded p-2 whitespace-pre-wrap text-slate-400 max-h-40 overflow-auto">{l.out}</pre></div>))}</div>}
            </div>);
        })}
      </div>
    </div>
  );
}
