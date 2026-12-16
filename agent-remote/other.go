//go:build !windows

package main

// Versão de teste (Linux): tela sintética, aceita os pedidos sozinha. Serve para testar o protocolo com o BastiON.

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

type fakePlat struct{ n int }

func (f *fakePlat) Monitors() []rect { return []rect{{0, 0, 320, 200}} }
func (f *fakePlat) Capture(r rect) ([]byte, error) {
	f.n++
	b := make([]byte, r.W*r.H*4)
	for i := 0; i < r.W*r.H; i++ {
		b[i*4] = byte(i % 256)
		b[i*4+1] = byte((i / 256) % 256)
		b[i*4+2] = 40
	}
	// um quadrado que anda: gera blocos alterados
	x0 := (f.n * 7) % (r.W - 20)
	for y := 10; y < 30; y++ {
		for x := x0; x < x0+20; x++ {
			o := (y*r.W + x) * 4
			b[o], b[o+1], b[o+2] = 255, 255, 255
		}
	}
	return b, nil
}
func (f *fakePlat) Mouse(r rect, x, y, b, w int) { fmt.Println("mouse", x, y, b, w) }
func (f *fakePlat) Key(vk int, down bool)        { fmt.Println("tecla", vk, down) }
func (f *fakePlat) Unicode(ch rune)              { fmt.Println("char", string(ch)) }

type cliUI struct{}

func (cliUI) Status(id, line string) { fmt.Println("[status]", id, "—", line) }
func (cliUI) Ask(title, text string, t time.Duration) bool {
	fmt.Println("[pergunta]", title, "→ sim")
	return true
}
func (cliUI) Banner(op string, on bool) { fmt.Println("[faixa]", op, on) }
func (cliUI) Notify(t string)           { fmt.Println("[aviso]", t) }
func (cliUI) SetEndHandler(func())      {}

func osName() string { return "teste" }

func statePath(mode string) string {
	return filepath.Join(os.TempDir(), "bastion-remote-"+mode+".json")
}
func loadState(mode string) state {
	var s state
	if b, err := os.ReadFile(statePath(mode)); err == nil {
		json.Unmarshal(b, &s)
	}
	return s
}
func saveState(mode string, s state) {
	b, _ := json.Marshal(s)
	os.WriteFile(statePath(mode), b, 0600)
}
func removeState(mode string)   { os.Remove(statePath(mode)) }
func installAuto(s state) error { saveState("auto", s); return nil }
func startAutoTask()            {}
func uninstallAuto()            {}

func main() {
	url := flag.String("url", "", "BastiON")
	pub := flag.String("pub", "", "chave pública")
	mode := flag.String("mode", "attended", "attended|auto")
	flag.Parse()
	a := &agent{cfg: &agentCfg{URL: *url, Pub: *pub}, mode: *mode, plat: &fakePlat{}, ui: cliUI{}}
	a.st = loadState(*mode)
	a.run()
}
