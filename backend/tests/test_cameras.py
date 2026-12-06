from datetime import datetime

import pytest

import cameras as C


def test_url_split_and_build_keep_password_out():
    url, user, pw = C.split_url("rtsp://admin:s3nh@%40@192.0.2.10:554/cam/realmonitor?channel=1&subtype=0")
    assert url == "rtsp://192.0.2.10:554/cam/realmonitor?channel=1&subtype=0"
    assert user == "admin" and pw == "s3nh@@"
    full = C.build_url(url, user, pw)
    assert full.startswith("rtsp://admin:s3nh%40%40@192.0.2.10:554/")
    assert "s3nh" not in C.mask(f"falhou ao abrir {full}", pw)
    for bad in ("file:///etc/passwd", "concat:a|b", "/dev/video0", "pipe:0", "rtsp:///semhost"):
        with pytest.raises(C.CamError):
            C.split_url(bad)


def test_clean_defaults_and_validation():
    cam, pw = C.clean({"name": "Portão", "url": "rtsp://u:p@192.0.2.20/stream1", "zone": [[0, 0], [1, 0], [1, 1]],
                       "rules": {"loiter_s": "90"}, "telegram": {"chat_id": "-1001234567890"}})
    assert pw == "p" and cam["username"] == "u" and "p@" not in cam["url"]
    assert cam["rules"]["loiter_s"] == 90 and cam["rules"]["passage"] is True
    assert len(cam["zone"]) == 3 and cam["schedule"]["mode"] == "always"
    with pytest.raises(C.CamError):
        C.clean({"name": "x", "url": "rtsp://192.0.2.1/", "telegram": {"chat_id": "abc def"}})
    cam2, pw2 = C.clean({"name": "Portão", "url": "rtsp://192.0.2.20/stream1"}, cam)
    assert pw2 is None and cam2["id"] == cam["id"] and cam2["rules"]["loiter_s"] == 90


def test_schedule_overnight_window():
    s = {"mode": "window", "start": "18:00", "end": "06:00", "days": [4]}      # sexta à noite
    assert C.in_schedule(s, datetime(2026, 12, 4, 23, 0))                     # sexta 23h
    assert C.in_schedule(s, datetime(2026, 12, 5, 5, 59))                     # sábado de madrugada (janela de sexta)
    assert not C.in_schedule(s, datetime(2026, 12, 5, 12, 0))
    assert not C.in_schedule(s, datetime(2026, 12, 3, 23, 0))                 # quinta
    assert C.in_schedule({"mode": "always"}, datetime(2026, 12, 5, 12, 0))


def test_zone_uses_feet_and_filters_small_and_weak():
    zone = [[0.0, 0.5], [1.0, 0.5], [1.0, 1.0], [0.0, 1.0]]                  # metade de baixo
    boxes = [(100, 200, 50, 150, 0.9),      # pés em y=350/400 -> dentro
             (100, 0, 50, 100, 0.9),        # pés em y=100 -> fora
             (300, 300, 10, 20, 0.9),       # pequena demais
             (200, 250, 50, 140, 0.2)]      # fraca
    got = C.people_in_zone(boxes, 640, 400, zone, 0.08, 0.45)
    assert got == [boxes[0]]


def test_rules_passage_loiter_cooldown_and_gaps():
    r = C.RuleState({"passage": True, "loiter_s": 60, "cooldown_s": 120, "gap_s": 4})
    assert [e["kind"] for e in r.feed(0, 1)] == ["passage"]
    assert r.feed(2, 0) == []                  # detector perdeu a pessoa por pouco
    assert r.feed(3, 1) == []                  # mesma presença, sem novo aviso
    ev = []
    t = 3
    while t < 61:
        t += 1
        ev += r.feed(t, 1)
    assert [e["kind"] for e in ev] == ["loiter"] and ev[0]["duration_s"] >= 60
    more = []
    while t < 185:                             # continua parada: repete só depois de max(loiter, cooldown)
        t += 1
        more += [(t, e["kind"]) for e in r.feed(t, 1)]
    assert [k for _, k in more] == ["loiter"] and more[0][0] >= 180
    assert [e["kind"] for e in r.feed(195, 1)] == ["passage"]     # sumiu 10 s (> gap) e voltou: nova passagem
    assert r.feed(210, 1) == []                # sumiu de novo, mas voltou antes do intervalo mínimo
    assert [e["kind"] for e in r.feed(400, 1)] == ["passage"]


def test_rules_passage_off_only_loiter():
    r = C.RuleState({"passage": False, "loiter_s": 10, "cooldown_s": 10, "gap_s": 4})
    out = []
    for t in range(0, 12):
        out += r.feed(t, 2)
    assert [e["kind"] for e in out] == ["loiter"] and out[0]["count"] == 2


def test_caption():
    cam = {"name": "Portão", "location": "POP Centro"}
    t = C.caption(cam, {"kind": "loiter", "count": 1, "duration_s": 185}, datetime(2026, 12, 6, 8, 40, 1))
    assert "Portão" in t and "POP Centro" in t and "3 min" in t and "06/12/2026 08:40:01" in t
