from datetime import datetime
import noccmd as C

NOW = datetime(2026, 12, 31, 10, 0)   # quinta


def test_when():
    assert C.parse_when("03:00 trocar a placa", NOW) == (datetime(2027, 1, 1, 3, 0), "trocar a placa")
    assert C.parse_when("15h30 reunião", NOW)[0] == datetime(2026, 12, 31, 15, 30)
    assert C.parse_when("3h ver o link", NOW)[0] == datetime(2027, 1, 1, 3, 0)
    assert C.parse_when("amanhã 9h conferir", NOW) == (datetime(2027, 1, 1, 9, 0), "conferir")
    assert C.parse_when("quinta às 15 rollback", NOW)[0] == datetime(2026, 12, 31, 15, 0)
    assert C.parse_when("segunda 8h x", NOW)[0] == datetime(2027, 1, 4, 8, 0)
    assert C.parse_when("em 2h olhar", NOW) == (datetime(2026, 12, 31, 12, 0), "olhar")
    assert C.parse_when("em 30 min y", NOW)[0] == datetime(2026, 12, 31, 10, 30)
    assert C.parse_when("02/12 03:00 janela", NOW)[0] == datetime(2027, 12, 2, 3, 0)
    assert C.parse_when("05/01 22h janela", NOW)[0] == datetime(2027, 1, 5, 22, 0)
    assert C.parse_when("qualquer coisa", NOW)[0] is None
    assert str(C.parse_delta("1h")) == "1:00:00"


def test_cmd_and_render():
    assert C.parse_command("/Saturações@bastion_bot 90") == ("saturacoes", ["90"], "90")
    assert C.parse_command("oi")[0] == ""
    c = C.card("T", "s", [C.sec("A", ["x", ""]), C.sec("B", [], "nada")], [{"text": "abrir", "url": "https://x"}])
    t = C.render_text(c)
    assert "▸ A" in t and "nada" in t and "https://x" in t
    g = C.render_gchat(c)
    assert g["cardsV2"][0]["card"]["header"]["title"] == "T" and len(g["cardsV2"][0]["card"]["sections"]) == 3
    assert C.parse_ts("Circuito: CIR-001\nPonta A: PE01 Gi0/1\nRelato: sem navegação") == {"circuito": "CIR-001", "a": "PE01 Gi0/1", "relato": "sem navegação"}
    assert C.if_class("PNI GOOGLE") == "pni" and C.if_class("TRANSITO OPERADORA X") == "transito" and C.if_class("IX.br SP") == "ix" and C.if_class("CLIENTE") is None
    assert C.CMD_RX.search("%%01SHELL/5/CMDRECORD(s): user admin ran display")
