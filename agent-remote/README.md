# bastion-remote.exe — agente do Acesso Remoto do BastiON

Agente Windows estilo AnyDesk, em Go puro (sem dependências). Compile com `sh build.sh` (gera `backend/static/bastion-remote.exe`).

- Sem argumentos: mostra o ID; cada acesso precisa ser aceito na tela (Permitir/Negar, 60 s).
- `--auto`: modo automático (aberto pela tarefa "BastiON Acesso Remoto" no logon), só depois que a pessoa autorizou numa sessão.
- `--remover`: tira o acesso automático do computador (pede administrador).

Conexão só de saída para `/api/ws/ra/agent` do BastiON; por dentro, X25519 + AES-256-GCM com a chave pública do BastiON
anexada ao .exe no download (nada de senha/token no arquivo). Protocolo: `backend/remoteacc.py`.
Teste do protocolo sem Windows: `go build -o /tmp/ra-agent . && /tmp/ra-agent -url http://x.x.x.x:8088 -pub <chave>` (tela sintética).
