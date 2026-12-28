import json
import subprocess
import pytest
import nas


def cfg():
    return {"name": "NAS-TESTE", "host": "192.0.2.50", "username": "suporte",
            "arrays": [{"name": "dados", "level": "raid5", "fs": "xfs", "disks": []}],
            "users": [{"name": "clienteteste", "ftp": True, "sftp": True}, {"name": "operador", "ftp": False, "sftp": False}],
            "shares": [{"name": "backups", "array": "dados", "smb": True, "recycle": True, "rw": ["operador"], "ro": ["clienteteste"],
                        "nfs": [{"net": "192.0.2.0/24", "rw": True, "root": True}]},
                       {"name": "vazia", "array": "dados", "smb": True, "rw": [], "ro": []}],
            "iscsi": [{"name": "esxi01", "array": "dados", "size_gb": 100, "initiators": ["iqn.1998-01.com.vmware:esxi01-1a2b3c4d"]},
                      {"name": "lab", "array": "dados", "size_gb": 10, "open": True}],
            "iscsi_drop": [{"name": "velho", "array": "dados", "delete_data": True}],
            "cleanup": [{"share": "backups", "sub": "olt", "days": 30, "pattern": "*.cfg", "empty_dirs": True}]}


def bash_ok(script):
    r = subprocess.run(["bash", "-n"], input=script, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_names():
    assert nas.check_name("Backups") == "backups"
    for bad in ("root", "1abc", "a b", "../x", "lixeira", ""):
        with pytest.raises(nas.NasError):
            nas.check_name(bad)
    assert nas.check_net("192.0.2.7/24") == "192.0.2.0/24"
    with pytest.raises(nas.NasError):
        nas.check_net("192.0.2.0/24; rm -rf /")
    with pytest.raises(nas.NasError):
        nas.check_sub("a/../b")
    assert nas.usable_bytes("raid5", [4, 4, 4]) == 8 and nas.usable_bytes("raid6", [4] * 4) == 8 and nas.usable_bytes("raid10", [4] * 4) == 8


def test_apply_script_and_configs():
    s = nas.apply_script(cfg())
    bash_ok(s)
    assert s.rstrip().endswith("main </dev/null")
    smb = nas.render_smb(cfg())
    assert "[backups]" in smb and "write list = operador" in smb and "valid users = operador clienteteste" in smb
    assert "recycle:repository = .lixeira/%U" in smb and "# [vazia] sem usuários" in smb
    assert "/srv/nas/dados/backups 192.0.2.0/24(rw,sync,no_subtree_check,no_root_squash,insecure)" in nas.render_exports(cfg())
    assert nas.render_binds(cfg()) == "/srv/nas/dados/backups\t/srv/nas/.home/clienteteste/backups\n"
    assert "clienteteste" in s and "usermod -g nas -G nas-sftp clienteteste" in s and "usermod -g nas -G nas-nossh operador" in s
    assert "acls create \"$a\"" in s and "generate_node_acls=1" in s and "rm -f /srv/nas/dados/.iscsi/velho.img" in s
    assert "30 3 * * * root /usr/local/sbin/bastion-nas-cleanup" in s
    assert "-mtime +29 -name '*.cfg'" in s


def test_validate_errors():
    c = cfg(); c["shares"][0]["rw"] = ["fantasma"]
    with pytest.raises(nas.NasError):
        nas.apply_script(c)
    c = cfg(); c["users"].append({"name": "suporte"})
    with pytest.raises(nas.NasError):
        nas.validate(c)
    c = cfg(); c["iscsi"][0]["initiators"] = ["qualquer coisa"]
    with pytest.raises(nas.NasError):
        nas.validate(c)


def test_raid_scripts():
    d = [{"path": f"/dev/sd{x}", "serial": f"WD-0000{x}", "size": 4000} for x in "bcd"]
    s = nas.create_array_script("dados", "raid5", d, "xfs")
    bash_ok(s)
    assert "mdadm --create /dev/md/dados --run --level=5 --raid-devices=3" in s and "WD-0000b" in s
    assert "# bastion-nas:dados" in s and "tem dados/partições" in s
    bash_ok(nas.create_array_script("solo", "single", d[:1], "ext4", force=True))
    with pytest.raises(nas.NasError):
        nas.create_array_script("x", "raid6", d, "xfs")
    with pytest.raises(nas.NasError):
        nas.create_array_script("x", "raid10", d, "xfs")
    bash_ok(nas.add_disk_script("dados", "/dev/md/dados", d[0]))
    bash_ok(nas.remove_array_script("dados", "/dev/md/dados", ["/dev/sdb", "/dev/sdc"]))
    bash_ok(nas.install_script())
    bash_ok(nas.health_script(True))
    bash_ok(nas.cleanup_preview_script(cfg(), cfg()["cleanup"][0]))


def test_user_script_hides_password():
    s = nas.wrap(nas.user_script("clienteteste", "S3nha'forte;$(x)", True, []))
    bash_ok(s)
    assert "S3nha" not in s and "base64 -d" in s
    with pytest.raises(nas.NasError):
        nas.user_script("clienteteste", "curta", True, [])


LSBLK = {"blockdevices": [
    {"name": "sda", "path": "/dev/sda", "size": 240057409536, "type": "disk", "model": "SSD SISTEMA", "serial": "S1", "rota": False, "tran": "sata",
     "children": [{"name": "sda1", "path": "/dev/sda1", "type": "part", "mountpoint": "/", "fstype": "ext4"},
                  {"name": "sda2", "path": "/dev/sda2", "type": "part", "mountpoint": "[SWAP]", "fstype": "swap"}]},
    {"name": "sdb", "path": "/dev/sdb", "size": "4000787030016", "type": "disk", "model": "WDC WD40", "serial": "WD-1", "rota": "1",
     "children": [{"name": "md127", "path": "/dev/md127", "type": "raid5", "fstype": "xfs", "mountpoint": "/srv/nas/dados"}]},
    {"name": "sdc", "path": "/dev/sdc", "size": 4000787030016, "type": "disk", "model": "WDC WD40", "serial": "WD-2", "rota": True},
    {"name": "sdd", "path": "/dev/sdd", "size": 4000787030016, "type": "disk", "serial": "WD-3", "fstype": "ntfs"},
    {"name": "zram0", "type": "disk", "size": 1}]}

MDSTAT = """Personalities : [raid6] [raid5] [raid4]
md127 : active raid5 sdb[0] sde[3](F) sdf[2]
      7813772288 blocks super 1.2 level 5, 512k chunk, algorithm 2 [3/2] [U_U]
      [==>..................]  recovery = 12.6% (493696/3906886144) finish=310.5min speed=209715K/sec

unused devices: <none>
"""


def test_parsers_and_alerts():
    disks = nas.parse_lsblk(json.dumps(LSBLK))
    st = {d["name"]: d["state"] for d in disks}
    assert st == {"sda": "system", "sdb": "nas", "sdc": "free", "sdd": "dirty"}
    md = nas.parse_mdstat(MDSTAT)["md127"]
    assert md["degraded"] and md["failed"] == ["sde"] and md["status"] == "U_U" and md["sync"]["pct"] == 12.6
    out = ("### lsblk\n" + json.dumps(LSBLK) + "\n### mdstat\n" + MDSTAT + "### mddetail\n/dev/md/dados /dev/md127\n"
           "### df\nFilesystem Type 1B-blocks Used Avail Mounted\n/dev/md127 xfs 8000 7700 300 /srv/nas/dados\n"
           "### services\nsmbd active\nnfs-server inactive\nvsftpd active\nrtslib-fb-targetctl active\nssh active\n"
           "### sys\nos=Debian GNU/Linux 12 (bookworm)\nuptime=3600.5\nmem=8000 4000\ninstalled=1\n"
           "### smart /dev/sdc\n" + json.dumps({"model_name": "WDC WD40", "serial_number": "WD-2", "smart_status": {"passed": True},
                                               "temperature": {"current": 55}, "power_on_time": {"hours": 1000},
                                               "ata_smart_attributes": {"table": [{"id": 5, "raw": {"value": 8}}]}}) + "\n" + nas.MARK + "\n")
    h = nas.parse_health(out)
    assert h["installed"] and h["sys"]["uptime_s"] == 3600 and h["md_names"] == {"md127": "dados"}
    v = nas.volumes(cfg(), h)[0]
    assert v["state"] == "degradado" and v["usage"]["pct"] == 96.2
    al = nas.evaluate(cfg(), h, h["smart"])
    assert al["md:dados"]["level"] == "crit" and "sde" in al["md:dados"]["text"]
    assert al["space:dados"]["level"] == "crit" and "temp:WD-2" in al and al["smart:WD-2"]["level"] == "warn"
    assert "svc:nfs-server" in al
    assert nas.parse_preview("x\nPREVIEW 12 3456\n") == {"files": 12, "bytes": 3456}
