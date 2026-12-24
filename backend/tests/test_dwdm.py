import dwdm as D

O = D.OTN


def _walk():
    w = {}
    # slot 5: MQB4U (linha + 2 clientes; C2 nunca teve luz)
    w[f"{O}.8.1.5.35146.1.0"] = b"-14.20"
    w[f"{O}.9.1.5.35146.1.0"] = "1.50"
    w[f"{O}.10.1.5.35146.1.0"] = "45.0"
    w[f"{O}.11.1.5.35146.1.0"] = "2.3E-05"
    w[f"{O}.7.1.5.35146.1.0"] = 10
    w[f"{O}.8.1.5.2457.1.0"] = "-3.1"
    w[f"{O}.9.1.5.2457.1.0"] = "-2.0"
    w[f"{O}.8.1.5.2457.2.0"] = "-60.00"
    w[f"{O}.9.1.5.2457.2.0"] = "---"
    # slot 7: OAU (OM) com 2 canais acesos e 1 apagado
    w[f"{O}.8.1.7.2466.1.0"] = "-22.0"
    w[f"{O}.8.1.7.35003.1.0"] = "-18.0"
    w[f"{O}.9.1.7.35002.1.0"] = "18.5"
    w[f"{O}.8.1.7.35127.5.12"] = "-20.1"
    w[f"{O}.8.1.7.35127.5.13"] = "-19.8"
    w[f"{O}.8.1.7.35127.5.14"] = "-50.0"
    return w


def test_parse_otn_e_nomes():
    r = D.parse_otn(_walk())
    assert r["1.5.35146.1.0"]["rx"] == -14.2 and r["1.5.35146.1.0"]["tx"] == 1.5 and r["1.5.35146.1.0"]["name"] == "LINHA"
    assert r["1.5.35146.1.0"]["ber"] == 2.3e-05 and r["1.5.35146.1.0"]["fec_uncorr"] == 10
    assert r["1.5.2457.2.0"]["tx"] is None and r["1.5.2457.2.0"]["name"] == "C2"
    assert r["1.7.35127.5.12"]["name"] == "OM1 canal 12"
    assert D.port_name(35069, 18, 0) == "B2" and D.port_name(2466, 2, 0) == "OSC-B" and D.port_name(35154, 1, 0) == "RX1"


def test_tipo_de_placa():
    assert D.board_type({35146, 2457}) == "MQB4U"
    assert D.board_type({2466, 35003, 35127}) == "OAU (OM)"
    assert D.board_type({35005, 35010, 35016}) == "OADMU4"
    assert D.board_type({35068, 35069}) == "SOPU2"
    assert D.board_type({35005, 35004}) == "WSUU/T20"


def test_alarmes():
    a = D.ALARM
    w = {f"{a}.5.101": 3, f"{a}.7.101": 1797000000, f"{a}.13.101": b"LOS rack=1,shelf=1,slot=5,port=1\x00", f"{a}.15.101": "R_LOS",
         f"{a}.5.102": 5, f"{a}.13.102": "Temperatura alta", f"{a}.15.102": "TEMP_HIGH"}
    r = D.parse_alarms(w)
    assert [x["flow"] for x in r] == ["101", "102"] and r[0]["sev"] == "critical" and r[0]["since"] == 1797000000
    assert r[0]["desc"].endswith("port=1") and D.alarm_slot(r[0]) == 5 and r[1]["level_name"] == "aviso"


def test_build_estados():
    th = dict(D.DEFAULTS)
    otn = D.parse_otn(_walk())
    base = {"1.5.2457.1.0": 1.0}                    # cliente C1 normalmente em +1 dBm: hoje -3,1 -> caiu 4 dB
    lit = {"1.5.35146.1.0": True, "1.5.2457.1.0": True, "1.5.2457.2.0": False}
    res = D.build(otn, {(1, 5): 48.0, (1, 7): 70.0}, [{"level": 3, "sev": "critical", "desc": "slot=5", "comment": ""}], th, base, lit,
                  {"1.5.35146.1.0": 4})
    b5 = next(b for b in res["boards"] if b["slot"] == 5)
    st = {p["name"]: p["state"] for p in b5["ports"]}
    assert b5["type"] == "MQB4U" and b5["ports"][0]["name"] == "LINHA"
    assert st == {"LINHA": "ber", "C1": "baixa", "C2": "apagada"}       # 6 blocos novos não corrigidos pelo FEC na linha
    assert b5["alarms"] == 1 and b5["state"] in ("ber", "baixa")
    b7 = next(b for b in res["boards"] if b["slot"] == 7)
    assert b7["type"] == "OAU (OM)" and [c["chan"] for c in b7["om"]] == [12, 13] and b7["state"] == "quente"
    assert all(p["ptype"] != 35127 for p in b7["ports"])
    assert res["summary"]["problems"] == 2 and res["alarm_count"]["critical"] == 1
    assert D.worst_state(res) == "critico"


def test_porta_que_perdeu_luz_e_los():
    th = dict(D.DEFAULTS)
    assert D.port_state({"rx": -45.0, "tx": 1.0}, th, None, had_light=True) == "los"
    assert D.port_state({"rx": -45.0, "tx": 1.0}, th, None, had_light=False) == "apagada"
    assert D.port_state({"rx": None, "tx": None}, th) == "sem_leitura"
    assert D.num("N/A") is None and D.num(b"-7.5dBm") == -7.5
