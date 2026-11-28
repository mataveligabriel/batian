"""Cliente FTP mínimo e assíncrono que funciona também através de um jump SSH.

Controle e dados (modo passivo) abrem conexões pelo "opener": direto do servidor (asyncio.open_connection) ou pelo
jump (conn.open_connection = túnel direct-tcpip do SSH). O IP que o servidor FTP informa no PASV é ignorado e usa-se
o host da conexão de controle (o IP do PASV costuma ser privado/NAT, como faz o WinSCP).
"""
import asyncio
import posixpath
import re
from datetime import datetime, timezone
from typing import Awaitable, Callable, Optional, Tuple

Opener = Callable[[str, int], Awaitable[Tuple[asyncio.StreamReader, asyncio.StreamWriter]]]


class FtpError(Exception):
    pass


async def direct_opener(host: str, port: int):
    return await asyncio.wait_for(asyncio.open_connection(host, port), 20)


def ssh_opener(conn) -> Opener:
    async def _open(host: str, port: int):
        return await asyncio.wait_for(conn.open_connection(host, port), 20)
    return _open


_MONTHS = {m: i for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}


def parse_list_line(line: str) -> Optional[dict]:
    """Linha do LIST (formato Unix 'ls -l' ou DOS/Windows)."""
    line = line.rstrip("\r\n")
    if not line or line.lower().startswith("total "):
        return None
    m = re.match(r"^([\-dlbcps])[rwxsStT\-]{9}\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}:\d{2}|\d{4})\s+(.+)$", line)
    if m:
        kind, sz, mon, day, ty, name = m.groups()
        if kind == "l" and " -> " in name:
            name = name.split(" -> ")[0]
        mt = None
        try:
            now = datetime.now(timezone.utc)
            if ":" in ty:
                hh, mm = ty.split(":")
                d = datetime(now.year, _MONTHS[mon.lower()], int(day), int(hh), int(mm), tzinfo=timezone.utc)
                if d > now:
                    d = d.replace(year=now.year - 1)
            else:
                d = datetime(int(ty), _MONTHS[mon.lower()], int(day), tzinfo=timezone.utc)
            mt = d.isoformat()
        except Exception:
            pass
        return {"name": name, "dir": kind == "d", "size": int(sz), "mtime": mt}
    m = re.match(r"^(\d{2})-(\d{2})-(\d{2,4})\s+(\d{1,2}):(\d{2})(AM|PM)?\s+(<DIR>|\d+)\s+(.+)$", line, re.I)   # DOS
    if m:
        isdir = m.group(7).upper() == "<DIR>"
        return {"name": m.group(8), "dir": isdir, "size": 0 if isdir else int(m.group(7)), "mtime": None}
    return None


