import backbone as bb
import geoloc as g


def test_role_and_resolve():
    assert g.role("AVT-PAE-DC02-PE04") == "PE"
    assert g.role("SW-CORE-VTA-ACX") == "SW"
    assert g.role("x-BRD01") == "BORDA"
    places = g.seed_places()
    by_sigla = {p["sigla"]: p for p in places}
    idx = g.name_index(places, [{"name": "Campo Belo", "uf": "MG", "lat": -20.9, "lon": -45.3}])
    p, how, _ = g.resolve("sw-core-vta-acx", by_sigla, idx)
    assert p["name"] == "Vitória" and how == "sigla VTA"
    p, how, _ = g.resolve("CAMPO-BELO-SW01", {}, idx)
    assert p["uf"] == "MG" and how == "nome"
    p, _, cand = g.resolve("AVT-PAE-DC02-PE04", by_sigla, idx)
    assert p is None and "PAE" in cand and "DC02" not in cand and "PE04" not in cand


def test_ambiguous_name_not_matched():
    idx = g.name_index([], [{"name": "Bonito", "uf": "MS", "lat": -21, "lon": -56}, {"name": "Bonito", "uf": "PA", "lat": -1, "lon": -47}])
    assert idx["BONITO"] is None


def test_parse_municipios():
    rows = "codigo_ibge,nome,latitude,longitude,capital,codigo_uf\n" + "\n".join(
        f"32{i:05d},Cidade {i},-20.{i},-41.{i},0,32" for i in range(12))
    out = g.parse_municipios(rows)
    assert len(out) == 12 and out[0]["uf"] == "ES"


def test_stack_and_rate():
    st = bb.parse_stack({"1.3.6.1.2.1.31.1.2.1.3.100.10": 1, "1.3.6.1.2.1.31.1.2.1.3.100.11": 1,
                         "1.3.6.1.2.1.31.1.2.1.3.200.100": 1, "1.3.6.1.2.1.31.1.2.1.3.0.10": 1})
    assert bb.stack_leaves(st, 200) == [10, 11]
    r = bb.rate({"t": 0, "in": 1000, "out": 2 ** 64 - 1000}, {"t": 10, "in": 2000, "out": 1000, "oper": "up"})
    assert r["in_bps"] == 800 and r["out_bps"] == 1600


def _topo():
    return {"links": [{"id": "L1", "a": "d1", "b": "d2", "a_idx": 200, "b_idx": 5, "a_if": "ae1", "b_if": "Eth-Trunk1",
                       "capacity_mbps": 200000, "members_a": [{"idx": 10, "name": "et-0/0/0", "speed": 100000},
                                                              {"idx": 11, "name": "et-0/0/1", "speed": 100000}], "members_b": []}],
            "borders": []}


def test_apply_load_and_view_trunk():
    load = {"d1:200": {"in_bps": 10e9, "out_bps": 100e9, "oper": "up"},
            "d1:10": {"in_bps": 5e9, "out_bps": 90e9, "oper": "up"}, "d1:11": {"in_bps": 5e9, "out_bps": 10e9, "oper": "up"}}
    links = bb.apply_load(_topo(), load)
    L = links[0]
    assert L["pct"] == 50.0 and L["members"][0]["pct"] == 90.0 and L["hash_spread"] == 80.0
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "PE-RJO-01"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view(links, [], dv, {"d1:10": 2})
    assert v["kpis"]["links"] == 1 and len(v["pairs"]) == 1
    tr = v["alarms"]["trunk"][0]
    assert tr["kind"] == "unbalanced" and tr["sev"] == "grave" and tr["name"] == "et-0/0/0" and tr["spread"] == 80.0
    assert v["kpis"]["trunk_grave"] == 1
    assert v["alarms"]["flaps"][0]["h1"] == 2 and v["alarms"]["flaps"][0]["member"]
    assert v["alarms"]["top"][0]["adj"].startswith("adjacência et-0/0/0 — o LAG inteiro está a 50.0%")
    assert [r["name"] for r in v["regions"]] == ["Sudeste"]


