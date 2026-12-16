#!/bin/sh
# Compila o agente do Acesso Remoto para Windows (Go 1.24+, só biblioteca padrão — não baixa nada).
# Saída: backend/static/bastion-remote.exe (o BastiON anexa o endereço e a chave pública dele no download).
set -e
cd "$(dirname "$0")"
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H windowsgui -s -w" -o ../backend/static/bastion-remote.exe .
echo "ok: backend/static/bastion-remote.exe"
