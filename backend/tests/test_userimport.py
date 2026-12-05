import userimport as U

MODS = [("gpon", "GPON"), ("terminal", "Terminal SSH"), ("incidents", "Incidentes")]


def test_parse():
    csv = ("nome;email;perfil;modulos;operacoes;senha\n"
           "Ana;ana@x.com.br;operador;gpon|Terminal SSH;FLEX|NETDRP;segredo1\n"
           "Bia;bia@x.com.br;view;;;\n"
           "Caio;caio@x.com.br;chefe;xyz;;123\n"
           "Dup;ana@x.com.br;;;;\n")
    r = U.parse(csv, MODS, {"velho@x.com.br"})
    assert r[0]["role"] == "operator" and r[0]["modules"] == ["gpon", "terminal"] and r[0]["op_tags"] == ["FLEX", "NETDRP"] and not r[0]["errors"]
    assert r[1]["role"] == "viewer" and r[1]["generated"] and len(r[1]["password"]) >= 9 and not r[1]["errors"]
    assert any("perfil" in e for e in r[2]["errors"]) and any("módulo" in e for e in r[2]["errors"]) and any("senha" in e for e in r[2]["errors"])
    assert r[3]["errors"] == ["e-mail repetido na planilha"]
    r = U.parse("email,perfil\nvelho@x.com.br,admin\n", MODS, {"velho@x.com.br"})
    assert r[0]["errors"] == ["e-mail já cadastrado"]
    assert U.parse("nome;perfil\nx;y\n", MODS, set())[0]["errors"]
