// Módulos que o administrador libera por usuário (o servidor aplica a mesma regra em cada chamada).
// Sem lista no usuário = todos os módulos. Administrador sempre tem tudo; o perfil View tem regra própria.
export const MODULES = [
  { key: "incidents", label: "Incidentes", path: "/incidents", desc: "alarmes da rede (Zabbix, LibreNMS, BastiON) e incidentes de segurança do SOC; reconhecer e resolver" },
  { key: "ipam", label: "Inventário e IPAM", path: "/ipam", desc: "prefixos, IPs em uso, blocos livres, inventário e NetBox" },
  { key: "compliance", label: "Conformidade", path: "/compliance", desc: "regras de configuração e inventário de firmware" },
  { key: "iplog", label: "Registro de IPs", path: "/acesso/ips", desc: "quem estava com cada IP (BNG) e porta do CGNAT, por data e hora; toda busca fica registrada" },
  { key: "gpon", label: "Rede de Acesso (GPON e Ficha do cliente)", path: "/gpon", desc: "sinal e estado das ONUs, queda em massa, ficha do cliente com diagnóstico (OLT + PPPoE)" },
  { key: "bgpmon", label: "Monitor BGP", path: "/bgp-monitor", desc: "sessões BGP e sequestro/vazamento dos prefixos" },
  { key: "bgpdoc", label: "Documentação BGP", path: "/bgp-doc", desc: "grupos, communities, prefixos, pares e config BGP padrão" },
  { key: "avail", label: "Mapa de disponibilidade", path: "/disponibilidade", desc: "mapas e submapas que ficam vermelhos quando o equipamento para de responder ao ping" },
  { key: "maint", label: "Janelas de manutenção", path: "/maint", desc: "manutenção programada com pré/pós-check" },
  { key: "sla", label: "SLA e disponibilidade", path: "/sla", desc: "disponibilidade por enlace/POP/cliente e relatório mensal" },
  { key: "probes", label: "Sondas ativas", path: "/probes", desc: "ping, DNS, HTTP e TCP do servidor e dos jumps" },
  { key: "opspanel", label: "Painéis de operação", path: "/paineis", desc: "telas do NOC com BNG, OLTs/PONs, incidentes, equipamentos e tráfego; link público para TV" },
  { key: "cameras", label: "Câmeras com IA", path: "/cameras", desc: "câmeras RTSP, pessoa passando ou parada, aviso no Telegram com foto" },
  { key: "nas", label: "Servidores NAS", path: "/nas", desc: "Debian virando NAS: RAID, pastas SMB/NFS/FTP/SFTP, iSCSI, usuários, saúde dos HDs e limpeza" },
  { key: "virt", label: "Virtualização", path: "/virt", desc: "Proxmox e VMware ESXi/vCenter: hosts, VMs, storage, alarmes e ações" },
  { key: "logs", label: "Syslog e Traps", path: "/logs", desc: "logs e traps SNMP; regras que abrem incidentes" },
  { key: "devices", label: "Equipamentos", path: "/devices", desc: "cadastrar, editar, importar e testar" },
  { key: "terminal", label: "Terminal SSH", path: "/terminal", desc: "abrir sessão SSH/Telnet" },
  { key: "web", label: "Acesso Web", path: "/web", desc: "abrir a página web dos equipamentos" },
  { key: "winbox", label: "Winbox", path: "/winbox", desc: "túnel do Winbox até os MikroTik (jump servers)" },
  { key: "rdp", label: "Área de Trabalho Remota", path: "/rdp", desc: "sessões RDP (Windows) pelo navegador" },
  { key: "remote", label: "Acesso Remoto", path: "/remote", desc: "computadores Windows pelo agente do BastiON (estilo AnyDesk)" },
  { key: "status", label: "Status para o atendimento", path: "/status", desc: "ocorrências com clientes afetados, região, causa e previsão" },
  { key: "capacity", label: "Capacidade e 95º percentil", path: "/capacidade", desc: "quando enlaces/PONs/BNGs enchem e 95º de trânsito e dedicados" },
  { key: "infra", label: "Infraestrutura dos POPs", path: "/pops", desc: "nobreak, retificador e sensores por SNMP" },
  { key: "iperf", label: "Teste de banda (iperf3)", path: "/banda", desc: "banda entre BastiON, jumps e POPs, com agendamento" },
  { key: "mac", label: "Rastreio de MAC/IP", path: "/mac", desc: "onde está um MAC/IP, IP duplicado, MAC trocando de porta" },
  { key: "fiber", label: "Rompimento de fibra", path: "/fibra", desc: "ponto provável do rompimento pelo OTDR na rota do KMZ" },
  { key: "prov", label: "Provisionamento L2/L3", path: "/provisionamento", desc: "VPWS/VPLS/L3VPN nos PEs com desfazer automático" },
  { key: "noccmd", label: "Comandos de NOC", path: "/comandos", desc: "/resumo, /quedas, /caixa… no app, no Telegram e no Google Chat" },
  { key: "mtr", label: "MTR", path: "/mtr", desc: "rota e perda salto a salto (estilo WinMTR) do BastiON, de VPN ou de jump" },
  { key: "dwdm", label: "DWDM", path: "/dwdm", desc: "placas DWDM: potência por porta, histórico e alarmes; link sem login" },
  { key: "maps", label: "Mapas de rede", path: "/maps", desc: "mapas, tráfego, alarmes e análise" },
  { key: "te", label: "Engenharia de tráfego", path: "/te", desc: "OSPF/SPF, LSP (CSPF), simulação e otimização de custos" },
  { key: "dashboards", label: "Dashboards", path: "/dashboards", desc: "consumo e sinal óptico" },
  { key: "flow", label: "Análise de Flow", path: "/flow", desc: "tráfego por AS/IP, ataques, mitigação" },
  { key: "batch", label: "Execução em Lote", path: "/batch", desc: "comandos em vários equipamentos" },
  { key: "lg", label: "Looking Glass", path: "/lg", desc: "ping, traceroute e rota BGP" },
  { key: "rpki", label: "RPKI", path: "/rpki", desc: "ROAs e certificação dos ASNs" },
  { key: "oltgen", label: "Scripts de OLT", path: "/olt-script", desc: "scripts de OLT ZTE e Huawei" },
  { key: "agents", label: "Agentes Remotos", path: "/agents", desc: "jump hosts, túneis e VPNs" },
  { key: "sshkey", label: "Chave SSH Global", path: "/ssh-key", desc: "chave e credencial padrão" },
  { key: "sessions", label: "Histórico", path: "/sessions", desc: "sessões e comandos executados" },
  { key: "backups", label: "Backups", path: "/backups", desc: "configurações, comparação e busca" },
  { key: "assistant", label: "Assistente IA", path: null, desc: "chat e voz (consulta e propõe comandos)" },
];
export const ALL_KEYS = MODULES.map(m => m.key);
export const PATH_MODULE = { ...Object.fromEntries(MODULES.filter(m => m.path).map(m => [m.path, m.key])), "/soc/incidents": "incidents", "/kmz": "maps", "/acesso/cliente": "gpon", "/backbone": "te" };

// combinações prontas para começar
export const PRESETS = [
  { label: "Tudo", keys: null },
  { label: "Só monitoramento", keys: ["maps", "dashboards", "flow", "lg"] },
  { label: "Só acesso aos equipamentos", keys: ["terminal", "web", "rdp"] },
  { label: "Operação (terminal, lote, backups)", keys: ["terminal", "web", "batch", "backups", "sessions"] },
];

export function canUse(user, key) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.role === "viewer") return key === "maps" || key === "dashboards";
  return !Array.isArray(user.modules) || user.modules.includes(key);
}

/** Texto curto para a lista de usuários. */
export function modulesSummary(u) {
  if (u.role !== "operator" || !Array.isArray(u.modules)) return "";
  if (u.modules.length === 0) return "só o Painel NOC";
  if (u.modules.length === ALL_KEYS.length) return "";
  const names = MODULES.filter(m => u.modules.includes(m.key)).map(m => m.label);
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} +${names.length - 3}`;
}