def parse_mlsd_line(line: str) -> Optional[dict]:
    line = line.rstrip("\r\n")
    if " " not in line:
        return None
    facts, name = line.split(" ", 1)
    f = {}
    for part in facts.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            f[k.lower()] = v
    t = f.get("type", "").lower()
    if t in ("cdir", "pdir"):
        return None
    mt = None
    if f.get("modify"):
        try:
            mt = datetime.strptime(f["modify"][:14], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            pass
    return {"name": name, "dir": t == "dir", "size": int(f.get("size") or 0), "mtime": mt}


class FtpClient:
    def __init__(self, opener: Opener, host: str, port: int = 21, timeout: float = 30):
        self.opener, self.host, self.port, self.timeout = opener, host, port, timeout
        self.r: Optional[asyncio.StreamReader] = None
        self.w = None
        self.lock = asyncio.Lock()
        self.closed = False

    async def _readline(self) -> str:
        line = await asyncio.wait_for(self.r.readline(), self.timeout)
        if not line:
            self.closed = True
            raise FtpError("o servidor FTP fechou a conexão")
        return line.decode("utf-8", "replace") if isinstance(line, bytes) else line

    async def _resp(self) -> Tuple[int, str]:
        line = await self._readline()
        code, text = line[:3], [line[4:].strip()]
        if len(line) > 3 and line[3] == "-":           # resposta de várias linhas
            while True:
                nxt = await self._readline()
                text.append(nxt.strip())
                if nxt[:3] == code and nxt[3:4] == " ":
                    break
        try:
            return int(code), "\n".join(text)
        except ValueError:
            raise FtpError(f"resposta inválida do FTP: {line[:80]}")

    async def cmd(self, line: str, ok=(2,)) -> Tuple[int, str]:
        self.w.write((line + "\r\n").encode())
        await self.w.drain()
        code, text = await self._resp()
        if code // 100 not in ok:
            shown = "PASS ****" if line.startswith("PASS") else line
            raise FtpError(f"{shown}: {code} {text[:160]}")
        return code, text

    async def connect(self, user: str, password: str):
        self.r, self.w = await self.opener(self.host, self.port)
        code, text = await self._resp()
        if code // 100 != 2:
            raise FtpError(f"o servidor FTP recusou: {code} {text[:120]}")
        code, _ = await self.cmd(f"USER {user or 'anonymous'}", ok=(2, 3))
        if code // 100 == 3:
            await self.cmd(f"PASS {password}", ok=(2,))
        await self.cmd("TYPE I")
        try:
            await self.cmd("OPTS UTF8 ON")
        except FtpError:
            pass

    async def _data(self):
        try:                                            # EPSV: só a porta
            _, text = await self.cmd("EPSV")
            port = int(re.search(r"\(\|\|\|(\d+)\|\)", text).group(1))
        except Exception:
            _, text = await self.cmd("PASV")
            n = [int(x) for x in re.search(r"(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)", text).groups()]
            port = n[4] * 256 + n[5]
        return await self.opener(self.host, port)

    async def _xfer_cmd(self, line: str):
        self.w.write((line + "\r\n").encode())
        await self.w.drain()
        code, text = await self._resp()
        if code not in (125, 150):
            raise FtpError(f"{line.split(' ')[0]}: {code} {text[:160]}")

    async def _finish(self):
        code, text = await self._resp()
        if code // 100 != 2:
            raise FtpError(f"transferência não terminou bem: {code} {text[:120]}")

    async def pwd(self) -> str:
        _, text = await self.cmd("PWD")
        m = re.search(r'"(.*)"', text)
        return m.group(1).replace('""', '"') if m else "/"

    async def _read_all(self, r) -> bytes:
        chunks = []
        while True:
            b = await asyncio.wait_for(r.read(65536), self.timeout)
            if not b:
                break
            chunks.append(b if isinstance(b, bytes) else b.encode())
        return b"".join(chunks)

    async def listdir(self, path: str):
        async with self.lock:
            if path:
                await self.cmd(f"CWD {path}")
            base = await self.pwd()
            items = None
            for verb, parser in (("MLSD", parse_mlsd_line), ("LIST -a", parse_list_line), ("LIST", parse_list_line)):
                try:
                    r, w = await self._data()
                    await self._xfer_cmd(verb)
                except FtpError:
                    try:
                        w.close()
                    except Exception:
                        pass
                    continue
                raw = await self._read_all(r)
                w.close()
                await self._finish()
                items = [x for x in (parser(l) for l in raw.decode("utf-8", "replace").splitlines()) if x and x["name"] not in (".", "..")]
                break
            if items is None:
                raise FtpError("o servidor não listou a pasta (MLSD/LIST)")
            return base, items

    async def isdir(self, path: str) -> bool:
        async with self.lock:
            cur = await self.pwd()
            try:
                await self.cmd(f"CWD {path}")
                await self.cmd(f"CWD {cur}")
                return True
            except FtpError:
                return False

    async def size(self, path: str) -> int:
        try:
            _, text = await self.cmd(f"SIZE {path}")
            return int(text.split()[-1])
        except Exception:
            return 0

    async def get(self, path: str, local: str, progress=None):
        async with self.lock:
            total = await self.size(path)
            r, w = await self._data()
            await self._xfer_cmd(f"RETR {path}")
            done = 0
            with open(local, "wb") as out:
                while True:
                    b = await asyncio.wait_for(r.read(1 << 16), max(self.timeout, 120))
                    if not b:
                        break
                    out.write(b)
                    done += len(b)
                    if progress:
                        progress(path, local, done, total or done)
            w.close()
            await self._finish()
            return done

    async def put(self, local: str, path: str, progress=None):
        import os
        async with self.lock:
            total = os.path.getsize(local)
            r, w = await self._data()
            await self._xfer_cmd(f"STOR {path}")
            done = 0
            with open(local, "rb") as f:
                while True:
                    b = f.read(1 << 16)
                    if not b:
                        break
                    w.write(b)
                    await asyncio.wait_for(w.drain(), max(self.timeout, 120))
                    done += len(b)
                    if progress:
                        progress(local, path, done, total)
            try:
                w.write_eof()
            except Exception:
                pass
            w.close()
            await self._finish()
            return done

    async def mkdir(self, path: str):
        async with self.lock:
            await self.cmd(f"MKD {path}")

    async def rename(self, a: str, b: str):
        async with self.lock:
            await self.cmd(f"RNFR {a}", ok=(3,))
            await self.cmd(f"RNTO {b}")

    async def remove(self, path: str):
        async with self.lock:
            try:
                await self.cmd(f"DELE {path}")
            except FtpError:
                await self.cmd(f"RMD {path}")

    async def close(self):
        self.closed = True
        try:
            if self.w:
                self.w.write(b"QUIT\r\n")
                self.w.close()
        except Exception:
            pass


def join(base: str, name: str) -> str:
    return posixpath.join(base or "/", name)
