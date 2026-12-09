import pytest

import mailer


def test_clean_and_unconfigured():
    c = mailer.clean({"host": "smtp.example.com", "port": "465", "security": "ssl", "from_addr": "noc@example.com"})
    assert c["port"] == 465 and c["security"] == "ssl" and c["password_enc"] == ""
    with pytest.raises(mailer.MailError):
        mailer.clean({"host": "smtp example"})
    with pytest.raises(mailer.MailError):
        mailer.clean({"from_addr": "sem-arroba"})
    with pytest.raises(mailer.MailError):
        mailer.send(mailer.clean({}), "", "x@example.com", "a", "b")          # sem SMTP configurado


def test_send_refused_reports_error():
    c = mailer.clean({"host": "127.0.0.1", "port": 1, "security": "none", "from_addr": "noc@example.com"})
    with pytest.raises(mailer.MailError) as e:
        mailer.send(c, "", "pessoa@example.com", "assunto", "texto", timeout=3)
    assert "SMTP" in str(e.value)
    with pytest.raises(mailer.MailError):
        mailer.send(c, "", "invalido", "a", "b")
