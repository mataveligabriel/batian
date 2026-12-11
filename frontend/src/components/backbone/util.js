export const fmtBps = (v) => {
  if (v == null) return "—";
  const u = [["T", 1e12], ["G", 1e9], ["M", 1e6], ["K", 1e3]].find(([, d]) => Math.abs(v) >= d);
  return u ? `${(v / u[1]).toFixed(v / u[1] >= 100 ? 0 : 1)} ${u[0]}bps` : `${Math.round(v)} bps`;
};
export const fmtMbps = (m) => (m ? (m >= 1000 ? `${+(m / 1000).toFixed(1)} Gbps` : `${m} Mbps`) : "—");
export const ago = (iso) => {
  if (!iso) return "—";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? `há ${Math.round(s)}s` : s < 3600 ? `há ${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s` : `há ${Math.floor(s / 3600)}h`;
};
