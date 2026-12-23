from datetime import datetime, timedelta, timezone

import iplog as L

LIST = """<NOME-DO-BNG> display access-user user-type pppoe
  ------------------------------------------------------------------------------
  UserID     Username                Interface      IP address       MAC
             Vlan          IPv6 address             Access type
  ------------------------------------------------------------------------------
  0          clienteteste1           Eth-Trunk0.181  100.64.36.117    24c0-13da-421d
             181/-         2001:DB8:257:D00::/56   PPPoE
  1          clienteteste2           Eth-Trunk0.12  100.64.30.124    e865-d492-c660
             305/-         -                        PPPoE
  4          clientetestecomnomelo...  Eth-Trunk0.555  100.64.2.71      94e3-ee03-bf83
             555/-         2001:DB8:224:C100::/56  PPPoE
  9          clienteteste9           Eth-Trunk0.184  100.64.26.41     2cb6-c2a5-fbe5
  ------------------------------------------------------------------------------
  Normal users                       : 13491
"""

VERBOSE = """  -------------------------------------------------------------------
Basic:
  User access index             : 0
  User name                     : clienteteste1
  Domain name                   : pppoe-teste
  User access interface         : Eth-Trunk0.181
  User access PeVlan/CeVlan     : 181/-
  User MAC                      : 24c0-13da-421d
  User IP address               : 100.64.36.117
  User IPv6 InterfaceID         : 26C0-13FF-FEDA-421D
  User IPv6 NDRA Prefix         : 2001:DB8:100::/64
  User IPv6 PD Prefix           : 2001:DB8:257:D00::/56
  Access start time             : 2026-12-19 06:48:15
AAA:
  Accounting start time         : 2026-12-19 06:48:15
  Accounting session ID         : BNG-TESTE0000AAAAAA
  Calling-station-id            : 24:c0:13:da:42:1d
"""


def test_lista_huawei_duas_linhas():
    r = L.parse_hw_list(LIST)
    assert [x["user"] for x in r] == ["clienteteste1", "clienteteste2", "clientetestecomnomelo", "clienteteste9"]
    assert r[0]["pd"] == "2001:db8:257:d00::/56" and r[0]["ipv4"] == "100.64.36.117" and r[0]["mac"] == "24c0-13da-421d"
    assert r[1]["pd"] == "" and r[2]["truncated"] and not r[0]["truncated"]
    assert r[3]["access"] == "" and r[3]["pd"] == ""


def test_verbose_hora_e_ipv6_da_wan():
    v = L.parse_hw_verbose(VERBOSE)
    assert v["user"] == "clienteteste1" and v["pd"] == "2001:db8:257:d00::/56"
    assert v["wan6"] == str(__import__("ipaddress").ip_address("2001:db8:100::26c0:13ff:feda:421d"))
    assert v["start"] == datetime(2026, 12, 19, 9, 48, 15, tzinfo=timezone.utc)      # 06:48 em Brasília = 09:48 UTC
    assert v["acct_session"] == "BNG-TESTE0000AAAAAA"
    assert L.parse_hw_verbose("Error: user not found") is None


def test_diff_entrou_saiu_pd():
    rows = L.parse_hw_list(LIST)
    open_ = {L.skey(rows[0]): {"pds": []}, "99|sumiu|100.64.9.9|0000-0000-0000": {}}
    new, gone, pd = L.diff(open_, rows)
    assert [r["user"] for r in new] == ["clienteteste2", "clientetestecomnomelo", "clienteteste9"]
    assert gone == ["99|sumiu|100.64.9.9|0000-0000-0000"]
    assert pd == [(L.skey(rows[0]), "2001:db8:257:d00::/56")]


def test_hora_implausivel_e_descartada():
    now = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
    assert L.plausible_start(now + timedelta(hours=1), now, None) is None
    assert L.plausible_start(now - timedelta(hours=2), now, now - timedelta(minutes=5)) is None
    assert L.plausible_start(now - timedelta(minutes=3), now, now - timedelta(minutes=5)) == now - timedelta(minutes=3)


def test_tipo_de_ip_e_prefixos_v6():
    assert L.ip_kind("100.64.1.1") == "ipv4-private" and L.ip_kind("192.168.0.10") == "ipv4-private"
    assert L.ip_kind("8.8.8.8") == "ipv4-public" and L.ip_kind("2001:db8::1") == "ipv6" and L.ip_kind("x") is None
    c = L.v6_candidates("2001:db8:257:d12:aaaa::1")
    assert "2001:db8:257:d00::/56" in c and "2001:db8:257:d12::/64" in c and len(c) == 33


