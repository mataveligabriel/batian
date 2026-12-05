// MAC colado do BNG/roteador (d401-c37d-9668, d4:01:c3:7d:96:68, d401.c37d.9668) -> d401c37d9668.
// Serial de ONU (HWTC-A1B2C3D4, ZTEGxxxxxxxx) fica como está.
const MAC_RE = /^\s*[0-9a-f]{2}([-:.]?)[0-9a-f]{2}\1?[0-9a-f]{2}\1?[0-9a-f]{2}\1?[0-9a-f]{2}\1?[0-9a-f]{2}\s*$|^\s*[0-9a-f]{4}([-.:])[0-9a-f]{4}\2[0-9a-f]{4}\s*$/i;
export const isMac = (v) => MAC_RE.test(v || "") && (v || "").replace(/[^0-9a-f]/gi, "").length === 12;
export const cleanMac = (v) => (isMac(v) ? v.replace(/[^0-9a-f]/gi, "").toLowerCase() : v);
