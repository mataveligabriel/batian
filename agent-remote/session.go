package main

// Lógica do agente (igual em qualquer sistema): conexão com o BastiON, pedidos de acesso, transmissão da tela e entrada.
// O que é do Windows (tela, mouse/teclado, janelas, instalação) fica nos arquivos win_*.go.

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/jpeg"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"
)

const version = "1.0.0"

type rect struct{ X, Y, W, H int }

type platform interface {
	Monitors() []rect
	Capture(r rect) (bgra []byte, err error) // r.W*r.H*4 bytes, de cima para baixo
	Mouse(r rect, x, y, buttons, wheel int)  // x, y de 0 a 65535 dentro do monitor
	Key(vk int, down bool)
	Unicode(ch rune)
}

type userUI interface {
	Status(id, line string)
	Ask(title, text string, timeout time.Duration) bool
	Banner(operator string, on bool)
	Notify(text string)
	SetEndHandler(fn func())
}

type state struct {
	ID     string `json:"id"`
	Secret string `json:"secret"`
}

type agent struct {
	cfg          *agentCfg
	mode         string // "attended" (executado na hora) ou "auto" (instalado, abre no logon)
	plat         platform
	ui           userUI
	st           state
	ws           *wsConn
	ch           *channel
	wmu          sync.Mutex
	smu          sync.Mutex
	sess         *streamer
	sid          string
	op           string
	afterSession func()
}

func (a *agent) send(kind byte, payload []byte) error {
	a.wmu.Lock()
	defer a.wmu.Unlock()
	if a.ws == nil || a.ch == nil {
		return os.ErrClosed
	}
	return a.ws.WriteBinary(a.ch.seal(kind, payload))
}

func (a *agent) ctrl(m map[string]interface{}) error {
	b, _ := json.Marshal(m)
	return a.send(tCtrl, b)
}

func hostInfo() (string, string, string) {
	h, _ := os.Hostname()
	u := os.Getenv("USERNAME")
	if u == "" {
		u = os.Getenv("USER")
	}
	return h, u, osName()
}

// run fica conectado para sempre (reconecta sozinho, com espera crescente).
func (a *agent) run() {
	wait := 2 * time.Second
	for {
		err := a.once()
		a.endSession("conexão com o BastiON caiu")
		msg := "sem conexão com o BastiON — tentando de novo"
		if err != nil {
			msg += " (" + shortErr(err) + ")"
		}
		a.ui.Status(fmtID(a.st.ID), msg)
		time.Sleep(wait)
		if wait < 60*time.Second {
			wait *= 2
		}
		if err == nil {
			wait = 2 * time.Second
		}
	}
}

func shortErr(err error) string {
	s := err.Error()
	if len(s) > 90 {
		s = s[:90] + "…"
	}
	return s
}

func fmtID(id string) string {
	if len(id) != 9 {
		return id
	}
	return id[:3] + " " + id[3:6] + " " + id[6:]
}

func (a *agent) once() error {
	a.ui.Status(fmtID(a.st.ID), "conectando ao BastiON…")
	ws, err := wsDial(a.cfg.URL, "/api/ws/ra/agent", 15*time.Second)
	if err != nil {
		return err
	}
	defer ws.Close()
	ch, err := handshake(ws, a.cfg.Pub)
	if err != nil {
		return err
	}
	a.wmu.Lock()
	a.ws, a.ch = ws, ch
	a.wmu.Unlock()
	defer func() {
		a.wmu.Lock()
		a.ws, a.ch = nil, nil
		a.wmu.Unlock()
	}()
	host, user, osn := hostInfo()
	if err := a.ctrl(map[string]interface{}{"t": "hello", "id": a.st.ID, "secret": a.st.Secret, "host": host, "user": user,
		"os": osn, "ver": version, "mode": a.mode, "monitors": len(a.plat.Monitors())}); err != nil {
		return err
	}
	stopPing := make(chan struct{})
	defer close(stopPing)
	go func() {
		t := time.NewTicker(25 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-stopPing:
				return
			case <-t.C:
				a.ctrl(map[string]interface{}{"t": "ping"})
			}
		}
	}()
	for {
		raw, err := ws.ReadMessage(1 << 20)
		if err != nil {
			return err
		}
		kind, body, err := ch.open(raw)
		if err != nil {
			return err
		}
		if kind != tCtrl {
			continue
		}
		var m map[string]interface{}
		if json.Unmarshal(body, &m) != nil {
			continue
		}
		a.handle(m)
	}
}

