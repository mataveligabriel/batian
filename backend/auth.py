"""Auth utilities: bcrypt hashing + JWT + role checks."""
import os
import re
import jwt
import bcrypt
from datetime import datetime, timezone, timedelta
from fastapi import HTTPException, Request, Depends, status
from typing import Optional

JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_EXP_HOURS = 12


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def _secret() -> str:
    return os.environ["JWT_SECRET"]


def create_access_token(user_id: str, email: str, role: str, token_version: int = 0) -> str:
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "type": "access",
        "tv": int(token_version or 0),   # sobe ao trocar senha / 2FA / "encerrar sessões": tokens antigos deixam de valer
        "exp": datetime.now(timezone.utc) + timedelta(hours=ACCESS_TOKEN_EXP_HOURS),
        "iat": datetime.now(timezone.utc),
    }
    return jwt.encode(payload, _secret(), algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, _secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expirado")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Token inválido")


def extract_token(request: Request) -> Optional[str]:
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:]
    # allow token as query param (for WebSocket)
    return request.query_params.get("token")


ROLES = ("admin", "operator", "viewer")

# Carrega o usuário do banco a cada requisição (definido pelo server.py): papel alterado ou usuário
# excluído vale na hora, sem esperar o token expirar.
USER_LOADER = None

# Perfil "viewer" (View): só Painel NOC, Dashboards e Mapas — e só leitura. Tudo fora desta lista é negado.
VIEWER_ALLOW = [
    ("GET", r"/api/auth/me"), ("POST", r"/api/auth/logout"), ("POST", r"/api/auth/change-password"),
    ("GET", r"/api/auth/2fa"), ("POST", r"/api/auth/2fa/(setup|enable|disable|recovery-codes)"),
    ("POST", r"/api/auth/logout-all"), ("GET", r"/api/auth/logins"), ("PUT", r"/api/auth/me/theme"),
    ("GET", r"/api/stats"),
    ("GET", r"/api/devices"),
    ("GET", r"/api/maps"), ("GET", r"/api/maps/[\w-]+"), ("GET", r"/api/maps/[\w-]+/live"),
    ("GET", r"/api/dashboards"), ("GET", r"/api/dashboards/[\w-]+"), ("GET", r"/api/dashboards/[\w-]+/(wall|wall-data)"),
    ("GET", r"/api/monitor/series"), ("POST", r"/api/monitor/series-multi"), ("GET", r"/api/optics/series"),
    ("GET", r"/api/noc/layout"), ("PUT", r"/api/noc/layout"),
    ("GET", r"/api/push/public-key"), ("POST", r"/api/push/subscribe"), ("POST", r"/api/push/unsubscribe"),
    ("POST", r"/api/push/test"), ("GET", r"/api/push/devices"),
]
_VIEWER_RE = [(m, re.compile(p + r"/?$")) for m, p in VIEWER_ALLOW]


def viewer_allowed(method: str, path: str) -> bool:
    return any(m == method.upper() and rx.match(path) for m, rx in _VIEWER_RE)


