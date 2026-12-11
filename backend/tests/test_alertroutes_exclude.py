import alertroutes as ar


def _r(**k):
    return ar.clean({"name": "NETDRP", "chat_id": "-1001", "bot": "default", **k})


def test_exclude_tags_blocks_even_inside_map():
    maps = {"m1": {"id": "m1", "nodes": [{"kind": "device", "device_id": "d1"}, {"kind": "submap", "map_id": "m2"}]},
            "m2": {"id": "m2", "nodes": [{"kind": "device", "device_id": "d2"}]}}
    r = _r(scope="maps", map_ids=["m1"], exclude_tags=["HELP"])
    assert ar.matches(r, {"id": "d1", "tags": ["NETDRP"]}, "down", maps)
    assert not ar.matches(r, {"id": "d2", "tags": ["HELP"]}, "down", maps)


def test_why_shows_submap_path():
    maps = {"m1": {"id": "m1", "nodes": [{"kind": "submap", "map_id": "m2"}]},
            "m2": {"id": "m2", "nodes": [{"kind": "device", "device_id": "d2"}]}}
    w = ar.map_devices_why(["m1"], maps, {"m1": "NETDRP", "m2": "POP HELP"})
    assert w["d2"] == "NETDRP › POP HELP"