def test_sessao_no_instante():
    t0 = datetime(2026, 12, 22, 10, 0, tzinfo=timezone.utc)
    s = {"start": t0, "start_exact": True, "first_seen": t0 + timedelta(minutes=2), "last_seen": t0 + timedelta(hours=1),
         "end_seen": t0 + timedelta(hours=1, minutes=5), "prev_poll": t0 - timedelta(minutes=3)}
    assert L.session_match(s, t0 + timedelta(minutes=30)) == "certo"
    assert L.session_match(s, t0 + timedelta(hours=1, minutes=2)) == "margem"
    assert L.session_match(s, t0 - timedelta(minutes=1)) is None
    assert L.session_match(s, t0 + timedelta(hours=2)) is None
    aberta = {**s, "end_seen": None}
    assert L.session_match(aberta, t0 + timedelta(days=1)) == "certo"


def test_log_a10_formatos():
    cases = [
        ("NAT-PORT-BATCH-ALLOC: TCP 100.64.2.71 -> 203.0.113.5:2048-2559", ("alloc", "TCP", "100.64.2.71", "203.0.113.5", 2048, 2559)),
        ("LSN port batch freed inside 100.64.2.71 nat 203.0.113.5 ports 2048-2559 UDP", ("free", "UDP", "100.64.2.71", "203.0.113.5", 2048, 2559)),
        ("CGN: Fixed-NAT allocated 100.64.9.1 to 198.51.100.7 port-range 1024 - 1535", ("alloc", "", "100.64.9.1", "198.51.100.7", 1024, 1535)),
        ("PB-ALLOC 100.64.9.1 203.0.113.9:40000", ("alloc", "", "100.64.9.1", "203.0.113.9", 40000, 40000)),
        ("interface up", None),
    ]
    for line, want in cases:
        r = L.parse_cgn_line(line)
        got = (r["action"], r["proto"], r["inside"], r["nat_ip"], r["p1"], r["p2"]) if r else None
        assert got == want, (line, got)


def test_datas_sem_fuso_do_mongo():
    t0 = datetime(2026, 12, 22, 10, 0)
    s = {"start": t0, "start_exact": True, "first_seen": t0, "last_seen": t0 + timedelta(hours=1), "end_seen": None, "prev_poll": None}
    assert L.session_match(s, datetime(2026, 12, 22, 10, 30, tzinfo=timezone.utc)) == "certo"
    assert L.block_match({"alloc_at": t0, "free_at": None}, datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc))


def test_log_a10_nat_otr():
    r = L.parse_cgn_line("NAT-OTR-T: 100.68.16.193 -> 203.0.113.148:22528,23039")
    assert r == {"action": "alloc", "proto": "TCP", "inside": "100.68.16.193", "nat_ip": "203.0.113.148", "p1": 22528, "p2": 23039}
    r = L.parse_cgn_line("<190>Dec 22 13:53:01 A10 NAT-OTR-U: 100.64.2.74 -> 198.51.100.41:57344,57855")
    assert r["proto"] == "UDP" and r["p1"] == 57344 and r["action"] == "alloc"
    assert L.parse_cgn_line("NAT-FTR-T: 100.68.16.193 -> 203.0.113.148:22528,23039")["action"] == "free"
    assert L.parse_cgn_line("NAT-XTR-T: 100.68.16.193 -> 203.0.113.148:22528,23039") is None


def test_a10_interno_fora_do_100_64():
    r = L.parse_cgn_line("NAT-OTR-T: 100.133.0.2 -> 203.0.113.58:42240,42495")
    assert r["inside"] == "100.133.0.2" and r["nat_ip"] == "203.0.113.58" and r["p1"] == 42240


def test_a10_gre_porta_unica():
    r = L.parse_cgn_line("NAT-GRE-C: 100.64.5.150:54262 -> 203.0.113.49:25126")
    assert r == {"action": "alloc", "proto": "GRE", "inside": "100.64.5.150", "nat_ip": "203.0.113.49", "p1": 25126, "p2": 25126}
    assert L.parse_cgn_line("NAT-GRE-F: 100.64.5.150:54262 -> 203.0.113.49:25126")["action"] == "free"
    assert L.parse_cgn_line("NAT-OTR-T: 100.68.16.193 -> 203.0.113.148:22528,23039")["p2"] == 23039     # o formato de bloco continua