# ---------- Módulos por usuário ----------
# O administrador escolhe quais partes do sistema cada operador usa. Sem lista definida = todos os módulos.
# (Painel NOC e a própria conta ficam sempre liberados; Automação e Usuários são só do administrador.)
MODULES = [
    ("status", "Status para o atendimento", "ocorrências com clientes afetados, região, causa e previsão; aviso no grupo do atendimento"),
    ("incidents", "Incidentes", "central de incidentes: alarmes do Zabbix, LibreNMS e BastiON, reconhecer e resolver"),
    ("ipam", "Inventário e IPAM", "inventário dos equipamentos, prefixos, IPs em uso, blocos livres e NetBox"),
    ("compliance", "Conformidade", "regras de configuração por fabricante (NTP, SNMP, AAA, SSH…) e inventário de firmware"),
    ("iplog", "Registro de IPs", "quem estava com cada IP (BNG) e bloco de portas do CGNAT, por data e hora — dados de cliente, toda busca é registrada"),
    ("gpon", "GPON", "sinal e estado de todas as ONUs, queda em massa por PON, ocupação e busca do cliente"),
    ("bgpmon", "Monitor BGP", "sessões BGP dos roteadores e sequestro/vazamento dos seus prefixos (RIPE RIS, RPKI)"),
    ("bgpdoc", "Documentação BGP", "grupos, communities, prefixos documentados, pares upstream/downstream e config BGP padrão"),
    ("avail", "Mapa de disponibilidade", "mapas com equipamentos e submapas que ficam vermelhos quando param de responder ao ping (ICMP)"),
    ("maint", "Janelas de manutenção", "agendar manutenção (silencia alarmes) com pré e pós-check"),
    ("sla", "SLA e disponibilidade", "itens de SLA (enlace, POP, cliente) e relatório mensal"),
    ("probes", "Sondas ativas", "ping, DNS, HTTP e TCP medidos do servidor e dos jump servers (estilo SmokePing)"),
    ("opspanel", "Painéis de operação", "telas do NOC com clientes no BNG, OLTs/PONs, incidentes, equipamentos e tráfego; link público para TV"),
    ("cameras", "Câmeras com IA", "câmeras RTSP com detecção de pessoas (passagem e permanência) e aviso no Telegram com foto"),
    ("virt", "Virtualização", "Proxmox VE e VMware ESXi/vCenter: hosts, VMs, storage, alarmes, ligar/desligar e snapshots"),
    ("logs", "Syslog e Traps", "logs e traps SNMP dos equipamentos e as regras que abrem incidentes"),
    ("devices", "Equipamentos", "cadastrar, editar, importar e testar equipamentos"),
    ("terminal", "Terminal SSH", "abrir sessão SSH/Telnet nos equipamentos"),
    ("web", "Acesso Web", "abrir a página web dos equipamentos"),
    ("winbox", "Winbox", "túnel do Winbox até os MikroTik, inclusive pelos jump servers"),
    ("rdp", "Área de Trabalho Remota", "abrir sessões RDP (Windows) pelo navegador"),
    ("remote", "Acesso Remoto", "acessar e controlar computadores Windows pelo agente do BastiON (estilo AnyDesk)"),
    ("nas", "Servidores NAS", "montar e cuidar de NAS em Debian: RAID, pastas SMB/NFS/FTP/SFTP, iSCSI, usuários, saúde dos HDs e limpeza"),
    ("capacity", "Capacidade e 95º percentil", "quando cada enlace/PON/BNG enche e o 95º percentil de trânsito e clientes dedicados"),
    ("infra", "Infraestrutura dos POPs", "nobreak, retificador, temperatura, porta e gerador por SNMP, com alerta de autonomia"),
    ("iperf", "Teste de banda (iperf3)", "medir banda entre BastiON, jumps e POPs, com testes agendados"),
    ("mac", "Rastreio de MAC/IP", "onde está um MAC ou IP (switch, porta, VLAN), IP duplicado e MAC trocando de porta"),
    ("fiber", "Rompimento de fibra", "ponto provável do rompimento pela distância do OTDR na rota do KMZ"),
    ("prov", "Provisionamento L2/L3", "gerar e aplicar VPWS/VPLS/L3VPN nos PEs com reserva de VC-ID, checagem de VLAN e desfazer automático"),
    ("noccmd", "Comandos de NOC", "os comandos /resumo, /quedas, /caixa… na tela Comandos (no Telegram e no Google Chat valem para quem é usuário)"),
    ("mtr", "MTR", "rota e perda salto a salto (estilo WinMTR) a partir do BastiON, de uma VPN ou de um jump, rodando até parar"),
    ("dwdm", "DWDM", "painel das placas DWDM (ZTE; Padtec e Huawei em seguida): potência, histórico e alarmes; link sem login"),
    ("maps", "Mapas de rede", "mapas, tráfego dos enlaces, alarmes e análise de rede"),
    ("te", "Engenharia de tráfego", "OSPF/SPF, caminho de LSP (CSPF), simulação e otimização de custos"),
    ("dashboards", "Dashboards", "gráficos de consumo e sinal óptico"),
    ("flow", "Análise de Flow", "tráfego por AS/IP, ataques e mitigação"),
    ("batch", "Execução em Lote", "rodar comandos e scripts em vários equipamentos"),
    ("lg", "Looking Glass", "ping, traceroute e rota BGP a partir dos roteadores liberados"),
    ("rpki", "RPKI", "ROAs e certificação dos ASNs gerenciados (Krill)"),
    ("oltgen", "Scripts de OLT", "gerar e aplicar scripts de OLT ZTE e Huawei (ativação, ONUs, limpeza)"),
    ("agents", "Agentes Remotos", "jump hosts, túneis e VPNs"),
    ("sshkey", "Chave SSH Global", "chave e credencial padrão"),
    ("sessions", "Histórico", "sessões e comandos executados"),
    ("backups", "Backups", "backups de configuração, comparação e busca"),
    ("assistant", "Assistente IA", "chat e voz (consulta e propõe comandos nos equipamentos)"),
]
MODULE_KEYS = [m[0] for m in MODULES]
MODULE_LABEL = {m[0]: m[1] for m in MODULES}

