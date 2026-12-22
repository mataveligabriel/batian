import React from "react";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";

/** Seletor de grupo (tag) no mesmo estilo da tela Equipamentos. options: [[valor, rótulo, quantidade]]; "" = todos. */
export function GroupPill({ options, value, onChange, allLabel = "Todos", allCount, label = "GRUPO", testid = "group-pill", className = "" }) {
  return (
    <Select value={value || "__all"} onValueChange={v => onChange(v === "__all" ? "" : v)}>
      <SelectTrigger data-testid={testid} aria-label="Filtrar por grupo"
        className={`h-8 w-auto min-w-[10rem] gap-2 rounded-full px-3 text-sm ${value ? "border-brand bg-brand/15 text-slate-100" : "border-line bg-surface text-slate-200"} ${className}`}>
        <span className="text-[10px] font-semibold tracking-wide text-slate-400">{label}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        <SelectItem value="__all" data-testid={`${testid}-all`}>{allLabel}{allCount != null ? <span className="text-slate-500"> ({allCount})</span> : null}</SelectItem>
        {options.map(([v, l, n]) => (
          <SelectItem key={v} value={v} data-testid={`${testid}-${v}`}>{l}{n != null ? <span className="text-slate-500"> ({n})</span> : null}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
