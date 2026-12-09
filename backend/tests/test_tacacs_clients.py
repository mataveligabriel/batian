import tacacs as T


def test_clients_from_bastion_devices_by_tag_and_id():
    c = T.clean_client({"name": "FLEX", "device_tags": ["FLEX"], "device_ids": ["x9"], "vendor": "huawei"})
    devs = [{"id": "1", "host": "192.0.2.1", "device_type": "huawei", "tags": ["FLEX"]},
            {"id": "2", "host": "192.0.2.2", "device_type": "zte", "tags": ["FLEX"]},
            {"id": "3", "host": "olt.example", "device_type": "zte", "tags": ["FLEX"]},
            {"id": "x9", "host": "198.51.100.9", "device_type": "juniper", "tags": []},
            {"id": "5", "host": "192.0.2.5", "device_type": "cisco", "tags": ["NETDRP"]}]
    ex = T.expand_clients([{**c, "networks": ["203.0.113.0/24"]}], devs)
    assert T.client_for_ip(ex, "192.0.2.2")["vendor"] == "zte"
    assert T.client_for_ip(ex, "198.51.100.9")["vendor"] == "juniper"
    assert T.client_for_ip(ex, "203.0.113.7")["vendor"] == "huawei"
    assert T.client_for_ip(ex, "192.0.2.5") is None
    fixed = T.expand_clients([{**c, "auto_vendor": False}], devs)
    assert T.client_for_ip(fixed, "192.0.2.2")["vendor"] == "huawei"


def test_client_needs_devices_or_networks():
    try:
        T.clean_client({"name": "vazio"})
        raise AssertionError("devia recusar")
    except ValueError:
        pass
    assert T.clean_client({"name": "so ip", "networks": ["192.0.2.0/24"]})["networks"] == ["192.0.2.0/24"]
