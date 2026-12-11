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
    assert v["alarms"]["trunk"][0]["kind"] == "member" and "hash" in v["alarms"]["trunk"][0]["text"]
    assert v["alarms"]["flaps"][0]["flaps"] == 2
    assert [r["name"] for r in v["regions"]] == ["Sudeste"]


def test_member_down_alarm():
    load = {"d1:200": {"in_bps": 1e9, "out_bps": 1e9, "oper": "up"}, "d1:10": {"oper": "up"}, "d1:11": {"oper": "down"}}
    links = bb.apply_load(_topo(), load)
    dv = bb.devinfo({"d1": {"name": "SW-VTA-01"}, "d2": {"name": "PE-XYZ-01"}}, {p["sigla"]: p for p in g.seed_places()}, {})
    v = bb.view(links, [], dv, {})
    assert v["alarms"]["trunk"][0]["kind"] == "down" and "100 Gbps" in v["alarms"]["trunk"][0]["text"]
    assert v["unplaced"][0]["name"] == "PE-XYZ-01"
    assert bb.unplaced_tokens(v["unplaced"])[0]["token"] == "XYZ"
