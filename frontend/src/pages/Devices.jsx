import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, formatApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, TerminalSquare, Trash2, Pencil, Search, Wifi, WifiOff, Zap, Upload, Download, KeyRound, Play, X, Loader2, Copy, Send, Globe, Radar, Router, BellOff } from "lucide-react";
import { TransferDialog } from "@/components/TransferDialog";
import { ImportDevicesDialog } from "@/components/ImportDevicesDialog";
import { VendorScanDialog } from "@/components/VendorScanDialog";
import { ExportDevicesDialog } from "@/components/ExportDevicesDialog";
import { BulkEditDevicesDialog } from "@/components/BulkEditDevicesDialog";

const VIEW_KEY = "bastion_devices_view";
// elemento que rola a lista (a própria página tem overflow; senão, o primeiro pai que rola)
function scrollParent(el) {
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
}

export const DEVICE_TYPES = [
  ["linux", "Linux / Unix"], ["mikrotik", "Mikrotik RouterOS"], ["cisco", "Cisco IOS/NX-OS"], ["huawei", "Huawei VRP"], ["juniper", "Juniper Junos"],
  ["ubiquiti", "Ubiquiti"], ["datacom", "Datacom DmOS"], ["zte", "ZTE (OLT / Switch)"], ["fiberhome", "FiberHome (OLT)"], ["tplink", "TP-Link (OLT)"], ["a10", "A10 Thunder (CGNAT)"], ["other", "Outro (legado)"],
];
const typeLabel = (t) => DEVICE_TYPES.find(x => x[0] === t)?.[1] || t || "linux";

const emptyDevice = { name: "", host: "", port: 22, protocol: "ssh", owner_id: "", username: "", password: "", clear_password: false, device_type: "linux", tags: "", agent_id: "", description: "", backup_enabled: true, backup_command: "", snmp_community: "", snmp_port: 161, no_alert: false };

// SNMP: verde = community respondeu · vermelho = não respondeu · cinza = sem community no equipamento · contorno = não testado
function SnmpButton({ d, busy, onTest, size = "h-8" }) {
  const has = !!(d.snmp_community || "").trim();
  const st = has ? d.snmp_status : "none";
  const cls = st === "ok" ? "text-emerald-300 border-emerald-600/60 bg-emerald-500/10"
    : st === "fail" ? "text-red-300 border-red-600/70 bg-red-500/10"
      : !has ? "text-slate-600 border-slate-700/60 cursor-not-allowed" : "text-slate-300 border-slate-500/60 hover:bg-slate-800";
  const title = !has ? "Sem community SNMP configurada neste equipamento"
    : st === "ok" ? `SNMP ok${d.snmp_sys_name ? ` (${d.snmp_sys_name})` : ""} — clique para testar de novo`
      : st === "fail" ? `SNMP falhou: ${d.snmp_error || "sem resposta"} — clique para testar de novo` : "Testar a community SNMP";
  return (
    <button type="button" onClick={() => has && onTest(d)} disabled={busy} title={title} data-testid={`snmp-test-${d.id}`} data-status={st || "untested"}
      className={`${size} px-1.5 rounded-md border text-[10px] font-mono font-semibold tracking-wide inline-flex items-center ${cls}`}>
      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : "SNMP"}
    </button>
  );
}

