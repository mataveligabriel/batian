import struct

import pytest

import remoteacc as R


def test_handshake_e_canal():
    priv, pub = R.new_static()
    hello, eph = R.agent_handshake_start()
    reply, srv = R.server_handshake(hello, priv)
    ag = R.agent_handshake_finish(reply, eph, pub)
    m = ag.ctrl({"t": "hello", "host": "PC-TESTE"})
    k, p = srv.open(m)
    assert k == R.T_CTRL and b"PC-TESTE" in p
    f = srv.seal(R.T_FRAME, b"abc")
    assert ag.open(f) == (R.T_FRAME, b"abc")
    # 2ª mensagem usa outro nonce
    assert srv.open(ag.ctrl({"t": "ping"}))[0] == R.T_CTRL


def test_servidor_falso_nao_fecha_o_aperto():
    priv, pub = R.new_static()
    outro, _ = R.new_static()
    hello, eph = R.agent_handshake_start()
    reply, srv = R.server_handshake(hello, outro)          # quem responde não tem a chave do BastiON verdadeiro
    ag = R.agent_handshake_finish(reply, eph, pub)
    with pytest.raises(R.ProtoError):
        ag.open(srv.ctrl({"t": "welcome"}))


def test_mensagem_repetida_ou_adulterada():
    priv, pub = R.new_static()
    hello, eph = R.agent_handshake_start()
    reply, srv = R.server_handshake(hello, priv)
    ag = R.agent_handshake_finish(reply, eph, pub)
    m = ag.ctrl({"t": "x"})
    srv.open(m)
    with pytest.raises(R.ProtoError):
        srv.open(m)                                         # reenvio (replay)
    m2 = bytearray(ag.ctrl({"t": "y"}))
    m2[3] ^= 1
    with pytest.raises(R.ProtoError):
        srv.open(bytes(m2))


def test_ids_e_segredo():
    i = R.new_id()
    assert len(i) == 9 and i[0] != "0" and R.clean_id(R.fmt_id(i)) == i
    assert R.clean_id("012 345 678") is None and R.clean_id("12345") is None
    s = R.new_secret()
    assert R.secret_ok(s, R.secret_hash(s)) and not R.secret_ok("x", R.secret_hash(s)) and not R.secret_ok("", "")


def test_entrada_limitada():
    assert R.clean_input({"t": "m", "x": 99999, "y": -5, "b": 1, "w": 100}) == {"t": "m", "x": 65535, "y": 0, "b": 1, "w": 20}
    assert R.clean_input({"t": "k", "vk": 0}) is None
    assert R.clean_input({"t": "k", "vk": 13, "down": 1}) == {"t": "k", "vk": 13, "down": True}
    assert R.clean_input({"t": "exec", "cmd": "x"}) is None
    assert len(R.clean_input({"t": "type", "text": "a" * 9000})["text"]) == 4000


def test_exe_com_config_sem_segredo():
    blob = R.exe_with_config(b"MZ" + b"\0" * 100, "http://192.0.2.10:8088/", "PUBKEY")
    c = R.read_config(blob)
    assert c == {"url": "http://192.0.2.10:8088", "pub": "PUBKEY"}
    with pytest.raises(R.ProtoError):
        R.clean_url("javascript:alert(1)")
    assert R.read_config(b"MZ" * 50) is None


def test_quadro():
    jpg = b"\xff\xd8" + b"x" * 10
    f = struct.pack(">HHH", 1920, 1080, 1) + struct.pack(">HHHHI", 0, 0, 64, 64, len(jpg)) + jpg
    assert R.frame_info(f) == (1920, 1080, 1)
    assert R.frame_info(f[:-1]) is None


def test_hello_limpo():
    h = R.clean_hello({"host": "PC\x00-1", "mode": "auto", "monitors": "x"})
    assert h["host"] == "PC-1" and h["mode"] == "auto" and h["monitors"] == 1