# (método ou "*", caminho) -> módulos que liberam (basta um). Primeira regra que casar vale; sem regra = liberado.
_MOD_RULES = [
    ("GET", r"/api/devices", None),                                             # lista: vários módulos precisam
    ("GET", r"/api/devices/[\w-]+/interfaces", ("devices", "maps", "dashboards", "flow")),
    ("PUT", r"/api/devices/[\w-]+/monitor", ("devices", "maps")),
    ("POST", r"/api/devices/([\w-]+/ping|ping-all)", ("devices", "terminal", "batch", "maps", "dashboards")),
    ("POST", r"/api/devices/[\w-]+/(mpls-test|optics-test|snmp-test)", ("devices", "maps", "dashboards")),
    ("*", r"/api/devices(/.*)?", ("devices",)),
    ("*", r"/api/web(/.*)?", ("web",)),
    ("*", r"/api/winbox(/.*)?", ("winbox",)),
    ("*", r"/api/(maps|analysis|mpls)(/.*)?", ("maps",)),
    ("*", r"/api/maps-tv(/.*)?", ("maps",)),
    ("*", r"/api/kmz(/.*)?", ("maps",)),
    ("*", r"/api/te(/.*)?", ("te",)),
    ("*", r"/api/backbone(/.*)?", ("te",)),
    ("*", r"/api/(monitor|optics)(/.*)?", ("maps", "dashboards")),
    ("*", r"/api/dashboards(/.*)?", ("dashboards",)),
    ("*", r"/api/flow(/.*)?", ("flow",)),
    ("*", r"/api/discover(/.*)?", ("devices",)),
    ("*", r"/api/rdp(/.*)?", ("rdp",)),
    ("*", r"/api/dwdm(/.*)?", ("dwdm",)),
    ("*", r"/api/status(/.*)?", ("status", "incidents")),
    ("*", r"/api/topo-correlation(/.*)?", ("incidents",)),
    ("*", r"/api/mtr(/.*)?", ("mtr",)),
    ("*", r"/api/noccmd(/.*)?", ("noccmd",)),
    ("*", r"/api/capacity(/.*)?", ("capacity",)),
    ("*", r"/api/infra(/.*)?", ("infra",)),
    ("*", r"/api/iperf(/.*)?", ("iperf",)),
    ("*", r"/api/mac(/.*)?", ("mac",)),
    ("*", r"/api/fiber(/.*)?", ("fiber",)),
    ("*", r"/api/prov(/.*)?", ("prov",)),
    ("*", r"/api/nas(/.*)?", ("nas",)),
    ("*", r"/api/remote(/.*)?", ("remote",)),
    ("*", r"/api/lg(/.*)?", ("lg",)),
    ("*", r"/api/rpki(/.*)?", ("rpki",)),
    ("*", r"/api/oltgen(/.*)?", ("oltgen",)),
    ("*", r"/api/incidents(/.*)?", ("incidents",)),
    ("GET", r"/api/incidents-(assignees)", ("incidents",)),
    ("POST", r"/api/incidents-bulk", ("incidents",)),
    ("*", r"/api/(logs|log-rules|log-sources|logs-settings)(/.*)?", ("logs",)),
    ("GET", r"/api/probes-sources", ("probes", "sla")),
    ("*", r"/api/sla(/.*)?", ("sla",)),
    ("*", r"/api/maint(/.*)?", ("maint",)),
    ("*", r"/api/bgpmon(/.*)?", ("bgpmon",)),
    ("*", r"/api/bgpdoc(/.*)?", ("bgpdoc",)),
    ("*", r"/api/avail(/.*)?", ("avail",)),
    ("*", r"/api/gpon(/.*)?", ("gpon",)),
    ("*", r"/api/accessnet(/.*)?", ("gpon",)),
    ("*", r"/api/iplog(/.*)?", ("iplog",)),
    ("*", r"/api/virt(/.*)?", ("virt",)),
    ("*", r"/api/compliance(/.*)?", ("compliance",)),
    ("*", r"/api/ipam(/.*)?", ("ipam",)),
    ("*", r"/api/(probes|probes-settings)(/.*)?", ("probes",)),
    ("*", r"/api/(cameras|camera-events|camera-settings|camera-model)(/.*)?", ("cameras",)),
    ("*", r"/api/ops-panels(-devices)?(/.*)?", ("opspanel",)),
    ("GET", r"/api/scripts", ("batch", "terminal")),
    ("*", r"/api/(batch|scripts|runbooks)(/.*)?", ("batch",)),
    ("GET", r"/api/agents", ("agents", "devices", "web", "batch", "rdp", "winbox", "virt")),
    ("GET", r"/api/vpns", None),                                                # indicador de VPN do menu
    ("*", r"/api/(agents|vpns|bastion)(/.*)?", ("agents",)),
    ("*", r"/api/ssh-key(/.*)?", ("sshkey",)),
    ("*", r"/api/sessions(/.*)?", ("sessions",)),
    ("*", r"/api/(backups|configs)(/.*)?", ("backups",)),
    ("*", r"/api/assistant(/.*)?", ("assistant",)),
]
_MOD_RE = [(m, re.compile(p + r"/?$"), mods) for m, p, mods in _MOD_RULES]


