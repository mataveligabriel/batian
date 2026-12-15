import wallmod as W


def test_clean_wall():
    w = W.clean_wall({"cols": 20, "window_min": 7, "order": ["b", "x"], "tiles": {"a": {"w": 9, "h": 0}, "zz": {"w": 2}}}, ["a", "b"])
    assert w["cols"] == 12 and w["window_min"] == 120 and w["order"] == ["b", "a"] and w["tiles"] == {"a": {"w": 4, "h": 1}}


def test_store_rates_flaps_and_agg():
    s = W.Store()
    s.feed("d", 1, 1000, 0, 0, "up", 5)
    s.feed("d", 1, 1010, 1250000, 2500000, "up", 5)
    assert s.series("d", 1) == [(1010, 1000000, 2000000)]
    s.feed("d", 1, 1020, 2500000, 5000000, "up", 9)          # caiu e voltou entre leituras
    s.feed("d", 1, 1030, 2500000, 5000000, "down", 9)
    f = s.flaps_of([("d", 1)])
    assert [x["silent"] for x in f] == [True, False]
    s.feed("e", 2, 1000, 0, 0, "up")
    s.feed("e", 2, 1010, 125000, 0, "up")
    a = s.agg([{"device_id": "d", "if_index": 1}, {"device_id": "e", "if_index": 2, "invert": True}])
    assert a[0] == (1010, 1000000, 2100000)


def test_watch_expires():
    s = W.Store()
    s.watch["x"] = 0
    s.touch("y")
    assert s.watched() == ["y"]


def test_gap_does_not_average():
    s = W.Store()
    s.feed("d", 1, 1000, 0, 0, "up")
    s.feed("d", 1, 1010, 1250, 1250, "up")
    s.feed("d", 1, 2000, 10 ** 9, 10 ** 9, "up")        # 16 min fechada
    s.feed("d", 1, 2010, 10 ** 9 + 1250, 10 ** 9 + 1250, "up")
    assert [p[0] for p in s.series("d", 1)] == [1010, 2010]


def test_rows_and_rotate():
    w = W.clean_wall({"rows": 3, "rotate_sec": 30}, ["a"])
    assert w["rows"] == 3 and w["rotate_sec"] == 30
    w = W.clean_wall({"rows": 40, "rotate_sec": 7}, ["a"])
    assert w["rows"] == 12 and w["rotate_sec"] == 0


def test_thin_media_por_balde():
    pts = [(t, 100 if t % 20 else 300, None) for t in range(0, 120, 10)]
    r = W.thin(pts, 60)
    assert len(r) == 2 and r[0][1] == 200 and r[0][2] is None
    assert W.thin(pts, 10) == pts


def test_clean_wall_coleta_continua():
    assert W.clean_wall({"always": True}, ["a"])["always"] is True
    assert W.clean_wall({}, ["a"], {"always": True})["always"] is True
    assert W.clean_wall({}, ["a"])["always"] is False


def test_leitura_cedo_nao_infla_a_taxa():
    s = W.Store()
    s.feed("d", 1, 1000, 0, 0, "up")
    s.feed("d", 1, 1010, 1250000, 0, "up")       # 1 Mbit/s
    s.feed("d", 1, 1013, 2500000, 0, "up")       # contador andou em degrau: 3 s depois (seria 3,3 Mbit/s) — ignorada
    s.feed("d", 1, 1020, 2500000, 0, "up")       # taxa medida desde 1010
    assert [p[1] for p in s.series("d", 1)] == [1000000, 1000000]


def test_soma_nao_dobra_com_2_leituras_na_mesma_janela():
    s = W.Store()
    for dev in ("a", "b"):
        s.pts[(dev, 1)] = W.deque([(1000, 100, 10), (1010, 100, 10), (1019, 100, 10), (1030, 100, 10)])
    s.pts[("b", 1)] = W.deque([(1000, 100, 10), (1010, 100, 10), (1030, 100, 10)])   # b sem leitura na janela 1020
    a = s.agg([{"device_id": "a", "if_index": 1}, {"device_id": "b", "if_index": 1}])
    assert [x[1] for x in a] == [200, 200, 200]
    assert [x[0] for x in a] == [1000, 1010, 1030]
