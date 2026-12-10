import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest  # noqa: E402
import oltfh as f  # noqa: E402
from oltgen import GenError  # noqa: E402

CARDS = """
CARD   EXIST   CONFIG   DETECT   DETAIL
1      YES     GC8B     GC8B     MATCH
2      YES     GCOB     GCOB     MATCH
9      YES     HSWA     HSWA     MATCH
19     YES     GU6F     GU6F     MATCH
"""
DISC = """
----- ONU Unauth Table, SLOT = 1, PON = 2, ITEM = 2 -----
No     OnuType         PhyAddress     Pwd       LogicSN   LogicPwd   Why
1      HG6143D         FHTT1A2B3C4D   null      null      null       1
2      AN5506-04-F1    FHTT0000ABCD   null      null      null       1
"""
AUTH = """
----- ONU Auth Table, SLOT = 1, PON = 2, ITEM = 3 -----
Slot Pon Onu OnuType       ST Lic OST PhyId        PhyPwd LogicId LogicPwd
1    2   1   HG6143D       A  1   up  FHTT1A2B3C4D null   null    null
1    2   2   AN5506-04-F1  A  1   dn  FHTT0000ABCD null   null    null
1    2   5   HG260         A  1   up  FHTT99998888 null   null    null
"""


def test_parse():
    assert [(c["slot"], c["name"], c["ports"]) for c in f.parse_cards(CARDS)] == [(1, "GC8B", 8), (2, "GCOB", 16)]
    d = f.parse_discovery(DISC, 1, 2)
    assert [(x["sn"], x["type"]) for x in d] == [("FHTT1A2B3C4D", "HG6143D"), ("FHTT0000ABCD", "AN5506-04-F1")]
    a = f.parse_auth(AUTH, 1, 2)
    assert [(x["onu"], x["state"], x["type"]) for x in a] == [(1, "online", "HG6143D"), (2, "offline", "AN5506-04-F1"), (5, "online", "HG260")]
    assert f.free_onu_id([x["onu"] for x in a]) == 3
    assert f.parse_optic("RECV POWER   : -20.17(dBm)\nSEND POWER : 2.1") == -20.17


def test_scripts():
    s = f.onu_script({"slot": 1, "pon": 2, "onu_id": 3, "sn": "fhtt-1a2b3c4d", "type": "HG6143D", "write": True,
                      "services": [{"vlan": 100, "mode": "pppoe", "pppoe_user": "cli", "pppoe_password": "x1"}, {"vlan": 200, "mode": "bridge", "ports": [2]}]})["script"]
    assert "set whitelist phy_addr address FHTT1A2B3C4D password null action add slot 1 pon 2 onu 3 type HG6143D" in s
    assert "set wancfg slot 1 2 3 index 1 mode internet type route 100" in s and "apply wancfg slot 1 2 3" in s
    assert "set epon slot 1 pon 2 onu 3 port 2 service 1 vlan_mode tag 0 33024 200" in s and "apply onu 1 2 3 vlan" in s and s.strip().endswith("save")
    r = f.onu_remove_script({"items": [{"slot": 1, "pon": 2, "onu": 3, "sn": "FHTT1A2B3C4D", "type": "HG6143D"}], "dir": "gpononu"})["script"]
    assert "cd gpononu" in r and "action delete slot 1 pon 2 onu 3 type HG6143D" in r
    with pytest.raises(GenError):
        f.onu_remove_script({"items": [{"slot": 1, "pon": 2, "onu": 3}]})
    g = f.generate({"uplinks": ["19:1"], "vlans": {"enabled": True, "start": 100, "count": 32},
                    "mgmt": {"enabled": True, "vlan": 4000, "ip": "192.0.2.10/30", "gw": "192.0.2.9"}, "snmp": {"enabled": True, "community": "leitura"},
                    "autosave": {"enabled": True, "time": "03:00"}})["script"]
    assert "set uplink port 19:1 enable" in g and "set service CLIENTES vid_begin 100 vid_end 131 uplink 19:1 tagged service_type 1" in g
    assert "set manage vlan name GERENCIA ip 192.0.2.10/30 192.0.2.9" in g and "set auto_save enable period 1440 active_time hour 3 min 0" in g


def test_onu_state_cause():
    t = ("Admin\\onu# show onu_state slot 1 pon 1\n"
         "SLOT  1 PON  1 ONU   1 status : power down.\n"
         "SLOT  1 PON  1 ONU   4 status : los.\n"
         "SLOT  1 PON  1 ONU   7 status : online.\n")
    assert f.parse_onu_state(t) == {1: "DyingGasp", 4: "LOS", 7: "working"}


def test_auth_an5516_table():
    t = ("-----  ONU Auth Table, SLOT = 1, PON = 1, ITEM = 2 -----\n"
         "Slot Pon Onu OnuType        ST Lic OST PhyId        PhyPwd     LogicId                  LogicPwd\n"
         "---- --- --- -------------- -- --- --- ------------ ---------- ------------------------ ------------\n"
         "   1   1   1  5506-01-A1     A  1   dn  MONU004cae49\n"
         "   1   1   7  HG6145E        A  1   up  ZTEGd81f6f9b\n")
    r = f.parse_auth(t, 1, 1)
    assert [(x["onu"], x["off"], x["type"]) for x in r] == [(1, True, "5506-01-A1"), (7, False, "HG6145E")]


def test_optic_full_an5516():
    t = ("NAME             VALUE      UNIT\nTEMPERATURE  : 47.96      ('C)\nSEND POWER   : 2.22       (Dbm)\n"
         "RECV POWER   : -25.68     (Dbm)\nOLT RECV POWER : -30.96   (Dbm)\n")
    o = f.parse_optic_full(t)
    assert (o["onu_rx"], o["onu_tx"], o["olt_rx"]) == (-25.68, 2.22, -30.96) and f.parse_optic(t) == -25.68


def test_last_on_and_off_time():
    t = ("SLOT PON ONU LAST_OFF_TIME LAST_ON_TIME\n"
         "1    1   1   Last Off Time = 2024-08-12 02:47:36,Last On Time = 2024-08-11 14:35:56.\n"
         "1    1   2   Last Off Time = 2025-08-18 06:52:18,Last On Time = 2025-08-18 05:11:44.\n")
    r = f.parse_last_off(t)
    assert r[(1, 1, 1)]["off"].year == 2024 and r[(1, 1, 2)]["on"].hour == 5 and len(r) == 2
