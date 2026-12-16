"""Acesso remoto (estilo AnyDesk) pelo BastiON: protocolo entre o agente Windows (bastion-remote.exe) e o servidor.

Transporte: WebSocket do agente para /api/ws/ra/agent (só conexão de saída: funciona atrás de NAT/CGNAT).
Por dentro, tudo vai criptografado entre agente e BastiON, mesmo que o BastiON esteja em http:

  agente -> servidor:  b"BRA1" + chave efêmera X25519 do agente (32 bytes)
  servidor -> agente:  b"BRA1" + chave efêmera X25519 do servidor (32 bytes)
  chaves = HKDF-SHA256(X25519(efêmera agente, fixa servidor) || X25519(efêmera agente, efêmera servidor),
                       salt = ea || es || fixa, info = "bastion-remote v1") -> 64 bytes (agente->servidor, servidor->agente)
  cada mensagem: AES-256-GCM, nonce = 4 zeros + contador de 8 bytes (big-endian) por sentido.

O agente traz no próprio .exe (dados anexados no download) só a URL e a chave PÚBLICA fixa do BastiON:
só o BastiON verdadeiro consegue completar o aperto de mão. Nada de senha ou token vai no arquivo.

Mensagem decifrada: 1º byte = tipo (1 = controle JSON, 2 = quadro de tela, repassado ao navegador como está).
Quadro: u16 largura, u16 altura, u16 nº de blocos; por bloco u16 x, u16 y, u16 w, u16 h, u32 tamanho, JPEG.
"""
import base64
import hashlib
import hmac
import json
import re
import secrets
import struct
from typing import Optional, Tuple

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MAGIC = b"BRA1"
INFO = b"bastion-remote v1"
T_CTRL, T_FRAME = 1, 2
CFG_START, CFG_END = b"\n--BASTIONCFG--", b"--END--\n"
MAX_MSG = 8 * 1024 * 1024


class ProtoError(Exception):
    pass


# ---------- chave fixa do servidor ----------
def new_static() -> Tuple[str, str]:
    """(privada em base64, pública em base64). A privada vai para o banco cifrada pelo vault."""
    k = X25519PrivateKey.generate()
    priv = k.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    return base64.b64encode(priv).decode(), pub_of(base64.b64encode(priv).decode())


def pub_of(priv_b64: str) -> str:
    k = X25519PrivateKey.from_private_bytes(base64.b64decode(priv_b64))
    return base64.b64encode(k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)).decode()


def _raw_pub(k) -> bytes:
    return k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def derive(ea: bytes, es: bytes, static_pub: bytes, dh1: bytes, dh2: bytes) -> Tuple[bytes, bytes]:
    okm = HKDF(algorithm=hashes.SHA256(), length=64, salt=ea + es + static_pub, info=INFO).derive(dh1 + dh2)
    return okm[:32], okm[32:]


class Channel:
    """Um sentido de cada lado: cifra o que sai e decifra o que chega, com contador próprio."""

    def __init__(self, k_send: bytes, k_recv: bytes):
        self.tx, self.rx = AESGCM(k_send), AESGCM(k_recv)
        self.ntx = self.nrx = 0

    @staticmethod
    def _nonce(n: int) -> bytes:
        return b"\0\0\0\0" + struct.pack(">Q", n)

    def seal(self, kind: int, payload: bytes) -> bytes:
        ct = self.tx.encrypt(self._nonce(self.ntx), bytes([kind]) + payload, None)
        self.ntx += 1
        return ct

    def open(self, data: bytes) -> Tuple[int, bytes]:
        if len(data) > MAX_MSG + 64:
            raise ProtoError("mensagem grande demais")
        try:
            pt = self.rx.decrypt(self._nonce(self.nrx), data, None)
        except Exception:
            raise ProtoError("mensagem adulterada ou fora de ordem")
        self.nrx += 1
        if not pt:
            raise ProtoError("mensagem vazia")
        return pt[0], pt[1:]

    def ctrl(self, obj: dict) -> bytes:
        return self.seal(T_CTRL, json.dumps(obj, separators=(",", ":")).encode())


def server_handshake(hello: bytes, static_priv_b64: str) -> Tuple[bytes, Channel]:
    """Recebe o 1º pacote do agente; devolve (resposta para o agente, canal do lado do servidor)."""
    if len(hello) != 36 or hello[:4] != MAGIC:
        raise ProtoError("aperto de mão inválido (agente de outra versão?)")
    ea = hello[4:]
    st = X25519PrivateKey.from_private_bytes(base64.b64decode(static_priv_b64))
    eph = X25519PrivateKey.generate()
    try:
        apub = X25519PublicKey.from_public_bytes(ea)
        dh1, dh2 = st.exchange(apub), eph.exchange(apub)
    except Exception:
        raise ProtoError("chave do agente inválida")
    es, sp = _raw_pub(eph), _raw_pub(st)
    k_a2s, k_s2a = derive(ea, es, sp, dh1, dh2)
    return MAGIC + es, Channel(k_s2a, k_a2s)


def agent_handshake_start() -> Tuple[bytes, X25519PrivateKey]:
    """Lado do agente (usado nos testes e no agente de teste em Python)."""
    eph = X25519PrivateKey.generate()
    return MAGIC + _raw_pub(eph), eph


