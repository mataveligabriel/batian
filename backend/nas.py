"""Servidores NAS gerenciados pelo BastiON.

Um Debian limpo (com um usuário sudo) é adicionado na aba NAS e o BastiON faz o resto por SSH: instala os pacotes,
monta RAID (mdadm) nos HDs vazios, cria as pastas compartilhadas (SMB, NFS, FTP/SFTP), LUNs iSCSI, usuários e a
limpeza por idade. Tudo roda no servidor NAS — nada fica no servidor do BastiON.

Este módulo só gera os scripts bash (idempotentes) e lê as saídas; quem conecta e executa é o server.py.
Os scripts rodam com "bash -s" (o texto vai pela entrada padrão, nunca vira arquivo) dentro de uma função chamada com
</dev/null: o bash lê o script inteiro antes de começar, e nenhum comando consegue engolir o resto do texto.
Senhas de usuários do NAS vão só dentro desse texto (em base64), nunca em arquivo, argumento de processo ou log.
"""
import base64
import ipaddress
import json
import re
import shlex
from typing import Any, Dict, List, Optional, Tuple

BASE = "/srv/nas"
HOME = "/srv/nas/.home"          # raiz do FTP/SFTP de cada usuário: uma pasta por compartilhamento liberado (bind)
ETC = "/etc/bastion-nas"
MARK = "@@BASTION-OK"

PACKAGES = ["mdadm", "xfsprogs", "e2fsprogs", "parted", "gdisk", "smartmontools", "acl", "samba", "nfs-kernel-server",
            "vsftpd", "targetcli-fb", "ssl-cert", "openssh-server", "util-linux", "cron", "psmisc"]

NAME_RE = re.compile(r"^[a-z][a-z0-9_-]{0,30}$")
RESERVED = {"root", "daemon", "bin", "sys", "sync", "games", "man", "lp", "mail", "news", "uucp", "proxy", "www-data",
            "backup", "list", "irc", "nobody", "systemd-network", "systemd-resolve", "messagebus", "sshd", "ftp", "nas",
            "nas-sftp", "nas-nossh", "admin", "debian", "lost-found", "home", "iscsi", "lixeira"}
LEVELS = {  # nível: (mínimo de discos, texto)
    "single": (1, "disco único (sem RAID)"),
    "raid1": (2, "RAID 1 — espelho"),
    "raid5": (3, "RAID 5 — aguenta 1 disco queimado"),
    "raid6": (4, "RAID 6 — aguenta 2 discos queimados"),
    "raid10": (4, "RAID 10 — espelho + faixa"),
    "raid0": (2, "RAID 0 — soma tudo, sem proteção"),
}
FILESYSTEMS = ("xfs", "ext4")
SERVICES = ("smbd", "nfs-server", "vsftpd", "rtslib-fb-targetctl", "ssh")
DEFAULT_SETTINGS = {"workgroup": "WORKGROUP", "ftp_tls": "optional", "warn_pct": 85, "crit_pct": 95, "temp_max": 50}
IQN_RE = re.compile(r"^(iqn\.\d{4}-\d{2}\.[a-z0-9][a-z0-9.\-]*(:[A-Za-z0-9.:\-_]+)?|eui\.[0-9A-Fa-f]{16}|naa\.[0-9A-Fa-f]{16,32})$")
SUB_RE = re.compile(r"^[A-Za-z0-9._ \-]+$")
PATTERN_RE = re.compile(r"^[A-Za-z0-9.*?_\-]{1,60}$")
q = shlex.quote


class NasError(ValueError):
    pass


# ---------- validação ----------

def check_name(s: str, what: str = "nome") -> str:
    s = (s or "").strip().lower()
    if not NAME_RE.match(s):
        raise NasError(f"{what} inválido: use letras minúsculas, números, - ou _ (começando por letra, até 31)")
    if s in RESERVED:
        raise NasError(f"\"{s}\" é um nome reservado do sistema — escolha outro {what}")
    return s


def check_net(s: str) -> str:
    s = (s or "").strip()
    try:
        return str(ipaddress.ip_network(s, strict=False)) if "/" in s else str(ipaddress.ip_address(s))
    except ValueError:
        raise NasError(f"IP ou rede inválida no NFS: {s!r} (ex.: 192.0.2.10 ou 192.0.2.0/24)")


def check_sub(s: str) -> str:
    s = (s or "").strip().strip("/")
    if not s:
        return ""
    parts = s.split("/")
    if any(p in ("", ".", "..") or not SUB_RE.match(p) for p in parts):
        raise NasError(f"subpasta inválida: {s!r}")
    return "/".join(parts)


def share_path(sh: dict) -> str:
    return f"{BASE}/{sh['array']}/{sh['name']}"


def array_mount(name: str) -> str:
    return f"{BASE}/{name}"