def clean_modules(mods) -> list:
    """Só chaves válidas, sem repetição, na ordem do menu."""
    want = set(mods or [])
    return [k for k in MODULE_KEYS if k in want]


def has_module(user: dict, key: str) -> bool:
    if user.get("role") == "admin":
        return True
    mods = user.get("modules")
    return mods is None or key in mods


def module_denied(user: dict, method: str, path: str):
    """Rótulo do módulo que falta para esta rota (ou None se pode)."""
    mods = user.get("modules")
    if user.get("role") != "operator" or mods is None:
        return None
    for m, rx, need in _MOD_RE:
        if (m == "*" or m == method.upper()) and rx.match(path):
            if need is None or any(k in mods for k in need):
                return None
            return " ou ".join(MODULE_LABEL[k] for k in need[:2])
    return None


async def get_current_user(request: Request) -> dict:
    token = extract_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Não autenticado")
    payload = decode_token(token)
    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Tipo de token inválido")
    user = {
        "id": payload["sub"],
        "email": payload["email"],
        "role": payload.get("role", "operator"),
    }
    if USER_LOADER is not None:
        u = await USER_LOADER(payload["sub"])
        if not u:
            raise HTTPException(status_code=401, detail="Usuário não existe mais")
        if int(payload.get("tv", 0)) != int(u.get("token_version", 0)):
            raise HTTPException(status_code=401, detail="Sessão encerrada — entre novamente")
        user = {"id": u["id"], "email": u["email"], "name": u.get("name", ""), "role": u.get("role") or "operator",
                "view_maps": u.get("view_maps") or [], "view_dashboards": u.get("view_dashboards") or [],
                "modules": u.get("modules") if isinstance(u.get("modules"), list) else None,
                "op_tags": (u.get("op_tags") or None) if (u.get("role") or "operator") != "admin" else None,
                "avail_maps": (u.get("avail_maps") or None) if (u.get("role") or "operator") != "admin" else None}
    if user["role"] == "viewer" and not viewer_allowed(request.method, request.url.path):
        raise HTTPException(status_code=403, detail="Perfil de visualização: acesso só ao Painel NOC, Dashboards e Mapas")
    missing = module_denied(user, request.method, request.url.path)
    if missing:
        raise HTTPException(status_code=403, detail=f"Seu usuário não tem acesso ao módulo {missing}. Peça ao administrador.")
    return user


async def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Acesso restrito a administradores")
    return user
