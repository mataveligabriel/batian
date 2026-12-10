"""Pydantic models for MongoDB documents. Uses uuid strings as ids."""
from pydantic import BaseModel, EmailStr, Field, ConfigDict
from typing import Dict, List, Optional
from datetime import datetime, timezone
import uuid


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------- Users ----------
class UserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str
    role: str = "operator"  # 'admin' | 'operator'
    modules: Optional[List[str]] = None   # módulos liberados (operador); None = todos
    op_tags: Optional[List[str]] = None   # operações (tags) que ele enxerga; vazio/None = todas
    avail_maps: Optional[List[str]] = None  # mapas de disponibilidade que ele vê (com os submapas); vazio/None = todos


class UserUpdate(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    password: Optional[str] = None  # admin reset; empty keeps current
    modules: Optional[List[str]] = None   # nova lista de módulos (operador)
    modules_all: Optional[bool] = None    # True = volta a liberar todos os módulos
    incidents_scope: Optional[str] = None  # "own" = só os incidentes dos equipamentos/redes dele | "all" = todos
    incident_nets: Optional[List[str]] = None  # redes (CIDR) dele: alarme com IP dentro aparece para ele
    login_mode: Optional[str] = None      # default | both | sso | password (login único x senha, por usuário)
    op_tags: Optional[List[str]] = None   # operações (tags); [] = todas
    avail_maps: Optional[List[str]] = None  # mapas de disponibilidade liberados; [] = todos


class ChangePasswordPayload(BaseModel):
    current_password: str
    new_password: str


class UserOut(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    email: str
    name: str
    role: str
    created_at: Optional[str] = None


class LoginPayload(BaseModel):
    email: EmailStr
    password: str
    totp: Optional[str] = None      # código do app autenticador ou código de recuperação (xxxx-xxxx)


# ---------- Agents (BastiON proxies) ----------
class AgentCreate(BaseModel):
    name: str
    location: str = ""
    mode: str = "direct"  # direct (bastion reaches host:port) | reverse (agent opens reverse tunnel to bastion)
    host: str = ""  # direct mode: host reachable from bastion (or from parent agent)
    port: int = 22
    tunnel_port: Optional[int] = None  # reverse mode: port on bastion bound by the reverse tunnel
    username: str = "root"
    password: Optional[str] = None  # write-only; empty keeps existing
    clear_password: bool = False
    parent_agent_id: Optional[str] = None  # chain: this agent is only reachable through the parent
    vpn_id: Optional[str] = None  # só alcançável com esta VPN (SSL-VPN no servidor) conectada
    owner_id: Optional[str] = None  # admin may assign; operators always own their agents
    description: str = ""


class Agent(AgentCreate):
    id: str = Field(default_factory=_uuid)
    status: str = "unknown"  # online | offline | unknown
    last_seen: Optional[str] = None
    latency_ms: Optional[float] = None
    agent_public_key: str = ""
    agent_private_key: str = ""  # encrypted; only exposed inside the installer script
    created_at: str = Field(default_factory=_now_iso)


# ---------- Devices ----------
DEVICE_TYPES = ["linux", "mikrotik", "cisco", "huawei", "juniper", "ubiquiti", "datacom", "zte", "fiberhome", "tplink", "a10", "other"]


class DeviceCreate(BaseModel):
    name: str
    host: str
    port: int = 22
    protocol: str = "ssh"  # ssh | telnet
    owner_id: Optional[str] = None  # admin may assign; operators always own their devices
    username: str = ""
    password: Optional[str] = None  # write-only; empty keeps existing
    clear_password: bool = False
    device_type: str = "linux"
    tags: List[str] = []
    agent_id: Optional[str] = None  # reference to Agent for ProxyJump
    vpn_id: Optional[str] = None  # alcançado pela VPN (PPTP/L2TP/...) conectada no servidor, sem jump
    description: str = ""
    backup_enabled: bool = True
    backup_command: Optional[str] = None  # overrides the per-type default
    snmp_community: str = ""  # v2c; vazio = community padrão do monitoramento
    snmp_port: int = 161
    no_alert: Optional[bool] = None  # True = não alarmar (Telegram/push) quando cair ou voltar; None = manter


class DeviceCreateRequest(DeviceCreate):
    copy_password_from: Optional[str] = None  # duplicar: herda a senha criptografada deste equipamento


class Device(DeviceCreate):
    id: str = Field(default_factory=_uuid)
    status: str = "unknown"
    last_seen: Optional[str] = None
    latency_ms: Optional[float] = None
    created_at: str = Field(default_factory=_now_iso)


class DeviceIdsPayload(BaseModel):
    device_ids: List[str] = []


class DeviceExportPayload(BaseModel):
    device_ids: Optional[List[str]] = None  # None = todos os equipamentos do usuário
    include_passwords: bool = False


class DeviceBulkUpdate(BaseModel):
    device_ids: List[str]
    add_tags: List[str] = []
    remove_tags: List[str] = []
    agent_id: Optional[str] = None  # None = manter, "" = remover agente, id = definir
    device_type: Optional[str] = None
    protocol: Optional[str] = None
    port: Optional[int] = None
    username: Optional[str] = None
    password: Optional[str] = None         # nova senha de login (None/vazio = manter); vai criptografada
    clear_password: bool = False           # apaga a senha salva (usa chave / pergunta no acesso)
    backup_enabled: Optional[bool] = None
    snmp_community: Optional[str] = None   # "" = volta para a community padrão do monitoramento
    snmp_port: Optional[int] = None
    no_alert: Optional[bool] = None        # True = não alarmar, False = alarmar, None = manter


# ---------- Scripts ----------
class ScriptCreate(BaseModel):
    name: str
    description: str = ""
    content: str  # shell script
    quick: bool = False  # show in terminal quick-command bar


class Script(ScriptCreate):
    id: str = Field(default_factory=_uuid)
    created_at: str = Field(default_factory=_now_iso)


# ---------- Sessions (audit) ----------
class Session(BaseModel):
    id: str = Field(default_factory=_uuid)
    user_id: str
    user_email: str
    device_id: str
    device_name: str
    started_at: str = Field(default_factory=_now_iso)
    ended_at: Optional[str] = None
    duration_seconds: Optional[int] = None
    kind: str = "terminal"  # terminal | batch


# ---------- Batch Execution ----------
class BatchExecPayload(BaseModel):
    device_ids: List[str]
    script_id: Optional[str] = None
    inline_command: Optional[str] = None
    timeout: int = 60


class BatchResultItem(BaseModel):
    device_id: str
    device_name: str
    host: str
    ok: bool
    exit_status: int
    stdout: str
    stderr: str
    error: Optional[str] = None


# ---------- SSH Key config ----------
class SshKeyConfig(BaseModel):
    private_key: str = ""
    public_key: str = ""
    default_username: str = "root"
    default_password: Optional[str] = None  # write-only (RADIUS/TACACS shared credential)
    clear_default_password: bool = False


class BastionSettings(BaseModel):
    public_host: str = ""
    ssh_port: int = 22
    ssh_user: str = "bastion"


class AutomationSettings(BaseModel):
    ping_enabled: bool = True
    ping_interval_min: int = 5
    backup_enabled: bool = True
    backup_hour: int = 3  # local server hour (0-23)
    notify_agents: bool = True
    notify_devices: bool = False
    notify_config_changes: bool = True
    daily_report_enabled: bool = True
    daily_report_hour: int = 8
    telegram_bot_token: Optional[str] = None  # write-only; empty keeps existing
    clear_telegram_token: bool = False
    telegram_chat_id: str = ""
    webhook_url: str = ""


class AITelegramUser(BaseModel):
    telegram_id: str
    user_id: str
    label: str = ""


class AISettings(BaseModel):
    ai_enabled: bool = False                 # bot do Telegram
    ai_web_enabled: bool = True              # chat dentro do BastiON
    ai_provider: str = "groq"
    api_key: Optional[str] = None            # write-only, do provedor escolhido; vazio mantém
    anthropic_api_key: Optional[str] = None  # legado
    clear_api_key: bool = False
    ai_model: str = ""
    ai_base_url: str = ""                    # Ollama / API compatível com OpenAI
    ai_allow_changes: bool = True
    ai_users: List[AITelegramUser] = []


# ---------- Mapas (weathermap) e monitoramento de interfaces ----------
class MapIface(BaseModel):
    index: int
    name: str = ""
    speed_mbps: Optional[int] = None


class MapNode(BaseModel):
    id: str
    kind: str = "device"            # device | cloud | label
    device_id: Optional[str] = None
    label: str = ""
    x: float = 0
    y: float = 0
    lat: Optional[float] = None     # posição no mapa de satélite (independente do x/y do esquema)
    lon: Optional[float] = None


class MapPoint(BaseModel):
    x: float
    y: float


class MapGeoPoint(BaseModel):
    lat: float
    lon: float


class MapLink(BaseModel):
    id: str
    from_: str = Field(alias="from")
    to: str
    from_if: Optional[MapIface] = None
    to_if: Optional[MapIface] = None
    capacity_mbps: Optional[int] = None
    label: str = ""
    curve: Optional[float] = None   # curvatura (px, perpendicular a from→to); None = automático
    points: List[MapPoint] = []     # traçado livre no esquema (pontos intermediários)
    geo_points: List[MapGeoPoint] = []   # traçado livre no mapa de satélite
    shape: str = "smooth"           # smooth (curva pelos pontos) | straight (segmentos retos)
    model_config = {"populate_by_name": True}


class MapCreate(BaseModel):
    name: str
    description: str = ""


class MapGeo(BaseModel):
    view: str = "schema"            # visão que abre por padrão: schema | geo
    base: str = "satellite"         # satellite | streets | dark | custom
    custom_url: str = ""            # https://.../{z}/{x}/{y}.png
    labels: bool = True             # nomes de cidades/limites por cima do satélite
    scale: float = 0.8              # tamanho das caixas sobre o mapa
    opacity: float = 1.0            # opacidade do fundo
    nodes: str = "icon"             # icon (ícone de roteador; clique mostra nome/IP) | box (caixa com nome)
    names: bool = False             # nome embaixo do ícone


class MapUpdate(BaseModel):
    name: str
    description: str = ""
    nodes: List[MapNode] = []
    links: List[MapLink] = []
    geo: Optional[MapGeo] = None


class MonitorSettings(BaseModel):
    enabled: bool = True
    interval_sec: int = 30
    default_community: str = ""
    confirm_polls: int = 2
    alert_up: bool = True
    history_days: int = 7


class AggSource(BaseModel):
    device_id: str
    if_index: int
    if_name: str = ""
    invert: bool = False             # interface "do outro lado": troca entrada/saída antes de somar


class SeriesMultiPayload(BaseModel):
    sources: List[AggSource]
    minutes: int = 60
    points: int = 500


class DashboardWidget(BaseModel):
    id: str
    type: str = "traffic"            # traffic | optics | aggregate
    title: str = ""
    device_id: Optional[str] = None
    if_index: Optional[int] = None
    if_name: str = ""
    sources: List[AggSource] = []    # aggregate: soma destas interfaces
    capacity_mbps: Optional[int] = None
    size: str = "full"               # full | half
    rx_warn_dbm: Optional[float] = None   # óptica: abaixo disso = atenção
    rx_crit_dbm: Optional[float] = None   # óptica: abaixo disso = crítico


class DashboardCreate(BaseModel):
    name: str
    group: str = "Geral"


class DashboardUpdate(BaseModel):
    name: str
    group: str = "Geral"
    widgets: List[DashboardWidget] = []


class OpticsSettings(BaseModel):
    optics_enabled: bool = True
    optics_interval_sec: int = 300
    optics_commands: Dict[str, List[str]] = {}


class OpticsTestPayload(BaseModel):
    if_index: int
    if_name: str


class MonitoredIface(BaseModel):
    index: int
    name: str = ""
    alias: str = ""


class DeviceMonitorPayload(BaseModel):
    interfaces: List[MonitoredIface] = []


class BackupIdsPayload(BaseModel):
    ids: List[str]


class BackupCleanupPayload(BaseModel):
    older_than_days: Optional[int] = None   # apaga backups com mais de N dias
    delete_unchanged: bool = False          # apaga versões idênticas à anterior
    delete_failed: bool = False             # apaga tentativas que falharam
    keep_last: int = 3                      # sempre mantém os N backups OK mais recentes de cada equipamento
    device_ids: Optional[List[str]] = None  # None = todos os equipamentos do usuário
    include_orphans: bool = False           # admin: apaga backups de equipamentos que não existem mais
    dry_run: bool = True                    # True = só calcula o que seria apagado


class BackupRunPayload(BaseModel):
    device_ids: Optional[List[str]] = None
