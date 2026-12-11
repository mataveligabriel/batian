from datetime import datetime

import accessdiag as A

DETAIL = """ONU interface:         gpon-onu_1/3/2:2
  Name:                ONU-2:2
  Type:                F680
  State:               ready
  Phase state:         working
  Serial number:       ZTEG00000001
  ONU Distance:        1716m
  Online Duration:     1000h 56m 09s
------------------------------------------
       Authpass Time          OfflineTime             Cause
   1   2026-06-24 11:51:01    2026-07-10 06:12:37     DyingGasp 
   2   2026-07-10 06:13:55    2026-07-10 06:18:34     DyingGasp 
   3   2026-07-10 06:19:55    2026-07-18 10:49:03     LOFi     
   9   2026-10-14 04:02:03    2026-10-25 07:36:06     DyingGasp 
  10   2026-10-25 07:38:23    0000-00-00 00:00:00              
"""
ATT = """           OLT                  ONU              Attenuation
--------------------------------------------------------------------------
 up      Rx :-27.853(dbm)      Tx:2.520(dbm)        30.373(dB)     
 
 down    Tx :5.431(dbm)        Rx:-23.768(dbm)      29.199(dB)     
"""
STATE = """OnuIndex   Admin State  OMCC State  Phase State  Channel    
--------------------------------------------------------------
1/3/2:1     enable       enable      working      1(GPON)
1/3/2:3     enable       disable     OffLine      1(GPON)
ONU Number: 12/15
"""
BNG = open(__file__.replace("test_accessdiag.py", "fixtures/bng_huawei_verbose.txt"), encoding="utf-8").read()


def test_zte():
    h = A.parse_zte_history(DETAIL)
    assert len(h) == 5 and h[0]["down"] is None and h[1]["cause"] == "DyingGasp"
    x = A.parse_zte_detail_extra(DETAIL)
    assert x["distance_m"] == 1716 and x["online_s"] == 1000 * 3600 + 56 * 60 + 9 and x["sn"] == "ZTEG00000001"
    p = A.parse_zte_attenuation(ATT)
    assert p == {"olt_rx": -27.853, "onu_tx": 2.52, "up_att": 30.373, "olt_tx": 5.431, "onu_rx": -23.768, "down_att": 29.199}
    s = A.parse_zte_state(STATE)
    assert len(s) == 2 and s[1]["off"] and not s[0]["off"]


def test_bng_huawei():
    b = A.parse_bng_huawei(BNG)
    assert b["user"] == "clienteteste" and b["ip"] == "100.64.0.10" and b["vlan"] == "34" and b["mtu"] == 1492
    assert b["uptime_s"] == 5 * 3600 + 47 * 60 + 58 and b["ipv6_pd"].startswith("2001:") and b["down_bytes"] == 150444349
    assert A.parse_bng_huawei("Error: No online user") is None


def test_diagnose():
    now = datetime(2026, 12, 5, 12, 0)
    ok = A.diagnose({"off": False, "online_s": 9999}, {"onu_rx": -20, "olt_rx": -22}, [], {"total": 10, "offline": 0},
                    {"online": True, "uptime_s": 9999, "auth_ip_type": "ipv4", "authen": "Success"}, now)
    assert ok["status"] == "ok"
    bad = A.diagnose({"off": False, "online_s": 9999}, {"onu_rx": -28.5}, [], {}, None, now)
    assert bad["status"] == "bad" and "muito baixo" in bad["headline"]
    los_alone = A.diagnose({"off": True, "cause": "LOSi"}, {}, [], {"same_window": 0}, None, now)
    assert "só neste cliente" in los_alone["headline"]
    los_many = A.diagnose({"off": True, "cause": "LOS"}, {}, [], {"same_window": 6}, None, now)
    assert "vizinhos" in los_many["headline"]
    pppoe = A.diagnose({"off": False, "online_s": 9999}, {"onu_rx": -20}, [], {}, {"online": False, "reasons": [{"reason": "Authentication fail"}]}, now)
    assert pppoe["status"] == "bad" and "PPPoE" in pppoe["headline"] and "Authentication" in pppoe["findings"][0]["detail"]
    flaky = [{"up": now, "down": now, "cause": "LOFi"} for _ in range(4)]
    f = A.diagnose({"off": False, "online_s": 9999}, {"onu_rx": -20}, flaky, {}, None, now)
    assert any("quedas por sinal" in x["title"] for x in f["findings"])


def test_outage_and_rogue():
    assert A.classify_outage(["LOS", "LOSi", "LOFi", "DyingGasp"])["kind"] == "fibra"
    assert A.classify_outage(["DyingGasp"] * 5 + ["LOS"])["kind"] == "energia"
    assert A.classify_outage(["LOS", "DyingGasp"])["kind"] == "misto"
    r = A.rogue_suspect([(1000, 1), (1100, 2), (1200, 3), (1300, 4), (1300, 4)], 12, 2000)
    assert r and r["count"] == 4
    assert A.rogue_suspect([(1000, 1), (1100, 2)], 12, 2000) is None


def test_bng_juniper():
    t = open(__file__.replace("test_accessdiag.py", "fixtures/bng_juniper_extensive.txt"), encoding="utf-8").read()
    b = A.parse_bng_juniper(t, now=datetime(2026, 7, 18, 11, 7, 19))   # 11:07 em Brasília = 10:07 AMT
    assert b["user"] == "clienteteste" and b["ip"] == "100.64.0.20" and b["vlan"] == "35" and b["uptime_s"] == 3600
    assert b["ipv6_pd"].startswith("2001:db8") and b["mac"] == "aa:aa:bb:bb:cc:cc" and b["plan"] == "QUEUE1000M" and b["online"]
    assert A.parse_bng_juniper("error: subscriber not found") is None


