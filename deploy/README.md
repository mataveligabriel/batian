# SSH Bastion Central — Guia de Produção (VPS próprio)

## Instalação rápida (máquina do zero, Debian/Ubuntu, como root)
```bash
curl -fsSL https://raw.githubusercontent.com/mataveligabriel/batian/main/deploy/install.sh | bash
```
O script instala Docker, libera o firewall, clona o repositório em `/opt/bastion`, pergunta domínio/IP e
credenciais do admin, gera o `.env` e sobe tudo. Para atualizar após qualquer alteração no código:
```bash
bash /opt/bastion/deploy/update.sh
```

---

O Bastion precisa rodar num servidor **com IP público e sshd acessível**, porque os agentes
(sua máquina com FortiClient, filiais etc.) abrem túneis SSH reversos até ele. Hospedagens
serverless/containers gerenciados não recebem SSH de entrada — use um VPS (Ubuntu 22.04/24.04,
1 vCPU / 2 GB já atende centenas de devices).

## 1. Pré-requisitos no VPS
**Ubuntu 22.04/24.04**
```bash
apt update && apt install -y docker.io docker-compose-v2 git curl
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable
```
**Debian 11/12**
```bash
apt update && apt install -y ca-certificates curl gnupg git ufw
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt update && apt install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable
```
No Debian 11, confira se `/etc/ssh/sshd_config` contém `Include /etc/ssh/sshd_config.d/*.conf` (o script de preparação do Bastion depende disso).
- DNS: aponte `bastion.seudominio.com` (A) para o IP do VPS (HTTPS automático via Let's Encrypt).
- Sem domínio? Use o IP em `BASTION_DOMAIN=http://IP_DO_VPS` e `PUBLIC_URL=http://IP_DO_VPS` (sem TLS).

## 2. Código e configuração
```bash
git clone <SEU_REPO> /opt/bastion && cd /opt/bastion/deploy
cp env.example .env
nano .env        # PUBLIC_URL, BASTION_DOMAIN, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, CORS_ORIGINS
```
Gere o segredo: `openssl rand -hex 32`.

## 3. Subir
```bash
docker compose up -d --build
docker compose logs -f backend      # aguarde "Application startup complete"
```
Acesse `https://bastion.seudominio.com` e faça login com ADMIN_EMAIL / ADMIN_PASSWORD.

O backend roda em `network_mode: host` de propósito: assim ele alcança `127.0.0.1:<porta_do_tunel>`,
onde o sshd do VPS entrega os túneis reversos dos agentes.

## 4. Preparar o Bastion para receber os agentes (uma vez)
1. No painel → **Agentes** → **Configurar Bastion**: preencha host público (`bastion.seudominio.com`),
   porta SSH do VPS (22) e usuário dos túneis (`bastion`). Salve.
2. Copie o **script de preparação** exibido e rode como root no VPS. Ele:
   - cria o usuário `bastion` sem shell, só com permissão de túnel reverso;
   - sincroniza a cada minuto as chaves públicas dos agentes (`/api/bastion/authorized-keys`).

## 5. Cadastrar a cadeia de saltos
1. **Agentes → Novo Agente**, modo **Túnel reverso**: `gw-minha-maquina` (usuário = seu usuário local,
   porta SSH local 22). Salve → **Instalar** → copie o script (Linux/macOS ou Windows) e rode na
   sua máquina. Em ~1 min o card fica **online**.
2. **Novo Agente**, modo **Direto**: `jump-vpn` com o IP do jump host da VPN, usuário/senha ou chave,
   **agente pai = gw-minha-maquina**. Clique **Testar SSH** → deve mostrar `gw-minha-maquina → jump-vpn`.
   O botão **Terminal** do card (só administrador) abre um shell SSH no próprio jump, como uma aba do Terminal, pela
   mesma cadeia (chave do BastiON ou senha do agente). Útil para instalar o `snmp`, testar ping/rota e ver logs; a sessão
   aparece em **Sessões** e é gravada como as dos equipamentos.
3. **Equipamentos → Importar CSV** (modelo disponível no botão "Baixar modelo") com a coluna
   `agent=jump-vpn`, tipo (`cisco`, `huawei`, `mikrotik`, ...) e credenciais — ou deixe a senha vazia
   e configure a **senha padrão RADIUS/TACACS** em **Chave SSH Global**.

## 6. Operação
- Atualizar: `cd /opt/bastion && git pull && cd deploy && docker compose up -d --build`
- Backup do Mongo: `docker compose exec mongo mongodump --archive > backup-$(date +%F).archive`
- Logs: `docker compose logs -f backend`
- Requisitos na máquina-agente: servidor SSH ativo (Windows: recurso "Servidor OpenSSH";
  Linux: `openssh-server`; macOS: Login Remoto) e acesso de saída à porta 22 do VPS.

## 7. Assistente IA no Telegram (Claude)
Operar os equipamentos conversando com o bot do Telegram ("em quais PONs está a ONU de MAC X?",
"mostra os peers BGP da borda Y", "desativa a GE0/0/5 do switch Z").

1. Crie uma chave em https://console.anthropic.com (**API Keys**) e coloque créditos na conta — o uso
   da API é cobrado à parte, por tokens (o consumo do mês aparece no card).
2. **Automação → Notificações**: token do bot (via @BotFather) já configurado.
3. **Automação → Assistente IA**: cole a chave, escolha o modelo, ative e clique **Testar Claude**.
4. Cada pessoa manda `/id` para o bot; cadastre o ID dela vinculado a um usuário do Bastion. Ela só
   enxerga os equipamentos desse usuário.
5. Segurança: comandos de leitura (`show`, `display`, `ping`, Mikrotik `print`…) rodam direto;
   o backend recusa qualquer outro comando fora de uma **proposta**, que só executa após o clique em
   **✅ Confirmar** por quem pediu (válida por 15 min, uma única vez). Tudo fica em
   **Automação → Últimas ações do assistente** e no **Histórico**. "Permitir alterações" desligado = só consultas.
6. O VPS precisa de saída HTTPS para `api.anthropic.com` e `api.telegram.org`. O bot usa long polling
   (não precisa de webhook nem de porta aberta) — não use o mesmo token em outro sistema com webhook.

## 8. Mapas de rede (weathermap) e alarmes de interface
Menu **Mapas de rede**: crie vários mapas (backbone, POPs…), arraste os equipamentos, ligue-os escolhendo as
interfaces e veja o tráfego ao vivo (cor = utilização). Aba **Alarmes de interface**: marque as interfaces
importantes; queda/volta vai para o Telegram de **Automação → Notificações**.

- Tráfego e status vêm por **SNMP v2c** (contadores 64 bits). Informe a community no equipamento
  (Equipamentos → editar → *SNMP community*) ou uma padrão em **Mapas → Configurações**.
- **Acesso direto:** libere SNMP (UDP 161) no equipamento para o IP do servidor Bastion.
- **Equipamento atrás de agente:** SNMP é UDP e não passa no túnel SSH — o Bastion roda o `snmpget` no próprio
  agente. Instale no agente: `sudo apt install snmp` e libere o SNMP do equipamento para o IP do agente.
- O Bastion lê só as interfaces usadas nos mapas e as marcadas para alarme (padrão: a cada 30 s).
  O histórico fica 48 h no Mongo e é apagado sozinho.

## 9. Dashboards (consumo) e sinal óptico por lane
Menu **Dashboards**: crie grupos (ex.: *Borda*, *Clientes*) com vários dashboards. Cada gráfico pode ser:
- **Tráfego**: consumo atual de entrada/saída em destaque, % da capacidade (contratada ou da porta), p95 e pico
  do período, gráfico de 1h a 30 dias (pontos agregados automaticamente).
- **Sinal óptico**: RX/TX de cada lane (interfaces 40G/100G têm 4 lanes), com limites de atenção/crítico.

A óptica é lida pela **CLI via SSH** (funciona atrás de agente) a cada 5 min, nas interfaces dos links dos
mapas e dos gráficos ópticos. Os comandos por fabricante ficam em **Dashboards → Configurações da óptica**;
o botão **Testar leitura** mostra a saída bruta para ajustar ao seu firmware.
O histórico (tráfego e óptica) é guardado por 7 dias por padrão — ajuste em **Mapas → Configurações**.

## 10. App no celular (PWA) e notificações dos alarmes
O Bastion pode ser instalado no celular como um app, sem loja:
- **iPhone/iPad (Safari):** abra o endereço do Bastion → **Compartilhar** → **Adicionar à Tela de Início**.
- **Android (Chrome):** menu ⋮ → **Instalar app**.

Abrindo pelo ícone ele fica em tela cheia, com menu em gaveta, mapas com toque (arrastar e pinça para zoom),
dashboards em uma coluna e o terminal com uma barra de teclas extra (Esc, Tab, setas, Ctrl+C/Z/D…).

**Alarmes no celular (push):** no menu lateral, toque em **Alertas neste aparelho**. Cada usuário ativa nos
aparelhos que quiser; os alarmes de interface e de equipamento chegam como notificação (junto do Telegram).
Tocar no alarme abre o mapa. No iPhone é preciso iOS 16.4+ e ativar **pelo app instalado** (não pelo Safari).

⚠ **Push e instalação completa exigem HTTPS.** Acessando por `http://IP` o app funciona, mas sem notificações.
Para ter HTTPS (certificado grátis e automático do Let's Encrypt):

1. Crie um nome apontando para o IP do VPS — um subdomínio do seu próprio domínio (registro **A**
   `bastion.suaempresa.com.br → IP_DO_VPS`) ou, sem mexer em DNS, use o `sslip.io`:
   `IP-COM-TRACOS.sslip.io` (ex.: IP `x.x.x.x` → `x-x-x-x.sslip.io`).
2. No servidor, edite `/opt/bastion/deploy/.env`:
   ```
   BASTION_DOMAIN=x-x-x-x.sslip.io
   BASTION_ALT=http://x.x.x.x
   PUBLIC_URL=https://x-x-x-x.sslip.io
   CORS_ORIGINS=https://x-x-x-x.sslip.io,http://x.x.x.x
   ```
   `BASTION_ALT` mantém o acesso antigo por IP funcionando (app do Windows) enquanto você migra.
3. Portas **80 e 443** liberadas no firewall/VPS e rode `bash /opt/bastion/deploy/update.sh`.
   Em ~1 minuto o Caddy emite o certificado; acesse `https://…` e instale no celular por esse endereço.
4. No app do Windows: menu **Bastion → Alterar servidor…** e informe o endereço `https://…`.

## 11. Usuários, perfil View e envio de itens
**Papéis:** *Administrador* (gerencia usuários e configurações), *Operador* (acesso completo aos próprios
equipamentos) e **View** — só **Painel NOC, Dashboards e Mapas**, em modo leitura. O View não abre terminal,
não vê senhas nem outros menus; o bloqueio é feito no servidor (qualquer outra rota responde 403).

- **Liberar o que o View enxerga:** *Usuários → Acesso* (na linha do usuário View) → marque mapas e dashboards
  de qualquer usuário. Ele vê ao vivo, sem cópia: o que você mudar no mapa aparece para ele.
- **Enviar equipamentos, mapas e dashboards:** selecione equipamentos em *Equipamentos → Enviar para usuário*,
  ou use **Enviar** em Mapas/Dashboards, ou *Usuários → Transferir* (admin: enviar para o usuário ou trazer dele).
  É uma **cópia**: mapas e dashboards levam os equipamentos que usam (e a cadeia de agentes); equipamento que o
  destino já tem com o mesmo IP:porta é reaproveitado. Operadores podem enviar para o administrador.
- **Painel NOC:** cada usuário escolhe quais mapas e dashboards aparecem no painel (botão *Escolher painéis*),
  com abas, rotação automática e tela cheia para a TV do NOC.

## 12. Análise de rede (experimental)
Em **Mapas → Analisar**, o Bastion lê por SNMP cada equipamento do mapa e gera um diagnóstico com relatório:
- **OSPF:** custo de cada ponta do enlace (mostrado no mapa), custo × banda (a referência que a sua rede usa é
  descoberta sozinha), custo assimétrico, enlaces paralelos sem ECMP, área/tipo de rede/timers/MTU divergentes,
  adjacência que não chega a FULL, router-ID duplicado, todos os custos = 1 (referência padrão de 100 Mbps).
- **BGP:** sessões caídas (com o último erro: hold timer, AS errado, limite de prefixos…), reiniciadas há pouco, instáveis.
- **Interfaces:** erros e descartes por segundo (duas leituras), interfaces descritas que estão DOWN, enlaces acima de 70/90%,
  lanes ópticas apagadas ou desbalanceadas.
- **Cenários:** para cada enlace, quem fica isolado se ele cair (ponto único de falha) e qual enlace congestiona com o
  tráfego desviado; equipamentos que são ponto único de falha. Clicando no mapa dá para **simular** queda de enlace,
  parada de equipamento ou **outro custo OSPF** e ver para onde vai o tráfego.
- **MPLS (pela CLI, via SSH):** enlace OSPF **sem LDP** (buraco negro para as VPNs — crítico se carrega tráfego,
  atenção se é reserva), sessão LDP entre as pontas de cada enlace, sessões LDP caídas, e o cenário "se o enlace X
  cair, o tráfego passa por um enlace sem LDP e as VPNs param". Serviços: **VPWS/l2vc** (VC down, separando AC do
  cliente caído de PW caído; VC configurado só de um lado), **VPLS/VSI** (down ou com PW down), **L3VPN**
  (vpn-instance/VRF sem rotas) e **MP-BGP VPNv4** caído ou sem rotas.
  Comandos padrão para Huawei, Juniper, Cisco (IOS/XE/XR), Datacom DMOS e ZTE — editáveis em
  *Analisar → opções → comandos MPLS por fabricante*, com botão **Testar** que mostra a saída real do equipamento
  (útil para ajustar DMOS/ZTE e firmwares diferentes). A saída bruta de cada análise fica guardada ("ver saída da CLI").
- **Relatório:** botão *Relatório* baixa um HTML completo (abre em qualquer navegador; Ctrl+P salva em PDF).

Sem custo: usa só SNMP v2c com MIBs padrão (OSPF-MIB, BGP4-MIB, IF-MIB, IP-MIB) e nada é alterado nos equipamentos.
Limitações desta versão: BGP4-MIB traz só sessões IPv4 da instância principal (IPv6/VPN e contagem de prefixos
dependem de MIB do fabricante); OSPFv3 não entra; no Huawei com mais de um processo OSPF, o SNMP mostra o processo
ligado com `ospf mib-binding <processo>`. A estimativa de carga nos cenários é de 1ª ordem (sem NetFlow).

## 13. Análise de Flow (NetFlow v5/v9, IPFIX e sFlow)
Menu **Análise de Flow** (abaixo de Dashboards). Um coletor próprio (container `flow`, sem custo de licença) recebe
os flows dos roteadores, e a tela mostra gráficos no estilo Kentik/Akvorado:
- **Explorar:** escolha as interfaces (trânsitos, PNI, IX, CDN…) e agrupe por interface, AS de origem/destino,
  prefixo, IP, protocolo, porta, interface par ou conteúdo. Filtro por ASN, porta ou **blocos de IP** (com a opção
  "somar por bloco" para ver quanto cada bloco seu usa naquele trânsito). Tabela com média, p95, máximo e participação.
- **Conteúdos:** cadastre um conteúdo com ASNs + blocos (ex.: Google = AS15169/36040 + o bloco do cache GGC) e veja,
  interface por interface, quanto dele entra por **PNI × trânsito × IX** (conta exata, minuto a minuto). Há sugestões
  prontas (Google, Meta, Netflix, Akamai, Cloudflare, Amazon, Microsoft, TikTok…) e a busca "IP → AS e bloco".
  A conta exata começa quando o conteúdo é criado; para o período anterior use **Por AS (histórico)**.
- **Ataques:** detector de DDoS por IP de destino (média de 30 s): volume (pps/bps), **amplificação** (NTP, DNS,
  SSDP, Memcached, CLDAP… com limite próprio, bem menor) e **SYN flood**. Classifica o tipo, mostra AS de origem,
  portas e por onde entrou, e manda alerta (Telegram/webhook/push do app) no início e no fim.
- **Configuração:** exportadores vistos (tipo, amostragem, pacotes/s, erros), prefixos próprios (para o detector),
  IPs ignorados (ex.: pool CGNAT de alto volume), limites, retenção e a base IP→ASN.

### Como ligar
1. `update.sh` já sobe o novo container `flow` (e aumenta o buffer UDP do Linux).
2. Libere o UDP **só para os roteadores** (o `install.sh` deixa o firewall fechado):
   ```bash
   ufw allow from IP_DO_ROTEADOR to any port 2055 proto udp   # NetFlow v5/v9 e IPFIX
   ufw allow from IP_DO_ROTEADOR to any port 6343 proto udp   # sFlow
   ```
3. Em **Análise de Flow → Configuração**, clique em **Atualizar base de ASN** (iptoasn.com, domínio público; se o
   servidor não acessa a internet, baixe `ip2asn-combined.tsv.gz` em outro PC e use **Enviar arquivo**). Cadastre
   os **prefixos próprios** para o detector de ataques.
4. Configure o roteador (abaixo). Em **Interfaces**, escolha o equipamento: as interfaces que já estão mandando flow
   aparecem marcadas como *flow ativo*; marque trânsitos/PNI/IX e dê um papel e um nome.

Regras que evitam números errados: *active timeout* de 60 s (1 min), *inactive* de 15 s; amostragem **na entrada**
das interfaces externas (o Bastion calcula a saída pela interface de saída do flow, igual ao Akvorado). Se o roteador
também amostra na saída e informa a direção (campo 61 do v9/IPFIX), o Bastion percebe e conta cada ponto uma vez.
A taxa de amostragem vem do próprio flow (cabeçalho do v5, *options* do v9/IPFIX, sFlow); se o seu equipamento não
informar, coloque a **taxa fixa por exportador** na Configuração. O "exportador" é o IP de origem dos pacotes (use a
loopback como origem e, se for diferente do IP de gerência cadastrado, informe-o ao escolher as interfaces).

### Huawei (NetStream v9)
```
ip netstream sampler fix-packets 1000 inbound
ip netstream export version 9 origin-as
ip netstream export source x.x.x.x
ip netstream export host IP_DO_BASTION 2055
ip netstream timeout active 1
ip netstream timeout inactive 15
interface 100GE0/0/1
 ip netstream inbound
```
NE40E/ME60: em cada placa, `slot N` → `ip netstream sampler to slot self`. IPv6: os mesmos comandos com `ipv6 netstream`.

### Juniper MX (inline-jflow, IPFIX)
```
set chassis fpc 0 sampling-instance BASTION
set services flow-monitoring version-ipfix template V4 ipv4-template
set services flow-monitoring version-ipfix template V4 flow-active-timeout 60
set services flow-monitoring version-ipfix template V4 flow-inactive-timeout 15
set services flow-monitoring version-ipfix template V6 ipv6-template
set services flow-monitoring version-ipfix template V6 flow-active-timeout 60
set services flow-monitoring version-ipfix template V6 flow-inactive-timeout 15
set forwarding-options sampling instance BASTION input rate 1000
set forwarding-options sampling instance BASTION family inet output flow-server IP_DO_BASTION port 2055 version-ipfix template V4
set forwarding-options sampling instance BASTION family inet output inline-jflow source-address x.x.x.x
set forwarding-options sampling instance BASTION family inet6 output flow-server IP_DO_BASTION port 2055 version-ipfix template V6
set forwarding-options sampling instance BASTION family inet6 output inline-jflow source-address x.x.x.x
set interfaces xe-0/0/1 unit 0 family inet sampling input
set interfaces xe-0/0/1 unit 0 family inet6 sampling input
```
No Juniper o ifIndex do flow é o da **unidade lógica** (xe-0/0/1.0): escolha a unidade na lista de interfaces.

### Cisco IOS-XE (Flexible NetFlow v9)
```
flow record BASTION
 match ipv4 source address
 match ipv4 destination address
 match ipv4 protocol
 match transport source-port
 match transport destination-port
 match interface input
 match flow direction
 collect interface output
 collect transport tcp flags
 collect routing source as
 collect routing destination as
 collect counter bytes long
 collect counter packets long
flow exporter BASTION
 destination IP_DO_BASTION
 source Loopback0
 transport udp 2055
 option sampler-table
flow monitor BASTION
 exporter BASTION
 record BASTION
 cache timeout active 60
sampler S1000
 mode random 1 out-of 1000
interface TenGigabitEthernet0/0/1
 ip flow monitor BASTION sampler S1000 input
```
IOS-XR: `flow exporter-map` (version v9, `options sampler-table`, transport udp 2055), `flow monitor-map` com
`record ipv4` e `cache timeout active 60`, `sampler-map` `random 1 out-of 1000` e na interface
`flow ipv4 monitor MAPA sampler S1000 ingress`.

### Datacom DMOS e ZTE
DMOS: use **sFlow** (coletor = IP do Bastion, porta 6343, agente = loopback, taxa 1:1000 a 1:4096 nas interfaces
externas). ZTE ZXR10: NetFlow v9 ou IPFIX para a porta 2055 com a mesma lógica (amostragem na entrada, timeout ativo
de 60 s). A sintaxe muda entre versões de firmware — confira no `?` do equipamento; a tela de Configuração mostra na
hora se o exportador chegou, o tipo e a taxa de amostragem lida.

Capacidade: o coletor processa ~40 mil flows/s por núcleo (com amostragem 1:1000 isso cobre centenas de Gb/s).
Armazenamento: totais por minuto e detalhes de 5 min por 7 dias (ajustável) e a junção por hora por 90 dias.
Limitação desta versão: nos detalhes cada dimensão é guardada separada (top-K), então dá para filtrar AS **ou**
prefixo **ou** porta de cada vez; para cruzar AS + bloco com precisão, cadastre um **Conteúdo**.

## 14. Assistente no sistema (chat) — com opção grátis
Botão **Assistente** no canto inferior direito de qualquer tela (admin e operador; o perfil View não vê). Você pede em
português e ele consulta os seus equipamentos:
- **interfaces** (SNMP): estado, velocidade e tráfego medido na hora — "quais interfaces estão down no S5732-Caxixe?";
- **BGP** (SNMP): sessões, AS, há quanto tempo estão de pé, último erro — "e o BGP da BORDA?";
- **sinal óptico** por lane (CLI) — "qual o sinal da 100GE0/0/1 da BORDA?";
- **Flow**: quem está consumindo cada trânsito/PNI e ataques em andamento — "o que está enchendo o trânsito A?";
- qualquer `display`/`show` (só leitura) e o último backup de configuração.

**Alterações** (desativar/ativar porta, BGP, ONU…) viram um cartão com os comandos exatos, o risco e como desfazer;
só executam quando você clica em **Confirmar e executar** (vale 15 min, uma vez só, só para quem pediu). Depois o assistente
confere o resultado. Tudo fica em Histórico e em Automação → Assistente IA → últimas ações.

Configuração em **Automação → Assistente IA** — escolha o provedor do modelo:
- **Groq** (grátis para começar, recomendado para testar): chave em console.groq.com, sem cartão. Modelo padrão
  `openai/gpt-oss-120b`; o botão **Listar** mostra os modelos disponíveis na sua conta.
- **Google Gemini** (grátis para começar): chave em aistudio.google.com. No plano grátis o Google pode usar as conversas
  para melhorar os modelos — evite colar senhas.
- **Ollama no próprio servidor** (grátis e nada sai da rede):
  ```bash
  cd /opt/bastion/deploy
  docker compose --profile ollama up -d
  docker compose exec ollama ollama pull qwen2.5:7b
  ```
  Sem GPU as respostas demoram e modelos de 7-8B erram mais nas ferramentas; com 16 GB de RAM dá para `qwen2.5:14b`.
- **Claude** (pago, o mais capaz com ferramentas) ou qualquer API compatível com OpenAI (OpenRouter etc.).

Os planos grátis têm limite de requisições por minuto e por dia: se estourar, o chat avisa quanto tempo esperar.
O mesmo assistente continua disponível no Telegram (chave "Bot do Telegram").

## 15. VPN FortiGate (SSL-VPN) no servidor — jumps sem depender do seu PC
Para jumps que só respondem dentro de uma VPN Fortinet: o Bastion conecta a VPN no próprio servidor (openfortivpn, código
aberto) e você só digita o **token** no sistema quando for conectar.

1. Ative o serviço (uma vez), no servidor:
   ```bash
   cd /opt/bastion/deploy
   echo "COMPOSE_PROFILES=vpn" >> .env        # se já tiver (ex.: ollama): COMPOSE_PROFILES=vpn,ollama
   sudo bash update.sh                         # prepara o /dev/ppp e sobe o container "vpn"
   ```
   Precisa de VPS KVM/VMware (em OpenVZ/LXC o /dev/ppp não existe e o update avisa).
2. **Agentes Remotos → VPNs no servidor → Nova VPN**: gateway e porta (os mesmos do "Gateway remoto" do FortiClient,
   geralmente 443 ou 10443), usuário e senha (guardada criptografada).
3. Edite cada jump (ex.: jumpALT, JumpSempre): **Precisa de VPN no servidor = VPNJVE** e **Agente pai = Nenhum**.
4. Clique em **Conectar** (ou no indicador "VPN" no menu lateral). Token de app/FortiToken: digite antes de conectar.
   **Token por e-mail ou SMS: deixe em branco e clique em Conectar** — o FortiGate envia o código e o campo aparece no Bastion.
   Na primeira vez o Bastion mostra a impressão digital do certificado do gateway: confira e clique em **Confiar**.

Só os IPs dos agentes marcados (e as redes extras que você cadastrar) entram no túnel; a rota padrão do servidor nunca muda.
O token é usado uma vez e não é guardado. Enquanto a VPN estiver desconectada, conectar num equipamento atrás desses jumps
mostra "VPN desconectada — conecte informando o token". Se o túnel cair (ex.: tempo máximo de sessão do FortiGate),
chega alerta no Telegram/app e é só digitar um token novo.

## 16. Backup e restauração do Bastion

O backup leva o banco inteiro (equipamentos, usuários, backups de config, mapas, flow, conversas do assistente),
o `deploy/.env` e os certificados do Caddy. O código já está no GitHub; o arquivo guarda o commit em uso.

```bash
sudo bash /opt/bastion/deploy/backup.sh              # tudo
sudo bash /opt/bastion/deploy/backup.sh --sem-flow   # sem o histórico de flow (bem menor)
```

Gera `/opt/bastion-backups/bastion-AAAAMMDD-HHMMSS.tar.gz` (só o root lê) e mantém os 14 últimos (`KEEP=30` muda).

**O `.env` tem o `JWT_SECRET`, que criptografa as senhas dos equipamentos.** Sem ele o backup restaura tudo,
mas as senhas não abrem. Por isso o arquivo é sensível: copie para fora do servidor, em local protegido.

Backup diário às 03:10 (`sudo crontab -e`):
```
10 3 * * * bash /opt/bastion/deploy/backup.sh >> /var/log/bastion-backup.log 2>&1
```

Restaurar (no mesmo servidor ou num novo, depois do `install.sh`):
```bash
sudo bash /opt/bastion/deploy/restore.sh /opt/bastion-backups/bastion-....tar.gz            # mantém o .env atual
sudo bash /opt/bastion/deploy/restore.sh /opt/bastion-backups/bastion-....tar.gz --com-env  # usa o .env do backup
```
O restore pede que você digite `RESTAURAR`, para os serviços, troca o banco e sobe tudo de novo.

## 17. Busca em todas as configs e alerta de configuração alterada

**Backups → Buscar nas configs** procura no último backup de cada equipamento seu: VLAN, IP, peer, VSI, VRF,
nome de cliente. Para cada linha mostra o bloco em que ela está (ex.: `bgp 65000 › ipv4-family vpn-instance IX`)
e, ao clicar, abre a config inteira já na linha.
- **Palavra inteira** (padrão): `1302` não casa `13020` nem `Vlanif1302`; `10.0.0.1` não casa `10.0.0.10`.
- **Trecho**: qualquer pedaço do texto. **Regex**: expressão regular (Python).
- O assistente também usa essa busca ("onde está a VLAN 1302?", "quem tem o peer x.x.x.x?").

**Alerta de configuração alterada** (Automação → Alertas, ligado por padrão): sempre que um backup (o diário ou um
manual) encontra diferença em relação ao anterior, vai para o Telegram/push:
- quantas linhas entraram e saíram, e o trecho do diff;
- quem esteve no equipamento pelo Bastion no período (terminal, lote, assistente) — "ninguém" indica alteração
  feita direto no equipamento; no Junos também aparece o autor do último commit;
- o link abre o diff pronto em Backups.

Linhas que mudam sozinhas a cada coleta (carimbo de hora, "Last configuration was updated at…", `## Last commit`,
cabeçalho do `/export` do MikroTik, `ntp clock-period`) não contam como alteração.

## 18. Login seguro (2FA) e resumo diário

**Verificação em duas etapas (2FA)** — botão **Segurança** no rodapé do menu:
- **Ativar 2FA**: leia o QR code no Google Authenticator / Authy / Microsoft Authenticator e digite o código.
  Aparecem 10 **códigos de recuperação** (cada um entra uma vez, se perder o celular) — guarde.
- A partir daí o login pede senha **e** o código de 6 dígitos.
- **Encerrar outras sessões**: derruba o Bastion aberto em outros computadores/celulares (esta continua).
  Trocar a senha também derruba as outras sessões.
- **Últimos acessos**: data, IP e navegador de cada login (e tentativas recusadas).

Em **Usuários** (admin): coluna 2FA, **Exigir 2FA de todos** (quem não tem é levado à ativação no próximo acesso),
**zerar o 2FA** de alguém que perdeu o celular e a lista das últimas tentativas recusadas.

**Limite de tentativas**: 5 senhas/códigos errados em 15 min bloqueiam aquele e-mail por 15 min (e 20 por IP),
com alerta no Telegram. O IP registrado é o real do cliente (repassado pelo Caddy).

**Resumo diário** (Automação → Notificações, às 8 h por padrão): equipamentos/agentes offline, interfaces
monitoradas caídas e que oscilaram, portas com sinal óptico caindo (média de 24 h ≥ 2 dB pior que a semana
anterior, ou abaixo de −25 dBm), maiores picos de tráfego, ataques DDoS, configs alteradas, falhas de backup,
logins e usuários sem 2FA. **Prévia** mostra o texto na tela; **Enviar agora** manda na hora.

Perdeu o celular **e** os códigos de recuperação, e é o único admin? No servidor:
```bash
cd /opt/bastion/deploy
sudo docker compose exec mongo mongosh bastion --quiet --eval \
  'db.users.updateOne({email:"SEU@EMAIL"},{$set:{totp_enabled:false},$unset:{totp_secret:"",totp_recovery:""}})'
```

## 19. Mitigação de DDoS (blackhole na borda), peering e descoberta de interfaces

### Mitigação — Flow → Mitigação
O Bastion tem um BGP próprio (container `bgp`) que abre iBGP com as suas bordas e anuncia o /32 atacado com
next-hop de descarte (x.x.x.x → NULL0), a community escolhida e **NO_EXPORT** — o descarte é só na sua borda,
nada vai para trânsito/IX.

1. Em **Flow → Configuração**, cadastre os **blocos próprios** (só IP deles pode sofrer blackhole).
2. Em **Flow → Mitigação**: ligue, informe o AS (o mesmo das bordas), o Router-ID (IP do servidor), a community
   (`65535:666`, ou com AS de 4 bytes a forma grande `263009:666:0`) e as bordas. Salve.
3. Copie a **Configuração da borda** (Huawei ou Juniper) e aplique em cada borda. Ela aceita só /32 dos seus
   blocos com essa community e não manda nada para o Bastion (export deny). Libere TCP/179 vindo do servidor.
4. Confira as sessões ficando **Established** e faça um teste com um IP seu que não esteja em uso
   (`display bgp routing-table 177.x.x.x 32` na borda; tem que aparecer com next-hop x.x.x.x).

Para mitigar: botão **Mitigar** no ataque (aba Ataques), no alerta do Telegram (se o bot do assistente estiver
ligado e o seu Telegram liberado) ou **Mitigar IP** na aba Mitigação. Sempre com confirmação e prazo (15 min a 24 h);
sai sozinho no fim. Nunca: IP fora dos seus blocos, bloco inteiro, IPs da lista "nunca fazer blackhole".
Se o container `bgp` parar, a sessão cai e as bordas retiram o blackhole sozinhas.

### Peering — Flow → Peering
ASNs que mais chegam pelos **trânsitos**, quanto já vem por PTT/PNI, onde cada um está (PeeringDB) e os IXs em
comum com o **seu AS** (informe em Configuração). Mostra quanto do trânsito poderia sair e o que fazer
(sessão bilateral, route server, PNI ou programa de cache: GGC, OCA, FNA, AANP…).

### Descoberta de interfaces — Flow → Interfaces → Descobrir interfaces
Lista o que os roteadores já exportam e ainda não está monitorado (acima do mínimo em Mb/s), com nome e descrição
via SNMP e papel sugerido pela descrição (IX, trânsito, CDN, cliente…). Marque e adicione. Com **descoberta
automática** ligada (Configuração), a cada 6 h as interfaces novas com papel claro entram sozinhas e chega um aviso.

## 20. Acesso Web — abrir a página http/https dos equipamentos pelo Bastion

Menu **Acesso Web** (ou o ícone 🌐 na lista de **Equipamentos**): abre a interface web do equipamento (OLT,
switch, rádio, J-Web, Winbox web, etc.) **dentro do app**, pelo mesmo caminho do terminal:
- **Equipamento**: sai pela cadeia de agentes dele (túnel SSH até o agente → equipamento). O endereço sugerido é
  `http://IP/`; os atalhos `https:443`, `http:8080`, `https:8443` trocam a porta. O último endereço usado fica salvo.
- **Endereço por agente**: qualquer URL saindo por um agente escolhido (ex.: a página de um rádio que não está
  cadastrado). Administradores também podem sair **direto do servidor** (endereços do próprio servidor são bloqueados).

Como funciona: cada página aberta ganha uma porta do Bastion (**8090 a 8099**, até 10 ao mesmo tempo) e o site do
equipamento aparece inteiro nessa porta — por isso funciona com telas antigas e modernas sem adaptação.
- Só quem abriu usa a porta (link com token → cookie daquela porta; sem ele a porta responde "Acesso negado").
- Redirecionamento de `http` para `https` do equipamento é seguido sozinho; certificado autoassinado e TLS antigo são aceitos.
- A sessão fecha sozinha após **30 min** sem uso, ou no **X** da aba. Fica registrada em **Histórico** (tipo `web`).

**Liberar as portas** no firewall do servidor (o navegador acessa `IP_DO_BASTION:8090`…):
```bash
sudo ufw allow 8090:8099/tcp        # ou só da rede do NOC: ufw allow from 10.0.0.0/8 to any port 8090:8099 proto tcp
```
Outras portas: `WEB_PROXY_PORTS=9000-9009` no `deploy/.env` (e rode o `update.sh`). Tempo de inatividade:
`WEB_PROXY_IDLE_MIN=30`.

Bastion aberto por **HTTPS** (domínio): o navegador não mostra uma página `http` dentro de outra `https`, então a
página do equipamento abre **numa aba separada** (botão **Abrir**). Por `http://IP:porta` ela aparece dentro do app.

Limitações: páginas que usam WebSocket (raras em equipamentos de rede) não funcionam por aqui; links fixos para
**outro** IP (ex.: a OLT que abre a página de uma ONU em outro endereço) saem do Bastion — abra esse outro endereço
por "Endereço por agente".

## 21. Conversa por voz com o assistente

No chat do assistente, botão **Voz**: abre a tela de conversa. Você fala, o BastiON transcreve, o assistente
(o mesmo provedor do chat — Gemini, Groq, Claude…) consulta os equipamentos e a resposta é **lida em voz alta**.
Depois de falar ele volta a ouvir sozinho; tocar na esfera interrompe a fala. Em ⚙ dá para escolher a voz
(as vozes em português do aparelho) e a velocidade. Alterações de configuração continuam exigindo o clique em
**Confirmar** no cartão da conversa escrita.

- **Ouvir** usa o reconhecimento de fala do navegador (Chrome, Edge ou Safari; precisa de internet).
  **Falar** usa as vozes do próprio aparelho. Não há custo extra nem chave nova.
- O navegador **só libera o microfone em endereço seguro (https)**. Abrindo por `http://IP:porta` a tela explica
  e ainda responde falando ao que for digitado. Para o microfone funcionar:
  - **Teste rápido no PC** (Chrome/Edge): `chrome://flags/#unsafely-treat-insecure-origin-as-secure` → cole
    `http://IP_DO_BASTION:8088` → Enabled → reiniciar o navegador.
  - **Definitivo**: ligar o HTTPS do BastiON — seção 22.
- O app do Windows (Nativefier) não tem reconhecimento de fala: use o Chrome/Edge.

## 22. HTTPS (microfone/voz, Acesso Web dentro do app)

O endereço atual em HTTP continua funcionando igual (inclusive o app do Windows). O HTTPS entra **junto**.
No `deploy/.env` do servidor:

**Só com o IP (sem domínio)**
```
BASTION_HTTPS_HOST=IP_DO_BASTION
```
```bash
sudo ufw allow 8443/tcp && sudo ufw allow 8490:8499/tcp
sudo bash /opt/bastion/deploy/update.sh
```
Acesse `https://IP_DO_BASTION:8443`. O certificado é gerado pelo próprio BastiON (Caddy), então o navegador avisa
uma vez que não o reconhece: **Avançado → continuar**. Daí em diante o microfone (conversa por voz) funciona e o
Acesso Web aparece dentro do app pelas portas 8490–8499 (cada porta do Acesso Web + 400, em HTTPS).
Se a página do equipamento não aparecer dentro do app, use o botão **Nova aba** uma vez e aceite o certificado lá.

**Com domínio** apontando para o servidor (certificado reconhecido, sem aviso — necessário para instalar o app
no celular e receber notificações push):
```
BASTION_HTTPS_HOST=bastion.seudominio.com
BASTION_HTTPS_PORT=443
```
(libere 80 e 443 além de 8490:8499).

Outras portas: `BASTION_HTTPS_PORT=8443`, `WEB_PROXY_TLS_OFFSET=400`. Se a configuração de HTTPS tiver algum erro,
o BastiON sobe só no endereço de sempre e mostra o motivo em `docker compose logs frontend`.

## 23. Backups na nuvem (Google Drive, OneDrive, Dropbox…)

Em **Automação → Backups na nuvem** você escolhe o drive, a pasta e **quais tags** (ex.: GRUPO-X) vão para a nuvem.
Depois de cada backup (o diário e os manuais) o BastiON copia para o drive só o que ainda não foi:

```
gdrive:BastiON/GRUPO/NOME DO EQUIPAMENTO/2026-10-02_03-00-00.cfg
```

- Só **copia**: nunca apaga nada no drive. Por padrão vão as versões em que a configuração mudou (e a primeira
  de cada equipamento); dá para mandar todas.
- Se o envio falhar, sai alerta (Telegram/push), aparece no resumo diário e é tentado de novo no próximo backup.
- As configurações têm senhas e chaves dos equipamentos: use uma pasta que só você acessa.

**Autorizar o drive (uma vez)** — o envio usa o [rclone](https://rclone.org), que já vem no container:
```bash
sudo bash /opt/bastion/deploy/cloud-auth.sh            # Google Drive, com o nome "gdrive"
sudo bash /opt/bastion/deploy/cloud-auth.sh onedrive onedrive   # outro tipo/nome
```
O script pede para você abrir, **no seu PC**, um túnel SSH (`ssh -N -L 53682:127.0.0.1:53682 root@IP_DO_SERVIDOR`)
e mostra um link `http://127.0.0.1:53682/auth?...`. Abra o link no navegador do PC, entre na conta do Google e
clique em Permitir. A autorização fica guardada no servidor (volume `bastion_data`) e sobrevive às atualizações.
No Google Drive o BastiON só enxerga os arquivos que ele mesmo criou.

Depois: Automação → Backups na nuvem → escolha o drive, marque as tags, **Testar acesso**, ligue e **Enviar agora**
(a primeira vez manda o histórico das tags escolhidas).

## 24. Módulos por usuário (o que cada operador pode acessar)

Em **Usuários → Novo usuário / editar**, com o papel **operator**, aparece a lista **Módulos que este usuário acessa**.
Marque só o que ele deve usar; o resto some do menu e a API recusa (erro 403), mesmo que ele digite o endereço na mão.

| Módulo | Libera |
|---|---|
| Equipamentos | cadastrar, editar, importar e testar equipamentos |
| Terminal SSH | abrir sessão SSH/Telnet |
| Acesso Web | abrir a página web dos equipamentos |
| Área de Trabalho Remota | sessões RDP (Windows) pelo navegador |
| Mapas de rede | mapas, tráfego, alarmes e análise |
| Dashboards | consumo e sinal óptico |
| Análise de Flow | tráfego por AS/IP, ataques, mitigação |
| Execução em Lote | comandos em vários equipamentos e scripts |
| Looking Glass | ping, traceroute e rota BGP a partir dos roteadores liberados |
| RPKI | ROAs e certificação dos ASNs gerenciados |
| Agentes Remotos | jump hosts, túneis e VPNs |
| Chave SSH Global | chave e credencial padrão |
| Histórico | sessões e comandos executados |
| Backups | configurações, comparação e busca |
| Assistente IA | chat e voz |

Atalhos prontos: **Tudo**, **Só monitoramento** (mapas, dashboards, flow), **Só acesso aos equipamentos** (terminal, acesso
web) e **Operação** (terminal, lote, backups).

- O **Painel NOC** e a própria conta (senha, 2FA) ficam sempre liberados.
- **admin** acessa tudo; **viewer** continua vendo só os mapas/dashboards liberados para ele. Operadores antigos (sem lista)
  continuam com tudo, até você editar.
- Os módulos limitam **telas e ações**. Os **equipamentos** que o usuário enxerga continuam sendo os dele: para ele usar
  os seus, passe com **Enviar** (ou **Transferir**, na tela de Usuários).
- A mudança vale na hora para a API; o menu dele atualiza ao recarregar a página.

## 25. Looking Glass (interno)

Menu **Looking Glass**: escolha um ou mais roteadores, o tipo de consulta (**Ping**, **Traceroute**, **Rota BGP**,
**Vizinhos BGP**) e o destino. O BastiON entra no roteador, roda o comando do fabricante e mostra a saída. Marcando
mais de um roteador você compara a mesma consulta lado a lado.

- **Configurar** (só admin): marque quais roteadores ficam disponíveis. Enquanto nenhum estiver marcado, a tela fica vazia.
- Quem tem o módulo **Looking Glass** consulta esses roteadores mesmo sem ser dono do equipamento e sem ver IP ou senha.
  Operadores que já têm lista de módulos precisam receber este módulo em **Usuários**.
- Ninguém digita comando: o destino tem de ser um IP, um prefixo (`x.x.x.x/x`, só em Rota BGP) ou um nome
  (`registro.br`, em ping/traceroute). Qualquer outra coisa é recusada.
- Uma consulta por vez em cada roteador, até 20 por minuto por usuário (`LG_PER_MIN`), 90 s por consulta (`LG_TIMEOUT`).
  Tudo fica no **Histórico** com o tipo `lg` e o comando executado.
- O login usado é o cadastrado no equipamento. Para abrir ao público depois, o ideal é um usuário só de leitura no roteador.

**Comandos por fabricante** — em Configurar dá para trocar o modelo de cada consulta (vazio = padrão). Marcadores:
`{target}` destino como digitado, `{addr}` só o endereço, `{len}` tamanho do prefixo, `{addr_len}` "endereço tamanho".
Padrões prontos para Huawei, Juniper, Cisco, MikroTik (RouterOS 7), Datacom, ZTE e Linux (FRR). Os de Huawei, Juniper
e Cisco são os usuais; confira os de Datacom, ZTE e MikroTik no seu equipamento e ajuste se o comando for outro.

## 26. RPKI — certificar ASNs e gerenciar ROAs (Krill)

O BastiON vira a tela de um **Krill** (NLnet Labs), que roda num container ao lado e guarda as chaves, assina os ROAs
e publica. Cada rede/ASN que você gerencia é uma **CA** separada. O modelo é o **RPKI delegado**, o que o Registro.br usa.

**Ativar (uma vez):**

```bash
sudo bash /opt/bastion/deploy/rpki-setup.sh
```

O script cria o token, liga o perfil `rpki` no `deploy/.env`, sobe o Krill (só em `127.0.0.1:3000`, nada exposto) e
reinicia o backend. O servidor precisa de saída HTTPS para a internet (falar com o Registro.br e baixar a tabela do RIPE RIS).

**Cadastrar um ASN** — menu **RPKI → Nova CA** (ex.: `LINK10`). Depois, com o login do titular no portal do Registro.br:

1. **Servidor de publicação**: copie/baixe o *publisher request*, informe no portal e cole de volta o *repository response*.
2. **Pai (Registro.br)**: copie/baixe o *child request*, informe no portal e cole de volta o *parent response*.

Em alguns minutos os recursos (ASN e blocos) aparecem na CA e a tela de ROAs é liberada. Os nomes dos campos no portal
podem variar; o que importa é qual XML vai e qual volta — a tela recusa se você colar o XML trocado.

**ROAs** — informe ASN de origem, prefixo e tamanho máximo (vazio = igual ao prefixo, o recomendado). Antes de
publicar, a tela mostra os avisos (tamanho máximo aberto demais, prefixo fora dos recursos). A coluna **Situação** e a
lista **Anúncios que pedem atenção** vêm da comparação do Krill com a tabela global (RIPE RIS): anúncio inválido,
anúncio sem ROA, ROA sem anúncio. Toda alteração fica no histórico da CA, com quem fez.

**Alertas** — a cada 6 h (`RPKI_WATCH_HOURS`) o BastiON avisa no Telegram/push quando um anúncio passa a ser inválido
ou quando uma CA para de sincronizar com o pai ou de publicar.

**Permissões** — módulo **RPKI** em Usuários: quem tem o módulo cria e remove ROAs; criar/remover CA e fazer o vínculo
é só do admin.

**Cópia de segurança (importante)** — as chaves das CAs ficam no volume `krill_data`. Se ele se perder, é preciso
refazer o vínculo de todos os ASNs no Registro.br.

```bash
sudo bash /opt/bastion/deploy/rpki-backup.sh          # gera /opt/bastion-backups/krill-AAAAMMDD-HHMMSS.tar.gz
```

Guarde o arquivo fora do servidor (ele contém chaves privadas). Vale colocar no cron semanal.

- Porta 3000 ocupada? Ponha `KRILL_PORT=3010` e `KRILL_URL=https://127.0.0.1:3010` no `.env` antes do setup.
- Fixar a versão do Krill: `KRILL_IMAGE=nlnetlabs/krill:vX.Y.Z` no `.env`.
- Problemas: `cd /opt/bastion/deploy && docker compose --profile rpki logs --tail 50 krill`.
- Isto cobre **assinar** (ROAs). Fazer os roteadores **validarem** rotas recebidas (validador + RTR) é outra peça.

## 27. Identificar fabricante por lista de IPs

**Equipamentos → Identificar por lista**: cole os IPs (um por linha), informe usuário e senha, e o BastiON entra em cada
um e diz se é Huawei, Cisco, Datacom, Juniper, ZTE, MikroTik etc.

- **Lista**: `IP`, `IP:porta`, `IP nome` (ou `nome IP`) ou uma rede em CIDR (até /22). Máximo de 1024 endereços por vez.
- **Protocolo**: *SSH, depois Telnet* (o Telnet só é tentado quando o SSH não abre), *só SSH* ou *só Telnet*.
- **Sair por**: direto do BastiON ou por um agente (jump) — use o agente quando os IPs só respondem de dentro da rede.
- É feita **uma** tentativa de login por equipamento, para não bloquear a conta. Depois de entrar, só comandos de
  leitura (`display version`, `show version`, `show platform`, `show system`).
- Como decide: identificação do servidor SSH, texto de boas-vindas, formato do prompt e a resposta do comando de
  versão. A coluna Fabricante mostra a confiança quando não é alta; passe o mouse para ver a pista usada.
- Resultado: filtro por fabricante, **Copiar** (cola no Excel), **CSV**, e **Cadastrar em Equipamentos** os marcados —
  já com fabricante, protocolo, porta, usuário/senha, agente e as tags que você informar.
- A senha fica só na memória durante o teste; só é gravada (cifrada) nos equipamentos que você mandar cadastrar.
- 8 equipamentos em paralelo (`SCAN_PARALLEL`). IP sem resposta custa ~8 s por protocolo. O resultado fica disponível
  por 1 hora; reiniciar o BastiON no meio perde o teste.
- Precisa do módulo **Equipamentos**. Fica registrado no Histórico (tipo `scan`).

## 28. Área de Trabalho Remota (RDP no navegador)

Menu **Área de Trabalho**: abre a área de trabalho de um computador Windows (RDP) dentro do BastiON, sem instalar nada
na sua máquina.

- **Conexão rápida**: IP ou nome, porta (3389), usuário, domínio (opcional — também aceita `DOMINIO\usuario`) e senha.
  Nada é salvo.
- **Nova conexão**: salva o computador com nome e tags. A senha fica cifrada e não volta para o navegador; sem senha
  salva, ela é pedida a cada conexão.
- **Sair por**: direto do BastiON ou por um **agente** (jump), para computadores que só respondem de dentro da rede.
- Na sessão: **Ctrl+Alt+Del**, tela cheia, **Enviar área de transferência** (texto daqui → remoto; o que você copia no
  remoto vem sozinho — precisa de HTTPS, seção 22) e **Desconectar**. A tela remota acompanha o tamanho da janela.
- **Segurança**: *Automática* serve para quase tudo. Windows antigo sem NLA: *RDP antigo*. Se recusar, tente *NLA* ou *TLS*.
- Cada sessão fica no **Histórico** (tipo `rdp`, com destino, usuário e duração). Módulo **Área de Trabalho Remota** em Usuários.

Como funciona: o container **guacd** (Apache Guacamole) faz o RDP e o BastiON repassa a tela pelo WebSocket. O guacd
não tem senha própria, por isso escuta só em `127.0.0.1:4822` — o `update.sh` confere e para o serviço se ele aparecer
aberto para fora. Não libere a porta 4822 no firewall.

- "guacd não está respondendo": `cd /opt/bastion/deploy && docker compose logs --tail 30 guacd`.
- No computador de destino: Área de Trabalho Remota habilitada, usuário com permissão e porta 3389 liberada a partir
  do BastiON (ou do agente).
- Som, impressora e transferência de arquivos ficam desligados nesta versão.

## 29. Execução em Lote por lista de IPs (sem cadastrar)

**Execução em Lote → Lista de IPs**: cole os IPs, informe usuário e senha e rode o comando (ou um script salvo) em
todos, sem cadastrar nenhum equipamento.

- A lista aceita o mesmo formato da seção 27 (`IP`, `IP:porta`, `IP nome`, rede até /22; máximo de 1024).
- **Protocolo**, **porta** e **Sair por** (direto ou por um agente) funcionam como na identificação por lista.
- **Fabricante**: *Descobrir sozinho* identifica cada equipamento ao entrar (para desligar a paginação certa) — ou
  fixe o fabricante quando a lista é toda igual, o que poupa um comando por equipamento.
- Uma tentativa de login por equipamento; 8 em paralelo. A senha não é gravada e nada é cadastrado.
- Os resultados chegam aos poucos, com nome (lido do prompt), protocolo e fabricante. **Copiar tudo** e **baixar .txt**
  juntam todas as saídas.
- "sucesso" quer dizer que entrou e o comando foi enviado; se o equipamento recusou o comando (sintaxe de outro
  fabricante), a mensagem de erro dele aparece na saída. Em lista com fabricantes misturados, rode um fabricante por vez.
- Fica no Histórico (tipo `batch`) com o comando executado. Só uma execução/identificação por usuário de cada vez.

## 30. VPNs cliente: OpenVPN, PPTP e L2TP/IPsec (além do FortiGate SSL)

Em **Agentes Remotos → VPNs no servidor → Nova VPN** escolha o tipo. O BastiON é sempre o **cliente**: ele disca para o
servidor de VPN do cliente/POP, e os agentes (jumps) marcados com aquela VPN passam a ser alcançados por dentro dela.

| Tipo | O que informar |
|---|---|
| FortiGate SSL | gateway, porta, usuário, senha (token na hora de conectar) |
| OpenVPN | o arquivo **.ovpn** (colar ou escolher) + usuário/senha se o servidor pedir |
| PPTP | servidor, usuário, senha; *Exigir criptografia* (MPPE-128/MS-CHAPv2) ligado por padrão |
| L2TP/IPsec | servidor, usuário, senha e a **chave pré-compartilhada**; sem chave vira L2TP puro |

- **Redes pela VPN**: liste as redes do outro lado (ex.: `x.x.x.x/x`). Os IPs dos agentes marcados com a VPN entram
  sozinhos. A rota padrão do servidor **nunca** vai para a VPN, mesmo que o servidor da VPN mande.
- **OpenVPN**: os certificados precisam estar embutidos no .ovpn (blocos `<ca>`, `<cert>`, `<key>`, `<tls-auth>`/`<tls-crypt>`).
  Por segurança o BastiON descarta scripts (`up`, `down`, `script-security`), `redirect-gateway`, rotas e DNS do arquivo
  — a tela mostra o que foi ignorado. Chave privada com senha não é suportada. O arquivo fica cifrado no banco.
- **PPTP**: usa TCP 1723 + GRE (protocolo 47). Se "não respondeu ao PPP", o GRE está bloqueado no caminho.
- **L2TP/IPsec**: IKEv1 com chave, modo transporte (UDP 500/4500 + 1701). Se o próprio servidor do BastiON já roda
  outro IPsec (strongSwan/Libreswan), os dois disputam as portas 500/4500.
- Senhas e chave não voltam para o navegador nem aparecem no log da conexão. Se a VPN cair, chega o alerta e é só
  clicar em Conectar de novo (não há reconexão automática).

**No servidor**: precisa do serviço de VPN ligado (`COMPOSE_PROFILES=vpn` no `deploy/.env`, como na VPN FortiGate) e de
um `sudo bash /opt/bastion/deploy/update.sh` para a imagem ganhar os programas novos (openvpn, pptp, xl2tpd, strongSwan).
Se algum pacote não existir na versão do Debian da imagem, o build não quebra: a tela de Nova VPN avisa qual tipo
ficou indisponível. Log do serviço: `cd /opt/bastion/deploy && docker compose logs --tail 50 vpn`.

## 31. Botnet nos assinantes (flow dos BNGs)

Aba **Análise de Flow → Botnet (BNG)**: acha clientes com comportamento de máquina infectada usando o flow que os
BNGs/BRAS exportam, e pergunta ao BNG qual é o login do assinante.

**O que é detectado** (por IP de assinante, minuto a minuto, só no tráfego que sai do cliente):

| Tipo | Sinal |
|---|---|
| Participando de ataque | muitos pacotes pequenos / SYN para um destino só, ou UDP pesado para um IP |
| Varredura / propagação | muitos destinos por minuto numa porta típica de botnet (23, 2323, 7547, 5555, 8291, 445, 37215…) |
| Envio de spam | SMTP (porta 25) para muitos servidores |
| Refletor de amplificação | resposta DNS/NTP/SSDP/Memcached… saindo do cliente em volume |
| Comando-e-controle | qualquer contato com um IP da sua lista de C2 ou dos feeds |

**Configurar** (admin):

1. **BNGs que exportam flow**: para cada um, o equipamento cadastrado (é por ele que o BastiON consulta o assinante,
   via SSH) e o **IP de origem do flow** (pode ser a loopback, diferente do IP de gerência). A tela avisa se o coletor
   ainda não recebeu flow daquele IP.
2. **Faixas dos assinantes**: CGNAT (`100.64.0.0/10`) e os blocos públicos entregues a clientes.
3. Limites, lista de C2, feeds (ex.: `https://feodotracker.abuse.ch/downloads/ipblocklist.txt`), ignorados e alertas.

**No BNG**: exporte NetFlow v9/IPFIX (ou sFlow) para o BastiON nas portas da aba Configuração (2055/6343), amostrando
o tráfego **de entrada nas interfaces/sessões dos assinantes** — é ali que o IP do cliente aparece antes do CGNAT. Se o
flow for coletado só depois do NAT, o IP visto é o público compartilhado e não dá para saber qual cliente é.
Não precisa cadastrar as interfaces do BNG em "Interfaces": a detecção de botnet lê o flow do BNG inteiro.

**Quem é o assinante**: com *Perguntar ao BNG* ligado, o BastiON roda um comando de consulta e mostra login, MAC,
interface e VLAN. Padrões: Huawei `display access-user ip-address {ip}`, Juniper `show subscribers address {ip} detail`,
MikroTik `/ppp active print detail where address={ip}`; os de Cisco, ZTE, Datacom e accel-ppp são palpites — ajuste em
*ajustar comandos de consulta*. São só comandos de leitura: o BastiON **não derruba nem bloqueia** o cliente.

- Incidente abre depois de 2 minutos seguidos (C2 abre no primeiro) e encerra após 15 minutos quieto.
- Com flow amostrado (1:1000, por exemplo) só aparece quem faz volume; para pegar varredura fraca, baixe o limite de
  destinos por minuto. Se um cliente legítimo aparecer (servidor de e-mail, jogo), suba o limite ou ponha em ignorados.
- Alertas vão para o Telegram/push agrupados por minuto. **Tratado** tira o incidente da lista de ativos.

## 32. Looking Glass público (porta própria, sem login)

Para passar a clientes e outros provedores: `http://IP_DO_BASTION:8089`. A página só tem o Looking Glass — quem entra
por essa porta não alcança o login nem o resto da API (o Caddy só repassa `/api/public/lg`).

**Ligar**: menu **Looking Glass → Configurar → Acesso público**.

1. Na lista de roteadores, marque o roteador no Looking Glass e clique em **tornar público** nos que podem aparecer.
2. Marque **Acesso público**, ajuste o título (ex.: `Looking Glass — AS263112`), o contato e as consultas liberadas.
3. Salve e libere a porta **TCP 8089** no firewall do servidor.

**Travas** (valem sempre):
- o visitante informa só **IP ou prefixo público** — nomes, redes privadas, CGNAT, loopback e multicast são recusados;
- não vê o comando executado, o IP do roteador nem mensagens de erro internas;
- limite por visitante (padrão 6/min e 200/dia), uma consulta por vez em cada roteador e no máximo 3 na fila;
- **Vizinhos BGP** vem desligado (mostraria todos os seus peers).

**Recomendado**: crie nos roteadores um **usuário só de leitura** e informe em *Usuário só de leitura nos roteadores* —
o acesso público passa a entrar com ele, e não com o seu login. As consultas ficam registradas por 30 dias (IP do
visitante, roteador, consulta) e as últimas aparecem em Configurar.

- Outra porta: `LG_PUBLIC_PORT=8189` no `deploy/.env` (ou `0` para não abrir porta nenhuma) e `update.sh`.
- Com HTTPS ligado (seção 22), a página também responde em `https://HOST:8489` (`LG_PUBLIC_TLS_PORT`).
- A saída do traceroute e da rota BGP mostra saltos e next-hops da sua rede, como em qualquer looking glass.

## 33. Compartilhar o Flow com outros usuários

Interfaces e conteúdos do Flow são de cada usuário. Só o **administrador** compartilha: em **Análise de Flow → Compartilhar**, marque os usuários que
devem ver os seus: eles passam a enxergar, **ao vivo**, as suas interfaces monitoradas, os seus conteúdos e os ataques
que entram por essas interfaces — com a marca "compartilhada por …", sem poder editar nem apagar. O que você mudar
aparece para eles na hora; desmarcar tira o acesso. Cada um continua podendo ter as próprias interfaces e conteúdos.

## 34. Script de OLT ZTE (TITAN e C300/C320)

Menu **Script de OLT** (módulo "Scripts de OLT"): monta o script de ativação de uma OLT ZTE C600/C650/C620/C610 (TITAN) ou C300/C320.
No C300/C320 os nomes mudam (`gpon-olt_1/x/y`, `xgei_1/x/y`, `gpon-onu_…`) e os comandos seguem a série: VLAN com `name`,
uplink com `switchport mode trunk`, gerência outband na `mng1`, usuário com `username … privilege 15`, perfis em
`gpon` (`profile tcont` + `profile traffic`) e service-port dentro da `gpon-onu` (`service-port 1 vport 1 …`).
Salvamento diário e backup por FTP não são gerados para C300.

- **Placas e portas:** o C620 já vem com o mapa (slots 1 e 2 de PON, uplinks nas controladoras 4 e 5). Nos outros
  modelos, escolha uma OLT ZTE já cadastrada e clique em **Ler placas da OLT** — o BastiON roda `show card` (só leitura)
  e monta os slots sozinho — ou adicione os slots à mão. Marque as portas PON e as uplinks a ativar.
- **Gerência:** outband (porta MGMT, rota na VRF mng) e/ou inband (VLAN, IP e a uplink por onde ela chega).
- **Serviços:** faixa de VLANs de clientes e as uplinks que as levam, perfis de ONU e perfis de banda (100M, 1G…).
- **Sistema / Acesso:** NTP, salvamento diário (`auto-write`), backup por FTP, SSH/Telnet, usuário local e SNMP v2c.

O script aparece ao lado enquanto você preenche (copiar ou baixar .txt). Nada é enviado para a OLT. Linhas marcadas
com CONFERIR (NTP, SNMP, perfis de ONU) variam conforme a versão do firmware. Senhas e comunidades não ficam salvas no
navegador, mas entram no script: trate o arquivo como confidencial.

**Autorizar ONU** (botão no alto da mesma tela): gera o script de autorização de uma ONU (onu + tcont/gemport +
vport/service-port + pon-onu-mng) com uma ou mais VLANs por ONU (até 8), cada uma em **Tag**, **Híbrida** ou **Transparente** e nas portas
ethernet escolhidas — ex.: internet em Tag na eth 1 e VLANs corporativas transparentes na eth 2. Cada VLAN vira um
gemport + service-port; uma porta aceita uma VLAN sem tag (Tag/Híbrida), e uma Tag junto com transparentes na mesma
porta vira porta híbrida. Escolha uma OLT
ZTE cadastrada e clique em **Buscar não autorizadas**: o BastiON lê as ONUs que estão pedindo autorização e o próximo
ID livre de cada PON (só leitura) — clique em **Usar** para preencher. O perfil de T-CONT (ex.: 1G) precisa existir
na OLT (é criado na Ativação da OLT, em Perfis de banda).

**Desautorizar ONU** (terceiro botão): informe só **slot, PON e número da ONU** (uma ou várias linhas — Enter no campo
ONU abre outra linha) e escolha a série; sai o script com `no onu N` na PON certa, que remove a ONU e toda a
configuração dela. Antes de aplicar, escolha a OLT e clique em **Conferir**: o BastiON lê a running-config (só
leitura) e mostra nome, serial e tipo de cada ONU, ou avisa se ela não existe naquela PON.

**Procurar ONU pelo serial** (no alto do Desautorizar ONU): digite o SN da ONU (ex.: `ZTEGD4F3D9EC`) e escolha uma OLT
ou **Todas as OLTs ZTE**. O BastiON roda `show gpon onu by sn` (só leitura) e mostra em qual OLT, PON e número a ONU está
e quem é o cliente; **Desautorizar esta** já põe a ONU na lista. O mesmo campo aceita o MAC do equipamento do cliente
(qualquer formato): aí ele usa `show mac` e mostra também a VLAN.

**VLAN a mais em ONU já autorizada** (Autorizar ONU → "VLAN a mais em ONU autorizada"): informe a porta PON e o ID da
ONU, escolha a OLT no alto e clique em **Ler ONU na OLT** — o BastiON lê o que a ONU já tem (VLANs, gemports,
service-ports, modo de cada porta) e o script novo continua a numeração (gemport/service-port/service seguintes) e
soma as portas: ex.: eth 1 em tag 100 + VLAN 200 transparente na eth 1 vira híbrida (def-vlan 100 + 200 com tag).
VLAN que a ONU já tem dá erro. Sem ler a ONU, informe o primeiro índice livre e o T-CONT.

**Enviar direto para a OLT** (Autorizar ONU, VLAN a mais e Desautorizar ONU): no painel do script, escolha a OLT e
clique em **Enviar para a OLT** → **Aplicar e gravar**. O servidor gera o script de novo com os mesmos dados da tela,
manda linha a linha numa sessão SSH/Telnet com as credenciais cadastradas do equipamento, responde "yes" quando a OLT
pede confirmação e termina com `write`. Se a OLT recusar alguma linha, ele para ali, sai do modo de configuração e
**não grava** — a tela mostra a linha e a resposta da OLT. Cada envio fica no Histórico (comandos e resultado). Só vale
para equipamentos cadastrados como ZTE; uma aplicação por vez em cada OLT.

## 35. Winbox pelo BastiON (inclusive pelos jump servers)

Menu **Winbox** (módulo "Winbox") ou o ícone de roteador na linha de um equipamento MikroTik em Equipamentos.
**Abrir túnel** faz o BastiON abrir uma porta (`WINBOX_PORTS`, padrão 8300-8309) que aceita conexão **só do IP de
quem abriu** e leva o tráfego até a porta 8291 do MikroTik — direto do servidor ou pela cadeia de agentes (jump
servers/VPN) do equipamento. No Winbox do seu computador, conecte em `IP_DO_BASTION:8300` (o endereço é copiado
sozinho) com o usuário e a senha do MikroTik. MikroTik sem cadastro: informe o IP e por qual agente sair.

- A porta fecha sozinha depois de `WINBOX_IDLE_MINUTES` (20) sem conexão e no máximo em 8 h; dá para fechar na tela.
- Cada túnel fica no Histórico. Conexão vinda de outro IP é recusada e contada na tela.
- MikroTik com Winbox em outra porta: use o acesso por IP com a porta certa (ela fica lembrada no equipamento).
- MAC-Winbox (camada 2) não passa pelo túnel; use o IP.
- Firewall do servidor: `sudo ufw allow 8300:8309/tcp` (se o ufw estiver ativo).

## 36. Roteiros automatizados (Execução em Lote → Roteiros; bot do Telegram)

Um roteiro é uma sequência de passos, cada um com um equipamento e os comandos dele — ex.: **ATIVAR ROTA BACKUP**
(1. SW-A: `sys` / `interface XGigabitEthernet0/0/8.1110` / `undo shutdown`; 2. SW-B: `sys` /
`interface XGigabitEthernet0/0/27` / `shutdown`) e **VOLTAR ROTA BACKUP** (o inverso).

- Os passos rodam **em ordem** e **param no primeiro erro**: se o equipamento do passo 1 recusar um comando, o passo 2
  não é executado. Linhas só com `#` são ignoradas. Confirmação `[Y/N]` é respondida sozinha.
- Opcional: **gravar a configuração** no fim de cada equipamento (Huawei `return`+`save`, ZTE `write`, Cisco
  `write memory`…). Sem isso a mudança vale até o próximo reboot.
- **Telegram:** com "Pode ser executado pelo bot" marcado, mande `/roteiros` (lista com botões) ou só o nome do roteiro
  (`ativar rota backup`, sem diferença de maiúscula/acento). O bot mostra os passos e só executa no **✅ Executar**;
  depois responde o resultado de cada passo. Vale para quem está liberado no bot (Automação → Assistente IA) e tem o
  módulo Execução em Lote. O bot precisa estar ativo (Assistente IA configurado).
- Cada execução fica no histórico do roteiro (ícone de relógio) e no Histórico de sessões.

## 37. Engenharia de tráfego (OSPF, SPF/CSPF, LSP e otimização de custos)

Menu **Eng. de tráfego** (módulo "Engenharia de tráfego").

1. **Montar topologia:** escolha vários equipamentos (busca por nome/IP/tag, "marcar os da lista") ou um mapa.
   Com equipamentos, o BastiON lê por SNMP as interfaces, IPs, custo OSPF de cada interface (OSPF-MIB) e o tráfego de
   cada sentido (duas leituras em 10 s) e liga os equipamentos pelas sub-redes ponto a ponto (/29 a /31). Com mapa,
   usa a última Análise de rede do mapa. A tela mostra os sentidos mais cheios.
   **Community SNMP em massa:** na própria tela ("Community SNMP dos N escolhidos") ou em Equipamentos → selecionar →
   Editar em massa → "Alterar community SNMP" (vazio = volta para a community padrão do monitoramento).
2. **Otimizar custos OSPF:** informe a meta de pico (ex.: 80%). O BastiON testa subir o custo do enlace mais cheio
   (empatar com o caminho alternativo = divide por ECMP; um acima = desvia tudo) e baixar o custo de enlaces folgados do
   caminho alternativo, ficando com o que mais reduz o pico sem isolar ninguém. Mostra a carga prevista antes/depois,
   quantos pares de roteadores mudam de caminho, os comandos por equipamento (Huawei `ospf cost`, Juniper `metric`,
   Cisco/ZTE `ip ospf cost`, Datacom/MikroTik — conferir) e o botão **Criar roteiro com essas mudanças**.
   Com LDP, o LSP segue o OSPF — mudar o custo muda o caminho dos LSPs também.
3. **Caminho / LSP:** origem, destino, banda e limite (%), com "passar por" e "evitar". Mostra o caminho atual
   (SPF/LDP, com ECMP) e o caminho com folga (CSPF) com a utilização antes/depois, e o túnel RSVP-TE com
   explicit-path pronto (Huawei/Juniper/Cisco) — precisa de MPLS TE habilitado.
4. **Simular:** troque custos e/ou derrube enlaces e veja a carga prevista e quem ficaria isolado.

Modelo: sem matriz de tráfego, o que passa hoje em cada sentido é tratado como demanda entre as pontas e redistribuído
pelo SPF com ECMP — estimativa para comparar alternativas. Aplique uma mudança por vez e acompanhe no mapa.

**Seleção de equipamentos por tag:** nas telas em que se escolhem vários equipamentos (Eng. de tráfego, Execução em
Lote, Looking Glass → Configurar, Enviar/Transferir) a lista vem agrupada por tag e fechada: a caixa da tag marca o
grupo inteiro e a seta abre o grupo para escolher os equipamentos um a um (a caixa fica "parcial" quando só parte do
grupo está marcada). Nas listas de escolha única (roteiros, Script de OLT, botnet, MPLS) as opções vêm agrupadas por tag.

**Teste da community SNMP** (Equipamentos): o botão **SNMP** na linha de cada equipamento (ao lado do ping) testa a
community (lê sysName/sysDescr) — **verde** respondeu, **vermelho** não respondeu (passe o mouse para ver o erro),
contorno = ainda não testado, **cinza** = o equipamento não tem community própria configurada (não é testado). Com
equipamentos selecionados, **Testar SNMP** testa todos os que têm community. O resultado fica salvo; trocar a
community volta para "não testado".

## 38. Conexão compartilhada com os jump servers (agentes)

O BastiON mantém **uma** conexão SSH aberta por agente/jump server e passa tudo por dentro dela (acesso a
equipamento, ping, coleta SNMP, Acesso Web, Winbox, RDP, varredura). Cada acesso vira só um canal dentro dessa
conexão, sem login novo no jump. Antes, ping ou coleta de 20 equipamentos atrás do mesmo agente gerava 20 linhas
`Accepted password` no `auth.log` (e no SIEM) do jump.

- A conexão fecha sozinha depois de 10 min sem uso (`JUMP_IDLE_SECONDS` no `.env`, em segundos).
- Keepalive a cada 30 s: túnel reverso caído é detectado em até ~90 s; se a conexão compartilhada tiver caído,
  o BastiON reconecta uma vez sozinho.
- Trocar usuário, senha ou chave do agente abre uma conexão nova com a credencial nova.
- O botão **Testar** do agente continua fazendo um login de verdade (não usa a conexão compartilhada).
- Se o jump limitar sessões (`MaxSessions` no `sshd_config`, padrão 10), suba para comportar os acessos
  simultâneos por ele, ex.: `MaxSessions 100`.

## 39. Excluir usuário: o que era dele (inclusive o jump server)

Ao excluir um usuário, o BastiON mostra o que ele tem (agentes/jump servers, equipamentos, mapas…) e pergunta:

- **Transferir para mim**: tudo passa a ser de quem está excluindo; os jump servers continuam funcionando.
- **Apagar tudo**: apaga os itens dele e o túnel reverso dos jump servers dele deixa de ser aceito.

Usuários excluídos antes dessa versão deixaram itens sem dono: eles aparecem no cartão **Itens de usuários
excluídos** (Usuários), com **Trazer para mim** ou **Apagar**. A chave do túnel de agente sem dono já sai do
`authorized_keys` na próxima sincronização.

O `sshd` só confere a chave no login, então um túnel que já estava conectado continuava de pé. O script de
sincronização das chaves agora também derruba o túnel cuja porta saiu da lista. **Rode de novo o script de
preparação do servidor** (Agentes Remotos → Configurar BastiON → copiar o script, como root no servidor do
BastiON) para instalar a versão nova do `bastion-sync-keys.sh`. O encerramento fica no syslog
(`journalctl -t bastion-sync`).

## 40. Aparência: tema claro, escuro ou do sistema

Botão **Aparência** no rodapé do menu lateral: tema escuro, claro ou do sistema (acompanha o Windows/celular),
cor de destaque (pronta ou qualquer cor), tom do fundo (grafite, azul-noite, cinza neutro, quente, roxo) e tamanho
do texto. Fica salvo no usuário e vale em qualquer navegador em que ele entrar. O terminal SSH mantém o tema
próprio (ícone de paleta no terminal).

Para desenvolvedores: as cores são variáveis CSS em `src/index.css` (`--c-*`) e `src/theme-palette.css`
(`--tw-*`, gerado a partir da paleta do Tailwind); o `tailwind.config.js` aponta todas as classes de cor para elas.
Texto branco sobre botão colorido usa `text-onbrand` (sempre branco); `text-white`/`bg-white/5` seguem o tema.

## 41. Terminal no celular

- Com o celular em pé, a fonte se ajusta sozinha para caberem 80 colunas (com menos, o VRP/Junos quebram as
  tabelas, como a descrição do `display interface brief` em pedaços de 3 letras). Pinça com dois dedos ou as lupas
  da barra de teclas mudam a fonte; o botão **80** volta ao ajuste automático. Deitado, vale a fonte normal.
- As abas ficam abaixo do relógio/notch do iPhone (antes, no modo foco, ficavam embaixo da barra de status e não
  davam para tocar), são compactas e roláveis, e a lista de **+** (nova aba) tem busca por nome, IP ou tag.
- O botão de modo foco aparece também no celular (antes não havia como sair dele por lá).

## 42. Configurações (só administrador) e backup/importação do banco

Menu **Configurações** (último item do menu lateral, só para administradores), com as seções:

- **Aparência** (a do seu usuário; cada usuário continua com o botão Aparência no rodapé do menu).
- **Banco de dados**: backup, importação e backup automático (abaixo).
- **Automação e alertas** (a antiga tela Automação; o endereço `/automation` leva para cá).
- **Chave SSH global** (para administradores saiu do menu lateral; operadores com o módulo continuam vendo lá).

### Backup do banco

**Fazer backup agora** gera um arquivo `.bastionbk` criptografado (AES-256-GCM, chave derivada da senha com
scrypt). Sempre vão os cadastros e as configurações; dá para incluir os backups de configuração dos equipamentos,
o histórico (sessões, alertas, logs) e as métricas/flow (que podem ficar grandes). Os arquivos ficam em
`/data/db-backups` (volume `bastion_data`, sobrevive ao `update.sh`) e são baixados por um link de uso único.

A senha é obrigatória: o arquivo leva a chave que abre as senhas dos equipamentos e agentes (derivada do
`JWT_SECRET`). Sem a senha o arquivo não abre.

**Backup automático**: todo dia na hora escolhida, guardando os últimos N, e opcionalmente enviando para o drive
configurado em Backup na nuvem (pasta `banco`). Falha gera alerta (Telegram/push).

### Levar o BastiON para outro servidor

1. No servidor antigo: Configurações → Banco de dados → Fazer backup agora → baixar o arquivo.
2. No servidor novo: instale com o `install.sh` e entre com o administrador do `.env`.
3. Configurações → Banco de dados → Importar backup → escolha o arquivo, informe a senha → **Conferir** (mostra de
   onde é o backup e quantos equipamentos, agentes, usuários e mapas tem; nada muda ainda) → **Importar agora**.

Na importação o BastiON guarda antes uma cópia do banco atual (`bastion-db-antes-importacao-*`, mesma senha),
substitui as coleções que estão no backup (as que não estão, como métricas não incluídas, ficam como estão),
converte as senhas guardadas para o `JWT_SECRET` do servidor novo e reinicia o backend sozinho. Depois, entre com
os usuários e senhas do sistema antigo. Agentes de túnel reverso precisam apontar para o servidor novo (rode de
novo o instalador do agente) e o script de preparação do servidor (Agentes Remotos → Configurar BastiON).

Os scripts `deploy/backup.sh` e `deploy/restore.sh` (pela linha de comando, com `.env` e certificados) continuam
valendo.

## 43. Domínio próprio pelo painel (Configurações → Domínio)

Cadastre o domínio (ex.: `seudominio.com.br` e `www.seudominio.com.br`) em **Configurações → Domínio**. O backend grava a
lista em `/data/web/domains.txt` (volume `bastion_data`, montado também no container do Caddy em `/bastion`); o
Caddy percebe a mudança em até 5 s, gera a configuração com o site do BastiON nesses domínios, valida e recarrega
sem derrubar conexões. O certificado do Let's Encrypt sai sozinho. O endereço da instalação (`BASTION_DOMAIN`)
continua funcionando.

Antes, no registro do domínio (HostGator: Portal do Cliente → Domínios → Gerenciar → Zona DNS), mantendo os
nameservers padrão:

| Tipo  | Nome | Valor               |
|-------|------|---------------------|
| A     | @    | IP público do servidor |
| CNAME | www  | o domínio (ex.: seudominio.com.br) |

e libere as portas TCP 80 e 443 no firewall. A tela mostra, para cada domínio: DNS apontando para o servidor,
porta 80, certificado e se o `https://domínio` abre este BastiON. Se a configuração gerada não validar, o Caddy
mantém a anterior e a tela mostra o motivo.

A primeira vez exige `update.sh` (o compose ganhou o volume no container do Caddy).

## 44. Script de OLT → ONUs off (limpeza em massa)

Aba **ONUs off** do Script de OLT (ZTE C300/C320 e TITAN):

1. Escolha a OLT, o mínimo de dias off (padrão 15) e, se quiser, só algumas PONs (`2/1, 2/2`).
2. **Procurar ONUs off**: o BastiON lê o `show card`, o `show clock` e o `show gpon onu state` de cada PON; para cada
   ONU em LOS/DyingGasp/OffLine roda o `show gpon onu detail-info` e calcula há quantos dias ela caiu pela hora da
   própria OLT ("Last down time" ou o histórico Authpass/OfflineTime). Só leitura; mostra o progresso.
3. As que passam do limite vêm marcadas. ONU sem horário de queda ("sem registro") não é marcada sozinha. CSV disponível.
4. Para remover: digite **REMOVER** e confirme. Antes de cada `no onu`, o BastiON confere de novo a ONU (se voltou
   a ficar online ou o serial mudou, ela é pulada) e guarda a configuração dela (`show running-config interface` e
   `pon-onu-mng`). Depois roda `no onu N` agrupado por PON e `write`. Uma limpeza por OLT por vez; a varredura vale
   por 1 hora.
5. **Removidas pela limpeza**: lista com data, quem removeu e o arquivo `.txt` com as configurações, para
   reautorizar o cliente igual se ele voltar. Fica registrado também no Histórico.

C300/C320 e TITAN (C600/C620/C650): primeiro tenta `show gpon onu state` sem interface (todas as ONUs de uma vez);
se a versão não aceitar, vai PON a PON pelo `show card`. A série é detectada testando os dois formatos de interface
(`gpon-olt_1/S/P` e `gpon_olt-1/S/P`), e a fase da ONU é achada pelo valor (o TITAN tem a coluna "O7 State" a mais).
Se der erro, a tela mostra o último comando e a resposta da OLT.

## 45. Central de incidentes (v2.0 — fase 1)

Menu **Incidentes** (módulo próprio, liberável por usuário). Junta num lugar só:

- **Zabbix** (tipo de mídia webhook), **LibreNMS** (transporte API) e **qualquer sistema** (webhook genérico) — as
  URLs, o script do Zabbix e o corpo do LibreNMS estão em Configurações → Integrações;
- **alarmes do BastiON**: equipamento ou agente sem resposta (ping automático) e interface DOWN dos mapas.

Cada problema vira um incidente numerado (#1, #2…), com severidade (Crítica, Alta, Média, Baixa, Info), origem,
equipamento (achado pelo IP/nome) e linha do tempo. O mesmo alarme repetido soma no contador em vez de abrir outro;
quando a origem normaliza (recuperação do Zabbix, state 0 do LibreNMS, `"status":"ok"`, equipamento voltou), o
incidente fecha sozinho com a duração. Na tela: reconhecer, assumir/atribuir, comentar, resolver, reabrir e abrir
o terminal do equipamento. Incidentes são da equipe (todos com o módulo veem os mesmos).

Avisos: novos incidentes a partir da severidade escolhida vão pelo canal da Automação (Telegram/push) com os botões
**Reconhecer** e **Resolver** — respondem para quem tem o Telegram ID vinculado em Assistente IA. Os alarmes do
próprio BastiON continuam avisando como antes (sem duplicar), a não ser que você ligue "avisar pelo incidente".

O menu mostra o número de incidentes ativos (pisca em vermelho com crítico/alto aberto).

### Incidentes por usuário

Cada incidente guarda os **donos**: quem tem o equipamento ou o agente do alarme (pelo IP ou nome cadastrado) e
quem tem a **rede** do IP (faixas CIDR no usuário). Em Usuários → editar operador → **Incidentes que ele vê**:

- **Só os da rede dele** (padrão do operador): vê, conta no menu, reconhece e resolve só os incidentes de que é dono;
  as "redes dele" pegam também alarmes do Zabbix/LibreNMS de IPs que não estão cadastrados como equipamento.
- **Todos**: vê a central inteira, como o administrador.

Alarme sem dono (IP que ninguém tem) aparece só para administradores e para quem vê todos. Os botões do Telegram
respeitam a mesma regra. Em Configurações → Integrações, "Avisar também no privado do Telegram de cada dono" manda
cada incidente direto para os donos (Telegram ID vinculado em Assistente IA; a pessoa precisa ter dado /start no bot).

## 46. Plantão e escalonamento (v2.0 — fase 1)

Incidentes → aba **Plantão**:

- **Escala em rodízio**: pessoas em ordem, cada uma fica um dia ou uma semana, trocando no dia/hora escolhidos (hora
  de Brasília). "1º da lista começou em" ancora o rodízio. **Trocas pontuais** (fulano cobre de sexta 18h a segunda
  8h) têm prioridade sobre o rodízio.
- **Escalonamento**: para incidentes abertos e não reconhecidos a partir da severidade escolhida, cada nível avisa
  depois de X minutos: quem está de plantão, o próximo da escala, toda a escala ou um usuário específico. O aviso vai
  no privado do Telegram (com Reconhecer/Resolver) e por push nos aparelhos da pessoa. Reconhecer para a escalada.
  Quem é acionado passa a ver o incidente (mesmo com "só os da rede dele") e aparece na linha do tempo.
- Ao ligar o escalonamento, só os incidentes abertos daí para frente escalam.
- `/plantao` no bot do Telegram mostra quem está de plantão e os próximos turnos.

Para receber no Telegram, cada pessoa da escala precisa ter o Telegram ID vinculado (Configurações → Automação e
alertas → Assistente IA) e ter mandado `/start` para o bot. Sem isso, recebe só o push.

## 47. Gravação das sessões de terminal (replay)

Toda sessão SSH/Telnet aberta pelo Terminal do BastiON é gravada (formato asciicast v2, o do asciinema) em
`/data/recordings/AAAA/MM/` (volume `bastion_data`), e o terminal avisa "sessão gravada para auditoria".

- **Histórico**: administrador vê as sessões de todos (filtro por tipo, "só gravadas", busca); cada usuário, as
  próprias. **Assistir** abre o replay (play/pausa, 1–16×, pular pausas longas, voltar/avançar 10 s, barra de tempo)
  e **baixar** o `.cast` (abre no asciinema). Sessões de lote mostram os comandos enviados. Assistir também fica
  registrado ("replay").
- **Configurações → Gravação de sessões**: ligar/desligar, gravar também o que foi digitado (desligado por padrão
  porque inclui senhas sem eco), retenção em dias (padrão 180, apaga sozinho) e limite por sessão (padrão 50 MB).
- Se o BastiON reiniciar no meio de uma sessão, a gravação até ali é mantida.

## 48. Syslog e traps SNMP (v2.0 — NOC item 3)

Serviço novo no compose: **`log`** (`python logd.py`, mesma imagem do backend, rede do host). Recebe **syslog em UDP
514** (RFC 3164/5424 — Cisco, Huawei, Juniper, MikroTik, ZTE, Linux…) e **traps SNMP v1/v2c em UDP 162** (INFORM é
respondido; v3 não é decodificado). O `update.sh` já sobe o serviço.

**Firewall**: as portas ficam fechadas no ufw. Libere só para as redes dos equipamentos/jumps:

```bash
sudo ufw allow from x.x.x.x/x to any port 514 proto udp
sudo ufw allow from x.x.x.x/x to any port 162 proto udp
```

Se a tela mostrar "UDP 514 não abriu: Address already in use", outro programa do servidor está usando a porta
(`sudo ss -lunp | grep -E ':514|:162'` — ex.: rsyslog com `imudp` ou `snmptrapd`): desligue-o ou troque a porta em
Syslog e Traps → Configurar.

- **Menu Syslog e Traps** (módulo "Syslog e Traps", liberável por usuário): mensagens ao vivo (atualiza a cada 3 s,
  pausa), busca no texto, filtro por equipamento, tipo e severidade, "só as que casaram regra"; clicar abre os
  detalhes (varbinds do trap). Operador vê só o que é dos equipamentos e das redes dele (mesma regra dos incidentes).
- **Equipamento de cada mensagem**: vínculo manual em **Fontes** > IP do agente (trap) > nome que vem na mensagem
  igual ao nome cadastrado > IP de origem igual ao IP cadastrado. Equipamento que sai pela loopback/NAT: vincule o IP
  em Fontes.
- **Atrás de jump server**: aponte os equipamentos para o jump e repasse com rsyslog/snmptrapd (modelo pronto em
  Configurar). O BastiON reconhece pelo nome na mensagem ou pelo vínculo.
- **Regras** (vêm 7 prontas, ligadas): BGP caiu (resolve quando a sessão volta), vizinho OSPF caiu, interface
  oscilando (4× em 10 min), LOS em massa na PON (8 alarmes em 2 min na mesma PON), configuração alterada (info),
  falhas de login repetidas, equipamento reiniciou. Cada regra = regex + "N vezes em M segundos" + severidade; o 1º
  grupo capturado separa os incidentes (o vizinho, a interface, a PON). Normaliza por uma segunda regex ou "resolve
  sozinho após X min quieto". Tem **teste** da regex com linhas coladas ou com as últimas 500 mensagens. As regras
  valem em até 30 s; o incidente aparece na Central com origem Syslog/Trap SNMP e as últimas mensagens na descrição.
- **Configurar** (admin): portas, retenção (padrão 30 dias, a coleção `logs` apaga sozinha), limite por origem
  (padrão 200 msg/s — o excesso é descartado e contado), severidade mínima guardada, community dos traps e os
  comandos prontos por fabricante com o IP do BastiON.
- Status do coletor: `docker compose logs --tail 50 log`.

## 49. Sondas ativas (v2.0 — NOC item 4)

Menu **Sondas ativas** (módulo "Sondas ativas"). Mede, estilo SmokePing, a partir do **servidor do BastiON** e de
**cada jump server** escolhido:

- **Ping**: N pings por ciclo (padrão 10) → mediana, mín/máx, jitter e perda. No servidor é ICMP direto (o backend
  já roda como root na rede do host); no jump usa o `ping` do sistema.
- **DNS**: consulta ao servidor informado (nome e registro escolhidos) → tempo e código (NOERROR, SERVFAIL,
  NXDOMAIN, timeout). No jump usa `dig` ou, sem ele, `python3`.
- **HTTP(S)**: status esperado, tempo total e (opcional) texto que a página deve conter. No jump: `curl` ou `python3`.
- **Porta TCP**: tempo do connect.

No jump, todas as sondas daquele agente rodam juntas num único script bash por ciclo, pela conexão SSH que o
BastiON já mantém aberta com ele — não gera um login por medição. Jump offline = "sem medir" (não alarma; o próprio
agente offline já avisa). Jump sem a ferramenta (ex.: sem `dig` e sem `python3`) aparece como "sem medir" com o motivo.

- **Sondas prontas**: informe os IPs dos DNS recursivos da rede (cria DNS + ping de cada um, severidade crítica) e,
  se quiser, DNS públicos (8.8.8.8/1.1.1.1), trânsito por ping e HTTP.
- **Alarme**: N ciclos ruins seguidos (falha, perda acima do limite ou latência/tempo acima do limite) abrem
  incidente (origem "Sonda", título com o motivo e de onde foi medido); M ciclos bons seguidos resolvem.
- **Tela**: grade sonda × origem com status, valor atual e mini gráfico; clicar abre o gráfico com a "fumaça"
  (espalhamento dos pings), mediana colorida pela perda, períodos de 3 h, 24 h, 7 e 30 dias, mediana/p95/perda média.
- **Guarda**: cada medição por 14 dias (configurável na engrenagem); o resumo por hora fica 400 dias — é a base do
  relatório de SLA (próximo item).

## 50. SLA e disponibilidade (v2.0 — NOC item 5)

Menu **SLA** (módulo "SLA e disponibilidade"). Um **item de SLA** (enlace, POP, cliente, serviço) junta
componentes e tem uma meta (ex.: 99,9%). O item fica **indisponível quando qualquer componente está fora**:

- **Interface monitorada**: quedas e voltas do monitor de interfaces (marque a interface para monitorar no mapa).
- **Equipamento**: período em que o BastiON não alcançou o equipamento (incidente "sem resposta").
- **Sonda**: ciclos que falharam no resumo por hora das Sondas ativas (de uma origem: servidor ou jump).

Janelas de manutenção (item 6) que cobrem o componente não contam como indisponibilidade e aparecem à parte.
Horas sem medição (sonda desligada, BastiON parado) ficam fora do tempo medido ("cobertura").

- Tela com o mês escolhido: disponibilidade × meta, tempo fora, quedas, MTTR; abrindo o item, cada componente, a
  latência/perda das sondas e a lista de quedas.
- **Relatório PDF**: abre o relatório do mês numa página própria (resumo + detalhe por item) — botão
  "Imprimir / salvar em PDF" (no diálogo do navegador, "Salvar como PDF"). **CSV** para planilha.
- **Resumo mensal** (admin): liga e, no dia 1 a partir das 8h, o BastiON manda no Telegram/push o resultado do mês
  anterior de todos os itens.
- Operador vê e cria só os itens dele (com os equipamentos dele); administrador vê todos.

## 51. Janelas de manutenção e pré/pós-check (v2.0 — NOC item 6)

Menu **Manutenções** (módulo "Janelas de manutenção").

- **Janela**: o que vai ser feito, início/fim (até 7 dias) e o escopo — equipamentos, grupos (tags), sondas ou a
  rede toda (só admin). Enquanto está em andamento, os alarmes do escopo **não avisam** (Telegram, push, plantão):
  o incidente ainda abre, marcado "🛠 em manutenção", para o histórico, e aparece na tela da janela. Os avisos
  diretos de equipamento fora e de interface caiu também ficam em silêncio. No **SLA**, o tempo da janela não
  conta como indisponibilidade.
- Avisa no Telegram quando a janela começa e termina. Dá para começar/encerrar antes da hora ou cancelar.
- **Pré/pós-check** (automático no início e no fim, ou na mão): roda nos equipamentos escolhidos os comandos do
  fabricante — vizinhos OSPF, sessões BGP, tabela de rotas, LDP, l2vc/VSI e interfaces (Huawei, Cisco, Juniper,
  Datacom, ZTE, MikroTik, Linux; editáveis por janela) — e compara: números antes → depois (vizinhos Full, sessões
  estabelecidas, rotas, up/down), em vermelho o que piorou, e o diff de cada saída sem as colunas que mudam sozinhas
  (uptime, contadores). Saída completa de antes/depois à mão. Ao terminar o pós-check, manda no Telegram o resumo
  ("tudo igual" ou o que piorou em cada equipamento). Os comandos ficam registrados no Histórico.

## 52. Monitor BGP (v2.0 — NOC item 7)

Menu **Monitor BGP** (módulo "Monitor BGP"). Duas partes:

**Sessões dos roteadores** (Configurar → roteadores):
- **SNMP** (padrão, sem login): BGP4-MIB — estado, AS remoto e tempo de cada sessão IPv4; prefixos aceitos só em
  Cisco (CISCO-BGP4-MIB). Usa a community do equipamento (ou a padrão do Mapa); atrás de jump, o net-snmp do jump.
- **CLI**: lê o resumo do BGP (`display bgp peer` / `show bgp all summary` / `show bgp summary`…) e traz os
  prefixos recebidos de Huawei, Cisco, Juniper, Datacom e ZTE (inclui IPv6). Faz login a cada leitura — dá para
  ficar no SNMP e buscar só os prefixos pela CLI de tempo em tempo (padrão 30 min).
- Incidente (origem "Monitor BGP") quando uma sessão estabelecida cai (crítica se trazia mais de 100 mil
  prefixos) e quando os prefixos recebidos caem mais que o limite (padrão 50%) — resolve sozinho quando volta.
  Sessão desligada administrativamente não alarma; se o syslog já abriu incidente do mesmo vizinho, não duplica.
- Tela: sessões por roteador, há quanto tempo, prefixos (× o normal), quedas em 24 h, nome do vizinho editável.

**Seus prefixos na Internet** (Configurar → prefixos; informe o AS que deve originar cada bloco — quem não tem ASN
próprio coloca o AS de quem anuncia):
- A cada 15 min consulta os dados públicos do RIPE RIS (RIPEstat, `stat.ripe.net`): **origem diferente**
  (sequestro), **sub-prefixo de outra origem**, **visibilidade** abaixo do mínimo (sumiu da Internet), estado
  **RPKI** do anúncio e, se você informar os upstreams esperados, **vazamento** (caminhos chegando por outro AS).
- Cada achado vira incidente e resolve sozinho quando some. O servidor precisa alcançar `stat.ripe.net` (HTTPS).

## 53. GPON (v2.0 — NOC item 8)

Menu **GPON** (módulo "GPON"), para OLTs ZTE C300/C320 e TITAN (C600/C650/C620). Em Configurar escolha as OLTs.

- **Inventário** (serial, modelo, nome, descrição e usuário PPPoE de cada ONU) vem do **último backup de
  configuração** da OLT — deixe o backup da OLT ligado. A senha do PPPoE não é lida nem guardada.
- **Estado** de todas as ONUs (`show gpon onu state`, um comando) a cada 15 min e **sinal recebido pela ONU**
  (`show pon power onu-rx` de cada PON) a cada 60 min — uma sessão por OLT por ciclo.
- **Por PON**: ocupação (× 128, ajustável), online/off, quantas em LOS e em dying gasp (falta de energia),
  mediana do sinal × o normal da PON e quantas ONUs com sinal ruim (abaixo de −27 dBm, ajustável).
- **Alarmes** (Central de Incidentes, origem "GPON"): **queda em massa** (8 ONUs caíram de uma vez ou mais de 50%
  da PON fora — possível fibra rompida; resolve quando voltam) e **sinal degradado** (mediana da PON caiu 3 dB do
  normal — fusão, conector, splitter). Se a regra de LOS em massa do syslog já abriu incidente da mesma PON, não
  duplica.
- **Buscar cliente** por serial (com ou sem hífen), nome, descrição, usuário PPPoE ou `2/1:15`: mostra OLT/PON/ONU,
  estado, há quanto tempo está off e o sinal; **Consultar agora na OLT** roda `show gpon onu detail-info` e
  `show pon power attenuation` da ONU na hora (fica no Histórico).
- Histórico de online/off e sinal por PON: 30 dias.

## 54. Conformidade de configuração e firmware (v2.0 — NOC item 9)

Menu **Conformidade** (módulo "Conformidade"), a partir dos **backups de configuração** (não roda nada nos
equipamentos). Recalcula a cada 30 min só o que teve backup novo ou regra alterada.

- **Regras por fabricante** (vêm prontas para Huawei, Cisco, Juniper, MikroTik, Datacom e ZTE): NTP, SSH v2,
  telnet/FTP/www desligados, VTY só com SSH, SNMP sem community `public/private`, AAA (TACACS/RADIUS), syslog
  para servidor, senhas criptografadas, HTTP desligado, root sem SSH… Cada regra = "precisa ter"/"não pode ter" +
  regex por linha + importância + **como corrigir**. Dá para criar, editar, desligar e **testar nos backups** antes de
  salvar.
- **Nota por equipamento** (peso: alta 3, média 2, baixa 1) e o que está fora do padrão com o trecho da
  configuração e o comando de correção.
- Quando um backup novo **quebra uma regra de importância alta** (ex.: alguém ligou o telnet), abre incidente
  (origem "Conformidade"); resolve sozinho quando o backup seguinte volta ao padrão.
- **Firmware**: versão lida da configuração (Huawei `!Software Version`, Cisco `version`/IOS XR, Juniper
  `set version`, MikroTik `by RouterOS`, Datacom/ZTE quando aparece), agrupada por fabricante e versão; defina a
  **versão mínima aprovada** por fabricante para marcar quem está desatualizado.

## 55. Inventário, IPAM e NetBox (v2.0 — NOC item 10)

Menu **Inventário / IPAM** (módulo "Inventário e IPAM").

- **IPs em uso**: lidos dos **backups de configuração** (Huawei, Cisco/ZTE/Datacom, Juniper `display set`, MikroTik
  `/export`) com equipamento, interface, descrição e VRF. Relê a cada 30 min o que teve backup novo (botão para
  reler tudo).
- **Prefixos**: cadastre seus blocos (descrição, VRF, VLAN, situação); a lista mostra a hierarquia e o uso de cada
  um. Abrindo um prefixo: IPs ocupados, sub-prefixos, **blocos livres** (todos ou de um tamanho — ex.: o próximo /30
  para um enlace) e **reserva de IP** (aparece como ocupado).
- **Problemas**: **IP duplicado** (mesmo IP em dois equipamentos na mesma VRF) e **redes nas configurações sem
  prefixo cadastrado** — marque e crie os prefixos de uma vez.
- **Buscar IP**: IP, rede, pedaço de IP, equipamento, interface ou descrição → onde está e em qual prefixo.
- **Inventário**: todos os equipamentos com fabricante, modelo, firmware (da Conformidade), IP, grupos, por onde é
  acessado, quantos IPs configurados e último backup; exporta CSV.
- **NetBox** (admin): URL + token de API (guardado criptografado). **Comparar** mostra o que falta de cada lado;
  **Sincronizar** cria no NetBox os prefixos e os IPs das interfaces (descrição "equipamento · interface"; VRF pelo
  nome quando existe lá) e, se marcado, traz para o BastiON os prefixos que só existem no NetBox. Nada é apagado
  em nenhum dos lados.

## 56. OLT Huawei (MA5800 / EA5800 / MA5608T / MA5683T)

Tudo o que existia para OLT ZTE agora vale também para Huawei SmartAX. Cadastre a OLT em **Equipamentos** com o tipo **Huawei** e um nome, modelo ou tag com "OLT" (ex.: `OLT-CENTRO`): é assim que o BastiON separa a OLT dos roteadores/switches Huawei VRP.

- **Script de OLT** → botão **Huawei** ao lado do título:
  - **Ativação da OLT**: sysname, VLANs de clientes no uplink (`vlan … smart` / `port vlan … F/S P`), gerência inband (`interface vlanif`) ou outband (`meth0`), `dba-profile` + `ont-lineprofile gpon` por plano (IDs 10, 11…), service profile genérico, NTP, SNMP e autosave. **Ler placas** mostra o `display board 0`.
  - **Autorizar ONU**: **Buscar autofind** (`display ont autofind all`) traz o serial e o próximo ONT ID livre da PON; o script faz `ont add … sn-auth … omci ont-lineprofile-id … ont-srvprofile-id … desc`, a porta (`ont port native-vlan`) ou o PPPoE na ONU (`ont ipconfig … pppoe`) e um `service-port` por VLAN. A senha do PPPoE só vai no script; não fica no navegador nem no banco.
  - **Desautorizar ONU**: procura pelo serial (`display ont info by-sn`, aceita `HWTC-A1B2C3D4` ou os 16 hexa) ou pelo MAC (`display mac-address all | include`), confere (`display ont info F S P ID`) e gera `undo service-port port F/S/P ont ID` + `ont delete`.
  - **ONUs off**: `display ont info 0 all` + `display ont info summary F/S/P` (última queda e causa, pela hora da OLT — `display time`). Antes de remover, guarda `display current-configuration ont …` e os service-ports de cada ONT.
  - **Enviar para a OLT**: roda `enable` / `undo smart` / `config`, para no primeiro `Failure`/`% …` (volta com `return`, sem `save`), responde Enter às perguntas `{ <cr>|… }:` e `y` às confirmações.
- **GPON**: em **GPON → Configurar** escolha também as OLTs Huawei. Estado de todas as ONTs a cada ciclo; o sinal (Rx) e a causa da queda vêm do `display ont info summary` de cada PON. As PONs aparecem como `0/1/0`.
- **Syslog**: a regra pronta "LOS em massa na PON" passa a reconhecer o alarme Huawei (`FrameID: 0, SlotID: 1, PortID: 3`). Quem já tinha a regra sem alteração é atualizado sozinho.
- **Assistente de IA**: conhece os comandos da OLT Huawei (não confunde com o `system-view` do VRP).
- **Backup**: na OLT Huawei o `display current-configuration` só funciona no modo privilegiado; quando a OLT recusa no modo usuário, o BastiON entra com `enable` e repete sozinho. Sem o backup, o GPON ainda mostra estado e sinal, mas sem o PPPoE de cada ONT.

Confira na versão do seu firmware antes de aplicar: `ont ipconfig … pppoe`, `snmp-agent target-host …`, `autosave time` e `display current-configuration ont` mudam de sintaxe entre versões.

## 57. OLT FiberHome (AN5516, CLI clássica)

Cadastre a OLT em **Equipamentos** com o tipo **FiberHome (OLT)** (Telnet ou SSH). O BastiON entra com `enable`; se a OLT pedir senha, usa a mesma senha do login (padrão comum: GEPON).

- **Script de OLT** → botão **FiberHome**:
  - **Ativação**: uplinks (`set uplink port 19:1 enable`), `set cards_all_auth`, VLANs de clientes (`set service … vid_begin … uplink … tagged`), VLAN/IP de gerência (`set manage vlan …`), rota padrão, SNMP e `set auto_save`. **Ler placas** usa o `showcard`.
  - **Autorizar ONU**: **Buscar** lê o `show discovery` (todas as PONs das placas GPON ou só as informadas, ex.: `1/2`) e o próximo ID livre pelo `show authorization`. O script faz `set whitelist phy_addr address … action add slot S pon P onu O type T`, a VLAN na porta LAN (`set epon … service … vlan_mode tag`) ou o PPPoE na ONU roteada (`set wancfg …` + `onuveip`), `apply onu … vlan` e `save`.
  - **Desautorizar ONU**: a FiberHome remove pelo serial: informe slot/PON/ONU e **Conferir** lê o serial e o tipo; o script usa `set whitelist … action delete`.
  - **Diretório**: firmwares novos usam `cd onu`, antigos `cd gpononu`; o BastiON descobre sozinho na leitura e o botão deixa trocar.
  - **ONUs off**: ainda não (falta confirmar como a AN5516 mostra a hora da última queda).
- **GPON**: escolha a OLT FiberHome em **GPON → Configurar**: estado online/offline de cada ONU pelo `show authorization` e alerta de queda em massa por PON. O sinal aparece ao abrir a ONU (`show optic_module`).

Ainda sem testar em equipamento real: a leitura de `showcard`, `show discovery` e `show authorization` é tolerante (procura o serial FHTT… e o estado up/dn em cada linha). Se algo vier vazio, a tela mostra a resposta da OLT — mande essa saída para ajustar. A AN6000 (CLI nova) não é suportada.

## 58. SOC — Política de comandos e aprovação

Menu **Painel SOC → Política de comandos**. Cada comando, antes de chegar ao equipamento, passa pelas regras — no **terminal web** (na hora do Enter), **Execução em Lote**, **roteiros** (web e Telegram), **Script de OLT** e nas alterações do **assistente de IA**.

- **Ações**: *Bloquear* (não envia; abre incidente no SOC), *Pedir aprovação* (outro administrador aprova), *Alertar* (envia e abre incidente) e *Permitir* (exceção para as regras de baixo, ex.: admins podem `reboot`).
- **Escopo** de cada regra: fabricante, tags dos equipamentos, perfil (admin/operador), usuários e onde (terminal, lote…). O padrão é uma expressão regular sobre o comando (sem diferenciar maiúsculas).
- **Regras prontas**: bloquear apagar configuração/formatar; aprovação para reboot e para derrubar/alterar BGP; alerta para desligar interface e mexer em usuários/AAA. Use **Simular** para testar comandos contra as regras sem registrar nada.
- **Aprovação**: o pedido aparece em **Aprovações** e no Telegram (grupo de alertas) com botões *Aprovar/Negar* — no Telegram só vale para administrador com o ID vinculado em Assistente IA. Quem pediu não aprova o próprio pedido (dá para liberar nas configurações se houver um único admin).
  - **Terminal**: o Enter fica segurado; aprovado, o comando segue sozinho; negado ou sem resposta no prazo, a linha é apagada. *Ctrl+C* cancela o pedido.
  - **Lote, roteiro, OLT e IA**: a execução volta com "precisa de aprovação (pedido #N)"; depois de aprovado, execute de novo (a aprovação vale uma vez, para os mesmos comandos e equipamento, pelo tempo configurado).
- **Eventos**: tudo que a política pegou (bloqueios, alertas, pedidos, aprovações e execuções aprovadas), com busca por usuário, equipamento ou comando. Os incidentes saem com a origem **SOC**.
- O terminal reconstrói a linha da tela (histórico, Tab, edição no meio), e compara também com o que foi digitado: vale a decisão mais restritiva. Linhas de senha não são avaliadas.

## 59. SOC — Envio para SIEM e auditoria da interface

Menu **Painel SOC → SIEM e auditoria** (só administradores).

- **O que sai**: logins (ok, falha, bloqueio), sessões de acesso (início/fim do terminal, web, RDP, Winbox e comandos em lote), comandos pegos pela política e ações do assistente de IA, **alterações feitas na interface/API** (quem fez POST/PUT/DELETE em qual caminho, de qual IP) e incidentes (aberto/resolvido). Cada destino escolhe as categorias e uma severidade mínima (0–10).
- **Destinos** (até 10):
  - **Syslog** UDP, TCP ou TCP+TLS (RFC 5424, facility local4), com a mensagem em **CEF** (Wazuh, ArcSight, Sentinel), **JSON** ou **LEEF** (QRadar).
  - **GELF** (Graylog) por UDP ou TCP.
  - **Splunk HEC** (token guardado criptografado).
  - **HTTP/Webhook** com JSON em lote e cabeçalho de autenticação (Elastic, Logstash, n8n…).
- Só sai o que acontecer depois de ligar (não reenvia o histórico). Envio a cada 10 s; se o SIEM cair, os eventos ficam numa fila em memória (até 5 000 por destino) e o status mostra o erro. **Testar** manda um evento de teste na hora.
- **Auditoria da interface**: a mesma trilha de alterações, consultável na tela, guardada por 180 dias.

No Wazuh, basta um `<remote>` com `<connection>syslog</connection>` e o IP do BastiON em `<allowed-ips>`; o decoder CEF nativo já entende os campos `suser`, `src`, `dhost`, `act` e `outcome`.

## 60. SOC — Logins suspeitos e cerca geográfica

Menu **Painel SOC → Logins suspeitos** (só administradores). Cada login certo é comparado com o histórico do próprio usuário (90 dias):

- **País novo**, **operadora (ASN) nova**, **IP novo**, **viagem impossível** (troca de país em menos de N horas), **horário fora do costume** (com 20+ logins de histórico), **navegador/sistema novo** e **acerto depois de várias falhas** (força bruta que deu certo). Dois sinais juntos sobem a severidade.
- A partir da severidade escolhida abre incidente com origem **SOC** e, se o usuário tiver o Telegram vinculado (Assistente IA), pergunta **"Foi você?"** no privado. *Não fui eu* encerra todas as sessões dele na hora e abre incidente crítico. Na tela: *Foi o usuário* ou *Encerrar sessões dele*.
- **Cerca geográfica**: só aceita login dos países da lista (ex.: `BR`). Rede interna, IPs sem país conhecido e as **redes confiáveis** sempre passam; dá para não aplicar aos administradores. O BastiON recusa salvar uma lista que bloquearia o seu próprio acesso.
- O país/operadora vem da **base IP → ASN** (Análise de Flow → Configurações). Sem ela, valem só IP novo, horário, navegador e força bruta.
- **Últimos logins**: logins e falhas com país, operadora e navegador, filtrando por e-mail.

## 61. SOC — Threat intel no Flow

Menu **Painel SOC → Threat intel** (só administradores). O coletor de flow confere a origem e o destino de **cada flow** contra listas públicas de IPs maliciosos e registra, por dia, quem falou com quem.

- **Listas** (atualizadas a cada 6 h pelo servidor): abuse.ch Feodo Tracker (C2), Spamhaus DROP v4/v6 (blocos sequestrados), Emerging Threats (comprometidos), blocklist.de (ataques SSH/mail/web), CINS Army (scanners) e, opcionais, DShield e saídas Tor. Dá para somar **listas próprias** por URL (um IP/CIDR por linha, com categoria), uma **lista manual** e uma lista de **nunca alertar** (falsos positivos). Se um download falha, a versão anterior continua valendo.
- **Saída × entrada**: os **prefixos próprios** do Flow (Análise de Flow → Configuração) dizem qual lado é seu. **Saída** (um host seu falando com C2/malware/comprometido/bloco DROP) abre incidente com origem SOC — normalmente é cliente infectado; veja também Flow → Botnet. **Entrada** (scanners, força bruta) é ruído de fundo da internet: fica registrada e só vira incidente se você definir um mínimo de flows por dia.
- **Ocorrências**: resumo por categoria, seus hosts com mais contatos maliciosos e a tabela (sentido, IP seu, IP malicioso, lista, portas, flows, volume). **Consultar IP** mostra em quais listas o IP está, país/operadora e todas as ocorrências dele no flow.
- O **login anômalo** também usa as listas: login vindo de IP listado entra como sinal ("IP em lista de ameaças").
- Ocorrências guardadas por 30 dias (configurável).
- **Menos falso positivo**: resposta do seu host a uma varredura (RST, SYN-ACK sem dados, ICMP, resposta de DNS/serviço da porta baixa para a porta alta do scanner) conta como **entrada**, com a marca "respondeu N×". Um incidente por **host + categoria** (não um por IP remoto), com os IPs mais ativos na descrição; saída para DROP/atacante/comprometido só alerta a partir de N pacotes no dia (C2 e malware: sempre); **hosts locais ignorados** (honeypot, servidor exposto de propósito); o incidente **fecha sozinho** depois de N horas sem tráfego. Os incidentes do formato antigo (um por IP) são encerrados sem aviso no primeiro ciclo.
- **Bloqueio na borda** (aba própria): escolha as categorias (padrão DROP + C2) e o roteador baixa a lista sozinho por um endereço com token — formatos texto, MikroTik (.rsc com address-list que expira em 2 dias), Junos (prefix-list) e Cisco (object-group). A tela traz o script do MikroTik (script + scheduler de 6 h + regras em `/ip firewall raw`). Prefixos próprios, protegidos da mitigação e "nunca alertar" nunca entram.

## 62. SOC — Auditoria CERT.br (passiva)

Menu **Painel SOC → Auditoria CERT.br** (só administradores). Acha serviços que respondem para a internet e viram refletor de DDoS — DNS recursivo, NTP, SSDP/UPnP, SNMP, Memcached, Portmap, NetBIOS, mDNS, CLDAP, Ubiquiti, Chargen, WS-Discovery, TFTP, DVR — **sem varrer a rede**:

- **Pelo flow**: um IP dos seus prefixos respondendo de uma porta de serviço UDP para IPs de fora (porta de destino diferente da do serviço, para não confundir com o próprio cliente NTP/DNS). Confirma a partir de N destinos no dia e fecha sozinho quando para de responder por N dias. Ponha em **Nunca acusar** os servidores que respondem de propósito (DNS autoritativo, NTP público).
- **Pelos avisos**: cole o e-mail do CERT.br em **Importar aviso** (o BastiON acha os IPs e o serviço pelo assunto, porta ou texto) ou configure o e-mail/n8n para fazer POST no endereço de **Configurações** (JSON `{subject, text}` ou texto puro). Só IPs dos seus prefixos entram.
- **Pelos backups**: botão **Adicionar as regras na Conformidade** — MikroTik com `allow-remote-requests=yes`, servidor NTP, UPnP e SOCKS ligados; Cisco `ip dns server` e `ntp master`; Huawei `dns proxy enable`; Juniper `system services dns`.
- Cada pendência mostra o prefixo do IPAM (cliente/POP), as fontes (flow e/ou aviso), quantas vezes voltou e como corrigir. Item novo abre incidente com origem SOC.

## 63. SOC — CVEs do firmware

Menu **Painel SOC → CVEs do firmware** (só administradores). A versão de cada equipamento — a mesma que a Conformidade lê dos backups — é cruzada com a **NVD** (NIST) e com o catálogo **KEV** da CISA (vulnerabilidades exploradas ativamente).

- **Produtos**: MikroTik RouterOS, Juniper Junos, Cisco IOS / IOS XE / IOS XR / NX-OS (pelo número da versão e pelo cabeçalho do backup) e Huawei por modelo (`<modelo>_firmware` na NVD — cobertura parcial). ZTE, Datacom, FiberHome e Linux quase não têm dados na NVD: informe produto e versão à mão no detalhe do equipamento (ex.: `mikrotik:routeros` / `7.11.2`) quando o automático não servir.
- A base é baixada pelo servidor a cada N dias (só os produtos que você tem) e a comparação é local. Sem chave da API a NVD é lenta (5 consultas a cada 30 s) — peça uma chave gratuita no site da NVD e cole em ⚙.
- **Incidente** (origem SOC) para CVE KEV e/ou acima do CVSS escolhido, um por equipamento e CVE; fecha sozinho quando o firmware é atualizado e a CVE deixa de valer.
- Limitação: a NVD às vezes liga a CVE a "sistema X rodando no modelo Y"; o BastiON olha só o sistema, então pode aparecer CVE de outro modelo da mesma linha — cada CVE traz o texto e o link da NVD para conferir.

## 64. SOC — Login único (SSO / OpenID Connect)

Menu **Painel SOC → Login único (SSO)** (só administradores). Botão "Entrar com …" na tela de login para Google Workspace, Microsoft Entra ID, Keycloak, Authentik, Authelia ou qualquer provedor OpenID Connect.

1. **Adicionar** o provedor (modelos prontos) e preencher o **emissor** (issuer — ex.: `https://accounts.google.com`, `https://login.microsoftonline.com/<TENANT_ID>/v2.0`, `https://sso.exemplo.net/realms/<REALM>`).
2. No provedor, criar o app/client do tipo *Web* e cadastrar **exatamente** a **URL de retorno** mostrada (`<endereço público>/api/auth/sso/<id>/callback`). O endereço público vem do `PUBLIC_URL` do `.env` e pode ser trocado na tela.
3. Colar **client ID** e **client secret** (guardado criptografado), salvar e **Testar** (confere discovery e chaves).

- **Quem entra**: o e-mail da conta do provedor precisa existir no BastiON — ou ligue *Criar o usuário no 1º login* (com o perfil padrão) e restrinja por **domínio** (ex.: `exemplo.net`). E-mail não verificado é recusado.
- **Perfil pelos grupos** (opcional): claim `groups` (ou `roles`) → Administrador/Operador/View, atualizado a cada login; *Só quem está num grupo* bloqueia o resto. O único administrador nunca perde o perfil.
- **Quem pode usar o SSO**: *Todos* (quem tem usuário ou é de um domínio liberado) ou *Só os usuários marcados*. Neste modo ninguém é criado no 1º login: libere cada pessoa.
- **Por usuário** (Painel SOC → Login único → Por usuário, ou Usuários → editar → *Como ele entra*): *Padrão* (segue as regras gerais), *Senha e SSO*, *Só SSO* (a senha passa a ser recusada) ou *Só senha* (o SSO é recusado). O modo da pessoa vale acima da regra geral. Você não pode deixar a sua própria conta *Só SSO*, e o único administrador sempre consegue entrar com senha. A tela avisa quem ficaria sem nenhum jeito de entrar.
- **Senha só para administradores** (regra geral para quem está no *Padrão*): os demais só entram pelo SSO; o login com senha do admin fica como acesso de emergência.
- **Segurança**: authorization code + PKCE (S256), state e nonce de uso único, id_token conferido pela chave pública do provedor (emissor, audiência, validade). O navegador recebe só um código de 90 s trocado pela sessão. O 2FA fica com o provedor (o 2FA obrigatório do BastiON não vale para usuário criado pelo SSO); **cerca geográfica** e **login anômalo** continuam valendo, e o login aparece no histórico como `sso:<id>`.

## 65. SOC — Servidor TACACS+ (login nos equipamentos com os usuários do BastiON)

Menu **Painel SOC → TACACS+**. O container `tacacs` (mesma imagem do backend, sobe com o `update.sh`) escuta **TCP 49**; quem decide é o backend.

- **Passo a passo**: (1) em *Ajustes*, o IP do BastiON que os equipamentos alcançam; (2) em *Equipamentos*, os grupos (IPs/redes de origem + fabricante) — cada grupo nasce com a sua chave; (3) em *Usuários*, ligue o TACACS por pessoa (nome no equipamento + senha TACACS, ou *gerar* e mostrar uma vez) e crie **contas de serviço** (ex.: o usuário que o próprio BastiON usa nos backups); (4) em *Script*, escolha o grupo/fabricante e copie, baixe ou leve para a Execução em Lote; (5) libere a porta: `ufw allow from REDE_DE_GERENCIA to any port 49 proto tcp`.
- **Fabricantes**: Cisco IOS/IOS-XE, IOS XR, NX-OS, Huawei VRP (HWTACACS, `domain default_admin`), Juniper Junos (usuários-modelo `bastion-admin`/`bastion-oper`/`bastion-ro` + `local-user-name`), ZTE ZXAN (C300/C320/C600), Datacom DmOS e genérico. Os modelos de **ZTE e Datacom** precisam ser conferidos no manual do firmware; qualquer modelo pode ser **editado e salvo** na própria tela (`{{server}}`, `{{secret}}`, `{{source}}`; linhas `?source`/`?cmd`/`?acct` só entram com a opção ligada). MikroTik não tem TACACS+ (só RADIUS).
- **Sempre com fallback local**: os scripts deixam o login local como segundo método; se o BastiON não responder, o serviço devolve ERROR e o equipamento cai no local. Aplique em um equipamento, mantenha a sessão aberta e teste numa segunda janela (ou use *Visão geral → Testar um login*, que faz um login TACACS+ real no serviço).
- **Perfil**: Administrador/Operador → priv-lvl 15; Visualização → priv-lvl 1 e só comandos de consulta. Junos recebe o usuário-modelo; NX-OS, roles; IOS XR, task group (tudo ajustável).
- **Comando a comando**: com autorização de comandos no equipamento, cada comando passa pela **Política de comandos** (canal *Direto no equipamento*): bloquear nega na hora, *pedir aprovação* abre o pedido (Telegram) e libera uma vez depois de aprovado, *alertar* abre incidente.
- **Senha**: TACACS própria (padrão), a mesma do BastiON ou qualquer uma; com 2FA ligado em *Ajustes*, quem tem 2FA digita a senha seguida dos 6 números do app. Cada pessoa troca a própria senha em *Meu acesso*. CHAP não é aceito (a senha só existe como hash): use PAP/ASCII.
- **Registro**: logins (também em Usuários → histórico de logins, com bloqueio após 5 erros em 15 min), autorizações negadas e a contabilidade (sessões e comandos digitados) em *Eventos*, enviados ao **SIEM**. IP fora dos grupos tem a conexão fechada na hora.

## 66. Arquivos (FTP) — equipamentos baixam e enviam arquivos, direto ou pelos jumps

Menu **Operação → Arquivos (FTP)**. O BastiON vira o servidor FTP dos equipamentos (firmware para as OLTs, `startrun.dat`, backups), sem precisar de FileZilla em outra máquina.

- **Acesso**: crie com um nome, *por onde o equipamento chega* (BastiON direto ou um jump), pasta, validade (2 h … 30 dias, ou *sem prazo* para backup automático do equipamento), se pode enviar e, opcional, de quais IPs. Usuário e senha são gerados e valem só naquele caminho. *Comandos* mostra o comando pronto para ZTE TITAN (`copy ftp //…`), Huawei VRP, Cisco, Juniper, MikroTik e curl, com IP, porta, usuário e senha preenchidos.
- **Pelo jump**: o BastiON usa a conexão SSH que já mantém com o agente e pede ao SSH do jump uma porta de escuta (como `ssh -R`): o equipamento conecta em `IP_DO_JUMP:2121`. Modo **ativo** (PORT) funciona sem nada a mais: o BastiON abre a conexão de dados até o equipamento pelo próprio jump. Modo **passivo** usa as portas 2122-2129 no jump e anuncia o IP do jump (descoberto com `hostname -I`, ajustável em Ajustes). A porta só fica aberta enquanto houver acesso válido e volta sozinha se o túnel cair.
- **No jump**: para a porta aparecer na rede do jump (e não só no 127.0.0.1), o sshd precisa de `GatewayPorts clientspecified` (a tela avisa e mostra o comando) e `AllowTcpForwarding yes` (padrão). Porta abaixo de 1024 exige root no jump: se o equipamento não aceitar porta diferente de 21, redirecione no jump com `iptables -t nat -A PREROUTING -p tcp --dport 21 -j REDIRECT --to-ports 2121`.
- **Direto no servidor**: porta 2121 e passivas 30000-30009 (libere no `ufw` só para a gerência).
- **Arquivos**: a aba *Arquivos* é a mesma pasta do FTP (`/data/ftp`, no volume de dados): enviar pelo navegador (arrastar e soltar), baixar, renomear, criar pasta, apagar. Cada acesso enxerga só a sua pasta.
- **Direto no equipamento (SFTP/SCP)**: quando o equipamento não alcança o BastiON nem o jump (NAT no meio — o `show users` da OLT mostra um IP que não é o do jump), use a aba *Direto no equipamento*: o BastiON entra pelo mesmo caminho do SSH (BastiON → jump → equipamento), lista as pastas e **traz** o arquivo (ex.: `/datadisk0/DATA0/startrun.dat`, salvo em `equipamentos/<nome>`, sem sobrescrever) ou **envia** um arquivo da área (firmware). Tenta SFTP e, se o equipamento não tiver, SCP; o erro diz o que ligar no equipamento (ex.: Huawei `sftp server enable`, Cisco `ip scp server enable`). Equipamento por Telnet não serve (precisa de SSH).
- **Registro**: logins, envios, downloads e exclusões em *Transferências*, com quem, de qual IP e por qual jump; vão também para o SIEM. FTP manda senha em texto puro: use acessos com prazo curto e restritos aos IPs dos equipamentos.

## 67. IPAM — Documentação por grupo e importação do phpIPAM

Em **Inventário → IPAM**:

- **Documentação**: crie quantos **grupos** quiser (uma rede separada, uma cidade, um cliente, uma VRF). Cada grupo tem os seus prefixos (VLAN, VRF, gateway, local, observação) e os seus IPs (hostname, descrição, MAC, dono, situação — em uso, reservado, DHCP, desligado — e observação). O **mesmo IP pode estar em vários grupos**; dentro de um grupo ele aparece uma vez por VRF. Ao abrir um prefixo: uso, **IPs livres** (clique para documentar), em quais equipamentos o IP aparece nas configurações (backups) e em quais outros grupos ele também está documentado. Exporta e importa CSV (ip; hostname; descrição; mac; dono; situação; vrf; observação).
- **phpIPAM**: informe a URL, o App ID (Administração → API, com leitura) e o token do app ou usuário/senha. *Conectar e ver seções* lista as seções com as sub-redes; para cada uma escolha *grupo novo*, um grupo existente ou *não importar*. A importação traz as sub-redes (com VLAN e VRF) e, se marcado, os endereços com hostname, descrição, MAC, dono e situação (tags do phpIPAM), sem apagar nada; *sobrescrever* atualiza o que já estava documentado. Rodar de novo só acrescenta o que é novo.

## 68. Virtualização — Proxmox VE e VMware ESXi / vCenter

Menu **Monitoramento → Virtualização**. Monitora e opera os hypervisors, direto do servidor ou **pelo jump** (o BastiON abre um túnel SSH `-L` pelo agente até a API, como no Acesso Web).

- **Proxmox VE** (4.x a 8.x, nó solto ou cluster — cadastre qualquer nó e o cluster inteiro aparece): token de API (6.2+, `usuario@realm!nome` + segredo) ou usuário/senha (`root@pam`, `monitor@pve`). Para só ver, papel `PVEAuditor`; para ligar/desligar e snapshot, `PVEVMAdmin`. A tela mostra os comandos `pveum`.
- **VMware** (ESXi 5.5 a 8.x direto, ou o vCenter para ver todos os hosts): usuário e senha; para monitorar basta *Somente leitura*. ESXi antigo com TLS 1.0 conecta quando *Conferir certificado* está desligado. **ESXi com licença gratuita** deixa a API só em leitura: ligar/desligar e snapshot retornam o aviso de licença — use o vCenter ou a interface web.
- **O que mostra**: hosts (CPU, memória, versão, manutenção, tempo ligado), VMs e containers LXC (estado, CPU, memória, disco, IP pelo VMware Tools, tags), templates, storages/datastores com uso, gráfico de CPU e memória das últimas 24 h (guarda 30 dias). Coleta a cada 60 s.
- **Ações**: ligar, desligar pelo sistema, reiniciar, suspender, desligar e reset à força (pedem confirmação), snapshots (criar com ou sem memória, voltar, apagar). Tudo fica em *Ações* com quem fez e o erro, se houve, e passa pela auditoria do BastiON. *Interface web* abre o Proxmox/ESXi pelo Acesso Web, pelo mesmo jump.
- **Alarmes** (abrem incidentes da rede com origem *Virtualização* e fecham sozinhos): API sem resposta, host fora do ar, storage indisponível ou acima do limite (padrão 90%), CPU (90%) e memória (95%) do host — limites ajustáveis por hypervisor — e **VM monitorada** (sininho) que parou.
- **Permissões**: módulo *Virtualização* por usuário; cada operador vê só os hypervisors que cadastrou (administrador vê todos). Senhas e segredos ficam cifrados no cofre do BastiON. Dependência nova no backend: `pyvmomi` (instalada pelo `update.sh` ao reconstruir a imagem).

## 69. Virtualização — Backup das VMs para o NAS (SFTP, FTP ou FTPS)

Em **Monitoramento → Virtualização → Backups**. O backup sai do hypervisor e vai **direto para o NAS** passando pelo BastiON em fluxo (nada é gravado no disco do servidor do BastiON).

- **Destinos**: o NAS por **SFTP** (recomendado; pode ser alcançado por um jump), **FTPS** (FTP com TLS) ou **FTP** (só direto; tudo vai sem criptografia). Informe a pasta base; *Testar gravação* cria e apaga um arquivo de teste. Estrutura no NAS: `pasta/<hypervisor>/<VM>_<id>/<AAAA-MM-DD_HHMMSS>/`.
- **Acesso SSH aos nós/hosts**: em *Editar hypervisor → Backup das VMs*, usuário (root), senha ou a chave global do BastiON e, se o nome do nó não resolver, o endereço de cada nó/host (`pve1 = x.x.x.x`). O SSH sai pelo mesmo jump do hypervisor.
- **Proxmox** (4.x a 8.x): o BastiON roda `vzdump <id> --mode snapshot --stdout` no nó onde a VM está (zstd no 6.2+, gzip antes). Sai o arquivo padrão `vzdump-qemu-…vma.zst` / `vzdump-lxc-…tar.zst`; para restaurar, copie para a pasta `dump` de um storage do Proxmox e use *Restaurar*. Modos: snapshot (VM ligada), suspend ou stop.
- **VMware ESXi** (5.5 a 8.x, **inclusive o gratuito**; ligue o SSH do host): snapshot temporário com `vim-cmd`, cópia do `.vmx` (como estava antes do snapshot), `.nvram` e dos discos (descritor + `-flat` compactado com gzip — disco thin vazio fica pequeno) e remoção do snapshot, mesmo se der erro ou for cancelado. VM que já tem snapshots (ex.: réplicas do Veeam/vSphere Replication) vai com a cadeia inteira (disco base + deltas + `.vmsd`/`.vmsn`), com os caminhos reescritos para a pasta do backup; os snapshots dela não são mexidos — só o temporário do BastiON é removido. Quando a VM ligada mantém algum disco travado ("Device or resource busy", comum com SEsparse), o BastiON consolida aquele disco com `vmkfstools -i … -d thin` numa pasta temporária `.bastion-tmp-<id>` no mesmo datastore (precisa de espaço livre igual ao usado pelo disco), copia o disco consolidado e apaga a pasta. Restaurar: envie a pasta ao datastore, `gunzip *.gz` e registre o `.vmx` (instruções no `RESTAURAR.txt` de cada cópia). Com vCenter, o SSH é feito em cada ESXi (nome do host no vCenter ou o endereço informado).
- **Rotinas**: hypervisor, destino, VMs (ou *todas*, com exceções), dias, horário (fuso `BASTION_TZ`, padrão America/Sao_Paulo) e quantas cópias guardar por VM. A limpeza das cópias antigas só acontece depois de um backup bem-sucedido; cópia com erro ou cancelada é apagada do NAS para não parecer backup bom. Uma rotina por hypervisor roda de cada vez; *Rodar agora* e *cancelar* na tela.
- **Acompanhamento**: *Execuções* mostra a VM atual, bytes, velocidade, tempo e o erro de cada VM. Falha abre incidente (origem *Virtualização*) que fecha sozinho no próximo backup bom daquela VM. Se o BastiON reiniciar no meio, a execução fica marcada com erro (rode de novo).

## 70. Virtualização — Restaurar, copiar e migrar VMs entre servidores

O BastiON faz o papel de um "Veeam" simples entre os hypervisors cadastrados (precisa do acesso SSH dos dois lados, em *Editar → Backup das VMs*). Tudo passa em fluxo pelo BastiON (direto ou pelos jumps), sem gravar no servidor dele.

- **Restaurar do NAS** (*Backups → Restaurar do NAS*): navegue hypervisor → VM → data, veja os arquivos da cópia e clique em *Restaurar*. Escolha o servidor de destino, o datastore/storage, o nome (e o VMID no Proxmox) e se liga no fim. Por padrão a VM restaurada ganha MAC/UUID novos (para conviver com a original); marque *Manter MAC e UUID* quando a original não existe mais.
- **Copiar / migrar** (botão de cópia em cada VM): *Cópia* deixa a original ligada (snapshot temporário, como no backup) e cria a cópia com identidade nova; *Migração* desliga a original pelo sistema (VMware Tools / ACPI / QEMU agent), copia, liga no destino mantendo MAC/UUID e deixa a original desligada — se algo falhar, a original é religada. O destino é conferido (nome, pasta, datastore, VMID, pasta temporária) antes de desligar a origem.
- **Combinações**: ESXi → ESXi (pasta nova no datastore, `.vmx` ajustado, discos thin devolvidos ao thin com `vmkfstools -K`, `vim-cmd solo/registervm`); Proxmox → Proxmox (vzdump da origem direto para a pasta temporária do nó e `qmrestore`/`pct restore`); **ESXi → Proxmox** (conversão: `qm create` com a CPU, memória e firmware do `.vmx`, discos gravados esparsos na pasta temporária do nó e `qm importdisk`; disco SATA e placa vmxnet3 por padrão para subir sem drivers novos; VM com snapshots é consolidada antes). Proxmox → VMware não é suportado.
- **Espaço**: no Proxmox a pasta temporária (padrão `/var/tmp`) precisa caber o vzdump ou o espaço usado pelos discos; ela é apagada no fim. Em caso de erro, a VM criada pela metade é removida.
- Acompanhe em *Backups → Execuções* (etiquetas *restauração*, *cópia*, *migração*), com cancelar. Cada operação fica também em *Ações* do hypervisor de destino.

## 71. Virtualização — Backup incremental (CBT), destino NFS e limpeza de snapshots

- **Incremental por CBT** (ESXi licenciado ou vCenter; ligado por padrão nas rotinas de VMware): o BastiON liga o *Changed Block Tracking* na VM (uma vez), tira o snapshot do backup e pergunta à API do ESXi quais blocos mudaram desde a cópia anterior. Um script Python pequeno, mandado para o próprio ESXi por SSH, lê só esses blocos do disco base (o completo lê só a parte alocada do disco). *Completo a cada N cópias* (padrão 7) começa uma cadeia nova. Cada cópia é uma pasta com `point.json`, `.vmx`, `.nvram` e `disk<N>.cbt` (a incremental tem o arquivo `_incremental`). A retenção nunca quebra cadeia: um completo só sai junto com as incrementais dele. Cai sozinho para o completo (com o motivo na execução) quando: a VM tem snapshots, o disco não é VMFS simples, o ESXi é gratuito (API bloqueada) ou o ESXi perdeu o histórico do CBT (changeId inválido → completo por CBT).
- **Restaurar uma cópia incremental**: o BastiON aplica o completo e as incrementais em ordem e monta o disco do dia escolhido — no ESXi (disco thin novo) ou no Proxmox (disco cru esparso + `qm importdisk`).
- **Destino NFS** (o mais rápido): informe o IP do NAS, o export (ex.: `/volume1/backup`) e um hypervisor para testar/navegar. O BastiON monta o NFS em cada host (datastore `BASTION-<id>` no ESXi via `esxcli storage nfs add`; `/mnt/bastion-<id>` no Proxmox) e o próprio host grava: vzdump direto no NFS, incremental gravado direto, e o completo do ESXi vira `vmkfstools -i` direto para o NFS (uma passada, consolida snapshots e funciona com disco travado). A restauração lê do NFS montado no destino (no Proxmox o `qmrestore` lê o arquivo direto do NFS). No NAS: export liberado para os IPs dos hosts, leitura/escrita e **sem root squash**; no Proxmox, pacote `nfs-common`.
- **Snapshots**: a lista de VMs mostra quantos snapshots cada uma tem; na câmera, *Apagar todos (consolidar)* remove todos e consolida (VMware: `RemoveAllSnapshots`; Proxmox: um por um). Snapshots antigos deixam o backup lento (disco travado) e impedem o incremental.

## 72. Virtualização — Proxmox → VMware e disco travado no ESXi 7+

- **Proxmox → ESXi** (cópia, migração ou restaurar backup vzdump): um nó Proxmox desempacota a VM (`vzdump … --stdout | vma extract`, ou o arquivo do backup com `zstd -dc`) na pasta temporária — precisa do espaço usado pelos discos; os discos vão para o ESXi pulando as partes zeradas (chegam thin, criados com `vmkfstools -c`) e o `.vmx` sai com CPU, memória, BIOS/UEFI e as placas de rede do `qemu-server.conf` (disco SATA e placa e1000e por padrão, ou PVSCSI/vmxnet3; *port group* escolhido). Na restauração de backup, escolha o Proxmox que desempacota. Container LXC não vira VM do VMware.
- **ESXi 7+ e VM ligada**: o ESXi não deixa abrir o disco da VM ligada por fora do `vmkfstools`, nem o disco base sob o snapshot. Quando isso acontece o incremental cai para o completo (por `vmkfstools`; com destino NFS vai direto para o NAS numa passada) e o BastiON lembra por 7 dias para não tentar de novo. Para ter incremental nessas VMs, ligue na rotina **Desligar a VM durante o backup**: a VM é desligada pelo sistema, copiada (só os blocos alterados) e religada no fim — mesmo se der erro.

## 73. Análise de Flow — Consulta detalhada, Consultar IP e leitura de ataque
O coletor passa a gravar o **flow detalhado**: um arquivo por minuto em `/data/flowraw` (volume `bastion_data`, agora
montado também no container `flow`) com IP de origem/destino, protocolo, portas de serviço, AS, interfaces e flags
TCP de tudo que passa nas interfaces monitoradas, já multiplicado pela amostragem. Com isso:

- **Consulta detalhada** (estilo Kentik): filtros por qualquer campo (IP ou bloco, AS, país, protocolo, porta ou faixa
  `1000-2000`, tamanho de pacote, flags TCP), com "é / não é", e até 3 agrupamentos cruzados (ex.: AS de origem ×
  IP de destino). Clique num valor da tabela para filtrar por ele; o ícone ⊘ exclui. Atalhos: quem mais baixa, quem
  mais envia, blocos e países de origem, pacotes por IP, tamanho de pacote. "Copiar tabela" cola direto no Excel.
- **Consultar IP**: digite um IP (ou um bloco `x.x.x.x/x`) e veja download/upload no tempo, de quais AS, blocos e IPs
  vem o tráfego, as portas e por qual interface entra. Bloco mostra também os IPs dele que mais consomem. Sem escolher
  interfaces, usa as de trânsito, PNI, IX e CDN (não conta duas vezes o mesmo tráfego).
- **Ataques → Analisar origens**: blocos /24, ASNs, países e IPs de origem, portas, tamanho de pacote, flags TCP e
  interface de entrada, com a assinatura (amplificação NTP, SYN flood…) e sugestões de filtro/Flowspec prontas para
  copiar ("copiar resumo" e "copiar blocos").

Retenção em **Análise de Flow → Configuração → Flow detalhado**: dias guardados (padrão 3) e espaço máximo (padrão
30 GB) — o que bater primeiro apaga os minutos mais antigos. O painel mostra quanto já ocupa e o espaço livre. Para
ver o tamanho no servidor: `docker compose exec flow du -sh /data/flowraw`. Consultas de até 72 h; períodos longos
sem filtro demoram mais — filtre por IP, bloco ou AS. Ataques anteriores à atualização não têm flow detalhado.
Porta efêmera (alta, de cliente) aparece como 0 para manter o volume de dados pequeno.

## 74. Script de OLT → Migração (trocar ONUs de OLT, PON por PON)
Leva as ONUs de uma OLT para outra, entre fabricantes ou modelos: ZTE C300 → C600/C650/C620, Huawei → ZTE, FiberHome →
ZTE, ZTE → Huawei, ZTE → FiberHome… Em **Script de OLT → Migração**:

1. **Origem** — OLT de origem e de onde ler: *último backup* (ZTE e Huawei: serial, tipo, nome, descrição, VLANs, modo
   das portas, perfil de banda, usuário PPPoE), *ler agora da OLT* (`show running-config` / `display
   current-configuration`; na FiberHome, `show authorization` de cada PON: serial, tipo e posição) ou *planilha*
   (`pon;onu;serial;tipo;nome;vlan;modo;portas`, qualquer fabricante). Senha de PPPoE nunca é lida.
2. **PONs a migrar** — marque só as PONs que vai mudar agora (dá para migrar por partes e voltar depois para as outras) e
   a PON de destino de cada uma ("mesma numeração" ou "em sequência a partir de…"). Duas PONs podem ir para uma só.
3. **Destino** — OLT, modelo/CLI (TITAN, C300, Huawei, FiberHome), manter o ID ou renumerar (o Huawei numera de 0: o
   ID é ajustado sozinho) e de onde vem o nome da ONU.
4. **Ajustes** — troca de VLAN, tipo da ONU no destino (onu-type da ZTE / tipo da FiberHome), line/srv profile e gem
   port por VLAN (Huawei), perfil de T-CONT (ZTE) e o serviço padrão para ONUs sem VLAN lida.

**Gerar plano** confere no último backup do destino os IDs já ocupados (só a ONU em conflito muda de ID) e os seriais
já autorizados lá. ONUs com pendência (sem serial — LOID/senha —, sem tipo, sem perfil) ficam fora dos scripts e
aparecem marcadas. O plano fica salvo (**Migrações salvas**). Para cada PON: *Script do destino* / *Aplicar no destino*
→ mudar a fibra → *Conferir no destino* (lê quais ONUs subiram) → *Remover na origem* (só libera depois de aplicar no
destino). *Desfazer* remove do destino o que foi migrado. Na mesma OLT (troca de placa) a ordem é remover primeiro.
Tudo passa pela política de comandos e fica no histórico de sessões; ONU roteada migra a VLAN — a WAN/PPPoE continua
na própria ONU (ou no TR-069).

## 75. Mapas → Mapa automático (descobrir enlaces e tráfego real)

Em **Mapas**, o botão **Mapa automático** (barra lateral) ou **Descobrir enlaces** (no mapa aberto) analisa os equipamentos que você escolher — filtre por tag (grupo/backbone) e fabricante e marque os que entram.

- O BastiON lê por SNMP as interfaces, os IPs e duas amostras de tráfego (intervalo configurável, padrão 10 s) e, opcionalmente, a tabela LLDP (LLDP-MIB).
- Enlaces L3: as duas pontas na mesma sub-rede /29–/31. Enlaces L2: vizinhos LLDP que também estão na seleção. Por padrão, as portas físicas de um bundle (Eth-Trunk/ae) cujo par já está ligado por IP ficam de fora; marque **incluir portas físicas** para ver cada membro.
- O resultado mostra cada enlace com interface A/B, capacidade e uso A→B / B→A em tempo real. Desmarque o que não quiser e escolha **Criar mapa novo** ou **Acrescentar em** um mapa existente (não duplica nós nem enlaces e mantém as posições).
- Vizinhos LLDP fora da seleção aparecem em uma lista à parte, com botão para incluí-los e rodar de novo.
- Depois de salvo, o mapa passa a ser coletado pelo monitor normalmente (tráfego ao vivo nos enlaces).
- Requisitos: SNMP configurado nos equipamentos; LLDP habilitado onde quiser enlaces L2.

## 76. Documentação BGP (grupos, communities, prefixos, pares e config padrão)

Menu **Documentação BGP** (módulo `bgpdoc`; libere em Usuários para quem não é admin).

- **Visão geral**: um cartão por grupo (empresa/backbone com o ASN) com contagens de communities, prefixos e pares por tipo, e exportação da documentação em Markdown.
- **Communities e prefixos**: catálogo de communities do grupo (valor, nome, papel, alvo, descrição). O papel define o que a config padrão faz com ela (marcar rota de upstream/cliente/IX/CDN, blackhole, no-export…). Abaixo, documente **prefixo + ASN + communities**: fica registrado no grupo, com quem e quando. Community fora do catálogo aparece destacada.
- **Pares BGP**: upstreams, downstreams, IX/PTT, CDN e iBGP, com IPs, roteador, interface/VLAN, banda, circuito, limites de prefixos, local-pref, o que exportar, contatos do NOC e a **sessão agora** (vinda do Monitor BGP pelo IP do vizinho). **Importar do Monitor BGP** traz as sessões que ainda não estão documentadas.
- **Config padrão**: escolha fabricante (Huawei VRP, Junos, Cisco IOS-XE, MikroTik v7), pares, ASN local e router-id. Sai prefix-list dos próprios, community-list de clientes, políticas de entrada (upstream/IX/CDN negam seus prefixos, removem a community de cliente, marcam a do papel e o local-pref; cliente aceita só os prefixos dele) e de saída, max-prefix e os peers. Senha MD5 nunca é guardada: sai como `<SENHA>`. Revise antes de aplicar.

## 77. Mapas → traçado livre dos enlaces e visão Satélite

**Traçado livre (Editar → Mover):**
- Arraste a bolinha do meio de um enlace para levar a linha por onde quiser. Isso cria um ponto no traçado.
- Com o enlace selecionado, os **+** de cada trecho criam mais pontos. Arraste os quadrados para mover; duplo clique apaga o ponto.
- No painel do enlace você escolhe o traçado **curvo** (passa suave pelos pontos) ou em **segmentos retos**, e **Traçado automático** volta ao padrão.

**Visão Satélite (botões Esquema | Satélite, em cima do mapa):**
- Os equipamentos ficam na posição geográfica, sobre imagem de satélite (Esri), ruas (OpenStreetMap), fundo escuro (CARTO) ou um servidor de tiles próprio (`https://.../{z}/{x}/{y}.png`). No satélite dá para ligar os nomes das cidades e divisas por cima.
- Posicionar: em Editar, arraste a caixa até a cidade ou selecione o equipamento e cole a coordenada (Google Maps → botão direito no local → clique na coordenada). Aceita `-20.7700, -41.5300` ou graus/minutos (`20°46'S 41°32'W`). Quem ainda não tem posição aparece com borda tracejada perto dos demais.
- O campo **ir para** centraliza o mapa numa coordenada (útil para começar um mapa novo).
- O traçado dos enlaces no satélite é separado do esquema: dá para desenhar o caminho real da fibra sem bagunçar o desenho lógico.
- **Fundo** (em Editar): tipo de mapa, tamanho das caixas e opacidade. A visão em que o mapa estava ao salvar é a que ele abre por padrão, inclusive no painel NOC.
- No satélite os equipamentos aparecem como **ícone de roteador** (anel colorido = status). Clique no ícone para ver nome, IP, status, latência e enlaces. Em **Fundo** dá para voltar às caixas com nome ou mostrar o nome embaixo do ícone.
- As caixas e linhas mantêm o tamanho na tela em qualquer zoom; o tráfego ao vivo continua igual.
- O navegador de quem abre o mapa precisa acessar o servidor de tiles escolhido (os tiles não passam pelo BastiON).

## 78. Mapas → Link do mapa (abrir sem login em qualquer PC ou TV)

Em **Mapas → Link do mapa** (ou no botão **Link do mapa** de um mapa aberto) crie um link: nome, os mapas que aparecem (na ordem marcada), de quanto em quanto tempo troca de mapa e se mostra os IPs.

- O link `https://SEU-BASTION/tv/<código>` abre o mapa em tela cheia **sem login**. Mostra o tráfego ao vivo dos enlaces (a cada 10 s), o relógio, os contadores de enlaces down, acima de 80% e equipamentos offline, e um rodapé com os alarmes de todos os mapas do link.
- Na tela: ← → trocam de mapa, espaço pausa a troca automática, F põe em tela cheia. O navegador tenta manter a tela acesa.
- **.html**: baixa um arquivo pequeno que abre o mapa em tela cheia e mostra um aviso, recarregando sozinho quando a conexão volta (bom para pendrive, Chromecast ou mini PC).
- Mapas em visão Satélite abrem no satélite. As alterações nos mapas aparecem na TV em até 5 min.
- Segurança: o link só dá acesso aos mapas escolhidos (nomes, status e tráfego). Sem "mostrar IPs", os endereços e as mensagens de erro SNMP ficam escondidos. **Trocar endereço** invalida o endereço antigo na hora; desmarcar "link ativo" tira o link do ar. A lista mostra quando e de qual IP cada link foi aberto por último.

## 79. Mapas → Alarmes: vários equipamentos de uma vez e monitoramento automático de interfaces

Na aba **Alarmes** de Mapas, a lista de equipamentos agora vem **separada por grupo (tag)**:

- Marque equipamentos um a um ou o grupo inteiro (caixa no cabeçalho do grupo). A busca filtra por nome, IP ou grupo. Clicar no nome continua abrindo a escolha interface por interface.
- Com equipamentos marcados, escolha a regra: **portas físicas que estão up** (padrão), **portas físicas com descrição**, **todas as portas físicas** ou **personalizado** (expressões de incluir/não incluir sobre nome e descrição, só up, só com descrição). As regras prontas deixam de fora loopback, gerência, VLAN lógica, túnel, PPPoE, subinterface (.N) e ONU.
- **Automático** (ligado por padrão): a regra fica valendo no equipamento. A cada 30 min o BastiON relê as interfaces por SNMP e as novas que casarem com a regra entram sozinhas no monitoramento, com um aviso no Telegram.
- **Tirar interfaces**: lixeira na linha, marcar várias e **Tirar N do monitoramento**, ou **tirar** direto no evento de queda. Uma interface retirada fica guardada em "retiradas" e a regra automática **não a traz de volta**; clique nela ali para voltar a monitorar.
- No cabeçalho de cada equipamento: quantas estão down, o selo **auto** (clique para pausar/ligar) e a lixeira para parar de monitorar o equipamento inteiro.

## 80. Automação → Grupos de alerta do Telegram

Além do chat principal, crie outros destinos em **Automação → Grupos de alerta do Telegram** (só administrador):

- **Bot**: o mesmo bot do BastiON em outro grupo, ou **outro bot** (token próprio, guardado criptografado e nunca mostrado de volta).
- **Chat ID**: adicione o bot ao grupo e mande `/id` — o bot do BastiON responde com o chat ID (e o tópico, se o grupo usa tópicos). Para outro bot, mande uma mensagem no grupo e use **Descobrir chat ID**.
- **Recebe alertas de**: equipamentos de algumas tags (grupos), equipamentos específicos ou todos. **Tipos**: interface, equipamento, configuração alterada, incidentes (nenhum marcado = todos).
- **Exclusivo**: os alertas desses equipamentos deixam de ir para o chat principal (grupo seletivo, só para aquelas pessoas).
- **Testar** manda uma mensagem de teste. O histórico de alertas mostra o resultado por grupo.
- Avisos do sistema (login bloqueado, backup, resumo diário…) continuam só no chat principal. Os botões de incidente (Reconhecer/Resolver) só aparecem nos grupos que usam o bot do BastiON.

## 81. Fuso horário dos alertas

Os containers do BastiON usam o fuso **America/Sao_Paulo** (antes ficavam em UTC e os horários nos alertas do Telegram apareciam 3 h adiantados). Vale para o texto dos alertas, o resumo diário e as horas de agendamento (backup de configuração, backup do banco, resumo diário), que passam a ser no horário local.

Para outro fuso, coloque no `deploy/.env` (ex.: `TZ=America/Manaus`) e rode `sudo bash /opt/bastion/deploy/update.sh`.

## 82. Disponibilidade: mapa estilo The Dude (equipamentos e submapas pelo ICMP)

Menu **Monitoramento → Disponibilidade** (módulo `avail`; libere em Usuários para quem não é admin).

- **Mapas e submapas**: crie o mapa principal (+ na lista) e, em **Editar**, coloque **Equipamentos** (escolha por grupo/tag e, em **Colocar em**, este mapa ou qualquer submapa — vão direto para dentro dele; também pelo botão **Colocar equipamentos dentro** ao clicar num submapa), **Submapa** (um mapa novo ou um que já existe) e **Texto**. Com **Ligar**, clique em dois itens para desenhar a ligação. Arraste para posicionar; Delete tira o item selecionado. Um mapa pode ser submapa de vários outros.
- **Cores**: verde-água = respondendo, âmbar = instável (perda ou latência acima do limite), vermelho pulsando = sem resposta, cinza = aguardando o primeiro ping. O submapa mostra o total de equipamentos **que estão dentro dele** e um anel com a fatia de cada estado; fica vermelho se algum deles parar de responder. Não soma os submapas que ele tem dentro (no Dude os POPs apontam uns para os outros); a exceção é o mapa que só tem submapas (índice), que olha um nível abaixo. Dois cliques no submapa abrem tudo que tem dentro (editando, salva antes de abrir); o caminho aparece no topo. O link sem login tem o mesmo comportamento.
- **Ping (ICMP)**: o BastiON pinga todos os equipamentos que estão em algum mapa, a cada 30 s por padrão — do servidor, ou do jump quando o equipamento é acessado por agente. "Sem resposta" depois de 2 ciclos seguidos. Ajustes (engrenagem, admin): intervalo, pacotes, ciclos para cair, limites de instável e aviso no Telegram (segue os grupos de alerta, tipo Equipamento).
- **Incidentes (painel lateral)**: à direita do mapa, sempre visível, a lista do que está com problema agora — equipamento sem resposta, instável, **com perda de pacote** (qualquer perda no último ping, mesmo abaixo do limite de instável) e **porta/rota DOWN** (ligação com interface SNMP) — com há quanto tempo e em qual submapa está. Clique num incidente para ir até ele (abre o submapa se precisar). O que voltou sai da lista na hora (o histórico fica no aviso do Telegram). Dá para esconder no X e voltar pelo botão **Incidentes** do topo. O link do mapa sem login mostra o mesmo painel.
- **Na tela**: barra de estado do mapa, painel do item clicado (latência, perda, há quanto tempo, de onde é pingado), **Pingar agora**, tela cheia e som de alarme opcional (apita quando aumenta o número de equipamentos sem resposta).
- **Lixeira**: excluir mapa manda para a lixeira (fim da lista), de onde dá para restaurar.
- **Menu de mapas**: no topo da lista, um botão para cada mapa principal (os de dentro do "Local" do Dude também, ex.: BACKBONE FLEX/HELP e PRINCIPAL) mostra só aquela árvore; *Todos* volta a mostrar tudo. A escolha fica salva no navegador. Os submapas abrem e fecham pela setinha (o caminho do mapa aberto abre sozinho), sem precisar rolar a rede inteira.
- **Importar do The Dude** (ícone de envio ao lado do + da lista): mande o backup do Dude (`/dude export-db backup-file=dude.tgz` no RouterOS, ou o `dude.db` do Dude para Windows). A prévia mostra a árvore de mapas e submapas, quantos equipamentos já existem no BastiON (pelo IP — esses são reaproveitados, não cadastra de novo) e quantos faltam. Os que faltam podem ser cadastrados só com nome e IP, com **uma tag só**, a que você digitar (ex.: HELP ou FLEX) — os nomes dos POPs não viram tag; sem backup. Mantém posições, submapas e ligações; o botão de "voltar para o Local" do Dude é ignorado e mapas com nome repetido ganham "(Dude)". Aceita os dois formatos de banco: o do Dude antigo/Windows e o do Dude do RouterOS 6.4x/7 (objetos "M2"). Quando todos os mapas apontam uns para os outros (ex.: PRINCIPAL ↔ POPs), o que tem mais submapas vira o mapa principal. Senhas e communities do Dude não são lidas.
- O ping é ICMP de verdade (diferente do ping automático da Automação, que testa a porta SSH), então funciona para MikroTik sem SSH. Se os dois avisos no Telegram ficarem duplicados, desligue um deles.
- **Traçado das ligações**: em Editar (Mover), clique na linha e arraste a bolinha branca do meio para curvar ou desviar de outro item. Aparecem quadrados (pontos: arraste para mover, dois cliques apagam) e + em cada trecho (arraste para criar mais pontos). No painel da ligação: traçado **curvo** ou **retas**, e **voltar a reta**.
- **Rotas (ligações com interface)**: dá para desenhar várias ligações entre os mesmos dois itens (abrem em leque). Em Editar, clique numa ligação e escolha o equipamento e a **interface (SNMP)**: a linha passa a mostrar UP/DOWN e a capacidade (ex.: 10G), fica **verde** com a interface up e **vermelha tracejada** quando cai, com aviso no Telegram (tipo Interface) e evento no rodapé. Sem interface escolhida, a cor segue o ping das duas pontas. Rota caída também acende de vermelho o submapa onde ela está ("N rota fora"). Lido a cada ciclo (mesmo intervalo do ping): estado, velocidade e contadores de 64 bits (ifHCIn/OutOctets).
- **Linhas**: a espessura segue a capacidade da interface (1G fina, 10G +50%, 100G o dobro — dá para desligar ou mudar a base em **Aparência**). Linha com SNMP e tráfego mostra bolinhas andando nos dois sentidos, mais rápidas e em maior número quanto maior o uso; o painel da ligação mostra entrada, saída e % da capacidade. Por ligação (em Editar): espessura fixa, cor própria e contínua/tracejada/pontilhada. Interface DOWN fica sempre vermelha tracejada.
- **Link do mapa (sem login)**: botão **Link do mapa** gera um endereço `/disp/<código>` que abre o mapa e todos os submapas dele em qualquer navegador (PC, TV), só para ver, atualizando a cada 10 s, com entrada nos submapas, relógio e eventos. Também baixa como **.html**. Opções por link: mostrar IPs, ativo, trocar endereço (invalida o anterior) e apagar.
- **Aparência** (em Editar): tema pronto (Neon, Claro, Grafite, Alto contraste, Oceano) ou cada cor separada (fundo, ícones, textos, UP, instável, DOWN, aguardando), fundo em grade, pontos, radar ou liso, **ícone dos POPs** (hexágono, círculo, quadrado, losango), **ícone dos equipamentos** (círculo, quadrado, losango, ponto ou cartão com o nome dentro), tamanho dos ícones e animação nas linhas. Os submapas **seguem a aparência do mapa de cima** automaticamente (inclusive no link sem login). Para um submapa ter visual próprio, abra-o, Aparência, e mude alguma opção (ou desmarque "Seguir a aparência do mapa de cima"). **Aplicar também a todos os submapas** faz todos voltarem a seguir este mapa ao salvar. Aparece também no link sem login.
- **Caixa de texto** e **Forma** (em Editar): para observações e para marcar uma região no mapa. Arraste para mover e use o quadradinho do canto para mudar o tamanho; no painel, texto, formato (arredondada, retângulo, elipse), cores de preenchimento, borda e texto, opacidade, tamanho da letra e borda tracejada. Ficam atrás dos equipamentos.
- **Ignorar equipamento** (clique no equipamento → *Ignorar este equipamento…*): para equipamento de evento, que liga e desliga, ou desligado de propósito. Escolha 1 h, 4 h, 12 h, 24 h, 7 dias ou *até eu reativar*, com um motivo opcional. Enquanto ignorado: não é pingado, não manda alerta, não entra nos incidentes nem na contagem/cor do mapa, e aparece apagado com "ignorado até HH:MM". No fim do prazo volta a ser pingado sozinho (sem alerta na volta); *Voltar a monitorar agora* reativa na hora. A lista fica em Incidentes → *Ignorados*.
- **Nome do submapa**: renomear o submapa no mapa (painel do item, em Editar) renomeia o próprio mapa ao salvar — o menu lateral, o caminho do topo e o link sem login mostram o mesmo nome.

## 83. Equipamento online pelo ping (ICMP)

O ping automático (Automação) e o botão **Ping** de Equipamentos consideram o equipamento **online se responder ao ping (ICMP)** — do servidor, ou do jump quando ele é acessado por agente. Só quando o ICMP não responde (bloqueado no firewall, por exemplo) é testada a porta de acesso (SSH/Telnet). Assim, MikroTik e outros equipamentos sem SSH liberado deixam de aparecer offline. A latência mostrada passa a ser a do ping. O alerta de "caiu" só sai quando o equipamento não responde nem ao ping nem à porta.

## 84. Equipamento acessado por VPN (PPTP, L2TP…) sem jump

No cadastro do equipamento, o campo **Agente Proxy** também lista as **VPNs** configuradas em Agentes Remotos → VPNs (PPTP, L2TP e as demais). Escolhendo uma VPN, o servidor do BastiON acessa o equipamento direto pelo túnel, sem jump:

- a rota para o IP do equipamento entra sozinha na VPN quando ela está conectada (cadastre o equipamento pelo IP, não por nome DNS);
- SSH, Telnet, backup, execução em lote, SNMP e ping passam pela VPN;
- com a VPN desconectada, as ações avisam que ela precisa ser conectada; o ping marca o equipamento como offline;
- a coluna Agente da lista mostra `VPN · nome`. Excluir a VPN volta esses equipamentos para conexão direta.

## 85. Mapas KMZ (Google Earth)
**Monitoramento → Mapas KMZ** (mesma permissão de *Mapas de rede*). Importe o `.kml` ou `.kmz` exportado do Google Earth (até 40 MB) e escolha a **empresa (tag)**:
- As **pastas** do KML viram camadas (botão de camadas): ligar/desligar e escolher o **tipo** da pasta quando o automático errar (POP, Equipamento, Caixa/CTO, Ponto, Ocultar).
- **Pontos**: marcador com o **nome** ou um **IP** (no nome, descrição ou dados do marcador) de um equipamento da tag vira o equipamento, com o estado ao vivo (do mapa de Disponibilidade quando ele está lá; senão o do cadastro) — sem resposta pisca em vermelho. CTO/CEO/caixa/poste (no nome ou na pasta) viram **caixas**, que só aparecem ao aproximar (zoom configurável); POP/OLT/torre/site viram **POPs**.
- **Linhas** viram rotas com a cor do KML (clareada para aparecer no fundo escuro) ou uma cor por pasta, e o comprimento em km; **polígonos** viram áreas.
- Fundo escuro, claro, satélite ou ruas; nomes pelo zoom sem se sobrepor; busca por nome/IP; clique mostra descrição, dados, coordenada e atalho para o Google Maps. No celular, zoom com dois dedos.
- **Atualizar** (ícone ↻) troca o conteúdo por um arquivo novo mantendo nome, aparência e o tipo das pastas. Trocar a tag no topo casa os pontos de novo com os equipamentos da outra empresa.
- O arquivo é só lido (sem DOCTYPE/ENTITY); traçados são simplificados (~1 m) e guardados comprimidos (limites: 60 mil pontos, 25 mil linhas, 1,5 milhão de coordenadas).

## 86. Servidor do BastiON (saúde do servidor)
**Monitoramento → Servidor do BastiON** (só administrador). Atualiza a cada 10 s e guarda a última hora (some ao reiniciar o backend):
- CPU (uso, iowait, carga), memória (respeita o limite do contêiner) e swap, rede do servidor, discos.
- **Atraso do backend**: quanto o processo demora para atender; perto de 0 é o normal, centenas de ms = alguma rotina segurando.
- **Rotinas de fundo**: tempo da última e da maior rodada do ping de status dos equipamentos e da Disponibilidade, com a quantidade de itens.
- **Banco**: tempo de resposta, tamanho, memória, conexões e as maiores coleções.
- No topo, um resumo do que está pesando em linguagem direta.

Com milhares de equipamentos: o status (online/offline) agora é gravado de uma vez, a tentativa pela porta SSH dos equipamentos atrás de jump é feita no próprio jump em lote (antes abria uma conexão SSH por equipamento) e os pings no jump vão em lotes de 150. Também foram criados índices em equipamentos (id, dono, jump, tag, IP) e jumps — antes cada busca por equipamento lia a coleção inteira.

## 87. Exportar e importar mapas entre BastiONs
- **Mapas de rede**: botão **Exportar** no mapa aberto baixa um `.json`; no outro BastiON, **Importar mapa** (abaixo de "Mapa automático").
- **Disponibilidade**: **Exportar** na barra do mapa (leva o mapa e todos os submapas dele); no outro BastiON, ícone de importar ao lado do "+" no menu, escolhendo se entra como mapa principal ou dentro de outro.
- O arquivo leva o desenho (posições, ligações, traçados, satélite, aparência, interfaces SNMP das linhas) e só nome, IP, porta, tipo, tags e descrição dos equipamentos — **nunca** usuário, senha, community ou jump.
- Na importação, cada equipamento é casado pelo IP (e porta) com um já cadastrado. Antes de gravar aparece quantos casaram e a lista dos que não existem: ou viram texto/nuvem com o nome no mesmo lugar, ou são cadastrados sem senha e com backup desligado (escolhendo a tag e o jump).

## 88. Telegram por mapa de disponibilidade
Em **Configurações → Automação e alertas → Grupos de alerta do Telegram**, o grupo pode receber de **mapas de disponibilidade**: escolha um ou mais mapas e se inclui os submapas (marcando o mapa principal, alarma todos os POPs dentro dele). Ele recebe só os alarmes dos equipamentos e das linhas com SNMP que estão nesses mapas — tirar o equipamento do mapa tira o alarme daquele grupo. Com **exclusivo**, esses alarmes deixam de ir para o chat principal. Atalho: botão **Telegram** na barra do mapa (administrador) já abre o grupo com o mapa preenchido; falta só o chat ID.

## 89. Excluir vários mapas e importação numa pasta só
- **Excluir em lote** (Disponibilidade): ícone de lixeira no topo do menu → marque os mapas (nos botões dos mapas principais ou na lista) → **Excluir**. Com *levar junto os submapas deles*, saem também os submapas que só eles usavam (um POP que também está em outro mapa que fica é mantido). Antes de excluir aparece a lista do que vai sair; tudo vai para a Lixeira e dá para restaurar.
- **Importação do Dude numa pasta**: quando o arquivo tem mais de um mapa de cima, tudo entra dentro de um mapa-pasta (nome sugerido "Dude <arquivo>", editável na prévia). No menu aparece um botão só para aquela importação. A importação de mapa de outro BastiON já entra num mapa só (o exportado).


## 90. Sentinela: respostas cortadas e erro 400 no histórico
- Se a resposta do modelo parar no limite de tamanho com chamadas de ferramenta pela metade, o Sentinela pede para refazer em vez de encerrar com "Pronto.".
- Se ele usou ferramentas e não escreveu nada, recebe um aviso para escrever o relatório final.
- Antes de cada chamada, o histórico é conferido: chamada de ferramenta sem resultado ganha um resultado "interrompido". Assim, uma conversa já quebrada (erro `tool_use ids were found without tool_result`) volta a funcionar na próxima mensagem, sem precisar limpar.
- Limite de saída por chamada subiu de 4096 para 8192 tokens.

## 91. Terminal: favoritos no topo e reajuste ao trocar de monitor
- A barra "Favoritos" embaixo do terminal saiu. Os scripts favoritos agora ficam no botão **Favoritos** (raio amarelo), na barra das abas ao lado de "Nova aba". Ele abre uma lista; clicar envia o script para a aba ativa.
- O terminal se reajusta quando a janela vai para outro monitor (escala diferente), quando a janela muda de tamanho e quando a aba do navegador volta a ficar visível, então as últimas linhas não ficam mais escondidas embaixo.

## 92. App Windows 1.0.1: janela encaixada na tela
- Ao abrir, o tamanho e a posição salvos são encaixados na área útil do monitor (sem a barra de tarefas). Antes, a janela podia abrir maior que a tela depois de usada num monitor maior.
- Trocar a janela de monitor, mudar resolução ou escala, ou conectar/desconectar monitor reencaixa a janela sozinho.
- Menu Exibir → **Ajustar janela à tela** (Ctrl+Shift+F) faz o mesmo na hora. O menu aparece com a tecla Alt.
- Precisa gerar o .exe novo (Actions → App Windows) e reinstalar; o resto do BastiON atualiza pelo servidor como sempre.

## 93. Copiar e colar submapas entre mapas (ex.: NETDRP → HELP)
1. Abra o mapa de origem (ex.: NETDRP) e clique em **Copiar** na barra de cima.
2. Clique nos submapas (bolinhas) que quer levar; os marcados ganham um anel azul. Também dá para marcar na lista do menu lateral.
3. Na faixa que aparece sobre o mapa, clique **Copiar** (fica nos dois lugares) ou **Recortar** (vai sair daqui).
4. Abra o mapa de destino (ex.: HELP) e clique **Colar aqui** na barra de cima. O que foi copiado fica guardado até colar ou clicar no X ao lado.
5. Ao colar uma cópia, escolha: **Colar o mesmo mapa** (editar em um muda no outro) ou **Colar uma cópia** (mapas novos, mesmos equipamentos). O aviso mostra antes o que entra e o que fica de fora.
- Os submapas entram abaixo do que já existe no destino, na mesma disposição que tinham no mapa de origem.
- Marcando dois ou mais submapas ligados entre si, as linhas entre eles vêm junto (porta SNMP, rótulo, cor e traçado). Um submapa sozinho vem sem linha. Se o outro ponta já estiver no destino, a linha liga nele.
- A lixeira do menu lateral continua servindo para excluir vários mapas de uma vez.

## 94. Mover vários itens de uma vez no mapa
- Na faixa do **Copiar** (marcar submapas), o botão **Mover juntos** entra no Editar com os marcados já selecionados: arraste qualquer um e todos andam juntos (as curvas das linhas entre eles também). Depois clique **Salvar**.
- Dentro do **Editar**, dá para selecionar qualquer item (equipamento, submapa, texto, caixa): **Ctrl+clique** adiciona/remove, **Shift+arrastar** no vazio pega uma área. A faixa em cima mostra quantos estão selecionados, com **Tirar** e **Limpar seleção**.

## 95. Copiar/recortar equipamentos também
- No **Copiar**, agora dá para marcar equipamentos (e textos/caixas) além de submapas. Eles vão para o destino na mesma disposição, com as linhas entre os marcados (porta SNMP incluída).
- Equipamento que já está no mapa de destino não é duplicado: a linha liga no que já existe.
- **Recortar** tira os equipamentos marcados do mapa de origem ao colar.

## 96. Página com erro não deixa mais a tela branca
- Se uma página quebrar, aparece "Esta página teve um erro" com a mensagem e um botão **Recarregar**; o menu e o resto do BastiON continuam funcionando.
- Corrigido: depois de **Copiar** no mapa de disponibilidade, a página ficava branca (o botão "Colar aqui" contava os itens pelo formato antigo).

## 97. VPN que conecta sozinha
- No cadastro da VPN (Agentes → VPNs → editar), marque **Conectar sozinha**. Ela sobe quando o servidor/serviço de VPN inicia e reconecta se cair, esperando 20 s, 40 s, 80 s… até 5 min entre tentativas.
- Clicar **Desconectar** desliga o automático até você clicar **Conectar** de novo.
- Pausa sozinha (e avisa no cartão da VPN) quando o gateway pede token (FortiGate com 2FA) ou recusa usuário/senha, para não bloquear o usuário. Conectar na mão volta o automático.
- O cartão mostra "automática", "automático desligado até conectar" ou "automático pausado".

## 98. Tornar independente (desfazer "colar o mesmo mapa" pelo original)
- No mapa, **Editar** e selecione os submapas (Ctrl+clique ou Shift+arrastar). Se algum também estiver em outro mapa, aparece **Tornar independente** na faixa de cima.
- Este mapa passa a ter cópias próprias deles (com tudo que tem dentro, mesma posição e linhas). O outro mapa continua com os originais, sem mudar nada. As cópias ficam com o mesmo nome.
- Serve para separar depois de ter colado como "mesmo mapa" sem querer, mexendo só no mapa original.

## 99. Alerta por voz no mapa de disponibilidade
- No mapa, botão **Alerta por voz** (barra de cima): liga o aviso falado daquele mapa (vale também para os submapas abertos a partir dele).
- Quando cai um equipamento: bipes de aviso + "Alerta de falha. Equipamento indisponível." + nome. Quando cai a porta SNMP de uma linha (fibra/enlace): "Alerta de falha. Possível rompimento." + nome da linha. Queda de mais de 3 equipamentos de uma vez vira uma frase só com a quantidade.
- Dá para trocar as frases, o som antes da fala (bipes, sirene, alarme de dois tons, radar ou nenhum), a voz, o jeito de falar (Grave, Muito grave, Locutor, Robô lento, Urgente), tom, velocidade, volume e repetição. **Testar** fala na hora, antes de salvar.
- A voz é a do computador que está com o mapa aberto (síntese de voz do navegador/Windows). A mais natural em português masculina: Edge com "Microsoft Antonio Online (Natural)"; no Windows/app, "Microsoft Daniel".
- Também fala no **link do mapa** (TV do NOC). O navegador só libera som depois de um clique na página: a tela mostra um aviso para clicar. O alto-falante no topo silencia só aquele navegador/tela.
- Só fala o que caiu depois que o mapa abriu (o que já estava fora não é anunciado de novo).
- Celular, tablet e TV: o navegador só libera som com um toque que já fala algo. Ao abrir o mapa aparece **"Toque aqui para ativar o alerta por voz"**: tocando, ele bipa e fala "Alerta por voz ativado", e a partir daí os alertas tocam. Precisa tocar de novo cada vez que a página é aberta/recarregada. Aparelho sem voz de leitura (algumas TVs) toca só os bipes.
- Ativo por padrão: se o aparelho já libera som sozinho, fala direto. Se não, o primeiro toque em qualquer lugar da tela (arrastar, zoom) já ativa, sem botão. Para ficar 100% automático numa TV/PC de NOC: no Chrome/Edge, cadeado do endereço → Configurações do site → **Som: Permitir** (ou iniciar o navegador com `--autoplay-policy=no-user-gesture-required`). O app do Windows 1.0.2 já vem liberado.
- Para desativar: alto-falante no topo (só naquele aparelho).
- **Avisa quando volta** (opção "avisar quando voltar", ligada por padrão): som curto de "resolvido" + "Equipamento restabelecido." / "Enlace normalizado." + nome. Frases editáveis; **Testar: voltou** na janela.
- **Voz do servidor** ("De onde vem a voz: Servidor do BastiON"): a frase é gerada no próprio BastiON (Piper, offline e grátis; vozes masculinas Faber, Cadu e Jeff) e tocada como áudio — **a mesma voz no PC, celular e TV**. Na primeira vez baixa a voz (~60 MB, fica em /data/tts). Tom e velocidade continuam valendo. Se o servidor não tiver a voz, toca a do aparelho.
- A configuração do alerta agora vem junto com cada atualização do mapa (10 s): mudou no BastiON, a TV e o celular já seguem.

## 100. Progresso das cópias e cliente de arquivos estilo WinSCP
- **Painel SFTP/SCP do terminal:** cada envio/download mostra barra com %, MB copiados de quantos, velocidade e o trecho (seu computador → BastiON → equipamento, ou o contrário). O trecho BastiON ↔ equipamento é acompanhado no servidor (atualiza a cada 0,7 s).
- **Arquivos (FTP) → aba "Cliente (SFTP/SCP/FTP)":** conecta como no WinSCP:
  - Protocolo **SFTP, SCP ou FTP**.
  - **Equipamento do cadastro** (usa o jump, o usuário e a senha dele; dá para trocar usuário/senha/porta na hora) ou **Outro host** (host, porta, usuário, senha e por qual jump passar — ou direto do servidor).
  - Várias sessões ao mesmo tempo (abas), navegar pastas, enviar/baixar com progresso, criar pasta, renomear, apagar.
  - FTP também passa pelo jump (modo passivo pelo túnel SSH; o IP que o servidor FTP anuncia é trocado pelo do host, como no WinSCP).
  - **Conexões salvas** (no navegador) guardam protocolo, host, porta, usuário e jump — **nunca a senha**. Clique carrega, duplo clique conecta.
  - A senha só fica na memória enquanto a sessão está aberta. Conexões e transferências aparecem em "Transferências".

## 101. Rede de Acesso — Ficha do cliente (OLT + PPPoE)
- Menu novo **Rede de Acesso**: Ficha do cliente, OLTs e PONs (o antigo GPON) e Script de OLT. Permissão: módulo "Rede de Acesso (GPON e Ficha do cliente)".
- **Ficha do cliente:** busca pelo login PPPoE, serial ou nome da ONU. Consulta a OLT e os BNGs na hora e mostra:
  - **Veredito** em português (ex.: "Sem sinal óptico só neste cliente (LOS)", "Sem sinal junto com 6 vizinhos: provável rompimento", "ONU desligada por falta de energia", "Sinal da ONU muito baixo: −28,5 dBm", "ONU online, mas o PPPoE não está conectado") e **o que fazer**.
  - **Fibra:** estado, sinal nos dois sentidos (ONU recebe / OLT recebe), atenuação, distância, há quanto tempo está online, quedas em 7 e 30 dias por tipo (sinal × energia) e o histórico de quedas com o motivo.
  - **PON:** quantas ONUs online e quais estão fora.
  - **PPPoE:** em qual BNG está, há quanto tempo, IP, prefixo IPv6, MAC do roteador, interface/VLAN, tráfego da sessão e MTU. Se não estiver conectado, os últimos registros de falha de login/queda do AAA (Huawei).
  - As saídas cruas da OLT e do BNG ficam embaixo, para conferir.
- **BNGs:** cadastre em "BNGs" (admin). Huawei NE8000/ME60, Juniper MX e MikroTik com leitura conferida nas saídas reais; Cisco ASR por leitura genérica. O BastiON responde sozinho o "[Y/N]" do `display access-user ... verbose`.
- **Queda em massa classificada:** quando uma PON cai, o BastiON lê o motivo das ONUs que caíram (até 10 na ZTE) e o incidente diz "possível rompimento de fibra (LOS)", "falta de energia na região (dying gasp)" ou "causas misturadas".
- **ONU com defeito (rogue):** muitas ONUs diferentes da mesma PON caindo e voltando em 1 hora, sem queda em massa, abre o incidente "Possível ONU com defeito (rogue)" com a lista das ONUs afetadas. Quanto menor o intervalo de leitura de estado do GPON (ex.: 5 min), melhor ele pega.

## 102. Rede de Acesso — CGNAT (A10) na Ficha do cliente
- Cadastre o A10 em Equipamentos com o tipo **A10 Thunder (CGNAT)** (SSH, usuário só de leitura basta; o BastiON entra no `enable` sozinho). Depois, em Ficha do cliente → **BNGs e CGNATs**, adicione-o em CGNATs.
- Quando a sessão PPPoE do cliente tem IP 100.64.x.x, a Ficha mostra o bloco **CGNAT**: IP público, faixas de porta, portas em uso × limite (TCP/UDP), blocos pegos × permitidos, sessões abertas, portas de destino mais usadas e P2P.
- O diagnóstico entra no veredito: **estouro de portas** (≥ 90% do limite), uso alto (≥ 70%), **todos os blocos já pegos**, conexões para **porta 25** (spam), varredura (Telnet/SMB/RDP/SSH para muitos IPs), muitas conexões TCP sem resposta e excesso de sessões.
- **Pools do CGNAT** (no fim da página): uso de cada pool, clientes por IP, % de portas em uso e IPs com clientes demais caso todos peguem o máximo de portas.
- Comandos usados (só leitura): `show cgnv6 lsn user-quota-sessions inside-user <IP>`, `show cgnv6 lsn full-cone-sessions inside-user <IP>`, `show session ipv4 source-v4-addr <IP>`, `show cgnv6 nat pool statistics`, `show running-config cgnv6`.

## 103. Operações por usuário, abas na Rede de Acesso e importação de usuários
- **Operações (tags) no usuário:** em Usuários → criar/editar operador, marque as operações (FLEX, NETDRP, HELP…). Com operações marcadas, ele só vê equipamentos com essas tags na lista de equipamentos, no terminal e na Rede de Acesso. "Todas" = sem filtro. Cada usuário continua vendo só o que é dele; o administrador vê tudo. Equipamento cadastrado por um operador limitado já nasce com a tag da operação dele.
- **Abas na Rede de Acesso:** Ficha do cliente e OLTs/PONs ganham abas por operação (as tags dos OLTs, BNGs e CGNATs). Na aba FLEX, a busca e o diagnóstico usam só os OLTs, BNGs e CGNATs com a tag FLEX. O usuário só vê as abas das operações dele.
- **Importar usuários (CSV):** Usuários → Importar (CSV). Modelo para baixar; colunas `nome; email; perfil; modulos; operacoes; senha` (módulos e operações separados por `|`, vazio = todos). Confere tudo antes de criar; senha vazia é gerada e mostrada uma única vez.
- **SSO (login único):** em quem é criado no 1º login dá para definir os módulos, as operações padrão e a operação pelo grupo do provedor (`Grupo=TAG`, ex.: `NOC-FLEX=FLEX`).
- As rotas da Rede de Acesso passaram para `/api/accessnet/...`.
- BNG Huawei (NE20/NE8000): se `display access-user username <login> verbose` não achar o login (login gravado com domínio, versão diferente), o BastiON procura em `display access-user | include <login>`, pega o ID do usuário e consulta `display access-user user-id <ID> verbose`. Quando não acha em nenhum BNG, a Ficha mostra em "Saída do BNG" o que cada comando respondeu.

## 104. Ficha do cliente em painel (estilo ACS)
- A Ficha virou um painel com abas: **Resumo** (análise do BastiON, sinal RX/TX da ONU com régua de cores, uso da conexão, sessão PPPoE, CGNAT em anéis de portas TCP/UDP e quedas da ONU nos últimos 30 dias por dia: sinal × energia), **Conectividade** (todos os dados da sessão PPPoE e do CGNAT), **Fibra** (ONU, PON, ONUs fora na mesma PON e histórico), **Diagnóstico** e **Saídas** (texto cru da OLT/BNG/CGNAT).
- **Uso ao vivo**: com a ficha aberta e o cliente online num BNG Huawei, o BastiON lê a sessão a cada 20 s (`POST /api/accessnet/client/speed`, pelo user-id) por até 10 min e desenha download/upload pelos contadores de bytes. Outros BNGs mostram só o total da sessão.
- O IP e os prefixos IPv6 não trazem mais o sufixo "(Radius)"; a sessão também mostra gateway, prefixo IPv6 da LAN (NDRA), grupo e velocidade de entrada/saída.
- **Tráfego (estilo Wireshark)**: nova aba na Ficha. Usa o flow que o BastiON já coleta (`POST /api/accessnet/client/flow`): gráfico de download/upload no tempo (15 min a 24 h), serviços e redes (AS) mais usados e a lista de conversas (origem, destino, porta, volume, mini-gráfico). Procura primeiro pelo IP do cliente (100.64.x visto no BNG); se o flow só existir na borda, usa o IP público do CGNAT filtrando apenas as portas que o A10 entregou ao cliente. O Resumo ganhou o cartão "Com quem está falando".
- **Captura no CGNAT**: com cliente atrás de A10, a aba mostra as sessões do `show session` (origem 100.64:porta → NAT público:porta → destino:porta), com filtro no estilo Wireshark (`tcp`, `udp`, `port 443`, `ip x.x.x.x`, `!port 53`, juntando com `and`), cores por protocolo, portas suspeitas em vermelho e o botão **Capturar**, que relê a cada 10 s por até 5 min (`POST /api/accessnet/cgnat/sessions`) e marca as sessões novas.
- **BNG com muitos usuários**: quando o `display access-user username X verbose` não acha, a Ficha procura em `display access-user user-type pppoe | include X` (espera até 4 min, o BNG avisa "It will take a long time") e, se o detalhe pelo user-id também não vier, mostra o cliente online com o que a lista tem (ID, interface, IP, MAC). Quando não acha, o cartão Sessão PPPoE mostra quais BNGs foram consultados, os erros de cada um e "O que o BNG respondeu".
- **ONU pelo MAC do PPPoE**: quando o login não está no cadastro da ONU, a Ficha pega o MAC que o BNG vê na sessão e procura nas OLTs da operação onde ele foi aprendido (mesma busca do "Procurar ONU pelo serial ou MAC" do Script de OLT). Achando, mostra o sinal, as quedas e a PON dessa ONU com o selo "ONU achada pelo MAC". O resultado fica guardado 7 dias (coleção `access_mac_cache`) para a próxima consulta não varrer as OLTs de novo.
- **MAC sem hífen**: nos campos de busca (Ficha e "Procurar ONU pelo serial ou MAC" do Script de OLT), um MAC colado como `d401-c37d-9668`, `d4:01:c3:7d:96:68` ou `d401.c37d.9668` vira `d401c37d9668` sozinho. Serial com hífen (HWTC-…) não muda. Na Ficha, buscar por MAC acha a ONU direto nas OLTs.

## 105. Câmeras com IA (Monitoramento → Câmeras)
- Cadastre câmeras ou canais de DVR/NVR por **RTSP** (também rtsps, http(s) MJPEG e rtmp). Usuário e senha ficam à parte, com a senha cifrada no cofre; a URL gravada e as mensagens de erro nunca mostram a senha. Endereços `file:`, `pipe:` e afins são recusados.
- **Testar e pegar imagem** abre o vídeo uma vez e mostra o quadro; clicando nele você desenha a **zona vigiada** (vale onde os pés da pessoa pisam). Sem zona, vale o quadro inteiro.
- Alarmes: **passou na frente** (começou uma presença na zona) e **ficou parado** mais de N minutos (repete enquanto continuar), com intervalo mínimo entre avisos, sensibilidade, tamanho mínimo da pessoa e horário de vigilância (sempre ou janela, inclusive passando da meia-noite, por dia da semana). Também avisa quando a câmera fica 2 min sem imagem e quando volta.
- Cada aviso vai no **Telegram com a foto** (pessoas marcadas e a zona), no grupo do BastiON ou num chat próprio da câmera, e fica na aba **Eventos**. As fotos ficam em `/data/cameras/events` e são apagadas depois dos dias configurados (padrão 15).
- Detecção: o OpenCV (`opencv-python-headless`, já no requirements) lê o vídeo numa thread por câmera; só procura pessoas quando há movimento na zona ou quando já tem alguém nela. Detector padrão: HOG do OpenCV (sem download). Para mais precisão, o administrador envia em Configurações um **YOLOv8n/v5 em ONNX 640×640** (`yolo export model=yolov8n.pt format=onnx imgsz=640`).
- Use o **substream** da câmera (ex.: `subtype=1` na Intelbras/Dahua, canal `102` na Hikvision): 2 análises por segundo bastam e o servidor gasta bem menos CPU.
- Permissão: módulo "Câmeras com IA" no usuário; a câmera pode ser presa a uma operação (tag), como os equipamentos.
- **Alarme de ONU rogue (revisto)**: só abre quando, na mesma PON, **uma única ONU continua online** e **todas as que caíram na última hora estão em LOS/LOFi**. Queda de energia (dying gasp), mistura de motivos ou ONUs que já estavam fora há dias não disparam. O incidente aponta a ONU suspeita (a que ficou de pé), com nome e serial. Os incidentes abertos pela regra antiga (ONUs caindo e voltando) fecham sozinhos no próximo ciclo.
- **Disponibilidade por usuário**: em Usuários (criar/editar), o quadro "Disponibilidade: mapas que ele vê" escolhe os mapas liberados; cada mapa marcado libera também os submapas de dentro. Nada marcado = vê todos (como antes). O usuário restrito vê esses mapas como os principais dele; não vê a lixeira, não importa nem restaura mapas, não exclui os mapas que o administrador liberou, só cria mapas dentro deles, e links públicos/ignorar equipamento valem só para o que ele vê. Administrador sempre vê tudo.
- **Incidente de agente/jump só para o dono**: "Agente X sem resposta" não entra mais para quem tem a rede do IP do jump (Redes do usuário) nem aciona pelo plantão quem não é dono do agente (administradores continuam vendo). Os incidentes de agente já abertos são corrigidos sozinhos ao subir o BastiON.
- **Mapa e dashboard enviados acompanham o original**: o que é enviado a outro usuário (Enviar para) fica como cópia sincronizada. Quando o dono salva o original, a cópia de cada usuário recebe a mudança (nós, linhas, widgets, nome); equipamento novo no original é copiado para o usuário (com as senhas só se o envio foi feito com credenciais). Vale também para o que já tinha sido enviado antes. Quem recebeu pode clicar em "Sincronizado · desvincular" para a cópia virar só dele; "Duplicar" cria uma cópia que não sincroniza.
- **TACACS+: usuários avulsos por grupo**: em TACACS+ → Usuários, crie **Grupos** (perfil Administrador/Operador/Visualização + grupos de equipamentos; desligar o grupo bloqueia todos dele) e **Usuários TACACS** que não precisam ter login no BastiON (usuário no equipamento, nome, e-mail opcional, senha própria — em branco gera uma forte, mostrada uma vez). Opcional: **atrelar a um usuário do BastiON** — aí os eventos saem com o nome dele, o 2FA dele vale e, se Ajustes permitir, a senha do BastiON dele também entra. O login com a conta do BastiON (modo antigo) e as contas de serviço continuam funcionando. Excluir um grupo não tira o acesso de ninguém: as pessoas ficam sem grupo, com o mesmo perfil e equipamentos.
- **TACACS+: grupos de equipamentos a partir do cadastro**: em TACACS+ → Equipamentos, cada grupo pode puxar os equipamentos já cadastrados no BastiON **por grupo de hosts (tag)** — equipamento novo na tag entra sozinho em até 20 s — ou **um a um** (busca por nome/IP), e ainda ter **IPs/redes avulsos**. O fabricante (perfil enviado) vem do cadastro de cada equipamento, então um grupo com Huawei e ZTE manda o perfil certo para cada um (dá para desligar e usar o fabricante do grupo). Equipamento cadastrado por nome (sem IP) fica de fora, porque o TACACS reconhece pelo IP de origem.
- **TACACS+: mandar o acesso para a pessoa**: no cadastro do usuário TACACS há e-mail e Telegram (@usuário). Ao criar (ou ao digitar/gerar senha nova) marque "Mandar usuário e senha por E-mail/Telegram"; a chave de gerar senha na lista manda para os contatos cadastrados. A senha não é guardada, vai só naquela hora (no Telegram com conteúdo protegido, sem encaminhar/copiar). E-mail: configure o SMTP em TACACS+ → Ajustes → "Envio do acesso para a pessoa" (servidor, porta, STARTTLS/SSL, usuário, senha cifrada, remetente) e use Testar. Telegram: usa o bot do BastiON; a pessoa precisa abrir o bot e mandar /start uma vez (o Telegram não deixa bot iniciar conversa) — o BastiON guarda o @ → chat de quem falou com o bot. A lista mostra "acesso enviado / não enviado" com o motivo.

## 106. Painéis de operação (Monitoramento → Painéis de operação)
- Telas do NOC montadas por blocos, com largura escolhida (¼, ⅓, ½, ⅔ ou inteira) e ordem livre: **Indicadores** (equipamentos online, problemas ativos por severidade, ONUs online, assinantes PPPoE, PONs com queda, fora no mapa de disponibilidade, tráfego atual de um gráfico de dashboard), **Clientes no BNG** (total por BNG com gráfico de 24 h), **ONUs por OLT**, **PONs com queda** (motivo: rompimento/LOS, energia/dying gasp ou misto, contagem de LOS x energia, ONU rogue e sinal caindo), **Incidentes ativos** (filtro por origem e severidade, juntando quem está fora no mapa de disponibilidade — switches e backbone) , **Equipamentos** (da tag da operação, de mapas de disponibilidade ou escolhidos; estado, latência e perda) e **Gráfico de tráfego** (qualquer gráfico de um dashboard, 1 h a 7 dias).
- Cada painel pode ser preso a uma operação (tag): OLTs, BNGs, equipamentos e incidentes seguem a tag. Atualiza sozinho (padrão 30 s) e tem tela cheia.
- **Link público** (como o do mapa de disponibilidade): `/ops/<token>`, sem login, só leitura, tema escuro, para TV e celular; "Novo link" invalida o anterior.
- **Clientes no BNG**: o BastiON lê a cada 5 min os BNGs da Rede de Acesso (Huawei `display access-user online-total`; Juniper `show subscribers summary`; MikroTik `/ppp active print count-only`) e guarda 7 dias. Se a leitura falhar, o bloco mostra o último número e o motivo.
- Permissão: módulo "Painéis de operação".
- **Painéis: equipamentos por tag e seleção em massa**: o bloco Equipamentos escolhe as **tags já criadas no BastiON** (uma ou várias, com a quantidade de cada) ou mapas de disponibilidade. "Ajustar seleção" abre a lista com filtro por nome/IP e tipo, "Marcar/Tirar visíveis" em massa e a opção de colocar equipamentos de fora das tags. Sem tag escolhida o bloco fica vazio (não mostra mais todos os equipamentos). O indicador "Equipamentos online" passa a contar os equipamentos escolhidos nos blocos. No bloco de incidentes, equipamento apagado que ficou num mapa de disponibilidade não aparece mais (antes saía como um código).
- **Painéis: OLTs, PONs, BNG e incidentes por tag**: esses blocos agora têm o próprio filtro de equipamentos (tags do BastiON, tirar/colocar em massa, ou "usar as tags do bloco Equipamentos"). Nada escolhido = todos da operação do painel. Os indicadores (ONUs, PONs com queda, assinantes, problemas ativos) seguem o filtro do primeiro bloco do mesmo tipo. Painel novo nasce sem o bloco Equipamentos (indicadores, incidentes, PONs, OLTs e BNG).
- **FiberHome AN5516: motivo da ONU fora**: além do `show authorization` (estado dn/up), o BastiON lê `show onu_state slot S pon P` nas PONs com ONU fora: "power down" vira DyingGasp (energia) e "los" vira LOS (fibra). Com isso a queda em massa das OLTs FiberHome passa a dizer se foi energia ou rompimento, e a Ficha do cliente mostra o motivo.
- **OLT TP-Link (DeltaStream)**: novo tipo "TP-Link (OLT)" no cadastro de equipamentos. Em OLTs e PONs, o BastiON lê `show ont info gpon` (faixas de porta, ex.: 1/1/1-16 e 1/2/1-16), o estado de cada ONU por porta (`show ont info gpon 1/S/P`) e, no ciclo de sinal, o RX (`show ont optical-info 1/S/P`). A Ficha do cliente mostra RX e TX da ONU. Essa tela da TP-Link não informa o motivo da ONU fora (energia x LOS). Script de autorizar ONU ainda não.
- **FiberHome AN5516: sinal completo na Ficha**: do `show optic_module` saem RX da ONU (RECV POWER), TX da ONU (SEND POWER) e o RX na OLT (OLT RECV POWER).
- **FiberHome AN5516: limpeza de ONUs off**: Script de OLT → FiberHome → ONUs off agora funciona. A varredura lê as ONUs com OST=dn (`show authorization`), o motivo (`show onu_state`) e a hora da última queda (`show onu_last_on_and_off_time slot S pon P`, ou ONU a ONU se o firmware exigir). Na remoção, confere cada ONU de novo (ainda fora e com o mesmo serial), guarda os dados e tira da whitelist pelo serial (`set whitelist phy_addr … action delete`, até 64 por vez) e grava (`save`).
- **Painéis: PONs com queda só recentes**: o bloco mostra só as PONs com ONUs que caíram nas últimas 72 h (ajustável no bloco, de 1 a 720 h) ou com queda em massa aberta nesse período. ONU fora há mais tempo (cliente cancelado, ONU desligada) não conta mais, nem no motivo. "Fora (72h)" é quantas caíram na janela; "Desde" é a primeira queda da janela. O motivo vem só das ONUs que informaram (LOS ou dying gasp); se nenhuma informou, aparece "motivo não informado" em vez de "Misto".
- **Disponibilidade: organizar mapas e esvaziar a lixeira**: botão de camadas (no menu lateral e, no celular, ao lado da lista de mapas) abre "Organizar mapas". Escolha o(s) mapa(s) principal(is) — já vem marcado o que tem mais submapas — e a tela lista todos os mapas que NÃO estão dentro dele (sobras de cópias, soltos), com filtro pelo nome e "só (cópia)". Marque em massa e mande para a lixeira ou **exclua de vez** (pede para digitar EXCLUIR); a opção "levar junto os submapas que só eles usam" não apaga submapa que também está dentro do principal. A lixeira pode ser esvaziada inteira ou só os marcados (`POST /api/avail/trash/empty`). No celular a lista de mapas agora aparece em árvore (principal e submapas embaixo).

## 107. Grupos de alerta do Telegram: "nunca destas tags" e prévia

- Problema: grupo da NETDRP recebia alertas da HELP. Quando o escopo é **mapas de disponibilidade com submapas**, tudo o que está pendurado dentro do mapa (inclusive submapas/cópias da HELP linkados nele) entra no grupo.
- Novo campo **"Nunca mandar de equipamentos com estas tags"** (`exclude_tags`): ex.: no grupo NETDRP marque `HELP`. Vale para qualquer escopo (mapas, tags, todos) e ganha de tudo.
- O formulário mostra a **prévia** (`POST /api/alert-routes/preview`): quantos equipamentos vão alarmar no grupo, contagem por tag e, em "ver quais e por quê", o motivo de cada um (ex.: `NETDRP › POP X` = entrou pelo submapa POP X).
- Se a prévia mostrar equipamento da HELP entrando por um submapa, dá para: marcar `HELP` em "nunca", desmarcar "incluir os submapas", ou trocar o escopo para "equipamentos dos grupos (tags)" com só `NETDRP`.

## 108. Backbone geográfico (Tráfego e rotas → Backbone geográfico)

- Mapa do Brasil (fundo escuro) com os equipamentos agrupados por **cidade** e uma linha por par de cidades, colorida pelo enlace mais carregado (verde < 50%, lima até atenção, laranja ≥ atenção, vermelho ≥ crítico). `×n` = circuitos em paralelo; `⚡n` = quedas na última hora.
- **Onde fica cada equipamento**: pela sigla no hostname (CNL/Anatel ou própria: VTA, BHE, CBA, SPO, RJO…) ou pelo nome da cidade (IBITIRAMA-SW01, CAMPO-BELO-PE01). Já vem com IIH, VTA, CBA, BHE, CEM, IIG, SPO, RJO, CPO e ULA. O que não casar aparece em **Localidades** agrupado por sigla ("PAE: 4 equipamentos") para escolher a cidade uma vez.
  - Lista de municípios com coordenadas: botão "Baixar lista" (o servidor baixa a lista pública do IBGE via GitHub kelvins/municipios-brasileiros) ou cole o CSV se o servidor não tiver internet.
- **Escopo** (engrenagem): grupos de equipamentos do BastiON + hostnames/IPs avulsos (um por linha, `*` curinga: `6730*`, `*-PE0*`) − a lista "não incluir"; a prévia mostra quantos e quais entram antes de salvar. No mapa, os botões de grupo filtram e as regiões (Sul, Sudeste, Centro-Oeste, Nordeste, Norte, sem UF) mostram nº de enlaces, pior %, LAGs e flaps.
- **Fundo do mapa**: Satélite (Esri + nomes), Escuro (Esri Dark Gray) ou Ruas (OpenStreetMap) — nenhum precisa de chave de API; a escolha fica salva no navegador.
- **Capacidade**: enlace L3 em Vlanif/irb é medido na **porta física** por onde o vizinho passa: IP do outro lado do /30–/31 → ARP (MAC) → tabela MAC da VLAN (dot1qTpFdbPort/dot1dTpFdbPort) → ifIndex (dot1dBasePortIfIndex); se a porta for Eth-Trunk, os membros dela. Sem resposta nessas MIBs, tenta as portas do mesmo par vistas pelo LLDP. Se nada achar, no detalhe do enlace → "escolher porta" escolhe à mão a porta/LAG de qualquer um dos lados (fica salvo e vale para tráfego, capacidade, trunk e flaps). Se o tráfego passar de 110% da velocidade lida, o % é escondido e o enlace aparece como "velocidade da interface errada" em vez de 1200%. Enlace em LAG/subinterface (Eth-Trunk0.2117, ae1.100): a capacidade é a soma dos membros físicos (não o ifHighSpeed da subinterface, que costuma vir 1G) e o % é sobre os membros no ar (2 de 4 × 10G = 20G); como a VLAN divide o trunk com outras, a utilização do enlace é o maior entre o tráfego da própria VLAN e o do trunk inteiro.
- **Coleta** (liga na engrenagem → "Salvar e descobrir topologia"):
  - topologia a cada N h (padrão 6): SNMP completo — interfaces, IPs /29–/31 (enlaces L3, OSPF ou IS-IS), LLDP (enlaces L2), ifStackTable (membros de Eth-Trunk/ae), BGP (bordas eBGP), custo OSPF;
  - carga a cada N min (padrão 5): só os contadores das interfaces dos enlaces, dos membros e das bordas (+ ifLastChange para contar quedas). Histórico de 90 dias por enlace.
- **Alarmes** (painel da direita, 4 abas com contadores clicáveis no topo):
  - **Tráfego**: críticos/atenção; cada linha diz a porta mais carregada ("adjacência et-0/0/8:1") e quanto o par de cidades inteiro está ("o par inteiro está a 61%"), para separar enlace quente de rota saturada.
  - **Trunk**: LAG desbalanceado = diferença entre o membro mais e o menos carregado ≥ 20 pontos; **grave** com ≥ 40 pontos e o membro quente ≥ 50%, ou membro fora (com a capacidade que sobrou); e LAG inteiro acima da atenção. Limites na engrenagem.
  - **Flaps**: a cada 60 s lê ifOperStatus + ifLastChange das interfaces dos enlaces, membros e bordas. ifLastChange mudou = a interface caiu/voltou, mesmo que tenha voltado antes da leitura seguinte — "caiu e voltou sem alarmar", que nenhum alarme por polling vê. Reinício do equipamento (sysUpTime voltou) não conta. Classes: **agudo** (3+ na última hora), **crônico** (flapou em 3+ dias da semana ou 10+ vezes); histograma de 7 dias em fatias de 12 h.
  - **Bordas**: interfaces com eBGP (BGP4-MIB) e, sem BGP na MIB, pela descrição; categoria pela descrição (TRANSITO/UPS, IX/PTT, PNI, CDN/GGC/OCA/FNA…, ACESSO, CLIENTE/OPER) ou pelo AS do vizinho (Google, Netflix, Meta, Akamai, Amazon, Cloudflare, Microsoft → CDN; IX.br → IX). Filtros: Todas, IX+Trânsito, IX, Trânsito, PNI, CDN, Acesso, Cliente/oper.
- Clicar numa linha/cidade lista os circuitos; clicar num circuito abre o detalhe: entrada/saída/capacidade, utilização 24h/7d/30d, custo OSPF dos dois lados (marca assimetria), livre, membros do LAG com % de cada um e se o hash está equilibrado, quedas e mudanças de topologia (enlace novo/sumiu, custo alterado).
- Busca por host, IP ou cidade; "copiar link da vista" (região e papéis na URL); modo telão (tela cheia).
- Próximos: RSVP/LDP por enlace (coleta dos túneis por SSH nos head-ends), métrica IS-IS, e as ferramentas (Eventos, Saturações, Após a queda, Capacidade, SRLG…) em cima do histórico que esta coleta já grava.
- **Ajustar a localização**: botão **Mover** no resumo → arraste a cidade no mapa e solte (fica salvo; "Desfazer" no aviso; "voltar à original" no painel da cidade). Equipamento na cidade errada: clique na cidade → "mudar cidade" no equipamento (ganha da sigla/nome do hostname; "automático" desfaz). Equipamentos sem cidade também podem ser colocados um a um em Localidades.
- **Enlaces à mão**: botão **Enlace** no resumo → escolha equipamento A + porta (física ou LAG) e equipamento B (+ porta opcional), nome e capacidade opcional — para rádio, L2 sem LLDP, fibra de terceiro. O tráfego é medido na porta do lado A (membros, se for LAG) e entra em alarmes, trunk, flaps e histórico como os outros. Enlace descoberto errado: no detalhe → "Ocultar este enlace" (com Desfazer); o manual tem "Excluir". Só aparecem equipamentos já lidos na descoberta.
- **Diagnóstico da coleta** (link no resumo): por equipamento, o que a descoberta achou — interfaces, IPs /29–/31 (e quantos sem o outro lado no escopo), LLDP (casados/total), OSPF, Vlanif→porta, bordas — e o motivo provável quando ficou sem enlace (sem resposta SNMP, sem IP ponto a ponto, outro lado fora do escopo, LLDP que não casou pelo nome…). Equipamentos que só têm a IP-MIB nova (ipAddressTable, ex.: alguns Datacom DmOS) agora têm os IPs lidos por ela; o tempo limite por equipamento subiu para 5 min.
- **Custo OSPF**: vem da OSPF-MIB; o que faltar (outro processo OSPF, MIB fechada na view) é lido pela CLI na descoberta (`display ospf interface`, `show ip ospf interface brief`…, mesmo esquema da Eng. de tráfego) e marcado "lido pela CLI". Enlace L2 (LLDP) mostra "sem IGP". "Escolher porta" lê as portas por SNMP na hora se a descoberta ainda não as guardou.
- **Equipamento à mão**: botão **Equipamento** no resumo → busca qualquer equipamento do BastiON e põe no mapa (fora dos grupos ou que a descoberta não pegou), já numa cidade se quiser; as portas são lidas na hora por SNMP para poder ligar com **Enlace**. Todos os equipamentos do escopo aparecem no mapa, mesmo sem enlace ainda.
- **Nome do mapa**: clique no título do resumo ("Backbone") para renomear.
- **Distritos**: no painel da cidade, "separar" no equipamento → dá um nome ao local (ex.: Bom Jesus) e ele vira um ponto próprio perto da cidade, já com "Mover" ligado para arrastar ao lugar exato. O local criado aparece na busca de cidade ("local criado") para pôr outros equipamentos do mesmo distrito nele.

## 109. Integrações por grupo (Zabbix/LibreNMS de cada operação)

- Configurações → Integrações → **Integrações por grupo** → "Nova integração de grupo": nome (ex.: Zabbix HELP), sistema (Zabbix, LibreNMS ou genérico), **tags** (grupos de equipamentos) e, opcional, usuários que também veem e severidade mínima.
- Cada integração tem a **sua URL** (`/api/hooks/inc/<token>`): no Zabbix, use ela no parâmetro `bastion_url` do tipo de mídia; no LibreNMS, na API URL do transporte. O resto das instruções é igual ao da URL geral.
- O incidente entra com as **tags da integração** (além dos grupos do equipamento, se o host casar):
  - **quem vê**: administradores, usuários cujas operações (op_tags) incluem essas tags e os usuários marcados na integração;
  - **Telegram**: chat principal e os grupos de alerta (Automação → grupos do Telegram) de escopo "tags" que têm essas tags — o Zabbix da NETDRP só vai para o grupo da NETDRP;
  - **painéis de operação**: o bloco de incidentes filtrado por tag mostra os da integração com essa tag;
  - a origem aparece com o nome da integração (ex.: "Zabbix HELP") nos incidentes e no aviso.
- Dois Zabbix com o mesmo event_id não se misturam (a chave do incidente leva a integração). "Testar" abre um incidente de teste com as tags; "Token novo" troca a URL. A URL geral continua valendo para quem não precisa separar.

## 110. Ficha do cliente: busca por parte do nome

- Digitar parte do login/nome ("emerson", "emerson rodrigues") lista **todos os clientes que casam**, com barra de rolagem e filtro: login, PPPoE conectado/fora (e quando foi visto), ONU (nome/descrição, OLT e posição), BNG, IP e MAC. Clique no cliente para abrir a ficha; "← voltar à lista" volta.
- Login exato (ou um resultado só) abre direto, como antes. Nada encontrado e o texto parece login: consulta o PPPoE exato no BNG.
- De onde vêm os nomes: ONUs (nome, descrição, serial, PPPoE) e um **índice de logins dos BNGs** — a cada 30 min o BastiON lê a lista de PPPoE de cada BNG (Huawei `display access-user user-type pppoe`, Juniper `show subscribers client-type pppoe`, MikroTik `/ppp active print terse`) e guarda login/IP/MAC; quem desconecta continua no índice por 60 dias (aparece como "PPPoE fora"). "atualizar índice" no rodapé da lista força a leitura.
- Vários termos ("emerson rodrigues") precisam aparecer todos no login (casa emersonrodrigues e emerson.rodrigues).

## 111. CGNAT: IP público de um cliente e NAT fixo

- Ficha do cliente → Pools do CGNAT → **"IP público de um cliente CGNAT"**: digite o 100.64.x.x e o BastiON consulta cada A10 (`show cgnv6 lsn user-quota-sessions inside-user`, `full-cone-sessions` e `show cgnv6 fixed-nat inside-user`) e mostra o(s) IP(s) público(s), o modo (LSN ou NAT fixo), o pool, as sessões e as faixas de porta; a saída do A10 fica num "ver" logo abaixo.
- **NAT fixo (determinístico)**: a configuração `cgnv6 fixed-nat inside … nat … ports-per-user N` aparece na tabela (faixa interna → faixa pública, portas por cliente, clientes por IP) e a Ficha do cliente acha o IP público pelo `fixed-nat inside-user` quando o cliente não tem cota de LSN.
- Quando a saída do A10 não é reconhecida (pools vazios), o card mostra a saída crua para ajustar a leitura.
- **`show session | include <IP>`**: a consulta do IP público e a Ficha do cliente também leem as sessões desse jeito (o mesmo que se faz no A10 à mão). Ficam só as linhas em que o IP é a origem; o "Reverse Dest" de cada sessão é o IP:porta público. Serve quando o A10 não tem o `source-v4-addr` ou quando o cliente não tem cota de LSN.

## 112. Painéis: PONs com queda sem leitura recente

- O bloco "PONs com queda" (e o indicador) só conta ONU cuja leitura da OLT é recente (até 3× o intervalo de estado do GPON, mínimo 1 h). Se a leitura de uma OLT parou, as quedas dela saem da lista — não dá para saber se normalizaram — e o bloco mostra o aviso "a leitura da OLT está parada há X" com o último erro da coleta. Arrumando o acesso à OLT, a próxima leitura atualiza tudo.
- **Bloco "Dashboards inteiros"** (painéis de operação): escolha um ou mais dashboards e o bloco mostra **todos os gráficos de cada um**, lado a lado como no Painel NOC, com o valor atual (↓/↑) no canto de cada gráfico. Opções: período (1 h a 7 dias) e gráficos por linha (automático ou 1–4). Funciona também no link público (TV); gráfico óptico só aparece logado.
- **Indicadores de tráfego**: no bloco Indicadores, "Tráfego (de um dashboard)" aceita **vários gráficos** ("Adicionar gráfico"): cada um vira um número grande (download atual, upload embaixo), com nome próprio ou o nome do gráfico. Painéis antigos com um gráfico só continuam iguais.

## 113. Disponibilidade: clicar na ligação mostra tráfego e sinal RX

- Ao clicar numa ligação com interface escolhida, o painel lê **agora**: tráfego (duas leituras SNMP com 3 s de intervalo), uso da capacidade e, se for Eth-Trunk/ae, cada membro (UP/DOWN, velocidade, tráfego). Para cada porta física, o **sinal óptico RX/TX** (por lane) pela CLI — os mesmos comandos de Configurações → Óptica; se a leitura do coletor tiver menos de 10 min, usa ela. Cores: RX ≤ −20 dBm amarelo, ≤ −25 dBm vermelho. "ler de novo" refaz a leitura.
- O sinal é o da ponta da interface escolhida na ligação (o RX que esse equipamento recebe).

## 114. Tela de gráficos (estilo PRTG) dos dashboards

- Dashboards → **Tela de gráficos** (abre em outra aba, `/wall/d/<id>`): todos os gráficos de tráfego do dashboard em grade, fundo escuro, **coleta de 10 s** (contadores SNMP direto, só das interfaces dos dashboards abertos na tela — para de ler 3 min depois que ninguém está olhando). Cada gráfico: entrada (verde, área) e saída (azul), "Máx" da janela, valor atual no canto, e **flaps** marcados com traço vermelho (ifOperStatus mudou ou ifLastChange andou — pega o que caiu e voltou entre duas leituras); borda vermelha = DOWN, laranja = teve flap na janela. Ao abrir, o trecho anterior vem tracejado do coletor normal (1 min) para não começar vazio.
- **Editar grade**: colunas (1–12), janela (5/15/30/60/180 min), altura da linha, tema escuro/claro; arraste os gráficos para trocar de lugar e escolha largura (1–4) e altura (1–3) de cada um. Salvar fica guardado no dashboard.
- **Link sem login** (TV/NOC): marque "link sem login" e copie — abre `/wall/<token>` só com a grade, atualizando sozinho. "novo link" invalida o anterior.
- Mapa de disponibilidade **pelo link público** também mostra, ao clicar na ligação, o tráfego agora e o RX/TX de cada porta (membros do LAG), como no BastiON (leitura guardada 30 s).
- Tela de gráficos: **passar o mouse** no gráfico mostra data/hora, entrada e saída do ponto (e o flap, se houver); janela padrão **2 h** (opções 5 min a 3 h). O topo mostra "última leitura há X s (N interfaces)" da coleta rápida; a leitura rápida usa o mesmo comando SNMP do coletor normal (o ifLastChange vai separado, então agente que não responde a ele não para o tráfego).
- Tela de gráficos: **eixo Y com a escala** à esquerda de cada gráfico (valores redondos: 0, 5, 10, 15, 20 Gb/s…; mais divisões nos gráficos de altura 2–3), com as linhas de grade nesses valores; o trecho de antes de abrir também ganhou área sombreada.
- Tela de gráficos fechada e aberta de novo: o tempo em que ficou fechada **não vira reta** — a coleta rápida quebra a linha onde parou (não faz média do buraco) e o buraco é preenchido com a **coleta normal de 1 min** (tracejado); a coleta normal é recarregada a cada ~5 min com a tela aberta.
- **Arrastar para reordenar** (estilo Grafana): em Dashboards → Editar, arraste o gráfico (alça ⋮⋮ no canto) e solte antes/depois de outro — a barra verde mostra onde vai cair; as setas continuam valendo. Na Tela de gráficos, "Editar grade" faz o mesmo. A ordem é uma só: reordenar no dashboard muda a tela de gráficos e vice-versa (os tamanhos da tela ficam).
- Tela de gráficos: os pontos de 10 s também ficam no banco por 3 h (coleção wall_samples, com expiração) — depois de atualizar/reiniciar o BastiON a tela volta com eles. Correção: o trecho tracejado (1 min) mostrava o **dobro** do tráfego (somava as 2 leituras do minuto em vez de tirar a média) e caía pela metade no último minuto.
- Tela de gráficos: janelas de **6 h, 12 h e 24 h** além de 5 min–3 h. Acima de 3 h o trecho fora da coleta rápida vem da coleta normal em médias de alguns minutos (12 h = 2 min, 24 h = 4 min) e a coleta rápida (10 s) continua no fim.
- Tela de gráficos — **grade que cabe na tela**: em Editar grade, "colunas" (horizontal) e "linhas na tela" (vertical, 1–12). Com linhas escolhidas, a altura se ajusta sozinha à tela (e à tela cheia) para caber colunas × linhas sem rolar; gráfico de largura/altura maior ocupa mais células. Se houver mais gráficos que a grade, eles viram **páginas** (bolinhas e ‹ › no topo) e podem **trocar sozinhas** (10 s a 2 min) — bom para TV. "livre (rolar)" mantém a altura fixa por linha e a página rola.

## 115. Quedas em massa de PON fecham sozinhas

- Antes, a queda em massa só fechava quando a PON inteira ficava com menos de 3 ONUs fora — PON com clientes cancelados/ONUs desligadas há dias nunca chegava lá e o incidente ficava aberto. Agora fecha quando **as ONUs que caíram na queda** voltaram (sobram até 2 ou 20% delas); ONU que já estava fora antes não segura o incidente. A regra antiga continua valendo também.
- A cada leitura da OLT, incidente de queda em massa aberto sem a queda estar aberta na PON (PON removida, evento perdido) é fechado.
- Os que estão abertos hoje fecham na próxima leitura da OLT (até o intervalo de estado do GPON) — desde que a OLT esteja sendo lida (OLT com leitura parada não fecha: o painel avisa).
- Painéis — bloco de incidentes com "fora no mapa de disponibilidade": agora entram também os **enlaces DOWN** (ligações com interface SNMP, porta DOWN e não desligada por shutdown), além dos equipamentos sem ping. Quando o bloco tem **mapas de disponibilidade escolhidos**, eles são o filtro do que está fora (o filtro de tags do bloco não esconde mais equipamento do mapa que não tem a tag).

- Tela de gráficos: a saída (azul) agora tem área preenchida com transparência, como a entrada (verde), também na coleta normal.
- Tela de gráficos no celular: em tela estreita mostra 1 gráfico por linha (rolando), em tablet até 2 colunas; monitor/TV continuam com a grade salva. Ao voltar para a aba (celular desbloqueado, aba em segundo plano) recarrega tudo na hora.
- Terminal: ZTE, Huawei e FiberHome abrem com tipo de terminal vt100 (antes xterm-256color) e a tecla apagar é enviada como Ctrl+H — nas CLIs de OLT (ZXAN, MA56xx) o apagar/espaço ficavam quebrados.
- Tela de gráficos: a coleta normal (1 min) agora aparece em verde/azul num tom mais claro, em vez de cinza tracejado, e emenda na coleta de 10 s sem vão.
- Tela de gráficos: coleta de 1 min e de 10 s com as mesmas cores/preenchimento; uma linha pontilhada fina marca onde começa a coleta de 10 s.
- Tela de gráficos — **coleta contínua**: em Editar grade, "coleta contínua (10 s mesmo fechada)". Essas telas são lidas a cada 10 s o tempo todo, e os pontos de 10 s ficam guardados por 24 h (antes 3 h; o índice wall_samples é ajustado sozinho). Ao abrir, o gráfico já vem todo em 10 s. Janelas acima de 3 h chegam na 1ª carga em médias de 20–40 s (para não mandar 8640 pontos por gráfico) e seguem em 10 s.
- Tela de gráficos — **picos falsos**: (1) a soma de várias interfaces contava 2 vezes a interface que tinha 2 leituras na mesma janela de 10 s (o total dobrava no mesmo instante em todos os gráficos de soma); agora cada interface entra uma vez por janela e, sem leitura, com a última dos 30 s anteriores. (2) leitura que chega menos de 7 s depois da anterior (ciclo anterior atrasou) não vira ponto: a taxa num intervalo curto saía inflada porque o equipamento atualiza os contadores em degraus.
- Tela de gráficos — **período escolhido por quem olha**: seletor "período" no topo (5 min a 7 dias), também no link sem login, sem mudar a grade salva. Fica no endereço (`?janela=6h`, `2d`, `7d`, `30m`) — dá para mandar o link já no período. Até 24 h há pontos de 10 s (telas com coleta contínua); acima disso, a coleta normal, com média calculada no banco. Em Editar grade, "período padrão" também vai até 7 dias. Limite: a coleta normal guarda 7 dias (history_days).
- Tela de gráficos — **emenda depois de atualizar o BastiON**: buraco de até 10 min na coleta de 10 s sem coleta normal no meio (serviço reiniciando) agora liga a linha, em vez de deixar o gráfico partido.

## 116. Acesso Remoto (estilo AnyDesk) — agente bastion-remote.exe

Menu **Acesso > Acesso Remoto** (módulo de permissão "Acesso Remoto"; operadores com módulos escolhidos precisam receber esse módulo).

- **Baixar o agente:** o BastiON anexa ao `backend/static/bastion-remote.exe` o endereço informado e a **chave pública** do BastiON (gerada no 1º uso, a privada fica cifrada pelo vault em `config.remote_key`). Nada de senha/token vai no arquivo. Use um endereço que o computador da pessoa alcance (IP público/domínio do BastiON).
- **Acesso com permissão:** a pessoa executa, aparece o **ID de 9 dígitos**; o técnico digita o ID em "Conectar por ID" (abre aba `/remote/view/<id>`), a pessoa vê o nome do técnico e escolhe Permitir/Negar (60 s). No 1º acesso aceito o computador passa a aparecer em "Meus computadores" desse operador.
- **Acesso automático:** numa sessão aceita, "Ativar acesso automático" → a pessoa aceita e confirma o UAC; o agente vai para `C:\Program Files\BastiON Remote` e uma tarefa "BastiON Acesso Remoto" abre ele no logon de qualquer usuário. Daí o dono entra sem pedir; **outro operador ainda precisa da permissão**. Durante qualquer acesso aparece uma **faixa vermelha** no topo da tela da pessoa ("Fulano está acessando — Encerrar acesso") e há ícone na bandeja. "auto off" na lista volta a pedir permissão; "Remover" manda o agente tirar a tarefa/estado e fechar. No computador: `bastion-remote.exe --remover`.
- **Conexão:** só de saída do agente para `/api/ws/ra/agent` (mesma porta do site; funciona atrás de NAT/CGNAT). Por dentro, X25519 + AES-256-GCM com a chave do BastiON fixada no .exe — cifrado mesmo com o BastiON em http; um servidor que não tenha a chave privada não completa o aperto de mão.
- **Tela:** blocos de 128 px que mudaram, em JPEG (qualidade baixa/média/alta), com controle de fluxo (o próximo quadro só sai depois que o navegador desenhou). Vários monitores, colar texto, Win, Ctrl+Shift+Esc, Alt+Tab, Win+D. Cada sessão fica em Histórico (`kind: remote`).
- **Limites desta versão:** o agente roda na sessão do usuário logado (não é serviço do Windows): **tela de bloqueio, login e janela do UAC não aparecem** para o técnico e Ctrl+Alt+Del não funciona. Sem ninguém logado no Windows, o automático não está rodando. Não há transferência de arquivos nem gravação em vídeo da sessão. O .exe não é assinado: o Windows SmartScreen avisa (Mais informações → Executar assim mesmo) e algum antivírus pode bloquear — para distribuir a clientes, o ideal é assinar com um certificado de assinatura de código.
- **Recompilar o agente:** `sh agent-remote/build.sh` (Go 1.24+, só biblioteca padrão) e commitar `backend/static/bastion-remote.exe`.

## 117. Registro de IPs (BNG + CGNAT A10) — Rede de Acesso > Registro de IPs

Módulo de permissão próprio "Registro de IPs" (dados de cliente). **Toda busca fica registrada** em `iplog_audit` (quem, quando, IP/porta/login).

- **BNG (SSH):** a cada 5 min (configurável) lê `display access-user user-type pppoe` de cada BNG escolhido na Rede de Acesso e abre/fecha sessões em `ip_sessions` (login, IPv4, MAC, interface/VLAN, prefixos IPv6 delegados). Para quem entrou, roda `display access-user user-id <ID> verbose` (até 150 por leitura; primeiro os novos, depois o que ficou da 1ª leitura): **hora exata de entrada** (Access start time, relógio do BNG no fuso configurado), login inteiro (a lista corta nomes longos com "...") e **IPv6 da WAN** (prefixo NDRA + Interface ID). Leitura vazia ou com menos da metade dos usuários abertos não fecha ninguém (evita "todo mundo saiu" por saída cortada). MikroTik/Juniper: só IPv4, pela lista do índice de logins.
- **Precisão:** entrada exata quando o verbose leu; saída fica "entre a última leitura em que estava e a primeira em que sumiu". A busca marca **"estava com o IP"** ou **"na margem entre leituras"**.
- **CGNAT A10 (LSN com blocos de portas):** o coletor de logs (logd) abre a **TCP 65014** e recebe o log de CGN do A10 (`cgnv6 service-group SYSLOG tcp` com `mirror-ip-repl`: inclua o BastiON como mais um membro — a tela mostra o trecho de configuração). Só aceita conexão dos IPs dos CGNATs cadastrados (e de IPs extras liberados na tela). Cada alocação vira `cgn_blocks` (IP público, faixa de portas, IP interno, alocado/liberado; bloco realocado sem liberação fecha o anterior). **Libere a TCP 65014 no firewall do servidor.** A leitura das linhas é tolerante ao formato; as linhas não entendidas aparecem na tela (mande para ajuste) e há "Testar linha".
- **Busca:** IP privado/IPv6 → sessão do BNG; IP público + porta → bloco do A10 → IP privado → sessão do BNG. "Histórico de IPs de um login" lista as sessões do login.
- **Retenção:** 365 dias por padrão (mínimo 365 = Marco Civil para registros de conexão; até 1825), por TTL em `ip_sessions.expire_at` / `cgn_blocks.expire_at`. Sessões abertas não expiram.
- Só vale a partir do deploy: não há como recuperar quem tinha cada IP antes disso.
- Registro de IPs: a busca aceita prefixo (ex.: o PD `2804:…::/56`); o status do BNG é gravado logo depois da lista (antes do verbose) e o verbose espera só 2 s de silêncio por comando.
- Registro de IPs: busca por IP privado mostra também por qual IP público e portas ele saía (log de CGN) e tem "Consultar o A10 agora" (consulta ao vivo, só para o momento atual).
- Equipamentos: grupo, tipo, status, busca e a posição da lista ficam guardados no navegador — sair e voltar continua de onde estava.
- Registro de IPs: leitura do log do A10 no formato `NAT-OTR-T: <privado> -> <público>:<ini>,<fim>` (O = bloco alocado; F/C/D/R = liberado; T = TCP, U = UDP).
- Registro de IPs: no log do A10, o IP antes do `->` é sempre o interno, mesmo fora do 100.64/10 (há rede usando 100.133.x); a busca de qualquer IPv4 mostra o IP público/portas por onde ele saía.
- Registro de IPs e Acesso Remoto: a página rola (faltava o contêiner com rolagem).
- **Área de Trabalho (RDP) — arquivos e área de transferência:** cada sessão leva uma unidade **"BastiON"** para o computador remoto (drive redirecionado do guacd, uma pasta por sessão em `/tmp/bastion-rdp-<sessão>` dentro do container do guacd; some quando o guacd é recriado no update). Botão **Arquivos**: enviar (escolher ou arrastar para a tela) cai em Este Computador → BastiON; para trazer, copie o arquivo no remoto para **BastiON → Download** e o download começa no navegador. Botão **Área de transferência**: o que for copiado no remoto aparece no painel com "Copiar para este computador"; para mandar, cole no painel e "Enviar" (funciona em http, onde o navegador não libera a área de transferência direto). Se o Windows remoto bloquear redirecionamento de unidades por GPO, a unidade não aparece.
- **Telas em segundo plano:** ao trocar de menu, a tela anterior continua aberta (escondida) — execução em lote, script de OLT, buscas, formulários e sessões seguem como estavam ao voltar. Guarda as últimas 12 telas (a mais antiga fecha). Telas escondidas continuam atualizando (polling) e não recebem teclado (RDP e atalhos do mapa de disponibilidade conferem `usePageActive()`). F5 recarrega tudo do zero.
- **Seleção por grupo:** o seletor de equipamentos (TagSelect — usado em várias telas), a Execução em Lote e os Backups usam o seletor "GRUPO" igual ao de Equipamentos; a lista só aparece depois de escolher o grupo (ou buscar). A seleção feita num grupo continua ao trocar de grupo.
- Ficha do cliente: busca também por IP (IPv4, IPv6 ou prefixo PD). Acha o login pelas sessões do Registro de IPs (o conectado agora primeiro; senão quem teve por último) e, antes dele existir, pelo índice de logins. IP público do CGNAT sem cliente direto: avisa para usar o Registro de IPs com porta. O campo do CGNAT foi renomeado para "IP do cliente no CGNAT → IP público".
- Registro de IPs: lê também `NAT-GRE-C/F: <privado>:<porta> -> <público>:<porta>` (sessão GRE com porta única; C = criada, F = liberada).
- Mapa de disponibilidade: porta DOWN mostra a **descrição da porta** (ifAlias, lida por SNMP a cada 6 h) no painel de incidentes, no aviso do Telegram e no bloco de incidentes dos Painéis.

## 118. DWDM (Monitoramento > DWDM)

Módulo de permissão "DWDM". Abas por fabricante: **ZTE** (pronto), Padtec e Huawei (em breve).

- **ZTE Z7000/C2D por SNMP** (a community do cadastro do equipamento): a cada 2 min lê a OTN-MIB `3902.3.6000.522` (Rx, Tx, temperatura do módulo, BER pré-FEC, FEC), a temperatura das placas (`.522.2.1.3`) e a tabela de alarmes ativos da ZXR10-ALARM-MIB (`3902.3.302.1.1`: nível, início, descrição, comentário). Mesmos OIDs do template `ZTE DWDM Z7000 C2D SNMP` do Zabbix.
- **Placas reconhecidas pelos tipos de porta** (planilha MIB description C2D): MQB4U (LINHA + C1–C4), OAU / OAU (OM) (AR/BR, IN, OUT, RX + espectro dos canais OM acesos), OADMU4 (IN, A1–A4, EXP), SOPU2 (SIG, A/B), WSUU/T20 (IN/OUT).
- **Estado da porta:** normal · Rx abaixo do normal (mediana de 24 h menos 3 dB) · sem luz (≤ −40 dBm) · laser desligado · BER/FEC (BER pré-FEC acima do crítico ou blocos novos não corrigidos) · temperatura alta · **sem uso** (porta que nunca teve luz não vira alarme). Limites em Configurar.
- **Histórico:** uma leitura por porta a cada ~5 min em `dwdm_samples` (30 dias, configurável); gráfico com Rx, Tx, linha do normal, da queda e de sem luz (6 h, 24 h, 7 e 30 dias). Alarmes que entram e saem ficam em `dwdm_alarm_log` ("resolvidos nas últimas 48 h").
- **Link sem login:** "link sem login" no topo (admin) → `/optico/<token>` (só leitura, sem IP dos equipamentos). "novo link" invalida o anterior.
- DWDM: valores de Rx/Tx e números do resumo com as cores do tema (no tema claro ficavam brancos e sumiam); placas sem porta óptica ficam compactas.

## 119. Servidores NAS (Operação > Servidores NAS)

Transforma um **Debian limpo** (com SSH e um usuário sudo) em NAS. Tudo roda no servidor NAS; o BastiON só manda os comandos por SSH e guarda a configuração.

- **Adicionar servidor:** nome, IP, porta, usuário com sudo e senha. A senha fica criptografada no cofre (SSH + sudo). A chave SSH do servidor é gravada no primeiro acesso; se mudar, o BastiON recusa até você clicar em "Aceitar a chave nova" (Ajustes).
- **Preparar servidor:** instala `mdadm xfsprogs smartmontools acl samba nfs-kernel-server vsftpd targetcli-fb ssl-cert psmisc…` com `apt` (o servidor precisa de internet/repositório).
- **Discos e RAID:** lista os HDs. O disco do sistema e os que já estão em uso não podem ser escolhidos; disco com partições exige "apagar discos com dados". Volume = disco único ou RAID 0/1/5/6/10 (mdadm) com XFS ou ext4, montado em `/srv/nas/<volume>` (fstab com `nofail`). Antes de formatar, o script confere de novo o serial de cada disco. Para trocar disco queimado: "Adicionar ao RAID".
- **Pastas:** cada pasta fica em `/srv/nas/<volume>/<pasta>`, com permissão por usuário (ACL): sem acesso, leitura ou escrita. SMB opcional com lixeira (`.lixeira/<usuário>`); NFS liberado por IP/rede (opção "root" para ESXi/Proxmox).
- **Usuários:** valem para SMB, e opcionalmente FTP (vsftpd, FTPS opcional/obrigatório) e SFTP (preso em `/srv/nas/.home/<usuário>`, com uma pasta por compartilhamento liberado). Eles não têm shell no servidor. **A senha deles não é guardada no BastiON**: vai só no texto do script (stdin do SSH) e entra no `chpasswd`/`smbpasswd` pela entrada padrão.
- **iSCSI:** LUN em arquivo (fileio, cresce conforme o uso) em `/srv/nas/<volume>/.iscsi/`, liberado por IQN do iniciador (ou qualquer iniciador, só em rede isolada). Portal na porta 3260. Ao remover, você escolhe se apaga o arquivo.
- **Limpeza:** regras por pasta/subpasta: apagar arquivos com mais de N dias (filtro de nome opcional, ex.: `*.bak`), todo dia às 03:30 (`/etc/cron.d/bastion-nas`). "Prever" mostra quantos arquivos e quanto espaço seriam apagados.
- **Monitor (a cada 5 min; SMART a cada 30 min):** RAID degradado/reconstruindo, SMART com falha, setores realocados/pendentes, temperatura, espaço (85/95% por padrão), serviço parado e servidor sem acesso. Avisa no Telegram quando entra e quando normaliza.
- Arquivos gerados no NAS (sobrescritos a cada aplicação): `/etc/samba/smb.conf` (o original fica em `smb.conf.debian`), `/etc/exports.d/bastion.exports`, `/etc/vsftpd.conf`, `/etc/ssh/sshd_config.d/bastion-nas.conf`, `/etc/bastion-nas/*`, `/usr/local/sbin/bastion-nas-*`.
- "Tirar do BastiON" não mexe em nada no servidor: os compartilhamentos continuam funcionando.
- Coleções: `nas_servers`, `nas_state`, `nas_jobs`. Módulo de permissão: `nas`.
- NAS: disco virtual (sem SMART) não aparece mais com 0 °C.
- Backup de VMs em NFS: se o ESXi já tem o mesmo NAS:export montado com outro nome (ex.: BASTION-teste000, criado pelo "Testar"), o BastiON usa esse datastore em vez de dar erro "already exported".
- Backup de VMs: na rotina, o botão "discos" ao lado de cada VM lista os discos dela (lidos no host). Desmarcado = fica fora do backup. ESXi: o disco não é copiado e fica present = "FALSE" no .vmx do backup (completo, NFS e incremental CBT). Proxmox: o BastiON marca backup=0 no disco só durante o vzdump e volta como estava (guarda o original no banco para desfazer mesmo se cair no meio); se o Proxmox deixar a mudança pendente com a VM ligada, o disco vai junto e o motivo aparece no resultado. O disco raiz do container (rootfs) sempre vai.

## 120. MTR contínuo (Monitoramento > MTR)

Igual ao WinMTR: rota até o destino e, por salto, enviados, recebidos, % de perda, melhor/média/pior/último e jitter. **Fica rodando até clicar em Parar.**

- **Origem:** este servidor (BastiON); uma **VPN** conectada (o mtr sai pela interface dela, `-I ppp0/bvpnN`); ou um **jump** (o mtr roda no jump por SSH, pela mesma cadeia de agentes do terminal — precisa do pacote `mtr-tiny` no jump; intervalo mínimo 1 s).
- Opções: ICMP, UDP ou TCP (com porta), IPv4/IPv6, intervalo, tamanho do pacote, máximo de saltos e DNS liga/desliga.
- Vários MTR ao mesmo tempo (até 12 rodando por usuário). Eles continuam rodando com a tela fechada ou em outra aba do BastiON; somem se o BastiON for reiniciado/atualizado.
- Perda só conta depois de 5 s sem resposta (a sonda ainda no caminho não aparece como perda).
- Copiar texto/HTML e exportar TXT/HTML no formato do WinMTR, para colar em chamado.
- A imagem do backend passa a instalar `mtr-tiny` (rode o update.sh, que reconstrói a imagem). Módulo de permissão: `mtr`.

## 121. Impacto no cliente e Status para o atendimento

- Todo incidente aberto ganha **quantos clientes foram afetados** (badge "~N clientes" na lista e no detalhe), recalculado a cada minuto:
  - queda em massa numa PON: ONUs que caíram desde o início (as que já estavam fora antes não contam);
  - OLT fora do ar: ONUs que estavam online na última leitura;
  - BNG: queda de sessões em relação ao normal (mediana das últimas 3 h). O BastiON também **abre incidente sozinho** quando um BNG perde ≥ 20% e ≥ 30 sessões (ajustável) e fecha quando volta a 90%;
  - outros equipamentos (PE, switch): soma das OLTs/BNGs que dependem dele pela topologia (§122).
- **Status (atendimento)** (menu, abaixo de Incidentes; módulo `status`): ocorrências abertas com região, clientes, causa provável, previsão e atualizações; normalizadas dos últimos 7 dias. A partir de N clientes (padrão 5) o incidente vira ocorrência sozinho; o NOC também abre na mão (manutenção, operadora).
- Aviso no grupo do Telegram do atendimento (Ajustes da tela → grupo de Configurações → Alertas): abertura, mudança grande no número, previsão/atualização do NOC e normalização. Página interna (com login).
- Região = primeiro grupo do equipamento (corrigível na ocorrência).

## 122. Correlação de alarmes pela topologia

- Grafo = enlaces dos Mapas de rede + Mapa de disponibilidade. Em **Incidentes → Correlação** (admin) escolha as **raízes** (borda/núcleo, os mais perto do BastiON).
- Equipamento que ficou sem caminho até as raízes por causa de outro caído vira **consequência** do incidente do outro: não avisa no Telegram, aparece embaixo do pai ("+N consequências"; "mostrar consequências" exibe todos) e entra na linha do tempo do pai (pós-mortem). Redundância respeitada: anel só conta quando os dois lados caem.
- O aviso de "sem resposta" de equipamento abaixo das raízes espera 45 s (ajustável) para dar tempo de o de cima também ser visto caído; se nada acima cair, avisa normalmente.
- O impacto (clientes) do pai soma as OLTs/BNGs que dependem dele.

## 123. Capacidade e 95º percentil (Monitoramento → Capacidade e 95º)

- **Enlaces:** o BastiON junta de hora em hora as amostras das interfaces monitoradas (mapas/dashboards) em `if_hourly` (400 dias). Pico diário = 95º de cada hora (maior entre entrada e saída); tendência linear → crescimento por mês e "enche em" (quando chega em 80% da velocidade da porta, ajustável). Previsão a partir de 14 dias de dado.
- **PONs:** ONUs por PON contra o limite (128 por padrão).
- **Assinantes (BNG):** pico diário e crescimento (o `bng_samples` guarda 8 dias; o `bng_hourly`, 800).
- **95º percentil:** escolha as interfaces de trânsito/IX e de clientes dedicados (admin). Delas o BastiON guarda médias de 5 min por 400 dias (`if_5min`) e calcula o 95º do mês (maior entre entrada/saída por amostra, ou separados), compromisso, excedente e cobertura.

## 124. Infraestrutura dos POPs (Monitoramento → Infraestrutura dos POPs)

- Nobreak por SNMP (UPS-MIB, RFC 1628): rede/bateria, autonomia, carga, tensões, uso. Sensores por OID (retificador, temperatura, porta, gerador) com escala, mín/máx ou "alarme se =" (contato seco). Leitura a cada minuto, histórico de 60 dias.
- Alarmes viram incidentes: na bateria, bateria ruim, autonomia abaixo de 15 min (ajustável), sensor fora do limite. Agrupado pelo primeiro grupo do equipamento (POP).

## 125. Teste de banda (Monitoramento → Teste de banda)

- iperf3 a partir do BastiON ou de um jump, para um IP, para o servidor iperf3 do BastiON (liga/desliga, porta 5201) ou para outro jump (o BastiON sobe nele um servidor de um teste só). TCP (retransmissões, RTT) ou UDP (perda, jitter), invertido, fluxos, limite.
- Testes agendados (a cada N horas) abrem incidente se falharem ou ficarem abaixo do mínimo. A imagem passa a instalar `iperf3`; nos jumps: `apt install iperf3`.

## 126. Rastreio de MAC/IP (Inventário → Rastreio de MAC/IP)

- Lê por SNMP a tabela MAC (Q-BRIDGE com VLAN, ou BRIDGE-MIB) e a ARP dos equipamentos escolhidos, a cada 15 min; guarda 90 dias.
- Busca por MAC (qualquer formato ou parte) ou IP: "onde mora" = porta com menos MACs aprendidos (acesso, não uplink), VLAN, primeiro/último visto e os IPs.
- IP com mais de um MAC na última leitura e MAC que trocou de porta de acesso (48 h) — loop ou clonagem.

## 127. Rompimento de fibra (Rede de Acesso → Rompimento de fibra)

- Escolha o(s) trecho(s) do cabo no KMZ (na ordem, a partir da ponta do OTDR), informe a distância do OTDR, a folga do cabo (%) e as reservas técnicas (m): o BastiON anda essa distância pelo traçado e marca o ponto provável, com link do Google Maps e envio para um grupo do Telegram. Fica no histórico.

## 128. Provisionamento L2/L3 (Operação → Provisionamento L2/L3)

- VPWS, VPLS e L3VPN em Huawei, Datacom, Juniper e Cisco a partir de modelos por fabricante (**admin: "Modelos por fabricante"** — ajuste para o padrão de vocês). VC-ID reservado automaticamente na faixa (5000–5999 padrão); peer = IP cadastrado do outro PE (troque pela loopback se for diferente).
- "Gerar e conferir" mostra a configuração de cada ponta e avisa se a VLAN já aparece na porta (último backup). "Aplicar" passa pela política de comandos, roda o "conferir antes", aplica ponta por ponta e, se uma der erro, desfaz as já aplicadas. Huawei termina com `save`, Cisco com `write memory`, Juniper com `commit and-quit`, Datacom com `commit`.
- "Remover" roda o desfazer. Registro de tudo em cada serviço e no Histórico.

## 129. Comandos de NOC (app, Telegram e Google Chat)

Os mesmos comandos nos três lugares — **Comandos** (menu, abaixo de Status), o bot do Telegram (privado e grupos; `/ajuda` mostra a lista) e um app do Google Chat. Nada altera equipamento.

- `/resumo` · `/turno` — passagem de turno: incidentes, clientes afetados, equipamentos sem resposta, saturação ≥ 95%, flaps de 12 h, quem mexeu e lembretes das próximas 12 h.
- `/relatorio capacidade | higiene | sla | te` · `/saturacoes [%]` · `/quedas` · `/executivo`.
- `/caixa <nome ou IP>` — estado, interfaces mais cheias, erros e flaps de 24 h, incidentes, comandos e último backup.
- `/bordas [ix | transito | pni | cdn | todas]` — classe pela descrição da porta (ifAlias: IX/PTT, TRÂNSITO, PNI, CDN/Google/Netflix/Meta…) ou pelo faturamento.
- `/crc [caixa]` e `/flaps [horas] [caixa]` — **a coleta das interfaces monitoradas passou a ler também ifInErrors, ifOutErrors e CRC (dot3StatsFCSErrors)** e a registrar cada up/down (`if_err_events` 30 dias, `if_events` 60 dias).
- `/porque <a> <b>` — 2 h antes entre os dois: enlace dos mapas, incidentes, up/down, syslog (aviso ou pior) e comandos.
- `/comandos [horas] [caixa | IP | login]` — TACACS (accounting), syslog de comando (CMDRECORD, CFGLOG, UI_CMDLINE…) e o que a IA do BastiON rodou. Quem não é admin vê só os próprios.
- `/ts` + linhas `Circuito:`, `Serviço:`, `Ponta A:`, `Ponta B:`, `Relato:` — a IA confere as duas pontas (só leitura) e devolve diagnóstico e próximo passo.
- `/lembra <quando> <o quê>` (03:00 · 15h30 · amanhã 9h · quinta às 15 · em 2h · 02/12 03:00) — também "me lembra…"; `/lembretes`, `/cancela <n>`, `/adia <n> 1h`. O lembrete toca na mesma conversa.
- `/vigia PE01 x PE02 6h` ou `/vigia OLT01 voltar` (também "avisa quando …") — avisa quando ficar N horas sem queda/flap, ou quando voltar.
- Pergunta livre = Assistente IA (no Google Chat e na tela Comandos, só leitura).
- **Google Chat** (admin → Comandos → Google Chat): app HTTP no Google Cloud apontando para `https://<seu BastiON>/api/public/gchat`; o BastiON confere o token do Google (número do projeto ou URL do endpoint). Para lembretes, vigias, /ts e pergunta livre (mensagens que chegam depois) cole a chave JSON de uma conta de serviço do projeto (fica no cofre). Quem escreve precisa ter o mesmo e-mail de um usuário do BastiON.
- Provisionamento: cada ponta tem o seletor de grupo antes do PE (filtra a lista de PEs pelo grupo/tag do equipamento).
- Provisionamento: ao escolher o PE, a porta vira uma lista com as interfaces dele (nome, descrição, velocidade, estado; lidas por SNMP e guardadas). ↻ lê de novo; sem SNMP, continua o campo de texto.
