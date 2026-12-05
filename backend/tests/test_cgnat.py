import cgnat as C

FX = __file__.replace("test_cgnat.py", "fixtures/")
rd = lambda n: open(FX + n, encoding="utf-8").read()     # noqa: E731


def test_config():
    c = C.parse_config(rd("a10_config.txt"))
    assert c["pools"]["LSN1-LID1"] == {"prefix": "198.51.100.64/26", "batch": 512}
    assert c["groups"]["LSN-LID1"][:2] == ["LSN1-LID1", "LSN1-LID3"]
    assert c["lids"][1]["quota"] == {"icmp": 504, "udp": 2048, "tcp": 2048} and c["lids"][1]["pool"] == "LSN-LID1"
    assert len(c["logging"]) == 3


def test_client():
    q = C.parse_quota(rd("a10_quota.txt"))[0]
    assert q["nat_ip"] == "198.51.100.90" and q["tcp_alloc"] == 2048 and q["sessions"] == 460 and q["lid"] == 1
    fc = C.parse_fullcone(rd("a10_fullcone.txt"))
    assert len(fc) == 891
    ss = C.parse_sessions(rd("a10_sessions.txt"))
    assert len(ss) == 88 and ss[0]["dport"] == 123
    st = C.client_stats(fc, ss, 512)
    assert st["blocks"] == 4 and st["nat_ips"] == ["198.51.100.90"] and st["by_proto"]["TCP"] + st["by_proto"]["UDP"] == 891
    assert st["p2p"][0]["port"] == 4478 and st["half_open"] == 1
    cfg = C.parse_config(rd("a10_config.txt"))
    F = C.diagnose_client(q, st, cfg["lids"][1], 512)
    assert any("todos os blocos" in f["title"] for f in F)
    assert not any(f["sev"] == "bad" for f in F)


def test_exhaustion_and_spam():
    fc = [{"proto": "TCP", "inside_port": i, "nat_ip": "x", "nat_port": 1024 + i, "out": 1, "in": 0, "pool": "p"} for i in range(1900)]
    ss = [{"proto": "TCP", "src_port": i, "dst": f"192.0.2.{i}", "dport": 25, "nat_ip": "x", "nat_port": 1, "age": 1, "flags": "NFe", "type": "LSN"} for i in range(8)]
    F = C.diagnose_client(None, C.client_stats(fc, ss, 512), {"quota": {"tcp": 2048, "udp": 2048}}, 512)
    assert F[0]["sev"] == "bad" and "Estouro" in F[0]["title"] and any("porta 25" in f["title"] for f in F)


def test_pools():
    ps = C.parse_pool_stats(rd("a10_pools.txt"))
    assert ps["pools"]["LSN1-LID1"]["users"] == 1553 and ps["pools"]["LSN2-LID2"]["free_ips"] == 5
    assert ps["ips"][0] == {"pool": "LSN1-LID1", "ip": "198.51.100.64", "users": 17, "icmp": 2, "udp": 11264, "tcp": 11264}
    ov = C.pool_overview(ps, C.parse_config(rd("a10_config.txt")))
    p = next(x for x in ov["pools"] if x["name"] == "LSN1-LID1")
    assert p["max_per_user"] == 2048 and p["users_per_ip"] > 20
    assert C.is_cgn_ip("100.69.0.1") and not C.is_cgn_ip("198.51.100.1")