def test_member_down_alarm():
    load = {"d1:200": {"in_bps": 1e9, "out_bps": 1e9, "oper": "up"}, "d1:10": {"oper": "up"}, "d1:11": {"oper": "down"}}
    links = bb.apply_load(_topo(), load)
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "PE-XYZ-01"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view(links, [], dv, {})
    assert v["alarms"]["trunk"][0]["kind"] == "down" and "100 Gbps" in v["alarms"]["trunk"][0]["text"]
    assert v["unplaced"][0]["name"] == "PE-XYZ-01"
    assert bb.unplaced_tokens(v["unplaced"])[0]["token"] == "XYZ"


def test_flap_summary_silent():
    ev = [{"key": "d1:10", "ts": 1000, "oper": "up", "silent": True}, {"key": "d1:10", "ts": 4000, "oper": "down", "silent": False},
          {"key": "d1:10", "ts": -90000, "oper": "up", "silent": True}]
    s = bb.flap_summary(ev, 4100)
    x = s["d1:10"]
    assert (x["h1"], x["h24"], x["d7"], x["silent"], x["last"], x["oper"]) == (2, 2, 3, 1, 4000, "down")


def test_pair_aggregate():
    topo = {"links": [{"id": "L1", "a": "d1", "b": "d2", "a_idx": 1, "b_idx": 1, "a_if": "x1", "b_if": "y1", "capacity_mbps": 100000},
                      {"id": "L2", "a": "d2", "b": "d1", "a_idx": 2, "b_idx": 2, "a_if": "y2", "b_if": "x2", "capacity_mbps": 100000}], "borders": []}
    load = {"d1:1": {"out_bps": 80e9}, "d2:2": {"in_bps": 40e9}}
    links = bb.apply_load(topo, load)
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "PE-SPO-01"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view(links, [], dv, {})
    assert v["pairs"][0]["pct"] == 60.0
    assert v["alarms"]["traffic"][0]["adj"] == "adjacência x1 — o par inteiro está a 60.0%"


def test_trunk_unbalanced_levels():
    load = {"d1:200": {"in_bps": 1e9, "out_bps": 60e9, "oper": "up"},
            "d1:10": {"out_bps": 40e9, "oper": "up"}, "d1:11": {"out_bps": 15e9, "oper": "up"}}
    links = bb.apply_load(_topo(), load)
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "PE-RJO-01"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view(links, [], dv, {})
    assert [r["sev"] for r in v["alarms"]["trunk"]] == ["desbalanceado"]       # 25 pts, quente 40% < 50%


def test_border_kind():
    assert bb.border_kind("UPS-LEVEL3 100G") == "TRANSITO"
    assert bb.border_kind("TRÂNSITO EMBRATEL") == "TRANSITO"
    assert bb.border_kind("IX.br SP ATM") == "IX"
    assert bb.border_kind("PNI-OPERADORA-X") == "PNI"
    assert bb.border_kind("GGC GOOGLE") == "CDN"
    assert bb.border_kind("", [2906]) == "CDN"
    assert bb.border_kind("", [64512]) == "CLIENTE"
    assert bb.border_kind("UPLINK ACESSO OLT-X") == "ACESSO"
    assert bb.border_kind("link backbone") is None


def test_alias_borders_without_bgp():
    data = {"d1": {"ok": True, "ifaces": {5: {"name": "et-0/0/2", "alias": "TRANSITO UPS-LEVEL3", "speed_mbps": 100000, "admin": "up"},
                                         6: {"name": "et-0/0/2.100", "alias": "TRANSITO X", "speed_mbps": 100000},
                                         7: {"name": "et-0/0/3", "alias": "PE-RJO", "speed_mbps": 100000}}, "bgp": {}}}
    b = bb.borders({"d1": {"name": "BORDA-SPO-01"}}, data)
    assert [(x["if"], x["kind"]) for x in b] == [("et-0/0/2", "TRANSITO")]


def test_flap_classes():
    now = 30 * 86400
    ev = [{"key": "a", "ts": now - d * 86400 - 100, "oper": "up", "silent": True} for d in range(4)]
    ev += [{"key": "b", "ts": now - m * 60, "oper": "up"} for m in (1, 5, 9)]
    s = bb.flap_summary(ev, now)
    assert s["a"]["cls"] == "crônico" and s["a"]["days"] == 4 and sum(s["a"]["hist"]) == 4
    assert s["b"]["cls"] == "agudo" and s["b"]["hist"][-1] == 3


