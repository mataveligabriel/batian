import topocorr as T

# BORDA - PE1 - SW1 - OLT1 ; PE1 - PE2 (anel: PE2 - SW2 - PE3 - PE1) ; SW2 - OLT2
MAP = {"nodes": [{"id": n, "device_id": n} for n in ["BORDA", "PE1", "SW1", "OLT1", "PE2", "SW2", "PE3", "OLT2", "SOLTO"]],
       "links": [{"from": a, "to": b} for a, b in [("BORDA", "PE1"), ("PE1", "SW1"), ("SW1", "OLT1"), ("PE1", "PE2"),
                                                   ("PE2", "SW2"), ("SW2", "PE3"), ("PE3", "PE1"), ("SW2", "OLT2")]]}


def test_downstream_respects_ring():
    g = T.build_graph([MAP])
    assert T.downstream(g, ["BORDA"], "PE1") == {"SW1", "OLT1", "PE2", "SW2", "PE3", "OLT2"}
    assert T.downstream(g, ["BORDA"], "PE2") == set()             # o anel segura pelo PE3
    assert T.downstream(g, ["BORDA"], "SW1") == {"OLT1"}
    assert T.downstream(g, ["BORDA"], "SW2") == {"OLT2"}


def test_classify():
    g = T.build_graph([MAP])
    c = T.classify(g, ["BORDA"], {"PE1", "SW1", "OLT1"})
    assert "PE1" not in c and c["SW1"] == {"PE1"} and c["OLT1"] == {"PE1"} and c["OLT2"] == {"PE1"}
    c = T.classify(g, ["BORDA"], {"PE2", "OLT2"})
    assert c == {}                                                  # OLT2 ainda alcançável pelo PE3: as duas são causa raiz
    c = T.classify(g, ["BORDA"], {"PE2", "PE3", "OLT2"})
    assert c["OLT2"] == {"PE2", "PE3"} and c["SW2"] == {"PE2", "PE3"}
    s = T.stats(g, ["BORDA"])
    assert s["orphans"] == ["SOLTO"] and s["links"] == 8