def agent_handshake_finish(reply: bytes, eph: X25519PrivateKey, static_pub_b64: str) -> Channel:
    if len(reply) != 36 or reply[:4] != MAGIC:
        raise ProtoError("resposta inválida do servidor")
    sp = base64.b64decode(static_pub_b64)
    es = reply[4:]
    dh1 = eph.exchange(X25519PublicKey.from_public_bytes(sp))
    dh2 = eph.exchange(X25519PublicKey.from_public_bytes(es))
    k_a2s, k_s2a = derive(_raw_pub(eph), es, sp, dh1, dh2)
    return Channel(k_a2s, k_s2a)


# ---------- identidade do agente ----------
def new_id() -> str:
    """ID de 9 dígitos, sem começar com 0 (fácil de ditar por telefone)."""
    return str(secrets.randbelow(900_000_000) + 100_000_000)


def fmt_id(i: str) -> str:
    i = re.sub(r"\D", "", str(i or ""))
    return f"{i[:3]} {i[3:6]} {i[6:]}" if len(i) == 9 else i


def clean_id(i) -> Optional[str]:
    i = re.sub(r"\D", "", str(i or ""))
    return i if len(i) == 9 and i[0] != "0" else None


def new_secret() -> str:
    return secrets.token_urlsafe(32)


def secret_hash(s: str) -> str:
    return hashlib.sha256(("bastion-remote:" + (s or "")).encode()).hexdigest()


def secret_ok(s: str, h: str) -> bool:
    return bool(s and h) and hmac.compare_digest(secret_hash(s), h)


def clean_text(v, n: int = 80) -> str:
    return re.sub(r"[\x00-\x1f\x7f]", "", str(v or ""))[:n].strip()


def clean_hello(m: dict) -> dict:
    try:
        mon = max(1, min(16, int(m.get("monitors") or 1)))
    except (TypeError, ValueError):
        mon = 1
    return {"host": clean_text(m.get("host"), 64), "user": clean_text(m.get("user"), 64), "os": clean_text(m.get("os"), 80),
            "ver": clean_text(m.get("ver"), 20), "mode": "auto" if m.get("mode") == "auto" else "attended", "monitors": mon}


# ---------- entrada do operador (navegador -> agente): só repassa o que é conhecido, com limites ----------
def clean_input(m: dict) -> Optional[dict]:
    t = m.get("t")
    try:
        if t == "m":                         # mouse: posição relativa à tela (0..65535), botões, roda
            return {"t": "m", "x": max(0, min(65535, int(m.get("x", 0)))), "y": max(0, min(65535, int(m.get("y", 0)))),
                    "b": max(0, min(7, int(m.get("b", 0)))), "w": max(-20, min(20, int(m.get("w", 0))))}
        if t == "k":                         # tecla virtual do Windows
            vk = int(m.get("vk", 0))
            return {"t": "k", "vk": vk, "down": bool(m.get("down"))} if 1 <= vk <= 254 else None
        if t == "u":                         # caractere digitado (respeita o layout de quem está operando)
            ch = str(m.get("ch") or "")
            return {"t": "u", "ch": ch} if 1 <= len(ch) <= 2 else None
        if t == "type":                      # colar texto
            return {"t": "type", "text": str(m.get("text") or "")[:4000]}
        if t == "monitor":
            return {"t": "monitor", "n": max(0, min(15, int(m.get("n", 0))))}
        if t == "q":
            return {"t": "q", "q": max(20, min(90, int(m.get("q", 60))))}
        if t == "cad":
            return {"t": "cad"}
    except (TypeError, ValueError):
        return None
    return None


# ---------- .exe para baixar: URL do BastiON e chave pública anexadas no fim ----------
def clean_url(u: str) -> str:
    u = (u or "").strip().rstrip("/")
    if not re.match(r"^https?://[A-Za-z0-9.\-\[\]:]+(/[\w\-./]*)?$", u):
        raise ProtoError("endereço do BastiON inválido (ex.: http://x.x.x.x:8088)")
    return u


def exe_with_config(exe: bytes, url: str, static_pub_b64: str) -> bytes:
    cfg = json.dumps({"url": clean_url(url), "pub": static_pub_b64}, separators=(",", ":")).encode()
    return exe + CFG_START + cfg + CFG_END


def read_config(blob: bytes) -> Optional[dict]:
    tail = blob[-4096:]
    i = tail.rfind(CFG_START)
    j = tail.rfind(CFG_END)
    if i < 0 or j < i:
        return None
    try:
        return json.loads(tail[i + len(CFG_START):j])
    except ValueError:
        return None


def frame_info(frame: bytes) -> Optional[Tuple[int, int, int]]:
    """(largura, altura, nº de blocos) de um quadro, ou None se o cabeçalho não fecha."""
    if len(frame) < 6:
        return None
    w, h, n = struct.unpack(">HHH", frame[:6])
    off = 6
    for _ in range(n):
        if off + 12 > len(frame):
            return None
        ln = struct.unpack(">I", frame[off + 8:off + 12])[0]
        off += 12 + ln
        if off > len(frame):
            return None
    return w, h, n