def test_capacity_logical_and_suspect():
    assert bb.link_capacity("Vlanif100", 1000, "xe-0/0/1", 10000) == 10000
    assert bb.link_capacity("Vlanif100", 1000, "irb.10", 1000) is None
    topo = {"links": [{"id": "L", "a": "d1", "b": "d2", "a_idx": 1, "b_idx": 2, "a_if": "x", "b_if": "y", "capacity_mbps": 1000}], "borders": []}
    L = bb.apply_load(topo, {"d1:1": {"out_bps": 12e9}})[0]
    assert L["pct"] is None and L["cap_suspect"]


def test_vlanif_uses_physical_ports():
    topo = {"links": [{"id": "L", "a": "d1", "b": "d2", "a_idx": 50, "b_idx": 60, "a_if": "Vlanif10", "b_if": "Vlanif10",
                       "capacity_mbps": 20000, "phys": True, "members_a": [{"idx": 1, "name": "XGE0/0/1", "speed": 10000},
                                                                          {"idx": 2, "name": "XGE0/0/2", "speed": 10000}], "members_b": []}], "borders": []}
    load = {"d1:50": {"out_bps": 1e3, "oper": "up"}, "d1:1": {"out_bps": 6e9, "in_bps": 1e9, "oper": "up"}, "d1:2": {"out_bps": 4e9, "in_bps": 1e9, "oper": "up"}}
    L = bb.apply_load(topo, load)[0]
    assert L["ab_bps"] == 10e9 and L["pct"] == 50.0


def test_group_filter():
    links = bb.apply_load(_topo(), {"d1:200": {"out_bps": 10e9, "oper": "up"}})
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01", "tags": ["NETDRP"]}, "d2": {"name": "PE-RJO-01", "tags": ["NETDRP", "HELP"]}},
                    {p["sigla"]: p for p in g.seed_places()}, {})
    assert bb.view(links, [], dv, {}, groups=["HELP"])["kpis"]["links"] == 0
    v = bb.view(links, [], dv, {}, groups=["NETDRP"])
    assert v["kpis"]["links"] == 1 and v["groups"] == {"NETDRP": 2, "HELP": 1}


def test_subif_on_trunk_uses_member_capacity():
    assert bb.is_logical("Eth-Trunk0.2117") and bb.is_logical("Vlanif2117") and not bb.is_logical("et-0/0/8:1")
    topo = {"links": [{"id": "L", "a": "d1", "b": "d2", "a_idx": 50, "b_idx": 70, "a_if": "Vlanif2117", "b_if": "Eth-Trunk0.2117",
                       "capacity_mbps": 1000, "members_a": [], "members_b": [{"idx": i, "name": f"GE0/3/{i}", "speed": 10000} for i in range(4)]}],
            "borders": []}
    load = {"d1:50": {"out_bps": 911e6, "in_bps": 76e6, "oper": "up"},
            "d2:0": {"in_bps": 1.7e9, "out_bps": 1.6e9, "oper": "up"}, "d2:1": {"oper": "down"},
            "d2:2": {"in_bps": 1.6e9, "out_bps": 1.8e9, "oper": "up"}, "d2:3": {"oper": "down"}}
    L = bb.apply_load(topo, load)[0]
    assert L["capacity_mbps"] == 40000 and L["capacity_up_mbps"] == 20000
    assert L["own_pct"] == 4.6 and L["trunk_pct"] == 17.0 and L["pct"] == 17.0 and not L["cap_suspect"]


def test_vlan_targets_and_mac():
    ifs = {10: {"name": "Vlanif2456", "ips": ["172.25.45.17/30"]}, 11: {"name": "Vlanif9", "ips": ["10.0.0.1/24"]},
           12: {"name": "GE0/0/1", "ips": ["10.1.1.1/30"]}, 13: {"name": "irb.300", "ips": ["10.2.2.0/31"]}}
    assert bb.vlan_peer_targets(ifs) == [(10, 2456, "172.25.45.18"), (13, 300, "10.2.2.1")]
    assert bb.mac_bytes("\x00\x1a\x2b\x3c\x4d\x5e") == bytes([0, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e])
    assert bb.mac_bytes("00:1a:2b:3c:4d:5e") == bytes([0, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e])


