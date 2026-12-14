import pytest

import opspanel as P


def test_bng_count_parsers():
    assert P.parse_bng_count("huawei", "<BNG>display access-user online-total\n  Total users      : 10021\n  IPv6 users : 3\n<BNG>")["total"] == 10021
    assert P.parse_bng_count("huawei", "The total number of online users is 8,512")["total"] == 8512
    j = P.parse_bng_count("juniper", "Subscribers by Client Type\n   PPPoE: 4990\n   Total Subscribers: 5000")
    assert j == {"total": 5000, "pppoe": 4990}
    assert P.parse_bng_count("mikrotik", "[admin@x] > /ppp active print count-only\n812\n[admin@x] >")["total"] == 812
    assert P.parse_bng_count("huawei", "Error: Unrecognized command found at '^' position.") is None


def test_panel_clean_and_widgets():
    p = P.clean_panel({"name": "NOC NETDRP", "tag": "NETDRP", "widgets": [{"type": "kpis", "w": 11, "opts": {"items": ["bng", "xx"]}},
                                                                         {"type": "incidents", "w": 5}]})
    assert p["widgets"][0]["w"] == 12 and p["widgets"][0]["opts"]["items"] == ["bng"]
    assert p["widgets"][1]["w"] == 4 and p["widgets"][1]["opts"]["avail"] is True
    with pytest.raises(P.PanelError):
        P.clean_panel({"name": "x", "widgets": [{"type": "traffic", "opts": {}}]})
    with pytest.raises(P.PanelError):
        P.clean_panel({"name": ""})


def test_pon_cause():
    assert P.pon_cause({"offline": 10, "los": 8, "dying_gasp": 1})["kind"] == "fibra"
    assert P.pon_cause({"offline": 5, "los": 0, "dying_gasp": 5})["label"].startswith("Energia")
    assert P.pon_cause({"offline": 6, "los": 6, "mass_open": {"cause": {"kind": "energia"}}})["kind"] == "energia"


def test_dashboards_block():
    import opspanel as o
    w = o.clean_widget({"type": "dashboards", "opts": {"dashboard_ids": ["d1", "d2"], "minutes": 360, "cols": 9}})
    assert w["opts"] == {"dashboard_ids": ["d1", "d2"], "minutes": 360, "cols": 4}
    try:
        o.clean_widget({"type": "dashboards", "opts": {}})
        assert False
    except o.PanelError:
        pass


def test_kpi_many_traffics_and_legacy():
    import opspanel as o
    w = o.clean_widget({"type": "kpis", "opts": {"items": ["traffic"], "traffics": [{"dashboard_id": "d", "widget_id": "a", "label": "BGP CACHOEIRO"},
                                                                               {"dashboard_id": "d", "widget_id": "b"}, {"dashboard_id": "", "widget_id": "x"}]}})
    assert [t["widget_id"] for t in w["opts"]["traffics"]] == ["a", "b"]
    old = o.clean_widget({"type": "kpis", "opts": {"items": ["traffic"], "traffic": {"dashboard_id": "d", "widget_id": "a", "label": "Tráfego"}}})
    assert old["opts"]["traffics"] == [{"dashboard_id": "d", "widget_id": "a", "label": "Tráfego"}]