def usable_bytes(level: str, sizes: List[int]) -> int:
    if not sizes:
        return 0
    n, m = len(sizes), min(sizes)
    return {"single": sizes[0], "raid0": m * n, "raid1": m, "raid5": m * (n - 1), "raid6": m * (n - 2),
            "raid10": m * n // 2}.get(level, 0)


def target_iqn(nas_host: str, lun: str) -> str:
    h = re.sub(r"[^a-z0-9]+", "-", (nas_host or "nas").lower()).strip("-") or "nas"
    return f"iqn.2026-12.br.bastion.{h}:{lun}"


def validate(n: dict) -> None:
    """Confere a configuração inteira antes de gerar o script (nomes únicos, volumes e usuários existentes)."""
    arrays = {a["name"] for a in n.get("arrays") or []}
    users = {u["name"] for u in n.get("users") or []}
    admin = (n.get("username") or "").lower()
    if admin in users:
        raise NasError(f"o usuário \"{admin}\" é o administrador do servidor — não pode ser usuário do NAS")
    for u in users:
        check_name(u, "nome do usuário")
    seen = set()
    for sh in n.get("shares") or []:
        check_name(sh["name"], "nome da pasta")
        if sh["name"] in seen:
            raise NasError(f"pasta \"{sh['name']}\" repetida")
        seen.add(sh["name"])
        if sh.get("array") not in arrays:
            raise NasError(f"a pasta \"{sh['name']}\" está num volume que não existe ({sh.get('array')})")
        for u in (sh.get("rw") or []) + (sh.get("ro") or []):
            if u not in users:
                raise NasError(f"a pasta \"{sh['name']}\" libera o usuário \"{u}\", que não existe")
        for c in sh.get("nfs") or []:
            check_net(c.get("net", ""))
    seen = set()
    for l in n.get("iscsi") or []:
        check_name(l["name"], "nome do LUN")
        if l["name"] in seen:
            raise NasError(f"LUN \"{l['name']}\" repetido")
        seen.add(l["name"])
        if l.get("array") not in arrays:
            raise NasError(f"o LUN \"{l['name']}\" está num volume que não existe")
        if int(l.get("size_gb") or 0) < 1:
            raise NasError(f"o LUN \"{l['name']}\" precisa de tamanho (GB)")
        for i in l.get("initiators") or []:
            if not IQN_RE.match(i):
                raise NasError(f"iniciador iSCSI inválido: {i!r} (ex.: iqn.1998-01.com.vmware:esxi01-1a2b3c4d)")
        if not l.get("open") and not l.get("initiators"):
            raise NasError(f"o LUN \"{l['name']}\" precisa de ao menos um iniciador (IQN) ou da opção \"qualquer iniciador\"")
    shares = {s["name"] for s in n.get("shares") or []}
    for r in n.get("cleanup") or []:
        if r.get("share") not in shares:
            raise NasError("regra de limpeza numa pasta que não existe")
        check_sub(r.get("sub", ""))
        if int(r.get("days") or 0) < 1:
            raise NasError("a limpeza precisa de 1 dia ou mais")
        if r.get("pattern") and not PATTERN_RE.match(r["pattern"]):
            raise NasError(f"padrão de nome inválido: {r['pattern']!r} (ex.: *.bak, backup-*)")
    st = {**DEFAULT_SETTINGS, **(n.get("settings") or {})}
    if not re.match(r"^[A-Za-z0-9_\-]{1,15}$", str(st["workgroup"])):
        raise NasError("grupo de trabalho inválido (até 15 letras/números)")


# ---------- montagem dos scripts ----------

def wrap(body: str) -> str:
    return ("main() {\nset -u\nexport LC_ALL=C DEBIAN_FRONTEND=noninteractive PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n"
            "fail() { echo \"ERRO: $*\"; exit 3; }\n" + body.rstrip() + f"\necho {MARK}\n}}\nmain </dev/null\n")


def secret_var(var: str, value: str) -> str:
    b = base64.b64encode(value.encode()).decode()
    return f"{var}=$(printf %s {q(b)} | base64 -d)"


def install_script() -> str:
    pk = " ".join(PACKAGES)
    return wrap(f"""
. /etc/os-release
echo "Sistema: $PRETTY_NAME"
case "$ID ${{ID_LIKE:-}}" in *debian*) ;; *) fail "este servidor não é Debian/Ubuntu ($PRETTY_NAME)";; esac
echo "== atualizando a lista de pacotes"
apt-get update -q || fail "apt-get update falhou — o servidor tem internet e repositório configurado?"
echo "== instalando: {pk}"
apt-get install -y -q --no-install-recommends -o Dpkg::Options::=--force-confold {pk} || fail "a instalação dos pacotes falhou"
{base_setup()}
systemctl enable --now ssh smartmontools >/dev/null 2>&1 || true
echo "== pronto: servidor preparado para o BastiON"
""")


BINDS_SH = r"""#!/bin/bash
# BastiON NAS: monta as pastas liberadas dentro de /srv/nas/.home/<usuário>/<pasta> (raiz do FTP/SFTP)
LIST=/etc/bastion-nas/binds
touch "$LIST"
findmnt -rn -o TARGET | grep '^/srv/nas/\.home/' | sort -r | while read -r t; do
  cut -f2 "$LIST" | grep -qxF "$t" || { umount "$t" 2>/dev/null; rmdir "$t" 2>/dev/null; }
done
while IFS=$'\t' read -r src dst; do
  [ -n "$src" ] || continue
  mountpoint -q "$(dirname "$src")" || continue
  mkdir -p "$dst"
  mountpoint -q "$dst" || mount --bind "$src" "$dst"
done < "$LIST"
exit 0
"""

BINDS_UNIT = """[Unit]
Description=BastiON NAS - pastas dos usuarios FTP/SFTP
After=local-fs.target
Before=smbd.service vsftpd.service ssh.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/bastion-nas-binds

[Install]
WantedBy=multi-user.target
"""

PAM_VSFTPD = """# BastiON NAS: login do FTP só para quem está em /etc/vsftpd.userlist (usuários do NAS usam shell nologin)
auth required pam_listfile.so item=user sense=allow file=/etc/vsftpd.userlist onerr=fail
@include common-auth
@include common-account
@include common-session
"""


def heredoc(path: str, content: str, mode: str = "644") -> str:
    tag = "BASTION_EOF"
    assert tag not in content
    return f"cat > {q(path)} <<'{tag}'\n{content.rstrip()}\n{tag}\nchmod {mode} {q(path)}\n"


def base_setup() -> str:
    return (f"mkdir -p {ETC} {BASE} {HOME}\nchmod 755 {BASE} {HOME}\ntouch {ETC}/users {ETC}/binds {ETC}/iscsi\n"
            "getent group nas >/dev/null || groupadd nas\ngetent group nas-sftp >/dev/null || groupadd nas-sftp\n"
            "getent group nas-nossh >/dev/null || groupadd nas-nossh\n"
            "[ -f /etc/samba/smb.conf.debian ] || { [ -f /etc/samba/smb.conf ] && cp /etc/samba/smb.conf /etc/samba/smb.conf.debian; } || true\n"
            "[ -f /etc/vsftpd.conf.debian ] || { [ -f /etc/vsftpd.conf ] && cp /etc/vsftpd.conf /etc/vsftpd.conf.debian; } || true\n"
            + heredoc("/usr/local/sbin/bastion-nas-binds", BINDS_SH, "755")
            + heredoc("/etc/systemd/system/bastion-nas-binds.service", BINDS_UNIT)
            + heredoc("/etc/pam.d/vsftpd-bastion", PAM_VSFTPD)
            + "systemctl daemon-reload\nsystemctl enable bastion-nas-binds >/dev/null 2>&1 || true\n")


def disk_guard(d: dict, force: bool = False) -> str:
    """Confere, no servidor, que o caminho ainda é o mesmo disco (serial) e que ele não está em uso."""
    p, ser = d["path"], d.get("serial") or ""
    s = f"[ -b {q(p)} ] || fail {q('disco ' + p + ' não existe mais — atualize a lista')}\n"
    if ser:
        s += f"[ \"$(lsblk -dno SERIAL {q(p)} | xargs)\" = {q(ser)} ] || fail {q('o disco ' + p + ' mudou (serial diferente) — atualize a lista')}\n"
    s += (f"[ -z \"$(lsblk -nro MOUNTPOINT {q(p)} | tr -d '[:space:]')\" ] || fail {q('o disco ' + p + ' tem partição montada')}\n"
          f"lsblk -nro TYPE {q(p)} | grep -q '^raid' && fail {q('o disco ' + p + ' faz parte de um RAID ativo')}\n"
          f"grep -q \"^$(readlink -f {q(p)})[0-9p]* \" /proc/swaps && fail {q('o disco ' + p + ' tem swap')}\n")
    if not force:
        msg = q("o disco " + p + ' tem dados/partições — marque "apagar disco com dados" se é isso mesmo')
        s += f"[ -z \"$(lsblk -nro FSTYPE {q(p)} | tr -d '[:space:]')\" ] && [ \"$(lsblk -nro NAME {q(p)} | wc -l)\" = 1 ] || fail {msg}\n"
    return s


def create_array_script(name: str, level: str, disks: List[dict], fs: str, force: bool = False) -> str:
    name = check_name(name, "nome do volume")
    if level not in LEVELS:
        raise NasError("tipo de RAID inválido")
    if fs not in FILESYSTEMS:
        raise NasError("sistema de arquivos inválido")
    mn = LEVELS[level][0]
    if len(disks) < mn or (level == "single" and len(disks) != 1):
        raise NasError(f"{LEVELS[level][1]} precisa de {'exatamente 1' if level == 'single' else f'pelo menos {mn}'} disco(s)")
    if level == "raid10" and len(disks) % 2:
        raise NasError("RAID 10 precisa de número par de discos")
    mnt = array_mount(name)
    paths = " ".join(q(d["path"]) for d in disks)
    body = "".join(disk_guard(d, force) for d in disks)
    body += (f"mountpoint -q {q(mnt)} && fail {q('já existe um volume montado em ' + mnt)}\n"
             f"[ -e /dev/md/{name} ] && fail {q('já existe um RAID chamado ' + name)}\n")
    body += "".join(f"echo '== limpando {d['path']}'\nwipefs -a {q(d['path'])} >/dev/null\nsgdisk --zap-all {q(d['path'])} >/dev/null 2>&1 || true\n" for d in disks)
    if level == "single":
        dev = q(disks[0]["path"])
    else:
        dev = f"/dev/md/{name}"
        lv = level.replace("raid", "")
        extra = " --layout=n2" if level == "raid10" else ""
        body += (f"echo '== criando {LEVELS[level][1]} com {len(disks)} discos'\n"
                 f"mdadm --create {dev} --run --level={lv} --raid-devices={len(disks)} --metadata=1.2 --name={name}{extra} {paths} || fail 'o mdadm não criou o RAID'\n"
                 f"udevadm settle\nsed -i '/name=[^ ]*:{name}\\b/d;/\\/dev\\/md\\/{name} /d' /etc/mdadm/mdadm.conf\n"
                 f"mdadm --detail --brief {dev} >> /etc/mdadm/mdadm.conf\n")
    label = name[:12]
    mk = f"mkfs.xfs -f -L {q(label)} {dev}" if fs == "xfs" else f"mkfs.ext4 -F -m 0 -L {q(label)} -E lazy_itable_init=1,lazy_journal_init=1 {dev}"
    body += (f"echo '== formatando em {fs}'\n{mk} >/dev/null || fail 'a formatação falhou'\nudevadm settle\n"
             f"U=$(blkid -s UUID -o value {dev})\n[ -n \"$U\" ] || fail 'não achei o UUID do volume'\n"
             f"mkdir -p {q(mnt)}\nsed -i '/# bastion-nas:{name}$/d' /etc/fstab\n"
             f"echo \"UUID=$U {mnt} {fs} defaults,nofail,noatime 0 0 # bastion-nas:{name}\" >> /etc/fstab\n"
             f"systemctl daemon-reload\nmount {q(mnt)} || fail 'o volume não montou'\nchmod 755 {q(mnt)}\n")
    if level != "single":
        body += "echo '== atualizando o initramfs (o RAID sobe sozinho no boot)'\nupdate-initramfs -u >/dev/null 2>&1 || true\n"
        if level != "raid0":
            body += "echo 'O RAID está sincronizando em segundo plano — já pode usar; o andamento aparece na visão geral.'\n"
    body += f"df -h {q(mnt)}\n"
    return wrap(body)


def add_disk_script(name: str, md_dev: str, disk: dict, force: bool = False) -> str:
    name = check_name(name, "nome do volume")
    body = disk_guard(disk, force)
    body += (f"wipefs -a {q(disk['path'])} >/dev/null\nsgdisk --zap-all {q(disk['path'])} >/dev/null 2>&1 || true\n"
             f"mdadm --add {q(md_dev)} {q(disk['path'])} || fail 'o mdadm não aceitou o disco'\n"
             f"cat /proc/mdstat\n")
    return wrap(body)


def remove_array_script(name: str, md_dev: Optional[str], members: List[str]) -> str:
    name = check_name(name, "nome do volume")
    mnt = array_mount(name)
    body = (f"if mountpoint -q {q(mnt)}; then\n  fuser -sm {q(mnt)} && fail 'tem programa usando o volume — pare o compartilhamento/cliente e tente de novo'\n"
            f"  umount {q(mnt)} || fail 'não consegui desmontar'\nfi\n"
            f"sed -i '/# bastion-nas:{name}$/d' /etc/fstab\nsystemctl daemon-reload\nrmdir {q(mnt)} 2>/dev/null || true\n")
    if md_dev:
        body += f"mdadm --stop {q(md_dev)} || fail 'o mdadm não parou o RAID'\n"
        body += "".join(f"mdadm --zero-superblock {q(m)} 2>/dev/null; wipefs -a {q(m)} >/dev/null 2>&1\n" for m in members)
        body += (f"sed -i '/name=[^ ]*:{name}\\b/d;/\\/dev\\/md\\/{name} /d' /etc/mdadm/mdadm.conf\n"
                 "update-initramfs -u >/dev/null 2>&1 || true\n")
    else:
        body += "".join(f"wipefs -a {q(m)} >/dev/null 2>&1\n" for m in members)
    body += "echo 'volume removido — os discos ficaram livres'\n"
    return wrap(body)


def user_script(name: str, password: str, create: bool, prev_users: List[str]) -> str:
    """Cria o usuário (ou troca a senha). A senha vai só no texto do script, em base64, e entra por stdin no chpasswd/smbpasswd."""
    name = check_name(name, "nome do usuário")
    if len(password or "") < 8:
        raise NasError("a senha precisa ter pelo menos 8 caracteres")
    if "\n" in password or "\r" in password:
        raise NasError("a senha não pode ter quebra de linha")
    body = secret_var("P", password) + "\n"
    if create:
        body += (f"if id -u {name} >/dev/null 2>&1; then grep -qxF {name} {ETC}/users || fail {q('já existe um usuário ' + name + ' no Linux que não é do NAS')}; "
                 f"else useradd -M -N -g nas -G nas-nossh -d {HOME}/{name} -s /usr/sbin/nologin {name} || fail 'useradd falhou'; fi\n"
                 f"grep -qxF {name} {ETC}/users || echo {name} >> {ETC}/users\n")
    else:
        body += f"grep -qxF {name} {ETC}/users || fail {q('o usuário ' + name + ' não é do NAS')}\n"
    body += (f"printf '%s:%s\\n' {name} \"$P\" | chpasswd || fail 'chpasswd falhou'\n"
             f"printf '%s\\n%s\\n' \"$P\" \"$P\" | smbpasswd -s -a {name} >/dev/null || fail 'smbpasswd falhou'\n"
             f"smbpasswd -e {name} >/dev/null\nunset P\necho 'senha definida para {name}'\n")
    return body   # vai dentro do script de aplicação (wrap feito por quem chama)


# ---------- arquivos de configuração ----------

def render_smb(n: dict) -> str:
    st = {**DEFAULT_SETTINGS, **(n.get("settings") or {})}
    out = ["# Gerado pelo BastiON — alterações manuais aqui são sobrescritas", "[global]",
           f"   workgroup = {st['workgroup']}", "   server string = BastiON NAS", "   server role = standalone server",
           "   security = user", "   map to guest = never", "   server min protocol = SMB2_10", "   smb encrypt = if_required",
           "   load printers = no", "   printing = bsd", "   printcap name = /dev/null", "   disable spoolss = yes",
           "   log file = /var/log/samba/log.%m", "   max log size = 1000", "   logging = file",
           "   unix extensions = no", "   acl allow execute always = yes", ""]
    for sh in n.get("shares") or []:
        if not sh.get("smb"):
            continue
        rw, ro = list(sh.get("rw") or []), [u for u in (sh.get("ro") or []) if u not in (sh.get("rw") or [])]
        if not rw and not ro:
            out += [f"# [{sh['name']}] sem usuários liberados — não compartilhada", ""]
            continue
        out += [f"[{sh['name']}]", f"   path = {share_path(sh)}"]
        if sh.get("comment"):
            out.append(f"   comment = {re.sub(r'[^A-Za-z0-9 ._-]', '', sh['comment'])[:60]}")
        out += [f"   valid users = {' '.join(rw + ro)}", "   read only = yes"]
        if rw:
            out.append(f"   write list = {' '.join(rw)}")
        out += ["   browseable = yes", "   inherit acls = yes", "   create mask = 0770", "   directory mask = 0770",
                "   veto files = /.iscsi/", "   hide dot files = yes"]
        if sh.get("recycle"):
            out += ["   vfs objects = recycle", "   recycle:repository = .lixeira/%U", "   recycle:keeptree = yes",
                    "   recycle:versions = yes", "   recycle:touch = yes", "   recycle:exclude = *.tmp,~$*"]
        out.append("")
    return "\n".join(out)


def render_exports(n: dict) -> str:
    out = ["# Gerado pelo BastiON — alterações manuais aqui são sobrescritas"]
    for sh in n.get("shares") or []:
        cl = []
        for c in sh.get("nfs") or []:
            opts = ["rw" if c.get("rw", True) else "ro", "sync", "no_subtree_check", "no_root_squash" if c.get("root", True) else "root_squash", "insecure"]
            cl.append(f"{check_net(c['net'])}({','.join(opts)})")
        if cl:
            out.append(f"{share_path(sh)} {' '.join(cl)}")
    return "\n".join(out) + "\n"


def render_vsftpd(n: dict) -> str:
    st = {**DEFAULT_SETTINGS, **(n.get("settings") or {})}
    tls = st.get("ftp_tls", "optional")
    lines = ["# Gerado pelo BastiON — alterações manuais aqui são sobrescritas", "listen=NO", "listen_ipv6=YES",
             "anonymous_enable=NO", "local_enable=YES", "write_enable=YES", "local_umask=007", "file_open_mode=0770",
             "chroot_local_user=YES", "allow_writeable_chroot=YES", "user_sub_token=$USER", f"local_root={HOME}/$USER",
             "userlist_enable=YES", "userlist_file=/etc/vsftpd.userlist", "userlist_deny=NO", "pam_service_name=vsftpd-bastion",
             "pasv_enable=YES", "pasv_min_port=40000", "pasv_max_port=40100", "xferlog_enable=YES", "xferlog_std_format=NO",
             "log_ftp_protocol=NO", "utf8_filesystem=YES", "secure_chroot_dir=/var/run/vsftpd/empty", "dirmessage_enable=NO",
             "hide_ids=YES", "max_per_ip=10"]
    if tls in ("optional", "required"):
        lines += ["ssl_enable=YES", "rsa_cert_file=/etc/ssl/certs/ssl-cert-snakeoil.pem",
                  "rsa_private_key_file=/etc/ssl/private/ssl-cert-snakeoil.key", "allow_anon_ssl=NO",
                  f"force_local_logins_ssl={'YES' if tls == 'required' else 'NO'}",
                  f"force_local_data_ssl={'YES' if tls == 'required' else 'NO'}", "ssl_tlsv1=NO", "ssl_sslv2=NO", "ssl_sslv3=NO",
                  "require_ssl_reuse=NO", "ssl_ciphers=HIGH"]
    else:
        lines.append("ssl_enable=NO")
    return "\n".join(lines) + "\n"


SSHD_SNIPPET = """# Gerado pelo BastiON: usuários do NAS só entram por SFTP, presos na própria pasta
DenyGroups nas-nossh
Match Group nas-sftp
    ChrootDirectory /srv/nas/.home/%u
    ForceCommand internal-sftp -u 007
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    PermitTTY no
Match all
"""


def render_binds(n: dict) -> str:
    users = {u["name"]: u for u in n.get("users") or []}
    out = []
    for sh in n.get("shares") or []:
        for un in dict.fromkeys((sh.get("rw") or []) + (sh.get("ro") or [])):
            u = users.get(un)
            if u and (u.get("ftp") or u.get("sftp")):
                out.append(f"{share_path(sh)}\t{HOME}/{un}/{sh['name']}")
    return "\n".join(out) + ("\n" if out else "")


def cleanup_find(r: dict, sh: dict, dry: bool) -> str:
    path = share_path(sh) + (("/" + check_sub(r["sub"])) if r.get("sub") else "")
    days = int(r["days"])
    pat = f" -name {q(r['pattern'])}" if r.get("pattern") else ""
    act = "-printf '%s\\n'" if dry else "-print -delete"
    s = f"[ -d {q(path)} ] && find -P {q(path)} -xdev -type f -mtime +{days - 1}{pat} {act}"
    if r.get("empty_dirs") and not dry:
        s += f"\n[ -d {q(path)} ] && find -P {q(path)} -xdev -mindepth 1 -type d -empty -mmin +60 -delete"
    return s


def render_cleanup(n: dict) -> Tuple[str, str]:
    shares = {s["name"]: s for s in n.get("shares") or []}
    rules = [r for r in n.get("cleanup") or [] if r.get("share") in shares and r.get("on", True)]
    sh = ["#!/bin/bash", "# Gerado pelo BastiON: limpeza por idade (roda todo dia 03:30)", "echo \"== limpeza $(date -Is)\""]
    for r in rules:
        lbl = f"-- {r['share']}{'/' + r['sub'] if r.get('sub') else ''}: mais de {int(r['days'])} dias"
        sh.append(f"echo {q(lbl)}")
        sh.append(f"{{ {cleanup_find(r, shares[r['share']], False)}; }} | wc -l | xargs -I{{}} echo 'arquivos apagados: {{}}'")
    sh.append("exit 0")
    cron = ("# Gerado pelo BastiON\nSHELL=/bin/bash\n30 3 * * * root /usr/local/sbin/bastion-nas-cleanup >> /var/log/bastion-nas-cleanup.log 2>&1\n") if rules else ""
    return "\n".join(sh) + "\n", cron


def iscsi_part(n: dict) -> str:
    luns = n.get("iscsi") or []
    drops = n.get("iscsi_drop") or []
    body = f"PREV_LUNS=$(cat {ETC}/iscsi)\n"
    want = {l["name"] for l in luns}
    for d in drops:
        if d["name"] in want:
            continue
        iqn = target_iqn(n.get("host", ""), d["name"])
        body += (f"targetcli /iscsi delete {q(iqn)} >/dev/null 2>&1 || true\n"
                 f"targetcli /backstores/fileio delete {q('bn_' + d['name'])} >/dev/null 2>&1 || true\n")
        if d.get("delete_data") and d.get("array"):
            body += f"rm -f {q(array_mount(d['array']) + '/.iscsi/' + d['name'] + '.img')}\n"
        body += f"echo {q('LUN ' + d['name'] + ' removido' + (' (dados apagados)' if d.get('delete_data') else ' (o arquivo de dados ficou no volume)'))}\n"
    if luns:
        body += "command -v targetcli >/dev/null || fail 'targetcli não instalado — rode \"Preparar servidor\"'\n"
    for l in luns:
        iqn = target_iqn(n.get("host", ""), l["name"])
        bs = "bn_" + l["name"]
        mnt = array_mount(l["array"])
        img = f"{mnt}/.iscsi/{l['name']}.img"
        size = int(l["size_gb"])
        body += (f"if mountpoint -q {q(mnt)}; then\n"
                 f"  mkdir -p {q(mnt + '/.iscsi')}; chmod 700 {q(mnt + '/.iscsi')}\n"
                 f"  targetcli /backstores/fileio/{bs} ls >/dev/null 2>&1 || targetcli /backstores/fileio create name={bs} file_or_dev={q(img)} size={size}G sparse=true write_back=false >/dev/null || fail {q('não criei o disco do LUN ' + l['name'])}\n"
                 f"  targetcli /iscsi/{iqn} ls >/dev/null 2>&1 || targetcli /iscsi create {iqn} >/dev/null || fail 'não criei o alvo iSCSI'\n"
                 f"  targetcli /iscsi/{iqn}/tpg1/luns ls 2>/dev/null | grep -q 'fileio/{bs} ' || targetcli /iscsi/{iqn}/tpg1/luns create /backstores/fileio/{bs} >/dev/null\n"
                 )
        if l.get("open"):
            body += f"  targetcli /iscsi/{iqn}/tpg1 set attribute generate_node_acls=1 demo_mode_write_protect=0 authentication=0 >/dev/null\n"
        else:
            want_i = " ".join(l.get("initiators") or [])
            body += (f"  targetcli /iscsi/{iqn}/tpg1 set attribute generate_node_acls=0 authentication=0 >/dev/null\n"
                     f"  CUR=$(targetcli /iscsi/{iqn}/tpg1/acls ls 2>/dev/null | grep -o 'o- [a-z]*\\.[^ ]*' | cut -c4-)\n"
                     f"  for a in $CUR; do case \" {want_i} \" in *\" $a \"*) ;; *) targetcli /iscsi/{iqn}/tpg1/acls delete \"$a\" >/dev/null;; esac; done\n"
                     f"  for a in {want_i}; do printf '%s\\n' \"$CUR\" | grep -qxF \"$a\" || targetcli /iscsi/{iqn}/tpg1/acls create \"$a\" >/dev/null; done\n")
        body += f"else\n  echo {q('AVISO: volume ' + l['array'] + ' não está montado — LUN ' + l['name'] + ' não aplicado')}\nfi\n"
    if luns or drops:
        body += "targetcli saveconfig >/dev/null 2>&1 || true\n"
    body += heredoc(f"{ETC}/iscsi", "\n".join(sorted(want)) + "\n", "600")
    if luns:
        body += "systemctl enable --now rtslib-fb-targetctl >/dev/null 2>&1 || true\n"
    return body


def apply_script(n: dict, pre: str = "") -> str:
    """Aplica toda a configuração do NAS (idempotente): usuários, pastas e permissões, SMB, NFS, FTP, SFTP, iSCSI, limpeza."""
    validate(n)
    users = n.get("users") or []
    names = [u["name"] for u in users]
    shares = n.get("shares") or []
    body = base_setup() + pre
    # usuários removidos no BastiON
    body += (f"for u in $(cat {ETC}/users); do\n  case \" {' '.join(names)} \" in *\" $u \"*) ;; *)\n"
             "    smbpasswd -x \"$u\" >/dev/null 2>&1; pkill -u \"$u\" 2>/dev/null; userdel \"$u\" 2>/dev/null && echo \"usuário $u removido\";;\n  esac\ndone\n"
             + heredoc(f"{ETC}/users", "\n".join(names) + "\n", "600"))
    for u in users:
        g = "nas-sftp" if u.get("sftp") else "nas-nossh"
        body += f"id -u {u['name']} >/dev/null 2>&1 && usermod -g nas -G {g} {u['name']}\n"
    # pastas e permissões (ACL na pasta de cima + padrão para o que for criado dentro)
    for sh in shares:
        p = share_path(sh)
        mnt = array_mount(sh["array"])
        rw = list(dict.fromkeys(sh.get("rw") or []))
        ro = [u for u in dict.fromkeys(sh.get("ro") or []) if u not in rw]
        acl = ",".join([f"u:{u}:rwx" for u in rw] + [f"u:{u}:rx" for u in ro])
        body += (f"if mountpoint -q {q(mnt)}; then\n  mkdir -p {q(p)}\n  chown root:root {q(p)}\n  chmod 0770 {q(p)}\n"
                 f"  setfacl -b {q(p)}\n  setfacl -m {q('g::---,o::---,m::rwx' + (',' + acl if acl else ''))} {q(p)}\n"
                 f"  setfacl -d -m {q('u::rwx,g::---,o::---,m::rwx' + (',' + acl if acl else ''))} {q(p)}\n"
                 f"else\n  echo {q('AVISO: volume ' + sh['array'] + ' não está montado — pasta ' + sh['name'] + ' não aplicada')}\nfi\n")
    # SMB
    any_smb = any(sh.get("smb") and ((sh.get("rw") or sh.get("ro"))) for sh in shares)
    body += heredoc("/etc/samba/smb.conf", render_smb(n))
    body += ("testparm -s >/dev/null 2>&1 || fail 'o smb.conf gerado não passou no testparm'\n"
             + ("systemctl enable smbd >/dev/null 2>&1; { systemctl is-active -q smbd && systemctl reload smbd; } || systemctl restart smbd || fail 'o Samba não subiu'\n" if any_smb
                else "systemctl disable --now smbd nmbd >/dev/null 2>&1 || true\n"))
    # NFS
    any_nfs = any(sh.get("nfs") for sh in shares)
    body += "mkdir -p /etc/exports.d\n" + heredoc("/etc/exports.d/bastion.exports", render_exports(n))
    body += ("systemctl enable --now nfs-server >/dev/null 2>&1; exportfs -ra || fail 'o exportfs recusou a configuração do NFS'\n" if any_nfs
             else "exportfs -ra >/dev/null 2>&1; systemctl disable --now nfs-server >/dev/null 2>&1 || true\n")
    # FTP / SFTP
    ftp_users = [u["name"] for u in users if u.get("ftp")]
    body += heredoc("/etc/vsftpd.userlist", "\n".join(ftp_users) + "\n") + heredoc("/etc/vsftpd.conf", render_vsftpd(n))
    body += ("systemctl enable vsftpd >/dev/null 2>&1; systemctl restart vsftpd || fail 'o vsftpd não subiu'\n" if ftp_users
             else "systemctl disable --now vsftpd >/dev/null 2>&1 || true\n")
    body += heredoc("/etc/ssh/sshd_config.d/bastion-nas.conf", SSHD_SNIPPET)
    body += "sshd -t || { rm -f /etc/ssh/sshd_config.d/bastion-nas.conf; fail 'o sshd recusou a configuração do SFTP'; }\nsystemctl reload ssh || true\n"
    body += heredoc(f"{ETC}/binds", render_binds(n), "600") + "/usr/local/sbin/bastion-nas-binds\n"
    for u in users:
        if u.get("ftp") or u.get("sftp"):
            body += f"mkdir -p {HOME}/{u['name']}; chown root:root {HOME}/{u['name']}; chmod 755 {HOME}/{u['name']}\n"
    homes = " ".join(u["name"] for u in users if u.get("ftp") or u.get("sftp"))
    body += (f"for h in {HOME}/*/; do [ -d \"$h\" ] || continue; b=$(basename \"$h\"); "
             f"case \" {homes} \" in *\" $b \"*) ;; *) rmdir \"$h\" 2>/dev/null;; esac; done\n")
    # iSCSI
    body += iscsi_part(n)
    # limpeza
    script, cron = render_cleanup(n)
    body += heredoc("/usr/local/sbin/bastion-nas-cleanup", script, "755")
    body += (heredoc("/etc/cron.d/bastion-nas", cron) if cron else "rm -f /etc/cron.d/bastion-nas\n")
    body += "echo '== configuração aplicada'\n"
    return wrap(body)


def cleanup_preview_script(n: dict, r: dict) -> str:
    shares = {s["name"]: s for s in n.get("shares") or []}
    sh = shares.get(r.get("share"))
    if not sh:
        raise NasError("pasta não encontrada")
    return wrap(f"{{ {cleanup_find(r, sh, True)}; }} | awk '{{n++; s+=$1}} END {{printf \"PREVIEW %d %d\\n\", n, s}}'\n")


def cleanup_run_script() -> str:
    return wrap("[ -x /usr/local/sbin/bastion-nas-cleanup ] || fail 'limpeza ainda não configurada'\n/usr/local/sbin/bastion-nas-cleanup 2>&1 | tee -a /var/log/bastion-nas-cleanup.log\n")


def parse_preview(out: str) -> Dict[str, int]:
    m = re.search(r"PREVIEW (\d+) (\d+)", out or "")
    return {"files": int(m.group(1)), "bytes": int(m.group(2))} if m else {"files": 0, "bytes": 0}


# ---------- leitura (visão geral e monitor) ----------

LSBLK = "lsblk -J -b -o NAME,PATH,SIZE,TYPE,MODEL,SERIAL,ROTA,TRAN,MOUNTPOINT,FSTYPE,UUID,LABEL,RM"


def health_script(smart: bool) -> str:
    s = (f"echo '### lsblk'\n{LSBLK} 2>/dev/null\n"
         "echo '### mdstat'\ncat /proc/mdstat 2>/dev/null\n"
         "echo '### mddetail'\nfor m in /dev/md/*; do [ -e \"$m\" ] && echo \"$m $(readlink -f \"$m\")\"; done 2>/dev/null\n"
         "echo '### df'\ndf -B1 --output=source,fstype,size,used,avail,target -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs 2>/dev/null\n"
         "echo '### fstab'\ngrep 'bastion-nas:' /etc/fstab || true\n"
         f"echo '### services'\nfor s in {' '.join(SERVICES)}; do printf '%s %s\\n' \"$s\" \"$(systemctl is-active \"$s\" 2>/dev/null)\"; done\n"
         "echo '### sys'\n. /etc/os-release; echo \"os=$PRETTY_NAME\"; echo \"kernel=$(uname -r)\"; echo \"host=$(hostname)\"\n"
         "echo \"uptime=$(cut -d' ' -f1 /proc/uptime)\"; echo \"load=$(cut -d' ' -f1-3 /proc/loadavg)\"\n"
         "free -b | awk 'NR==2{print \"mem=\"$2\" \"$7}'; echo \"cpus=$(nproc)\"\n"
         f"echo \"installed=$([ -x /usr/local/sbin/bastion-nas-binds ] && command -v smbd >/dev/null && command -v mdadm >/dev/null && echo 1 || echo 0)\"\n"
         "echo '### ips'\nip -o -4 addr show scope global 2>/dev/null | awk '{print $2, $4}'\n")
    if smart:
        s += ("for d in $(lsblk -dnpo NAME,TYPE | awk '$2==\"disk\"{print $1}' | grep -v -e /dev/zram -e /dev/loop); do\n"
              "  echo \"### smart $d\"; smartctl -j -i -H -A -n standby \"$d\" 2>/dev/null\ndone\n")
    return wrap(s)


def sections(out: str) -> Dict[str, str]:
    res: Dict[str, str] = {}
    cur = None
    buf: List[str] = []
    for line in (out or "").splitlines():
        if line.startswith("### "):
            if cur is not None:
                res[cur] = "\n".join(buf)
            cur, buf = line[4:].strip(), []
        elif cur is not None and line.strip() != MARK:
            buf.append(line)
    if cur is not None:
        res[cur] = "\n".join(buf)
    return res


def _i(v) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def _b(v) -> bool:
    return v in (True, 1, "1", "true")


def _walk(node: dict):
    yield node
    for c in node.get("children") or []:
        yield from _walk(c)


def parse_lsblk(text: str) -> List[dict]:
    try:
        data = json.loads(text or "{}")
    except ValueError:
        return []
    disks = []
    for d in data.get("blockdevices") or []:
        if d.get("type") != "disk" or re.match(r"^(zram|loop|sr|fd)", d.get("name") or ""):
            continue
        nodes = list(_walk(d))
        mounts = [x.get("mountpoint") for x in nodes if x.get("mountpoint")]
        fstypes = [x.get("fstype") for x in nodes if x.get("fstype")]
        md = next((x for x in nodes if (x.get("type") or "").startswith("raid")), None)
        system = any(m in ("/", "/boot", "/boot/efi", "[SWAP]", "/usr", "/var", "/home") for m in mounts)
        nas_mount = next((m for m in mounts if m.startswith(BASE + "/")), None)
        if system:
            state, why = "system", "disco do sistema (Debian) — não pode ser usado"
        elif md:
            mdm = next((x.get("mountpoint") for x in _walk(md) if x.get("mountpoint")), None)
            state, why = ("nas", f"no RAID {md.get('name')}") if (mdm or "").startswith(BASE + "/") or not mdm else ("used", f"RAID {md.get('name')} montado em {mdm}")
        elif nas_mount:
            state, why = "nas", f"volume em {nas_mount}"
        elif mounts:
            state, why = "used", "montado em " + ", ".join(mounts)
        elif fstypes or len(nodes) > 1:
            state, why = "dirty", "tem partições/dados (" + ", ".join(sorted(set(fstypes))) + ")" if fstypes else "tem partições"
        else:
            state, why = "free", "vazio"
        disks.append({"name": d.get("name"), "path": d.get("path") or f"/dev/{d.get('name')}", "size": _i(d.get("size")),
                      "model": (d.get("model") or "").strip(), "serial": (d.get("serial") or "").strip(),
                      "rota": _b(d.get("rota")), "tran": d.get("tran") or "", "removable": _b(d.get("rm")),
                      "state": state, "why": why, "md": md.get("name") if md else None, "mount": nas_mount or (mounts[0] if mounts else None)})
    return disks


MD_RE = re.compile(r"^(md\S+)\s*:\s*(active|inactive)(?:\s*\(([^)]*)\))?\s+(?:(raid\d+|linear)\s+)?(.*)$")


def parse_mdstat(text: str) -> Dict[str, dict]:
    arrays: Dict[str, dict] = {}
    cur = None
    for line in (text or "").splitlines():
        m = MD_RE.match(line.strip())
        if m:
            members, failed = [], []
            for tok in m.group(5).split():
                mm = re.match(r"([\w\-]+)\[\d+\](\(([FS])\))?", tok)
                if mm:
                    (failed if mm.group(3) == "F" else members).append(mm.group(1))
                    if mm.group(3) == "S":
                        members[-1] += " (reserva)"
            cur = arrays[m.group(1)] = {"name": m.group(1), "active": m.group(2) == "active", "flags": m.group(3) or "",
                                        "level": m.group(4) or "", "members": members, "failed": failed,
                                        "status": "", "degraded": False, "sync": None}
            continue
        if not cur:
            continue
        st = re.search(r"\[(\d+)/(\d+)\]\s*\[([U_]+)\]", line)
        if st:
            cur["status"] = st.group(3)
            cur["degraded"] = int(st.group(2)) < int(st.group(1)) or "_" in st.group(3)
        sy = re.search(r"(resync|recovery|reshape|check)\s*=\s*([\d.]+)%.*?finish=([\d.]+)min", line)
        if sy:
            cur["sync"] = {"kind": sy.group(1), "pct": float(sy.group(2)), "eta_min": float(sy.group(3))}
        elif re.search(r"(resync|recovery)\s*=\s*(DELAYED|PENDING)", line):
            cur["sync"] = {"kind": "pendente", "pct": 0.0, "eta_min": None}
    for a in arrays.values():
        if a["failed"]:
            a["degraded"] = True
        if not a["active"]:
            a["degraded"] = True
    return arrays


def parse_md_links(text: str) -> Dict[str, str]:
    """'/dev/md/dados /dev/md127' -> {'md127': 'dados'}"""
    out = {}
    for line in (text or "").splitlines():
        p = line.split()
        if len(p) == 2:
            out[p[1].rsplit("/", 1)[-1]] = p[0].rsplit("/", 1)[-1].split(":")[-1]
    return out


def parse_df(text: str) -> List[dict]:
    rows = []
    for line in (text or "").splitlines()[1:]:
        p = line.split()
        if len(p) >= 6 and p[2].isdigit():
            size, used, avail = int(p[2]), int(p[3]), int(p[4])
            rows.append({"source": p[0], "fstype": p[1], "size": size, "used": used, "avail": avail, "target": " ".join(p[5:]),
                         "pct": round(100.0 * used / (used + avail), 1) if used + avail else 0.0})
    return rows


def parse_kv(text: str) -> Dict[str, str]:
    out = {}
    for line in (text or "").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def parse_services(text: str) -> Dict[str, str]:
    return {p[0]: p[1] for p in (l.split() for l in (text or "").splitlines()) if len(p) == 2}


def parse_fstab(text: str) -> Dict[str, dict]:
    out = {}
    for line in (text or "").splitlines():
        m = re.match(r"^UUID=(\S+)\s+(\S+)\s+(\S+)\s.*# bastion-nas:(\S+)$", line.strip())
        if m:
            out[m.group(4)] = {"uuid": m.group(1), "mount": m.group(2), "fs": m.group(3)}
    return out


def parse_smart(text: str) -> Optional[dict]:
    try:
        j = json.loads(text or "")
    except ValueError:
        return None
    if not isinstance(j, dict):
        return None
    out = {"model": j.get("model_name") or (j.get("scsi_model_name") or ""), "serial": j.get("serial_number") or "",
           "standby": any("STANDBY" in (m.get("string") or "").upper() for m in (j.get("smartctl") or {}).get("messages") or []),
           "available": (j.get("smart_support") or {}).get("available", "smart_status" in j)}
    if "smart_status" in j:
        out["passed"] = bool(j["smart_status"].get("passed"))
    t = (j.get("temperature") or {}).get("current")
    if t:   # disco virtual (VMware/Proxmox) responde 0
        out["temp"] = t
    poh = (j.get("power_on_time") or {}).get("hours")
    if poh is not None:
        out["hours"] = poh
    attrs = {a.get("id"): a for a in ((j.get("ata_smart_attributes") or {}).get("table") or [])}
    for aid, key in ((5, "realloc"), (197, "pending"), (198, "uncorrectable")):
        if aid in attrs:
            out[key] = _i((attrs[aid].get("raw") or {}).get("value"))
    nv = j.get("nvme_smart_health_information_log")
    if nv:
        out["nvme"] = True
        out["media_errors"] = _i(nv.get("media_errors"))
        out["critical_warning"] = _i(nv.get("critical_warning"))
        out["wear_pct"] = _i(nv.get("percentage_used"))
        if nv.get("temperature"):
            out.setdefault("temp", nv.get("temperature"))
    return out


def parse_health(out: str) -> dict:
    sec = sections(out)
    smart = {}
    for k, v in sec.items():
        if k.startswith("smart "):
            s = parse_smart(v)
            if s:
                smart[k[6:]] = s
    sysd = parse_kv(sec.get("sys", ""))
    mem = (sysd.get("mem") or "0 0").split()
    return {"disks": parse_lsblk(sec.get("lsblk", "")), "md": parse_mdstat(sec.get("mdstat", "")),
            "md_names": parse_md_links(sec.get("mddetail", "")), "df": parse_df(sec.get("df", "")),
            "fstab": parse_fstab(sec.get("fstab", "")), "services": parse_services(sec.get("services", "")),
            "sys": {"os": sysd.get("os", ""), "kernel": sysd.get("kernel", ""), "host": sysd.get("host", ""),
                    "uptime_s": int(float(sysd.get("uptime") or 0)), "load": sysd.get("load", ""),
                    "mem_total": _i(mem[0]), "mem_avail": _i(mem[1] if len(mem) > 1 else 0), "cpus": _i(sysd.get("cpus"))},
            "installed": sysd.get("installed") == "1",
            "ips": [l.split() for l in sec.get("ips", "").splitlines() if len(l.split()) == 2],
            "smart": smart, "has_smart": any(k.startswith("smart ") for k in sec)}


def volumes(n: dict, h: dict) -> List[dict]:
    """Junta o que o BastiON criou (n.arrays) com o que o servidor mostra (mdstat, df, fstab)."""
    by_name = {v: k for k, v in (h.get("md_names") or {}).items()}
    df = {r["target"]: r for r in h.get("df") or []}
    out = []
    for a in n.get("arrays") or []:
        mnt = array_mount(a["name"])
        v = {**a, "mount": mnt, "mounted": mnt in df, "usage": df.get(mnt)}
        if a.get("level") != "single":
            mdk = by_name.get(a["name"])
            md = (h.get("md") or {}).get(mdk) if mdk else None
            v["md"] = md
            v["md_dev"] = f"/dev/md/{a['name']}"
            v["state"] = "sumiu" if not md else ("degradado" if md["degraded"] else ("sincronizando" if md.get("sync") else "ok"))
        else:
            v["state"] = "ok" if v["mounted"] else "desmontado"
        if not v["mounted"] and v["state"] == "ok":
            v["state"] = "desmontado"
        out.append(v)
    return out


def evaluate(n: dict, h: dict, smart: Dict[str, dict]) -> Dict[str, dict]:
    """Problemas atuais: chave -> {level: crit|warn, text}. O server.py avisa quando uma chave entra ou sai."""
    st = {**DEFAULT_SETTINGS, **(n.get("settings") or {})}
    al: Dict[str, dict] = {}
    name = n.get("name", "NAS")
    for v in volumes(n, h):
        if v["state"] == "degradado":
            md = v.get("md") or {}
            al[f"md:{v['name']}"] = {"level": "crit", "text": f"{name}: RAID {v['name']} DEGRADADO [{md.get('status', '?')}]"
                                     + (f" — disco com falha: {', '.join(md['failed'])}" if md.get("failed") else "")}
        elif v["state"] in ("sumiu", "desmontado"):
            al[f"vol:{v['name']}"] = {"level": "crit", "text": f"{name}: volume {v['name']} {'não aparece no servidor' if v['state'] == 'sumiu' else 'não está montado'}"}
        u = v.get("usage")
        if u:
            if u["pct"] >= st["crit_pct"]:
                al[f"space:{v['name']}"] = {"level": "crit", "text": f"{name}: volume {v['name']} com {u['pct']:.0f}% usado"}
            elif u["pct"] >= st["warn_pct"]:
                al[f"space:{v['name']}"] = {"level": "warn", "text": f"{name}: volume {v['name']} com {u['pct']:.0f}% usado"}
    disks = {d["path"]: d for d in h.get("disks") or []}
    for path, s in (smart or {}).items():
        d = disks.get(path, {})
        tag = f"{path} ({s.get('model') or d.get('model') or ''} {s.get('serial') or d.get('serial') or ''})".replace(" )", ")")
        key = s.get("serial") or d.get("serial") or path
        if s.get("passed") is False:
            al[f"smart:{key}"] = {"level": "crit", "text": f"{name}: disco {tag} com SMART em FALHA — troque o disco"}
        elif s.get("pending") or s.get("uncorrectable"):
            al[f"smart:{key}"] = {"level": "warn", "text": f"{name}: disco {tag} com {s.get('pending', 0)} setores pendentes / {s.get('uncorrectable', 0)} incorrigíveis"}
        elif s.get("realloc"):
            al[f"smart:{key}"] = {"level": "warn", "text": f"{name}: disco {tag} com {s['realloc']} setores realocados"}
        elif s.get("critical_warning") or s.get("media_errors"):
            al[f"smart:{key}"] = {"level": "warn", "text": f"{name}: NVMe {tag} com alerta (crítico={s.get('critical_warning')}, erros de mídia={s.get('media_errors')})"}
        t = s.get("temp")
        if isinstance(t, (int, float)) and t >= st["temp_max"]:
            al[f"temp:{key}"] = {"level": "warn", "text": f"{name}: disco {tag} a {t} °C"}
    need = {"smbd": any(sh.get("smb") and (sh.get("rw") or sh.get("ro")) for sh in n.get("shares") or []),
            "nfs-server": any(sh.get("nfs") for sh in n.get("shares") or []),
            "vsftpd": any(u.get("ftp") for u in n.get("users") or []),
            "rtslib-fb-targetctl": bool(n.get("iscsi"))}
    svc = h.get("services") or {}
    for s, on in need.items():
        if on and svc and svc.get(s) not in ("active", None):
            al[f"svc:{s}"] = {"level": "warn", "text": f"{name}: serviço {s} parado ({svc.get(s)})"}
    return al