def test_resolve_vlan_ports_fake_snmp():
    import asyncio

    class C:
        async def get(self, oids):
            db = {f"{bb.ARP_PHYS}.10.172.25.45.18": "\x00\x1a\x2b\x3c\x4d\x5e",
                  f"{bb.QFDB_PORT}.2456.0.26.43.60.77.94": 7, f"{bb.BASE_PORT_IF}.7": 31}
            return {o: db.get(o) for o in oids}
    ifs = {10: {"name": "Vlanif2456", "ips": ["172.25.45.17/30"]}, 31: {"name": "Eth-Trunk1"}}
    assert asyncio.run(bb.resolve_vlan_ports(C(), ifs)) == {10: 31}


def test_build_topology_vlanif_via_arp():
    devs = {"d1": {"name": "6720 SANTA CLARA"}, "d2": {"name": "S6730-DORES"}}
    data = {"d1": {"ok": True, "ifaces": {10: {"name": "Vlanif2456", "ips": ["172.25.45.17/30"], "speed_mbps": 1000},
                                         31: {"name": "Eth-Trunk1", "speed_mbps": 20000}, 1: {"name": "XGE0/0/1", "speed_mbps": 10000},
                                         2: {"name": "XGE0/0/2", "speed_mbps": 10000}}, "vlan_ports": {10: 31}},
            "d2": {"ok": True, "ifaces": {20: {"name": "Vlanif2456", "ips": ["172.25.45.18/30"], "speed_mbps": 1000}}}}
    topo = bb.build_topology(devs, data, {}, {"d1": {31: [1, 2]}})
    L = topo["links"][0]
    side = "members_a" if L["a"] == "d1" else "members_b"
    assert L["phys"] and L["phys_via"] == "ARP/MAC" and [m["name"] for m in L[side]] == ["XGE0/0/1", "XGE0/0/2"]
    load = {"d1:1": {"out_bps": 3e9, "in_bps": 1e9, "oper": "up"}, "d1:2": {"out_bps": 2e9, "in_bps": 1e9, "oper": "up"}, "d1:10": {"out_bps": 1}}
    R = bb.apply_load(topo, load)[0]
    d1_out = R["ab_bps"] if R["a"] == "d1" else R["ba_bps"]
    assert d1_out == 5e9 and R["capacity_mbps"] == 20000 and R["pct"] == 25.0


def test_manual_override():
    topo = {"links": [{"id": "L", "a": "d1", "b": "d2", "a_idx": 10, "b_idx": 20, "a_if": "Vlanif2456", "b_if": "Vlanif2456",
                       "capacity_mbps": None, "members_a": [], "members_b": []}], "borders": []}
    di = {"d2": bb.compact_ifaces({"ifaces": {31: {"name": "Eth-Trunk1", "speed_mbps": 20000}, 1: {"name": "XGE0/0/1", "speed_mbps": 10000},
                                              2: {"name": "XGE0/0/2", "speed_mbps": 10000}, 20: {"name": "Vlanif2456", "speed_mbps": 1000}}},
                                  {31: [1, 2]})}
    assert "20" not in di["d2"]["ifaces"]
    t = bb.apply_overrides(topo, {"L": {"side": "b", "idx": 31}}, di)
    L = t["links"][0]
    assert L["phys_via"] == "manual" and L["phys_port"] == "Eth-Trunk1" and [m["idx"] for m in L["members_b"]] == [1, 2]
    assert bb.poll_targets(t)["d2"] == [1, 2, 20]
    R = bb.apply_load(t, {"d2:1": {"in_bps": 4e9, "out_bps": 1e9, "oper": "up"}, "d2:2": {"in_bps": 4e9, "out_bps": 1e9, "oper": "up"}})[0]
    assert R["ab_bps"] == 8e9 and R["pct"] == 40.0


