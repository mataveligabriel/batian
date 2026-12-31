import impact as I


def test_gpon_and_olt():
    pon = {"offline": 40, "online": 60, "mass_open": {"newly": 30, "offline": 35}}
    assert I.gpon_pon_affected(pon) == 35            # 5 já estavam fora antes
    assert I.gpon_pon_affected({"offline": 10, "mass_open": {"newly": 30, "offline": 35}}) == 5
    assert I.gpon_pon_affected({"offline": 3}) == 0
    pons = [{"online": 100, "offline": 2}, {"online": 50, "offline": 40, "mass_open": {"newly": 38, "offline": 40}}]
    assert I.olt_affected(pons, True) == 150 and I.olt_affected(pons, False) == 38


def test_bng():
    base = I.bng_baseline([5000, 5010, 4990, 5005])
    assert base == 5002
    assert I.bng_drop(base, 3900, 20, 30) and not I.bng_drop(base, 4800, 20, 30) and not I.bng_drop(40, 20, 20, 30)
    assert I.bng_affected(base, 3900, False) == 1102 and I.bng_affected(base, None, True) == 5002
    assert I.bng_recovered(base, 4600) and not I.bng_recovered(base, 4000)
    assert I.bng_baseline([1, 2]) is None


def test_notice():
    t, x = I.notice({"title": "PON caiu", "region": "CENTRO", "customers": 1234, "cause": "fibra", "since_local": "31/12 10:00"}, "open")
    assert "CENTRO" in t and "1.234" in x and "Rompimento de fibra" in x and "sem previsão" in x
    t, x = I.notice({"region": "CENTRO", "customers": 0, "peak": 80, "duration": "35 min"}, "resolved")
    assert t.startswith("✅") and "80" in x
    assert I.changed_enough(0, 5) and not I.changed_enough(100, 110) and I.changed_enough(100, 140)
    assert I.cause_from_gpon("Falta de energia (dying gasp)") == "energia" and I.cause_from_gpon("possível fibra rompida") == "fibra"
