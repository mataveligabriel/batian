import asyncio
import vbackup

VMX = '''displayName = "clienteteste"
scsi0:0.present = "TRUE"
scsi0:0.fileName = "clienteteste.vmdk"
scsi0:1.present = "TRUE"
scsi0:1.fileName = "clienteteste_1.vmdk"
scsi0:2.fileName = "/vmfs/volumes/ds2/clienteteste/dados.vmdk"
sata0:0.deviceType = "cdrom-image"
sata0:0.fileName = "/vmfs/volumes/iso/debian.iso"
'''


def test_vmx_skip_and_drop():
    assert vbackup.vmx_disk_slots(VMX) == [("scsi0:0", "clienteteste.vmdk"), ("scsi0:1", "clienteteste_1.vmdk"),
                                            ("scsi0:2", "/vmfs/volumes/ds2/clienteteste/dados.vmdk")]
    assert vbackup.vmx_disks(VMX, ["scsi0:1"]) == ["clienteteste.vmdk", "/vmfs/volumes/ds2/clienteteste/dados.vmdk"]
    v = vbackup.vmx_drop(VMX, ["scsi0:1", "scsi0:2"])
    assert 'scsi0:1.present = "FALSE"' in v and 'scsi0:2.present = "FALSE"' in v
    assert vbackup.vmx_disks(v) == ["clienteteste.vmdk"]
    assert vbackup.esxi_slot_of(VMX, "[ds1] clienteteste/clienteteste_1-000001.vmdk") == "scsi0:1"
    assert vbackup.esxi_slot_of(VMX, "[ds2] clienteteste/dados.vmdk") == "scsi0:2"


CONF = """boot: order=scsi0;ide2;net0
ide2: local:iso/debian.iso,media=cdrom,size=600M
scsi0: local-lvm:vm-100-disk-0,iothread=1,size=32G
scsi1: local-lvm:vm-100-disk-1,size=500G
virtio2: nas:100/vm-100-disk-2.qcow2,backup=0,size=1T
efidisk0: local-lvm:vm-100-disk-3,efitype=4m,size=4M
unused0: local-lvm:vm-100-disk-9
[snap1]
scsi5: local-lvm:old,size=1G
"""


class FakeConn:
    def __init__(self, conf):
        self.conf, self.cmds = conf, []

    async def run(self, cmd, check=False):
        self.cmds.append(cmd)
        if " set " in cmd:
            k = cmd.split(" --", 1)[1].split(" ", 1)[0]
            spec = cmd.split(" ", 4)[4].strip("'")
            self.conf = "\n".join(f"{k}: {spec}" if l.startswith(k + ":") else l for l in self.conf.splitlines())
        class R:
            pass
        r = R(); r.exit_status = 0; r.stdout = self.conf; r.stderr = ""
        return r


def test_pve_disks_and_skip():
    d = {x["key"]: x for x in vbackup.pve_disks(CONF, "qemu")}
    assert set(d) == {"scsi0", "scsi1", "virtio2", "efidisk0"}
    assert d["scsi0"]["boot"] and d["virtio2"]["native_off"] and d["scsi1"]["size"] == 500 << 30
    c = FakeConn(CONF)
    changed, note = asyncio.run(vbackup.pve_skip(c, {"vmid": 100, "type": "qemu"}, ["scsi1", "virtio2"]))
    assert changed == [("scsi1", "local-lvm:vm-100-disk-1,size=500G")] and not note
    assert "scsi1: local-lvm:vm-100-disk-1,size=500G,backup=0" in c.conf
    asyncio.run(vbackup.pve_unskip(c, {"vmid": 100, "type": "qemu"}, changed))
    assert "scsi1: local-lvm:vm-100-disk-1,size=500G\n" in c.conf + "\n"
    lx = {x["key"]: x for x in vbackup.pve_disks("rootfs: local-lvm:subvol-101-disk-0,size=8G\nmp0: nas:subvol-101-disk-1,mp=/dados,size=100G\n", "lxc")}
    assert lx["rootfs"]["fixed"] and lx["mp0"]["native_off"]