def test_manual_device_place_and_city_move():
    seeds = {p["sigla"]: p for p in g.seed_places()}
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "6730 ALEGRE 02"}}, seeds, {},
                    {"d2": {"name": "Alegre", "uf": "ES", "lat": -20.76, "lon": -41.53}}, {"ES:VITORIA": {"lat": -20.3, "lon": -40.29}})
    assert dv["d2"]["place"]["key"] == "ES:ALEGRE" and dv["d2"]["how"] == "manual"
    assert dv["d1"]["place"]["lat"] == -20.3 and dv["d1"]["place"]["moved"]


def test_manual_link():
    di = {"d1": bb.compact_ifaces({"ifaces": {31: {"name": "Eth-Trunk1", "speed_mbps": 20000}, 1: {"name": "XGE0/0/1", "speed_mbps": 10000},
                                              2: {"name": "XGE0/0/2", "speed_mbps": 10000}}}, {31: [1, 2]}),
          "d2": bb.compact_ifaces({"ifaces": {5: {"name": "GE0/0/5", "speed_mbps": 1000}}}, {})}
    L = bb.manual_link({"id": "m_1", "a": "d1", "a_idx": 31, "b": "d2", "b_idx": None, "name": "rádio PTP"}, di)
    assert L["a_if"] == "Eth-Trunk1" and L["capacity_mbps"] == 20000 and len(L["members_a"]) == 2 and L["b_idx"] is None
    R = bb.apply_load({"links": [L]}, {"d1:31": {"out_bps": 2e9, "in_bps": 1e9, "oper": "up"},
                                       "d1:1": {"out_bps": 1e9, "in_bps": 5e8, "oper": "up"}, "d1:2": {"out_bps": 1e9, "in_bps": 5e8, "oper": "up"}})[0]
    assert R["ab_bps"] == 2e9 and R["ba_bps"] == 1e9 and R["pct"] == 10.0
    assert bb.poll_targets({"links": [L]}) == {"d1": [1, 2, 31]}
    L2 = bb.manual_link({"id": "m_2", "a": "d1", "a_idx": 31, "b": "d2", "b_idx": 5, "capacity_mbps": 500}, di)
    assert L2["capacity_mbps"] == 500.0 and L2["b_if"] == "GE0/0/5"


def test_diagnose():
    devs = {"d1": {"name": "DM4270-X"}, "d2": {"name": "PE-Y"}, "d3": {"name": "SW-Z"}}
    data = {"d1": {"ok": True, "ifaces": {1: {"name": "ten-gigabit-ethernet-1/1/1", "ips": ["10.0.0.1/30"]}}},
            "d2": {"ok": False, "error": "sem resposta SNMP"},
            "d3": {"ok": True, "ifaces": {1: {"name": "x", "ips": []}}}}
    rows = {r["id"]: r for r in bb.diagnose(devs, data, {"d3": [{"sys_name": "OUTRO"}]}, {"links": []})}
    assert "outro lado não está no escopo" in rows["d1"]["why"]
    assert rows["d2"]["why"].startswith("SNMP")
    assert "nenhum casou" in rows["d3"]["why"]


def test_fill_cli_costs():
    data = {"d1": {"ifaces": {10: {"name": "Vlanif424", "ips": ["172.25.45.1/30"]}}}, "d2": {"ifaces": {20: {"name": "Vlanif424", "ips": ["172.25.45.2/30"]}}}}
    links = [{"a": "d1", "b": "d2", "a_idx": 10, "b_idx": 20, "net": "172.25.45.0/30", "cost_a": None, "cost_b": 5}]
    assert bb.fill_cli_costs(links, data, {"d1": {"172.25.45.1": 100}}) == 1
    assert links[0]["cost_a"] == 100 and links[0]["cost_b"] == 5 and links[0]["cost_src"] == "CLI"


def test_isolated_device_shows_as_city():
    dv = bb.devinfo({"d9": {"name": "SW-CBA-09"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view([], [], dv, {})
    assert [c["name"] for c in v["cities"]] == ["Cuiabá"] and v["kpis"]["links"] == 0
