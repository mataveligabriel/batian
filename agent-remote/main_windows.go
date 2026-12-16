//go:build windows

package main

// bastion-remote.exe
//   (sem argumentos)   mostra o ID; cada acesso precisa ser aceito na tela
//   --auto             modo automático (aberto pela tarefa no logon, depois que a pessoa autorizou)
//   --remover          tira o acesso automático deste computador (pede administrador)

import (
	"os"
	"strings"
)

func main() {
	args := os.Args[1:]
	switch {
	case len(args) >= 2 && strings.EqualFold(args[0], "--instalar"):
		os.Exit(doInstall(args[1]))
	case hasArg(args, "--remover-admin"):
		os.Exit(doRemove())
	case hasArg(args, "--remover", "/remover", "--uninstall"):
		if code, err := runElevated("--remover-admin"); err != nil || code != 0 {
			msgBox("BastiON", "Não foi possível remover o acesso automático (é preciso aceitar o pedido de administrador).")
			os.Exit(1)
		}
		msgBox("BastiON", "Acesso remoto automático do BastiON removido deste computador.")
		return
	}
	setDPIAware()
	cfg, err := readOwnConfig()
	if err != nil {
		msgBox("BastiON — Acesso Remoto", err.Error())
		os.Exit(1)
	}
	mode := "attended"
	if hasArg(args, "--auto") {
		mode = "auto"
	}
	name := `Local\BastiONRemoteAttended`
	if mode == "auto" {
		name = `Global\BastiONRemoteAuto`
	}
	if !singleInstance(name) {
		if mode != "auto" {
			msgBox("BastiON — Acesso Remoto", "O agente do BastiON já está aberto (veja o ícone perto do relógio).")
		}
		return
	}
	ui := newWinUI(mode)
	a := &agent{cfg: cfg, mode: mode, plat: &winPlat{}, ui: ui}
	a.st = loadState(mode)
	ui.SetEndHandler(a.userEnd)
	go a.run()
	<-ui.done
}