func str(m map[string]interface{}, k string) string {
	s, _ := m[k].(string)
	return s
}

func num(m map[string]interface{}, k string) int {
	f, _ := m[k].(float64)
	return int(f)
}

func (a *agent) handle(m map[string]interface{}) {
	switch str(m, "t") {
	case "welcome":
		if id := str(m, "id"); id != "" && (id != a.st.ID || str(m, "secret") != "") {
			a.st.ID = id
			if s := str(m, "secret"); s != "" {
				a.st.Secret = s
			}
			saveState(a.mode, a.st)
		}
		if a.mode == "auto" {
			a.ui.Status(fmtID(a.st.ID), "acesso automático ativo — conectado ao BastiON")
		} else {
			a.ui.Status(fmtID(a.st.ID), "passe este ID para o técnico e aguarde o pedido de acesso")
		}
	case "req":
		sid, op := str(m, "sid"), str(m, "op")
		need := m["consent"] != false
		go func() {
			ok := true
			if need {
				ok = a.ui.Ask("BastiON — pedido de acesso remoto",
					op+" (BastiON) quer acessar e controlar este computador.\n\nPermitir o acesso?", 60*time.Second)
			}
			if ok {
				a.ctrl(map[string]interface{}{"t": "accept", "sid": sid})
			} else {
				a.ctrl(map[string]interface{}{"t": "deny", "sid": sid})
			}
		}()
	case "start":
		a.startSession(str(m, "sid"), str(m, "op"), num(m, "q"))
	case "stop":
		a.endSession("encerrado pelo técnico")
	case "ack":
		a.smu.Lock()
		s := a.sess
		a.smu.Unlock()
		if s != nil {
			select {
			case s.ack <- struct{}{}:
			default:
			}
		}
	case "full":
		if s := a.cur(); s != nil {
			s.mu.Lock()
			s.prev = nil
			s.mu.Unlock()
		}
	case "q":
		if s := a.cur(); s != nil {
			s.mu.Lock()
			s.q = clamp(num(m, "q"), 20, 90)
			s.prev = nil
			s.mu.Unlock()
		}
	case "monitor":
		if s := a.cur(); s != nil {
			s.mu.Lock()
			s.mon = num(m, "n")
			s.prev = nil
			s.mu.Unlock()
		}
	case "m":
		if s := a.cur(); s != nil {
			a.plat.Mouse(s.monRect(a.plat), num(m, "x"), num(m, "y"), num(m, "b"), num(m, "w"))
		}
	case "k":
		if a.cur() != nil {
			a.plat.Key(num(m, "vk"), m["down"] == true)
		}
	case "u":
		if a.cur() != nil {
			for _, r := range str(m, "ch") {
				a.plat.Unicode(r)
			}
		}
	case "type":
		if a.cur() != nil {
			for _, r := range str(m, "text") {
				if r == '\r' {
					continue
				}
				if r == '\n' {
					a.plat.Key(0x0D, true)
					a.plat.Key(0x0D, false)
					continue
				}
				a.plat.Unicode(r)
			}
		}
	case "cad":
		a.ctrl(map[string]interface{}{"t": "note", "text": "Ctrl+Alt+Del não é possível nesta versão do agente (roda na sessão do usuário)."})
	case "auto_req":
		go a.enableAuto(str(m, "op"))
	case "uninstall":
		go func() {
			if a.mode == "auto" {
				uninstallAuto()
			}
			removeState(a.mode)
			a.ui.Notify("O acesso remoto do BastiON foi removido deste computador.")
			time.Sleep(2 * time.Second)
			os.Exit(0)
		}()
	case "denied_hello":
		a.ui.Status(fmtID(a.st.ID), str(m, "text"))
	}
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func (a *agent) cur() *streamer {
	a.smu.Lock()
	defer a.smu.Unlock()
	return a.sess
}

func (a *agent) startSession(sid, op string, q int) {
	a.endSession("")
	s := &streamer{a: a, q: clamp(q, 20, 90), ack: make(chan struct{}, 1), stop: make(chan struct{})}
	if s.q == 20 && q == 0 {
		s.q = 60
	}
	for i, r := range a.plat.Monitors() {
		if r.X == 0 && r.Y == 0 {
			s.mon = i
		}
	}
	a.smu.Lock()
	a.sess, a.sid, a.op = s, sid, op
	a.smu.Unlock()
	a.ui.Banner(op, true)
	a.ui.Status(fmtID(a.st.ID), op+" está acessando este computador")
	go s.loop()
}

func (a *agent) endSession(why string) {
	a.smu.Lock()
	s, sid := a.sess, a.sid
	a.sess, a.sid = nil, ""
	a.smu.Unlock()
	if s == nil {
		return
	}
	close(s.stop)
	a.ui.Banner("", false)
	if why != "" {
		a.ctrl(map[string]interface{}{"t": "ended", "sid": sid, "why": why})
	}
	a.ui.Status(fmtID(a.st.ID), "acesso encerrado")
	if a.afterSession != nil {
		fn := a.afterSession
		a.afterSession = nil
		go fn()
	}
}

// encerrar pelo botão da faixa / bandeja (quem está na frente do computador)
func (a *agent) userEnd() {
	if a.cur() != nil {
		a.endSession("encerrado por quem está no computador")
	}
}

func (a *agent) enableAuto(op string) {
	if a.mode == "auto" {
		a.ctrl(map[string]interface{}{"t": "auto", "ok": true, "text": "o acesso automático já está ativo"})
		return
	}
	if !a.ui.Ask("BastiON — acesso automático",
		op+" (BastiON) pede para acessar este computador sempre que precisar, SEM pedir permissão a cada vez.\n\n"+
			"O agente vai ser instalado e abrir sozinho quando alguém entrar no Windows. Uma faixa avisa sempre que alguém estiver acessando.\n"+
			"Para remover depois: Configurações > Aplicativos não lista; rode o agente com --remover ou peça ao técnico.\n\nPermitir?",
		90*time.Second) {
		a.ctrl(map[string]interface{}{"t": "auto", "ok": false, "text": "a pessoa recusou o acesso automático"})
		return
	}
	if err := installAuto(a.st); err != nil {
		a.ctrl(map[string]interface{}{"t": "auto", "ok": false, "text": "não instalou: " + shortErr(err)})
		return
	}
	a.ctrl(map[string]interface{}{"t": "auto", "ok": true, "text": "instalado — o acesso automático começa quando esta sessão terminar"})
	a.afterSession = func() {
		startAutoTask()
		time.Sleep(time.Second)
		os.Exit(0)
	}
}

// ---------- transmissão da tela: só os blocos que mudaram, em JPEG ----------
type streamer struct {
	a    *agent
	mu   sync.Mutex
	q    int
	mon  int
	prev []byte
	pw   int
	ph   int
	ack  chan struct{}
	stop chan struct{}
}

const tile = 128

func (s *streamer) monRect(p platform) rect {
	ms := p.Monitors()
	if len(ms) == 0 {
		return rect{0, 0, 1024, 768}
	}
	s.mu.Lock()
	i := s.mon
	s.mu.Unlock()
	if i < 0 || i >= len(ms) {
		i = 0
	}
	return ms[i]
}

func (s *streamer) loop() {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	failed := 0
	for {
		select {
		case <-s.stop:
			return
		default:
		}
		t0 := time.Now()
		r := s.monRect(s.a.plat)
		img, err := s.a.plat.Capture(r)
		if err != nil {
			failed++
			if failed == 1 {
				s.a.ctrl(map[string]interface{}{"t": "note", "text": "não consegui ler a tela (" + shortErr(err) + ") — tela bloqueada ou janela de administrador (UAC)?"})
			}
			s.sleep(500 * time.Millisecond)
			continue
		}
		if failed > 0 {
			failed = 0
			s.mu.Lock()
			s.prev = nil
			s.mu.Unlock()
		}
		frame := s.encode(r, img)
		if frame != nil {
			if err := s.a.send(tFrame, frame); err != nil {
				return
			}
			select { // espera o navegador desenhar (não acumula atraso em link lento)
			case <-s.ack:
			case <-s.stop:
				return
			case <-time.After(3 * time.Second):
				s.mu.Lock()
				s.prev = nil
				s.mu.Unlock()
			}
		}
		if d := 70*time.Millisecond - time.Since(t0); d > 0 {
			s.sleep(d)
		}
	}
}

func (s *streamer) sleep(d time.Duration) {
	select {
	case <-s.stop:
	case <-time.After(d):
	}
}

func (s *streamer) encode(r rect, img []byte) []byte {
	s.mu.Lock()
	prev, q := s.prev, s.q
	full := prev == nil || s.pw != r.W || s.ph != r.H
	s.prev, s.pw, s.ph = img, r.W, r.H
	s.mu.Unlock()
	type blk struct{ x, y, w, h int }
	var blocks []blk
	area := 0
	for y := 0; y < r.H; y += tile {
		for x := 0; x < r.W; x += tile {
			w, h := min(tile, r.W-x), min(tile, r.H-y)
			if full || changed(prev, img, r.W, x, y, w, h) {
				blocks = append(blocks, blk{x, y, w, h})
				area += w * h
			}
		}
	}
	if len(blocks) == 0 {
		return nil
	}
	if full || area*10 > r.W*r.H*6 { // mudou mais de 60%: uma imagem só comprime melhor
		blocks = []blk{{0, 0, r.W, r.H}}
	}
	var out bytes.Buffer
	hdr := make([]byte, 6)
	binary.BigEndian.PutUint16(hdr[0:], uint16(r.W))
	binary.BigEndian.PutUint16(hdr[2:], uint16(r.H))
	binary.BigEndian.PutUint16(hdr[4:], uint16(len(blocks)))
	out.Write(hdr)
	var jb bytes.Buffer
	for _, b := range blocks {
		jb.Reset()
		sub := toRGBA(img, r.W, b.x, b.y, b.w, b.h)
		if err := jpeg.Encode(&jb, sub, &jpeg.Options{Quality: q}); err != nil {
			continue
		}
		bh := make([]byte, 12)
		binary.BigEndian.PutUint16(bh[0:], uint16(b.x))
		binary.BigEndian.PutUint16(bh[2:], uint16(b.y))
		binary.BigEndian.PutUint16(bh[4:], uint16(b.w))
		binary.BigEndian.PutUint16(bh[6:], uint16(b.h))
		binary.BigEndian.PutUint32(bh[8:], uint32(jb.Len()))
		out.Write(bh)
		out.Write(jb.Bytes())
	}
	return out.Bytes()
}

func changed(a, b []byte, stride, x, y, w, h int) bool {
	for row := y; row < y+h; row++ {
		o := (row*stride + x) * 4
		if !bytes.Equal(a[o:o+w*4], b[o:o+w*4]) {
			return true
		}
	}
	return false
}

func toRGBA(bgra []byte, stride, x, y, w, h int) *image.RGBA {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for row := 0; row < h; row++ {
		src := bgra[((y+row)*stride+x)*4:]
		dst := im.Pix[row*im.Stride:]
		for i := 0; i < w; i++ {
			dst[i*4] = src[i*4+2]
			dst[i*4+1] = src[i*4+1]
			dst[i*4+2] = src[i*4]
			dst[i*4+3] = 255
		}
	}
	return im
}

func hasArg(args []string, names ...string) bool {
	for _, a := range args {
		for _, n := range names {
			if strings.EqualFold(a, n) {
				return true
			}
		}
	}
	return false
}