def test_bng_mikrotik():
    t = '''Flags: R - radius
 0 R name="clienteteste" service=pppoe caller-id="AA:AA:BB:BB:CC:CC" address=100.64.0.30 uptime=1h13m25s encoding=""
     session-id=0x81790A0A limit-bytes-in=0 limit-bytes-out=0'''
    b = A.parse_bng_generic(t, "mikrotik")
    assert b["user"] == "clienteteste" and b["ip"] == "100.64.0.30" and b["mac"] == "AA:AA:BB:BB:CC:CC"
    assert b["uptime_s"] == 3600 + 13 * 60 + 25
    assert A.parse_bng_generic("Flags: R - radius", "mikrotik") is None


def test_hw_list_ids():
    t = """<BNG>display access-user | include clienteteste
  1536       clienteteste                    Eth-Trunk0.1356   100.64.5.88     aaaa-bbbb-cccc
  1600       clienteteste2                   Eth-Trunk0.1356   100.64.5.89     aaaa-bbbb-cccd
  1700       clienteteste@dominio            Eth-Trunk0.1356   100.64.5.90     aaaa-bbbb-ccce
"""
    assert A.hw_ids_for(t, "clienteteste") == [1536, 1700]
    assert A.hw_ids_for(t, "outro") == []


def test_hw_list_line_brief_session():
    t = ("<NOME-DO-BNG>display access-user user-type pppoe | include clienteteste\n"
         "Info: It will take a long time if the content you search is too much or the string you input is too long, you can press CTRL_C to break\n"
         "  24585      clienteteste        Eth-Trunk2.1165  100.64.15.231    0000-5e00-5301\n<NOME-DO-BNG>")
    s = A.hw_list_line(t, "clienteteste")
    assert s["online"] and s["index"] == 24585 and s["ip"] == "100.64.15.231" and s["brief"]
    assert A.hw_list_line(t, "outrocliente") is None


def test_mac_location_zte_huawei():
    z = "0000.5e00.5301     3016  Dynamic  gpon-onu_1/2/3:14       vport 1"
    assert A.parse_mac_location(z, "00:00:5E:00:53:01") == {"vendor": "zte", "slot": 2, "pon": 3, "onu": 14, "vlan": 3016}
    assert A.parse_mac_location("0000.5e00.5301  3016  Dynamic  vport-1/4/7.22:1", "0000-5e00-5301")["onu"] == 22
    hw = "   125      -  gpon 0000-5e00-5301 dynamic  0 /1 /5   12   1     3016"
    assert A.parse_mac_location(hw, "0000.5e00.5301")["onu"] == 12
    assert A.parse_mac_location(z, "0000-5e00-5302") is None
    assert A.mac_fmt("D4:01:C3:7D:96:68", "dash") == "d401-c37d-9668"


def test_rogue_pattern_only_one_up_rest_los():
    from datetime import datetime, timezone
    now = datetime(2026, 12, 7, 9, 35, tzinfo=timezone.utc)
    ts = now.timestamp()
    rec = (datetime(2026, 12, 7, 9, 20, tzinfo=timezone.utc)).isoformat()
    old = (datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)).isoformat()
    up = {"onu": 7, "off": False, "name": "clienteteste", "sn": "ZTEG00000001"}
    los = [{"onu": i, "off": True, "phase": "LOS" if i % 2 else "LOFi", "down_since": rec} for i in (1, 2, 3, 8)]
    stale = {"onu": 30, "off": True, "phase": "DyingGasp", "down_since": old}          # fora há dias: não conta
    r = A.rogue_pattern([up, *los, stale], ts)
    assert r and r["suspect"] == 7 and r["onus"] == [1, 2, 3, 8] and r["suspect_sn"] == "ZTEG00000001"
    # queda de energia: as que caíram agora estão em dying gasp -> não é rogue
    power = [{**o, "phase": "DyingGasp"} for o in los]
    assert A.rogue_pattern([up, *power], ts) is None
    # mistura (uma em dying gasp) -> não é rogue
    assert A.rogue_pattern([up, *los[:3], {**los[3], "phase": "DyingGasp"}], ts) is None
    # mais de uma ONU de pé -> não é rogue
    assert A.rogue_pattern([up, {**up, "onu": 9}, *los], ts) is None
    # poucas caíram
    assert A.rogue_pattern([up, *los[:2]], ts) is None


def test_parse_login_list():
    import accessdiag as a
    hw = "  1234     clienteteste                 Eth-Trunk1.100 100.64.1.10     00e0-fc12-3456\n  1235     clienteteste2@isp  Eth-Trunk1.100 -  00e0-fc12-3457\n"
    r = a.parse_login_list(hw, "huawei")
    assert [x["user"] for x in r] == ["clienteteste", "clienteteste2@isp"] and r[1]["ip"] == ""
    mt = '0 R name="clienteteste3" service=pppoe caller-id=AA:BB:CC:DD:EE:FF address=100.64.2.3'
    assert a.parse_login_list(mt, "mikrotik")[0]["mac"] == "AA:BB:CC:DD:EE:FF"