export default function Devices() {
  const [devices, setDevices] = useState([]);
  const [agents, setAgents] = useState([]);
  // filtros e posição da lista ficam guardados: sair e voltar para Equipamentos continua no mesmo grupo/tipo/busca
  const [view0] = useState(() => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || "{}") || {}; } catch { return {}; } });
  const [q, setQ] = useState(view0.q || "");
  const [tagFilter, setTagFilter] = useState(view0.tag || "");
  const [typeFilter, setTypeFilter] = useState(view0.type || "");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [cloneOf, setCloneOf] = useState(null);
  const [form, setForm] = useState(emptyDevice);
  const [importOpen, setImportOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [statusFilter, setStatusFilter] = useState(view0.status || "");
  const [pinging, setPinging] = useState(false);
  const [snmpBusy, setSnmpBusy] = useState(() => new Set());
  const [snmpAll, setSnmpAll] = useState(false);
  const lastClicked = useRef(null);
  const [vpns, setVpns] = useState([]);
  const nav = useNavigate();

  const load = async () => {
    const [d, a] = await Promise.all([api.get("/devices"), api.get("/agents")]);
    setDevices(d.data); setAgents(a.data);
    api.get("/vpns").then(r => setVpns(r.data?.items || [])).catch(() => setVpns([]));
    // descarta da seleção o que não existe mais
    const ids = new Set(d.data.map(x => x.id));
    setSelected(prev => new Set([...prev].filter(id => ids.has(id))));
  };
  useEffect(() => { load(); }, []);

  const openNew = () => { setEditing(null); setCloneOf(null); setForm(emptyDevice); setOpen(true); };
  const toForm = (d) => ({ ...emptyDevice, ...d, tags: (d.tags || []).join(", "), agent_id: d.vpn_id ? `vpn:${d.vpn_id}` : d.agent_id || "", protocol: d.protocol || "ssh", owner_id: d.owner_id || "", password: "", clear_password: false, device_type: d.device_type || "linux", backup_enabled: d.backup_enabled !== false, backup_command: d.backup_command || "", description: d.description || "", username: d.username || "", snmp_community: d.snmp_community || "", snmp_port: d.snmp_port || 161, no_alert: !!d.no_alert });
  const openEdit = (d) => { setEditing(d); setCloneOf(null); setForm(toForm(d)); setOpen(true); };
  // Duplicar: mesmo formulário do "novo", pré-preenchido; a senha é copiada no servidor
  const openClone = (d) => {
    setEditing(null); setCloneOf(d);
    setForm({ ...toForm(d), name: `${d.name} (cópia)`, host: "" });
    setOpen(true);
  };

  const save = async () => {
    const payload = {
      name: form.name.trim(),
      host: form.host.trim(),
      port: Number(form.port) || (form.protocol === "telnet" ? 23 : 22),
      protocol: form.protocol || "ssh",
      username: form.username.trim(),
      password: form.password || null,
      clear_password: !!form.clear_password,
      device_type: form.device_type || "linux",
      tags: form.tags.split(",").map(t => t.trim()).filter(Boolean),
      agent_id: form.agent_id && !form.agent_id.startsWith("vpn:") ? form.agent_id : null,
      vpn_id: form.agent_id?.startsWith("vpn:") ? form.agent_id.slice(4) : null,
      description: form.description || "",
      backup_enabled: form.backup_enabled !== false,
      backup_command: (form.backup_command || "").trim() || null,
      snmp_community: (form.snmp_community || "").trim(),
      snmp_port: Number(form.snmp_port) || 161,
      no_alert: !!form.no_alert,
      copy_password_from: cloneOf?.has_password && !form.password && !form.clear_password ? cloneOf.id : null,
    };
    if (!payload.name || !payload.host) return toast.error("Nome e host são obrigatórios");
    if (cloneOf && devices.some(x => x.name.trim().toLowerCase() === payload.name.toLowerCase() && x.host === payload.host && Number(x.port) === payload.port))
      return toast.error("Já existe um equipamento com esse nome, host e porta");
    try {
      if (editing) await api.put(`/devices/${editing.id}`, payload);
      else await api.post("/devices", payload);
      toast.success(editing ? "Equipamento atualizado" : cloneOf ? `Cópia de ${cloneOf.name} criada` : "Equipamento cadastrado");
      setOpen(false); await load();
    } catch (e) { toast.error(formatApiError(e)); }
  };

  const testSnmp = async () => {
    if (!editing) return;
    toast.info("Testando SNMP…");
    try {
      const { data } = await api.post(`/devices/${editing.id}/snmp-test`);
      data.ok ? toast.success(`SNMP ok: ${data.sys_name || "respondeu"}${data.via_agent ? " (via agente)" : ""}`) : toast.error(`SNMP: ${data.error}`);
    } catch (e) { toast.error(formatApiError(e)); }
  };

  const del = async (d) => {
    if (!window.confirm(`Excluir ${d.name}?`)) return;
    await api.delete(`/devices/${d.id}`);
    toast.success("Excluído"); load();
  };

  const ping = async (d) => {
    toast.info(`Ping em ${d.name}…`);
    try {
      const { data } = await api.post(`/devices/${d.id}/ping`);
      toast.success(`${d.name}: ${data.status} ${data.latency_ms ? `(${data.latency_ms}ms)` : ""}`);
      load();
    } catch (e) { toast.error(formatApiError(e)); }
  };

  const patchDev = (id, patch) => setDevices(ds => ds.map(x => (x.id === id ? { ...x, ...patch } : x)));
  const snmpTest = async (d) => {
    setSnmpBusy(b => new Set(b).add(d.id));
    try {
      const { data } = await api.post(`/devices/${d.id}/snmp-test?own_only=true`);
      patchDev(d.id, { snmp_status: data.status, snmp_error: data.error || "", snmp_sys_name: data.sys_name || "" });
      if (data.status === "ok") toast.success(`${d.name}: SNMP ok${data.sys_name ? ` — ${data.sys_name}` : ""}`);
      else if (data.status === "fail") toast.error(`${d.name}: SNMP falhou — ${data.error}`);
    } catch (e) { toast.error(formatApiError(e)); }
    finally { setSnmpBusy(b => { const n = new Set(b); n.delete(d.id); return n; }); }
  };
  const snmpSelected = async () => {
    setSnmpAll(true);
    const ids = selectedIds.filter(id => (devices.find(x => x.id === id)?.snmp_community || "").trim());
    if (!ids.length) { setSnmpAll(false); return toast.info("Nenhum dos selecionados tem community SNMP configurada"); }
    toast.info(`Testando SNMP em ${ids.length} equipamento(s)…`);
    try {
      const { data } = await api.post("/devices/snmp-test-all", { device_ids: ids });
      data.forEach(r => patchDev(r.id, { snmp_status: r.status, snmp_error: r.error || "", snmp_sys_name: r.sys_name || "" }));
      const ok = data.filter(r => r.status === "ok").length;
      toast[ok === data.length ? "success" : "warning"](`SNMP: ${ok} ok · ${data.length - ok} com falha`);
    } catch (e) { toast.error(formatApiError(e)); } finally { setSnmpAll(false); }
  };

  const allTags = Array.from(new Set(devices.flatMap(d => d.tags || []))).sort();
  // marcas/modelos (tipo do equipamento) dentro do grupo escolhido
  const groupTypes = tagFilter ? Object.entries(devices.filter(d => (d.tags || []).includes(tagFilter))
    .reduce((acc, d) => { const t = d.device_type || "linux"; acc[t] = (acc[t] || 0) + 1; return acc; }, {}))
    .sort((a, b) => typeLabel(a[0]).localeCompare(typeLabel(b[0]))) : [];
  const tagCount = devices.reduce((acc, d) => { (d.tags || []).forEach(t => { acc[t] = (acc[t] || 0) + 1; }); return acc; }, {});
  const filtered = useMemo(() => devices.filter(d => {
    const ql = q.toLowerCase();
    const matchQ = !q || d.name.toLowerCase().includes(ql) || d.host.includes(q) || (d.description || "").toLowerCase().includes(ql);
    const matchTag = !tagFilter || (d.tags || []).includes(tagFilter);
    const matchType = !tagFilter || !typeFilter || (d.device_type || "linux") === typeFilter;
    const st = d.status === "online" || d.status === "offline" ? d.status : "unknown";
    const matchStatus = !statusFilter || (statusFilter === "muted" ? !!d.no_alert : st === statusFilter);
    return matchQ && matchTag && matchType && matchStatus;
  }), [devices, q, tagFilter, typeFilter, statusFilter]);

  // ---- desenho em partes: com milhares de equipamentos, montar todas as linhas de uma vez travava a tela ----
  const PAGE = 150;
  const [limit, setLimit] = useState(Math.max(PAGE, Number(view0.limit) || 0));
  const restoring = useRef(true);              // 1ª montagem: não zera o que veio guardado
  useEffect(() => { if (!restoring.current) setLimit(PAGE); }, [q, tagFilter, typeFilter, statusFilter]);
  useEffect(() => { if (!restoring.current) setTypeFilter(""); }, [tagFilter]);
  useEffect(() => { restoring.current = false; }, []);
  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ q, tag: tagFilter, type: typeFilter, status: statusFilter, limit, scroll: view0.scroll || 0 })); } catch { /* ok */ }
  }, [q, tagFilter, typeFilter, statusFilter, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  // rolagem: guarda ao sair e volta para o mesmo ponto quando a lista carregar
  const pageRef = useRef(null);
  const scrolled = useRef(false);
  useEffect(() => {
    const sc = scrollParent(pageRef.current);
    return () => {
      try {
        const v = JSON.parse(localStorage.getItem(VIEW_KEY) || "{}");
        localStorage.setItem(VIEW_KEY, JSON.stringify({ ...v, scroll: sc ? sc.scrollTop : window.scrollY }));
      } catch { /* ok */ }
    };
  }, []);
  useEffect(() => {
    if (scrolled.current || !devices.length || !view0.scroll) return;
    scrolled.current = true;
    requestAnimationFrame(() => { const sc = scrollParent(pageRef.current); if (sc) sc.scrollTop = view0.scroll; else window.scrollTo(0, view0.scroll); });
  }, [devices.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);
  const more = filtered.length - shown.length;
  const sentinel = useRef(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || more <= 0 || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setLimit(l => l + PAGE); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, shown.length]);
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches);
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 767px)");
    if (!mq) return undefined;
    const f = () => setIsMobile(mq.matches);
    mq.addEventListener?.("change", f);
    return () => mq.removeEventListener?.("change", f);
  }, []);

  // ---- seleção ----
  const filteredIds = filtered.map(d => d.id);
  const selectedIds = [...selected];
  const selInView = filteredIds.filter(id => selected.has(id)).length;
  const allInViewChecked = filteredIds.length > 0 && selInView === filteredIds.length;
  const headerState = allInViewChecked ? true : selInView > 0 ? "indeterminate" : false;

  const toggleAllInView = () => setSelected(prev => {
    const next = new Set(prev);
    if (allInViewChecked) filteredIds.forEach(id => next.delete(id));
    else filteredIds.forEach(id => next.add(id));
    return next;
  });

  // Shift+clique seleciona o intervalo desde o último clicado
  const toggleRow = (id, shift) => {
    setSelected(prev => {
      const next = new Set(prev);
      const on = !prev.has(id);
      const last = lastClicked.current;
      if (shift && last && last !== id) {
        const a = filteredIds.indexOf(last), b = filteredIds.indexOf(id);
        if (a >= 0 && b >= 0) {
          filteredIds.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => on ? next.add(x) : next.delete(x));
          return next;
        }
      }
      on ? next.add(id) : next.delete(id);
      return next;
    });
    lastClicked.current = id;
  };
  const clearSelection = () => setSelected(new Set());
  const selectOffline = () => setSelected(new Set(filtered.filter(d => d.status === "offline").map(d => d.id)));

  const pingSelected = async () => {
    setPinging(true);
    toast.info(`Ping em ${selectedIds.length} equipamento(s)…`);
    try {
      const { data } = await api.post("/devices/ping-all", { device_ids: selectedIds });
      const on = data.filter(r => r.status === "online").length;
      toast.success(`${on} online · ${data.length - on} offline`);
      load();
    } catch (e) { toast.error(formatApiError(e)); }
    finally { setPinging(false); }
  };

  const deleteSelected = async () => {
    const n = selectedIds.length;
    if (!window.confirm(`Excluir ${n} equipamento(s)? Essa ação não pode ser desfeita.`)) return;
    try {
      const { data } = await api.post("/devices/bulk-delete", { device_ids: selectedIds });
      toast.success(`${data.deleted} excluído(s)`);
      clearSelection(); load();
    } catch (e) { toast.error(formatApiError(e)); }
  };

  const batchSelected = () => nav("/batch", { state: { deviceIds: selectedIds } });

  const agentName = (id) => agents.find(a => a.id === id)?.name || "—";
  const viaName = (d) => (d.vpn_id ? `VPN · ${vpns.find(v => v.id === d.vpn_id)?.name || "?"}` : agentName(d.agent_id));

  return (
    <div ref={pageRef} className="p-4 md:p-6 flex-1 overflow-y-auto" data-testid="devices-page">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-6">
        <div>
          <h1 className="font-heading text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-slate-100 mt-1">Equipamentos</h1>
          <p className="hidden md:block text-slate-400 mt-2 text-sm">Cadastre hosts com porta SSH customizada e associe a um agente proxy.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setScanOpen(true)} data-testid="scan-devices-btn" title="Cole uma lista de IPs e descubra o fabricante de cada um"
                  className="border-line bg-panel text-slate-200 hover:bg-slate-800">
            <Radar className="w-4 h-4 md:mr-2" /><span className="hidden md:inline">Identificar por lista</span>
          </Button>
          <Button variant="outline" onClick={() => setImportOpen(true)} data-testid="import-devices-btn"
                  className="border-line bg-panel text-slate-200 hover:bg-slate-800">
            <Upload className="w-4 h-4 md:mr-2" /><span className="hidden md:inline">Importar CSV</span>
          </Button>
          <Button variant="outline" onClick={() => setExportOpen(true)} disabled={!devices.length} data-testid="export-devices-btn"
                  className="border-line bg-panel text-slate-200 hover:bg-slate-800">
            <Download className="w-4 h-4 md:mr-2" /><span className="hidden md:inline">Exportar</span>
          </Button>
          <Button onClick={openNew} data-testid="add-device-btn" className="bg-brand hover:bg-brand-strong">
            <Plus className="w-4 h-4 mr-1 md:mr-2" /> <span className="md:hidden">Novo</span><span className="hidden md:inline">Novo Equipamento</span>
          </Button>
        </div>
      </div>
      <ImportDevicesDialog open={importOpen} onOpenChange={setImportOpen} onDone={load} />
      <VendorScanDialog open={scanOpen} onOpenChange={setScanOpen} agents={agents} onDone={load} />
      <ExportDevicesDialog open={exportOpen} onOpenChange={setExportOpen} total={devices.length} filteredIds={filteredIds} selectedIds={selectedIds} />
      <TransferDialog open={sendOpen} onOpenChange={setSendOpen} preset={{ device_ids: [...selected], tab: "devices" }} />
      <BulkEditDevicesDialog open={bulkOpen} onOpenChange={setBulkOpen} deviceIds={selectedIds} agents={agents} vpns={vpns} deviceTypes={DEVICE_TYPES} onDone={load} />

      <div className="flex gap-3 mb-4 flex-wrap">
        <div className="relative w-full md:w-auto">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <Input placeholder="Buscar por nome ou IP..." data-testid="search-devices-input" value={q} onChange={(e) => setQ(e.target.value)}
                 className="pl-9 w-full md:w-72 bg-surface border-line font-mono text-sm" />
        </div>
        {allTags.length > 0 && (
          <Select value={tagFilter || "__all"} onValueChange={v => setTagFilter(v === "__all" ? "" : v)}>
            <SelectTrigger data-testid="tag-filter" aria-label="Filtrar por grupo"
              className={`h-9 w-auto min-w-[11rem] gap-2 rounded-full px-4 text-sm ${tagFilter ? "border-brand bg-brand/15 text-slate-100" : "border-line bg-surface text-slate-200"}`}>
              <span className="text-[11px] font-semibold tracking-wide text-slate-400">GRUPO</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value="__all" data-testid="tag-filter-all">Todos <span className="text-slate-500">({devices.length})</span></SelectItem>
              {allTags.map(t => (
                <SelectItem key={t} value={t} data-testid={`tag-filter-${t}`}>{t} <span className="text-slate-500">({tagCount[t] || 0})</span></SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {tagFilter && groupTypes.length > 0 && (
          <Select value={typeFilter || "__all"} onValueChange={v => setTypeFilter(v === "__all" ? "" : v)}>
            <SelectTrigger data-testid="type-filter" aria-label="Filtrar por tipo"
              className={`h-9 w-auto min-w-[11rem] gap-2 rounded-full px-4 text-sm ${typeFilter ? "border-brand bg-brand/15 text-slate-100" : "border-line bg-surface text-slate-200"}`}>
              <span className="text-[11px] font-semibold tracking-wide text-slate-400">TIPO</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value="__all" data-testid="type-filter-all">Todos <span className="text-slate-500">({tagCount[tagFilter] || 0})</span></SelectItem>
              {groupTypes.map(([t, n]) => (
                <SelectItem key={t} value={t} data-testid={`type-filter-${t}`}>{typeLabel(t)} <span className="text-slate-500">({n})</span></SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="flex gap-1 md:ml-auto overflow-x-auto" data-testid="status-filter">
          {[["", "Todos"], ["online", "Online"], ["offline", "Offline"], ["unknown", "Sem status"], ...(devices.some(d => d.no_alert) ? [["muted", `Sem alarme (${devices.filter(d => d.no_alert).length})`]] : [])].map(([v, l]) => (
            <button key={v || "all"} onClick={() => setStatusFilter(v)} data-testid={`status-filter-${v || "all"}`}
              className={`text-xs font-mono px-2.5 py-1 rounded border ${statusFilter === v ? "border-brand bg-brand/15 text-slate-100" : "border-line bg-surface text-slate-400 hover:text-slate-200"}`}>{l}</button>
          ))}
        </div>
      </div>

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 px-3 py-2 rounded border border-brand/50 bg-brand/10" data-testid="selection-bar">
          <span className="text-sm text-slate-100 font-mono mr-1" data-testid="selection-count">
            {selected.size} selecionado(s)
            {selected.size !== selInView && <span className="text-slate-400"> · {selInView} visível(is)</span>}
          </span>
          <Button size="sm" variant="ghost" onClick={pingSelected} disabled={pinging} data-testid="bulk-ping-btn" className="text-amber-400 hover:bg-amber-950/40">
            {pinging ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Zap className="w-4 h-4 mr-1.5" />} Ping
          </Button>
          <Button size="sm" variant="ghost" onClick={snmpSelected} disabled={snmpAll} data-testid="bulk-snmp-btn" className="text-emerald-300 hover:bg-emerald-950/40">
            {snmpAll ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <span className="text-[10px] font-mono font-semibold mr-1.5 px-1 border border-emerald-600/60 rounded">SNMP</span>} Testar SNMP
          </Button>
          <Button size="sm" variant="ghost" onClick={batchSelected} data-testid="bulk-batch-btn" className="text-brand-soft hover:bg-brand/15">
            <Play className="w-4 h-4 mr-1.5" /> Executar em lote
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setBulkOpen(true)} data-testid="bulk-edit-btn" className="text-slate-200 hover:bg-slate-800">
            <Pencil className="w-4 h-4 mr-1.5" /> Editar em massa
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSendOpen(true)} data-testid="bulk-send-btn" className="text-brand-soft hover:bg-brand/15" title="Copiar para outro usuário">
            <Send className="w-4 h-4 mr-1.5" /> Enviar para usuário
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setExportOpen(true)} data-testid="bulk-export-btn" className="text-slate-200 hover:bg-slate-800">
            <Download className="w-4 h-4 mr-1.5" /> Exportar
          </Button>
          <Button size="sm" variant="ghost" onClick={deleteSelected} data-testid="bulk-delete-btn" className="text-red-400 hover:bg-red-950/40">
            <Trash2 className="w-4 h-4 mr-1.5" /> Excluir
          </Button>
          <Button size="sm" variant="ghost" onClick={clearSelection} data-testid="bulk-clear-btn" className="ml-auto text-slate-400 hover:bg-slate-800">
            <X className="w-4 h-4 mr-1.5" /> Limpar seleção
          </Button>
        </div>
      )}

      {/* celular: lista em cartões — tocar abre o terminal */}
      {isMobile && <div className="md:hidden space-y-2" data-testid="devices-mobile-list">
        {filtered.length === 0 && <div className="text-center py-10 text-slate-500 font-mono text-sm">Nenhum equipamento encontrado</div>}
        {shown.map(d => (
          <div key={d.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 ${selected.has(d.id) ? "border-brand/60 bg-brand/10" : "border-line bg-surface"}`}>
            <button className="flex-1 min-w-0 text-left" onClick={() => nav(`/terminal/${d.id}`)} data-testid={`mobile-device-${d.id}`}>
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${d.status === "online" ? "bg-emerald-400" : d.status === "offline" ? "bg-red-400" : "bg-slate-600"}`} />
                <span className="text-slate-100 font-medium truncate">{d.name}</span>
                {d.no_alert && <BellOff className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-label="não alarma" />}
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                {d.host}:{d.port} · {d.protocol === "telnet" ? "telnet" : "ssh"} · {typeLabel(d.device_type)}{d.latency_ms ? ` · ${d.latency_ms} ms` : ""}
              </div>
            </button>
            <Button size="sm" variant="ghost" onClick={() => ping(d)} className="h-9 w-9 p-0 text-amber-400" title="Ping"><Zap className="w-4 h-4" /></Button>
            <SnmpButton d={d} busy={snmpBusy.has(d.id)} onTest={snmpTest} size="h-9" />
            <Button size="sm" variant="ghost" onClick={() => openEdit(d)} className="h-9 w-9 p-0 text-slate-300" title="Editar"><Pencil className="w-4 h-4" /></Button>
          </div>
        ))}
        {more > 0 && <div ref={sentinel} className="py-3 text-center text-xs text-slate-500">carregando mais… ({shown.length} de {filtered.length})</div>}
      </div>}

      {!isMobile && <Card className="hidden md:block bg-surface border-line overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-slate-500 bg-panel">
              <tr>
                <th className="pl-4 pr-1 py-3 w-8">
                  <Checkbox checked={headerState} onCheckedChange={toggleAllInView} disabled={!filteredIds.length}
                            data-testid="select-all-devices" aria-label="Selecionar todos os visíveis" className="border-slate-500" />
                </th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Nome</th>
                <th className="text-left px-4 py-3">Host:Porta</th>
                <th className="text-left px-4 py-3">Tipo</th>
                <th className="text-left px-4 py-3">Usuário</th>
                <th className="text-left px-4 py-3">Agente</th>
                <th className="text-left px-4 py-3">Tags</th>
                <th className="text-left px-4 py-3">Latência</th>
                <th className="text-right px-4 py-3">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.length === 0 && (
                <tr><td colSpan={10} className="text-center py-10 text-slate-500 font-mono">Nenhum equipamento encontrado</td></tr>
              )}
              {shown.map(d => (
                <tr key={d.id} data-testid={`device-row-${d.id}`} className={selected.has(d.id) ? "bg-brand/10" : "hover:bg-slate-900/40"}>
                  <td className="pl-4 pr-1 py-3" onClick={(e) => { e.preventDefault(); toggleRow(d.id, e.shiftKey); }}>
                    <Checkbox checked={selected.has(d.id)} data-testid={`select-device-${d.id}`} aria-label={`Selecionar ${d.name}`} className="border-slate-500" />
                  </td>
                  <td className="px-4 py-3">
                    {d.status === "online" ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-mono text-xs"><Wifi className="w-3.5 h-3.5" /> online</span>
                    ) : d.status === "offline" ? (
                      <span className="inline-flex items-center gap-1.5 text-red-400 font-mono text-xs"><WifiOff className="w-3.5 h-3.5" /> offline</span>
                    ) : (
                      <span className="text-slate-500 font-mono text-xs">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-100 font-medium">{d.name}{d.no_alert && <span title="Não alarma no Telegram quando cai ou volta" data-testid={`device-muted-${d.id}`}><BellOff className="w-3.5 h-3.5 inline ml-1.5 text-slate-500" aria-label="não alarma" /></span>}</td>
                  <td className="px-4 py-3 font-mono text-slate-300">{d.host}:{d.port} <span data-testid={`device-proto-${d.id}`} className={`ml-1 text-[9px] uppercase px-1 py-0.5 rounded border ${d.protocol === "telnet" ? "border-amber-500/40 text-amber-400" : "border-line text-slate-500"}`}>{d.protocol || "ssh"}</span></td>
                  <td className="px-4 py-3 text-xs text-slate-400" data-testid={`device-type-${d.id}`}>{typeLabel(d.device_type)}</td>
                  <td className="px-4 py-3 font-mono text-slate-400">
                    <span className="inline-flex items-center gap-1.5">{d.username || <span className="text-slate-600">padrão</span>}
                      {d.has_password && <KeyRound className="w-3 h-3 text-amber-400" title="senha própria" />}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-400 text-xs">{viaName(d)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {(d.tags || []).map(t => <Badge key={t} className="bg-panel border border-line text-slate-300 text-[10px]">{t}</Badge>)}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400">{d.latency_ms ? `${d.latency_ms} ms` : "—"}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => ping(d)} data-testid={`ping-device-${d.id}`} className="text-amber-400 hover:bg-amber-950/40">
                        <Zap className="w-4 h-4" />
                      </Button>
                      <SnmpButton d={d} busy={snmpBusy.has(d.id)} onTest={snmpTest} />
                      <Button size="sm" variant="ghost" onClick={() => nav(`/terminal/${d.id}`)} data-testid={`connect-ssh-${d.id}`} className="text-brand-soft hover:bg-brand/15">
                        <TerminalSquare className="w-4 h-4" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => nav(`/web?device=${d.id}`)} data-testid={`open-web-${d.id}`} className="text-brand-soft hover:bg-brand/15" title="Abrir página web (http/https)">
                        <Globe className="w-4 h-4" />
                      </Button>
                      {d.device_type === "mikrotik" && (
                        <Button size="sm" variant="ghost" onClick={() => nav(`/winbox?device=${d.id}`)} data-testid={`open-winbox-${d.id}`} className="text-brand-soft hover:bg-brand/15" title="Abrir túnel do Winbox">
                          <Router className="w-4 h-4" />
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => openEdit(d)} data-testid={`edit-device-${d.id}`} className="text-slate-300 hover:bg-slate-800" title="Editar">
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => openClone(d)} data-testid={`clone-device-${d.id}`} className="text-slate-300 hover:bg-slate-800" title="Duplicar (muda só nome e IP)">
                        <Copy className="w-4 h-4" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => del(d)} data-testid={`delete-device-${d.id}`} className="text-red-400 hover:bg-red-950/40">
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {more > 0 && (
          <div ref={sentinel} className="flex items-center justify-center gap-3 py-3 text-xs text-slate-500 border-t border-line" data-testid="devices-more">
            Mostrando {shown.length} de {filtered.length}
            <button onClick={() => setLimit(l => l + PAGE * 4)} className="text-brand-soft hover:underline">mostrar mais</button>
            <button onClick={() => setLimit(filtered.length)} className="text-slate-400 hover:text-slate-200">mostrar todos</button>
          </div>
        )}
      </Card>}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-surface border-line text-slate-100 max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Editar equipamento" : cloneOf ? `Duplicar ${cloneOf.name}` : "Novo equipamento"}</DialogTitle></DialogHeader>
          {cloneOf && (
            <div className="text-[11px] font-mono text-slate-400 -mt-1" data-testid="clone-hint">
              Tudo copiado de <span className="text-slate-200">{cloneOf.name}</span>{cloneOf.has_password ? ", inclusive a senha" : ""}. Troque o nome e o host/IP.
            </div>
          )}
          <div className="space-y-3">
            <div>
              <Label>Nome</Label>
              <Input data-testid="device-form-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="bg-sunken border-line font-mono" />
            </div>
            <div className="grid grid-cols-4 gap-3">
              <div className="col-span-2">
                <Label>Host / IP</Label>
                <Input data-testid="device-form-host" autoFocus={!!cloneOf} placeholder={cloneOf ? `antes: ${cloneOf.host}` : ""} value={form.host} onChange={e => setForm({ ...form, host: e.target.value })} className="bg-sunken border-line font-mono" />
              </div>
              <div>
                <Label>Protocolo</Label>
                <Select value={form.protocol || "ssh"} onValueChange={(v) => setForm({ ...form, protocol: v, port: (v === "telnet" && Number(form.port) === 22) ? 23 : (v === "ssh" && Number(form.port) === 23) ? 22 : form.port })}>
                  <SelectTrigger data-testid="device-form-protocol" className="bg-sunken border-line font-mono"><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-surface border-line text-slate-100">
                    <SelectItem value="ssh">SSH</SelectItem>
                    <SelectItem value="telnet">Telnet</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Porta</Label>
                <Input data-testid="device-form-port" type="number" value={form.port} onChange={e => setForm({ ...form, port: e.target.value })} className="bg-sunken border-line font-mono" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Usuário SSH</Label>
                <Input data-testid="device-form-username" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} placeholder="vazio = usuário padrão" className="bg-sunken border-line font-mono" />
              </div>
              <div>
                <Label>Senha (RADIUS/TACACS)</Label>
                <Input data-testid="device-form-password" type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}
                       placeholder={editing?.has_password ? "•••••••• (mantida)" : cloneOf?.has_password ? "•••••••• (copiada do original)" : "vazio = senha padrão / chave"} className="bg-sunken border-line font-mono" />
                {editing?.has_password && (
                  <label className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 cursor-pointer">
                    <input type="checkbox" data-testid="device-form-clear-password" checked={form.clear_password} onChange={e => setForm({ ...form, clear_password: e.target.checked })} /> remover senha própria
                  </label>
                )}
              </div>
            </div>
            <div>
              <Label>Tipo de equipamento</Label>
              <Select value={form.device_type || "linux"} onValueChange={(v) => setForm({ ...form, device_type: v })}>
                <SelectTrigger data-testid="device-form-type" className="bg-sunken border-line font-mono"><SelectValue /></SelectTrigger>
                <SelectContent className="bg-surface border-line text-slate-100">
                  {DEVICE_TYPES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <div className="text-[11px] text-slate-500 mt-1 font-mono">Equipamentos de rede habilitam algoritmos SSH legados e execução via shell no batch.</div>
            </div>
            <div>
              <Label>Agente Proxy (opcional)</Label>
              <Select value={form.agent_id || "none"} onValueChange={(v) => setForm({ ...form, agent_id: v === "none" ? "" : v })}>
                <SelectTrigger data-testid="device-form-agent" className="bg-sunken border-line font-mono">
                  <SelectValue placeholder="Sem agente (conexão direta)" />
                </SelectTrigger>
                <SelectContent className="bg-surface border-line text-slate-100">
                  <SelectItem value="none">Sem agente (conexão direta)</SelectItem>
                  {agents.map(a => <SelectItem key={a.id} value={a.id}>{a.name}{a.location ? ` · ${a.location}` : ""}</SelectItem>)}
                  {vpns.length > 0 && <div className="px-2 pt-2 pb-1 text-[10px] text-slate-500 border-t border-line mt-1">VPN conectada no servidor</div>}
                  {vpns.map(v => <SelectItem key={v.id} value={`vpn:${v.id}`} data-testid={`device-form-vpn-${v.id}`}>VPN {String(v.type || "").toUpperCase()} · {v.name}{v.status?.state === "up" ? " (conectada)" : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              {form.agent_id?.startsWith("vpn:") && <div className="text-[11px] text-slate-500 mt-1">Acesso direto do servidor pelo túnel da VPN. Ela precisa estar conectada; a rota para o IP deste equipamento entra sozinha (use o IP, não nome DNS).</div>}
            </div>
            <div>
              <Label>Tags (separadas por vírgula)</Label>
              <Input data-testid="device-form-tags" value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} placeholder="Roteador, SP, Core" className="bg-sunken border-line font-mono" />
            </div>
            <div>
              <Label>Descrição</Label>
              <Textarea data-testid="device-form-desc" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="bg-sunken border-line font-mono" />
            </div>
            <div className="grid grid-cols-4 gap-3 items-end">
              <div className="col-span-2">
                <Label>SNMP community (v2c)</Label>
                <Input data-testid="device-form-snmp" value={form.snmp_community} onChange={e => setForm({ ...form, snmp_community: e.target.value })}
                       placeholder="vazio = community padrão dos Mapas" className="bg-sunken border-line font-mono" />
              </div>
              <div>
                <Label>Porta SNMP</Label>
                <Input type="number" value={form.snmp_port} onChange={e => setForm({ ...form, snmp_port: e.target.value })} className="bg-sunken border-line font-mono" />
              </div>
              <Button type="button" variant="outline" disabled={!editing} onClick={testSnmp} data-testid="device-form-snmp-test"
                      title={editing ? "Testa com a community já salva" : "Salve o equipamento primeiro"}
                      className="border-line bg-panel text-slate-200 hover:bg-slate-800">Testar</Button>
            </div>
            <div className="grid grid-cols-3 gap-3 items-end">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pb-2">
                <input type="checkbox" data-testid="device-form-backup-enabled" checked={form.backup_enabled !== false} onChange={e => setForm({ ...form, backup_enabled: e.target.checked })} /> Backup diário
              </label>
              <label className="col-span-3 flex items-center gap-2 text-xs text-slate-300 cursor-pointer" title="Não manda alerta no Telegram/push quando o equipamento cai ou volta (nem das interfaces dele). Continua registrando no histórico.">
                <input type="checkbox" data-testid="device-form-no-alert" checked={!!form.no_alert} onChange={e => setForm({ ...form, no_alert: e.target.checked })} />
                <BellOff className="w-3.5 h-3.5 text-slate-400" /> Não alarmar no Telegram quando cair ou voltar (continua no histórico)
              </label>
              <div className="col-span-2">
                <Label>Comando de backup (opcional, sobrescreve o padrão do tipo)</Label>
                <Input data-testid="device-form-backup-command" value={form.backup_command} onChange={e => setForm({ ...form, backup_command: e.target.value })} placeholder="ex.: show running-config" className="bg-sunken border-line font-mono" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} data-testid="device-form-cancel">Cancelar</Button>
            <Button onClick={save} data-testid="device-form-save" className="bg-brand hover:bg-brand-strong">Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
