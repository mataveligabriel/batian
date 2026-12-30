import pytest
import mtrlive as M


def test_args_and_validation():
    a = M.build_args("192.0.2.1", "tcp", 443, "4", 0.5, 100, 20, False, "ppp0")
    assert a[:2] == ["mtr", "--raw"] and "-T" in a and "443" in a and "-n" in a and a[-3:] == ["-I", "ppp0", "192.0.2.1"]
    assert "-i" in a and a[a.index("-i") + 1] == "0.5"
    assert M.build_args("exemplo.com.br", interval=0.1, min_interval=1.0)[5] == "1"
    for bad in ("-c 1 x", "a;rm -rf /", "", "x..y"):
        with pytest.raises(M.MtrError):
            M.check_target(bad)
    assert "'2001:db8::1'" in M.shell_cmd(M.build_args("2001:db8::1")) or "2001:db8::1" in M.shell_cmd(M.build_args("2001:db8::1"))


def test_stats_with_seq():
    s = M.MtrStats(1.0)
    t = 1000.0
    s.started = t
    for cyc in range(10):
        now = t + cyc
        for pos in range(4):
            s.feed(f"x {pos} {cyc * 10 + pos}", now)
        s.feed("h 0 192.0.2.1", now); s.feed("d 0 gw.exemplo.net", now)
        s.feed(f"p 0 {1000 + cyc * 100} {cyc * 10}", now)
        # salto 2 (pos 1) nunca responde; pos 2 responde metade; pos 3 é o destino
        s.feed("h 2 198.51.100.9", now)
        if cyc % 2 == 0:
            s.feed(f"p 2 20000 {cyc * 10 + 2}", now)
        s.feed("h 3 203.0.113.5", now)
        s.feed(f"p 3 25000 {cyc * 10 + 3}", now)
    snap = s.snapshot(t + 20)
    rows = {r["nr"]: r for r in snap["hops"]}
    assert rows[1]["name"] == "gw.exemplo.net" and rows[1]["loss"] == 0 and rows[1]["sent"] == 10 and rows[1]["best"] == 1.0 and rows[1]["worst"] == 1.9
    assert rows[2]["host"] == "" and rows[2]["loss"] == 100 and rows[2]["sent"] == 10
    assert rows[3]["loss"] == 50 and rows[3]["recv"] == 5
    assert rows[4]["loss"] == 0 and rows[4]["avg"] == 25.0
    txt = M.report_text("203.0.113.5", "este servidor", snap)
    assert "Sem resposta do host" in txt and "gw.exemplo.net (192.0.2.1)" in txt


def test_pending_not_loss_and_old_mtr():
    s = M.MtrStats(1.0); s.started = 0
    s.feed("x 0 1", 10); s.feed("h 0 192.0.2.1", 10)
    snap = s.snapshot(11)
    assert snap["hops"][0]["sent"] == 1 and snap["hops"][0]["loss"] == 0      # ainda esperando resposta
    o = M.MtrStats(1.0); o.started = 0
    for i in range(5):
        o.feed("h 0 192.0.2.1", i); o.feed("p 0 1500", i)
    r = o.snapshot(10)["hops"][0]
    assert r["recv"] == 5 and r["sent"] == 10 and r["loss"] == 50
    o.feed("lixo qualquer", 11)
    assert o.errors
