"""Receptor TCP dos logs de CGN do A10 (blocos de portas do LSN), dentro do coletor de logs (logd).

O A10 manda o log de CGN por TCP para um service-group (ex.: `cgnv6 service-group SYSLOG tcp`, com
`traffic-replication-type mirror-ip-repl`): o BastiON entra como mais um membro e recebe uma cópia.
Só aceita conexão dos IPs dos CGNATs cadastrados na Rede de Acesso (e dos IPs extras liberados na tela).
Cada alocação vira um documento em `cgn_blocks` (IP público, faixa de portas, IP interno, hora de alocação e de
liberação), guardado pelo tempo da retenção do Registro de IPs.
"""
import asyncio
import ipaddress
import logging
from collections import deque
from datetime import datetime, timedelta, timezone

import iplog

log = logging.getLogger("logd")
MAX_LINE = 16 * 1024
MAX_BUF = 50000


def _now() -> datetime:
    return datetime.now(timezone.utc)


class CgnLog:
    def __init__(self, db, parse_syslog):
        self.db = db
        self.parse_syslog = parse_syslog
        self.buf: list = []
        self.server = None
        self.port = 0
        self.allow: dict = {}             # ip -> cgnat_id
        self.retention_days = 365
        self.stats = {"lines": 0, "parsed": 0, "unparsed": 0, "alloc": 0, "free": 0, "rejected": 0, "dropped": 0}
        self.samples_bad = deque(maxlen=20)
        self.samples_ok = deque(maxlen=10)
        self.rejected = deque(maxlen=10)
        self.peers: dict = {}
        self.error = ""
        self.last_at = None

    async def reload(self):
        cfg = await self.db.config.find_one({"key": "iplog"}, {"_id": 0}) or {}
        acc = await self.db.config.find_one({"key": "access"}, {"_id": 0}) or {}
        self.retention_days = max(30, int(cfg.get("retention_days") or 365))
        allow = {}
        async for d in self.db.devices.find({"id": {"$in": acc.get("cgnats") or []}}, {"_id": 0, "id": 1, "host": 1}):
            try:
                allow[str(ipaddress.ip_address((d.get("host") or "").strip()))] = d["id"]
            except ValueError:
                pass
        for x in cfg.get("cgn_allow") or []:
            ip, _, did = str(x).partition("=")
            try:
                allow.setdefault(str(ipaddress.ip_address(ip.strip())), did.strip() or None)
            except ValueError:
                pass
        self.allow = allow
        want = int(cfg.get("cgn_port") or 65014) if cfg.get("cgn_enabled", True) else 0
        if want != self.port:
            if self.server:
                self.server.close()
                self.server = None
            self.port = want
            if want:
                try:
                    self.server = await asyncio.start_server(self._client, host="0.0.0.0", port=want, limit=MAX_LINE * 2)
                    self.error = ""
                    log.info(f"logs de CGN (A10): escutando TCP {want}")
                except OSError as e:
                    self.error = f"não abriu a TCP {want}: {e}"
                    log.warning(self.error)
                    self.port = 0

    async def _client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        peer = (writer.get_extra_info("peername") or ("?",))[0]
        if peer.startswith("::ffff:"):
            peer = peer[7:]
        if peer not in self.allow:
            self.stats["rejected"] += 1
            if peer not in self.rejected:
                self.rejected.append(peer)
            writer.close()
            return
        cid = self.allow[peer]
        self.peers[peer] = {"since": _now().isoformat(), "cgnat_id": cid, "lines": 0}
        rest = b""
        try:
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                data = rest + chunk
                parts = data.replace(b"\0", b"\n").split(b"\n")
                rest = parts.pop()
                if len(rest) > MAX_LINE:
                    rest = b""
                for ln in parts:
                    if ln.strip():
                        self.line(ln, peer, cid)
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            self.peers.pop(peer, None)
            try:
                writer.close()
            except Exception:
                pass

    def line(self, raw: bytes, peer: str, cid):
        self.stats["lines"] += 1
        p = self.peers.get(peer)
        if p:
            p["lines"] += 1
        raw = raw.strip()
        if raw[:1].isdigit() and b" <" in raw[:8]:          # syslog TCP com contagem de octetos ("123 <134>...")
            raw = raw.split(b" ", 1)[1]
        try:
            msg = self.parse_syslog(raw)["msg"]
        except Exception:
            msg = raw.decode("utf-8", "replace")
        r = iplog.parse_cgn_line(msg)
        if not r:
            self.stats["unparsed"] += 1
            self.samples_bad.append(msg[:400])
            return
        if len(self.buf) >= MAX_BUF:
            self.stats["dropped"] += 1
            return
        self.stats["parsed"] += 1
        self.stats[r["action"]] += 1
        self.samples_ok.append(msg[:400])
        now = _now()
        self.last_at = now
        self.buf.append({**r, "cgnat_id": cid, "at": now})

    async def flush(self):
        if not self.buf:
            return
        from pymongo import InsertOne, UpdateMany, UpdateOne
        batch, self.buf = self.buf, []
        keep = timedelta(days=self.retention_days)
        ops = []
        for r in batch:
            k = {"cgnat_id": r["cgnat_id"], "nat_ip": r["nat_ip"], "p1": r["p1"], "proto": r["proto"], "free_at": None}
            if r["action"] == "alloc":
                # o mesmo bloco reaproveitado sem ter chegado a liberação: fecha o anterior na hora da nova alocação
                ops.append(UpdateMany(k, {"$set": {"free_at": r["at"], "free_implicit": True, "expire_at": r["at"] + keep}}))
                ops.append(InsertOne({"cgnat_id": r["cgnat_id"], "inside": r["inside"], "nat_ip": r["nat_ip"], "p1": r["p1"], "p2": r["p2"],
                                      "proto": r["proto"], "alloc_at": r["at"], "free_at": None, "expire_at": r["at"] + keep + timedelta(days=30)}))
            else:
                ops.append(UpdateOne({**k, "inside": r["inside"]}, {"$set": {"free_at": r["at"], "expire_at": r["at"] + keep}}))
        try:
            await self.db.cgn_blocks.bulk_write(ops, ordered=True)
        except Exception as e:
            log.warning(f"gravar blocos de CGN: {e.__class__.__name__}: {str(e)[:200]}")

    async def ensure_indexes(self):
        try:
            await self.db.cgn_blocks.create_index("expire_at", expireAfterSeconds=0)
            await self.db.cgn_blocks.create_index([("nat_ip", 1), ("alloc_at", -1)])
            await self.db.cgn_blocks.create_index([("cgnat_id", 1), ("nat_ip", 1), ("p1", 1), ("proto", 1), ("free_at", 1)])
            await self.db.cgn_blocks.create_index([("inside", 1), ("alloc_at", -1)])
        except Exception as e:
            log.warning(f"índices de CGN: {e}")

    async def write_status(self):
        st = {"key": "iplog_cgn_status", "at": _now().isoformat(), "port": self.port, "error": self.error, "stats": dict(self.stats),
              "allow": sorted(self.allow), "peers": dict(self.peers), "rejected": list(self.rejected),
              "samples_bad": list(self.samples_bad), "samples_ok": list(self.samples_ok),
              "last_at": self.last_at.isoformat() if self.last_at else None}
        await self.db.config.update_one({"key": "iplog_cgn_status"}, {"$set": st}, upsert=True)
