import json
import pytest
import nocext as N


def test_capacity():
    s = [(i * 1e6, 50e6) for i in range(100)]
    r = N.billing_p95(s)
    assert round(r["in_p95"] / 1e6, 2) == 94.05 and round(r["billed"] / 1e6, 2) == 94.05 and r["out_p95"] == 50e6
    pts = [(d, 100e6 + d * 1e6) for d in range(30)]
    f = N.forecast(pts, 1e9, 80)
    assert round(f["growth_month"] / 1e6) == 30 and f["days_to_limit"] == 671 and f["use_pct"] == 12.9


def test_ups_and_sensor():
    o = N.UPS_OIDS
    u = N.parse_ups({o["battery_status"]: 2, o["output_source"]: 5, o["on_battery_s"]: 600, o["minutes_left"]: 12, o["charge_pct"]: 70, o["battery_v"]: 540})
    assert u["on_battery"] and u["battery_v"] == 54.0 and u["source"] == "bateria"
    a = N.ups_alerts(u)
    assert "battery" in a and "autonomy" in a
    assert N.parse_ups({}) == {}
    assert N.eval_sensor({"scale": 0.1, "max": 30}, "325")["state"] == "alto"
    assert N.eval_sensor({"alarm_value": 1}, 1)["state"] == "alarme"
    assert N.eval_sensor({"min": 48}, "53.5")["state"] == "ok"


def test_iperf():
    a = N.iperf_args("192.0.2.1", reverse=True, udp=True, bandwidth_mbps=200)
    assert a[:3] == ["iperf3", "-c", "192.0.2.1"] and "-R" in a and "200M" in a
    with pytest.raises(ValueError):
        N.iperf_args("-x")
    tcp = {"end": {"sum_sent": {"bits_per_second": 9.4e8, "retransmits": 3}, "sum_received": {"bits_per_second": 9.3e8}, "streams": [{"sender": {"mean_rtt": 1500}}]}}
    r = N.parse_iperf("lixo\n" + json.dumps(tcp))
    assert r["mbps"] == 930.0 and r["retrans"] == 3 and r["rtt_ms"] == 1.5
    assert N.parse_iperf(json.dumps({"end": {"sum": {"bits_per_second": 1e8, "jitter_ms": 0.5, "lost_percent": 1.2}}}))["loss_pct"] == 1.2
    assert "recusou" in N.parse_iperf(json.dumps({"error": "unable to connect: conexão recusou"}))["error"]


def test_mac():
    q = {f"{N.FDB_Q}.100.0.17.34.51.68.85": 3, f"{N.FDB_Q}.100.170.187.204.221.238.255": 24}
    bp = {f"{N.BASEPORT}.3": 10003, f"{N.BASEPORT}.24": 10024}
    names = {f"{N.IFNAME}.10003": "ge-0/0/3", f"{N.IFNAME}.10024": "xe-0/0/24"}
    rows = N.parse_fdb(q, {}, bp, names)
    assert {"mac": "00:11:22:33:44:55", "vlan": 100, "if_index": 10003, "if_name": "ge-0/0/3"} in rows
    arp = N.parse_arp({f"{N.ARP}.5.192.0.2.10": b"\x00\x11\x22\x33\x44\x55", f"{N.ARP}.5.192.0.2.11": "0x001122334466"}, {})
    assert arp[0]["ip"] == "192.0.2.10" and arp[0]["mac"] == "00:11:22:33:44:55" and arp[1]["mac"] == "00:11:22:33:44:66"
    assert N.duplicates(arp + [{"ip": "192.0.2.10", "mac": "aa:aa:aa:aa:aa:aa"}]) == {"192.0.2.10": ["00:11:22:33:44:55", "aa:aa:aa:aa:aa:aa"]}
    assert N.norm_mac("0011.2233.4455") == "00:11:22:33:44:55"
    assert N.access_port([{"port_macs": 300, "if_name": "up"}, {"port_macs": 1, "if_name": "acc"}])["if_name"] == "acc"


def test_fiber():
    pts = [[-41.0, -20.0], [-41.0, -20.01], [-40.99, -20.01]]      # ~1112 m para o sul, depois ~1045 m para leste
    p = N.point_at(pts, 1500)
    assert 2100 < p["route_m"] < 2200 and abs(p["lat"] + 20.01) < 1e-4 and -41.0 < p["lon"] < -40.99
    assert N.otdr_to_route(1600, 4, 40) == 1500.0
    assert N.point_at(pts, 99999)["beyond"]


def test_provision():
    v = N.service_vars("vpws", {"iface": "GigabitEthernet0/3/1", "vlan": 1234, "peer_ip": "192.0.2.2"}, {"desc": "CLIENTE TESTE", "vc_id": 5001}, [])
    out = N.render(N.TEMPLATES["huawei"]["vpws"]["apply"], v)
    assert "interface GigabitEthernet0/3/1.1234" in out and "mpls l2vc 192.0.2.2 5001" in out and "CLIENTE_TESTE" in out
    v = N.service_vars("vpls", {"iface": "GigabitEthernet0/3/1", "vlan": 300}, {"desc": "X", "vc_id": 700}, ["192.0.2.2", "192.0.2.3"])
    out = N.render(N.TEMPLATES["huawei"]["vpls"]["apply"], v)
    assert "vsi VSI-700 static" in out and "  peer 192.0.2.3" in out
    with pytest.raises(ValueError):
        N.service_vars("vpws", {"iface": "Gi0/1; reload", "vlan": 10}, {"vc_id": 1}, [])
    with pytest.raises(ValueError):
        N.render("x {{vrf}}", {"vrf": ""})
    v = N.service_vars("l3vpn", {"iface": "ge-0/0/1", "vlan": 50, "ip": "198.51.100.1/30"}, {"desc": "C", "vrf": "CLIENTES"}, [])
    assert v["ip_mask"] == "198.51.100.1 255.255.255.252"
    assert N.next_free([5000, 5001, 5003], 5000, 5010) == 5002
    assert N.vlan_in_config("interface GigabitEthernet0/3/1.1234\n vlan-type dot1q 1234", "GigabitEthernet0/3/1", 1234)
    assert not N.vlan_in_config("interface GigabitEthernet0/3/1.12345", "GigabitEthernet0/3/1", 1234)
