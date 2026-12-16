//go:build windows

package main

// Janelas do agente: janela com o ID, ícone na bandeja, faixa vermelha "fulano está acessando" e perguntas de permissão.

import (
	"os"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	pRegisterClassExW    = user32.NewProc("RegisterClassExW")
	pCreateWindowExW     = user32.NewProc("CreateWindowExW")
	pDefWindowProcW      = user32.NewProc("DefWindowProcW")
	pGetMessageW         = user32.NewProc("GetMessageW")
	pTranslateMessage    = user32.NewProc("TranslateMessage")
	pDispatchMessageW    = user32.NewProc("DispatchMessageW")
	pPostMessageW        = user32.NewProc("PostMessageW")
	pSendMessageW        = user32.NewProc("SendMessageW")
	pShowWindow          = user32.NewProc("ShowWindow")
	pSetWindowTextW      = user32.NewProc("SetWindowTextW")
	pLoadIconW           = user32.NewProc("LoadIconW")
	pLoadCursorW         = user32.NewProc("LoadCursorW")
	pPostQuitMessage     = user32.NewProc("PostQuitMessage")
	pGetSystemMetrics    = user32.NewProc("GetSystemMetrics")
	pSetWindowPos        = user32.NewProc("SetWindowPos")
	pCreatePopupMenu     = user32.NewProc("CreatePopupMenu")
	pAppendMenuW         = user32.NewProc("AppendMenuW")
	pTrackPopupMenu      = user32.NewProc("TrackPopupMenu")
	pDestroyMenu         = user32.NewProc("DestroyMenu")
	pSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	pGetCursorPos        = user32.NewProc("GetCursorPos")
	pMessageBoxW         = user32.NewProc("MessageBoxW")
	pMessageBoxTimeoutW  = user32.NewProc("MessageBoxTimeoutW")
	pGetModuleHandleW    = kernel32.NewProc("GetModuleHandleW")
	pCreateFontW         = gdi32.NewProc("CreateFontW")
	pCreateSolidBrush    = gdi32.NewProc("CreateSolidBrush")
	pSetTextColor        = gdi32.NewProc("SetTextColor")
	pSetBkMode           = gdi32.NewProc("SetBkMode")
	pShellNotifyIconW    = shell32.NewProc("Shell_NotifyIconW")
)

const (
	wmDestroy      = 0x0002
	wmClose        = 0x0010
	wmSetFont      = 0x0030
	wmCommand      = 0x0111
	wmCtlColorStat = 0x0138
	wmLButtonUp    = 0x0202
	wmRButtonUp    = 0x0205
	wmApp          = 0x8000
	wmTray         = wmApp + 1
	wmStatus       = wmApp + 2
	wmBanner       = wmApp + 3
	wmShow         = wmApp + 4
	wmNotify       = wmApp + 5

	idClose   = 100
	idEnd     = 101
	idMenuShw = 200
	idMenuEnd = 201
	idMenuQut = 202
)

type wndClassEx struct {
	size       uint32
	style      uint32
	wndProc    uintptr
	clsExtra   int32
	wndExtra   int32
	instance   uintptr
	icon       uintptr
	cursor     uintptr
	background uintptr
	menuName   *uint16
	className  *uint16
	iconSm     uintptr
}

type msgT struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	x, y    int32
	priv    uint32
}

type notifyIconData struct {
	size        uint32
	hwnd        uintptr
	id          uint32
	flags       uint32
	callbackMsg uint32
	icon        uintptr
	tip         [128]uint16
	state       uint32
	stateMask   uint32
	info        [256]uint16
	timeout     uint32
	infoTitle   [64]uint16
	infoFlags   uint32
	guid        [16]byte
	balloonIcon uintptr
}

type winUI struct {
	mode   string
	inst   uintptr
	main   uintptr
	idLbl  uintptr
	stLbl  uintptr
	banner uintptr
	bnLbl  uintptr
	icon   uintptr
	red    uintptr
	mu     sync.Mutex
	id     string
	line   string
	op     string
	note   string
	inSess bool
	onEnd  func()
	ready  chan struct{}
	done   chan struct{}
}

var theUI *winUI

func setText(h uintptr, s string) { pSetWindowTextW.Call(h, uintptr(unsafe.Pointer(u16(s)))) }

func copyU16(dst []uint16, s string) {
	u, _ := syscall.UTF16FromString(s)
	if len(u) > len(dst) {
		u = u[:len(dst)]
		u[len(u)-1] = 0
	}
	copy(dst, u)
}

var wndProc = syscall.NewCallback(func(hwnd, msg, wp, lp uintptr) uintptr {
	u := theUI
	switch msg {
	case wmCommand:
		switch wp & 0xFFFF {
		case idClose:
			pPostMessageW.Call(hwnd, wmClose, 0, 0)
		case idEnd:
			u.end()
		}
		return 0
	case wmCtlColorStat:
		if hwnd == u.banner {
			pSetTextColor.Call(wp, 0x00FFFFFF)
			pSetBkMode.Call(wp, 1)
			return u.red
		}
	case wmTray:
		if lp == wmRButtonUp || lp == wmLButtonUp {
			u.trayMenu()
		}
		return 0
	case wmStatus:
		u.mu.Lock()
		id, line := u.id, u.line
		u.mu.Unlock()
		if id == "" {
			id = "…"
		}
		setText(u.idLbl, id)
		setText(u.stLbl, line)
		u.tray(1, "BastiON Acesso Remoto — ID "+id, "", "")
		return 0
	case wmBanner:
		u.mu.Lock()
		op := u.op
		u.mu.Unlock()
		if wp == 1 {
			setText(u.bnLbl, "  ⚠  "+op+" (BastiON) está acessando este computador")
			w, _, _ := pGetSystemMetrics.Call(0)
			pSetWindowPos.Call(u.banner, ^uintptr(0) /* HWND_TOPMOST */, (w-560)/2, 0, 560, 36, 0x40 /* SHOWWINDOW */)
		} else {
			pShowWindow.Call(u.banner, 0)
		}
		return 0
	case wmShow:
		pShowWindow.Call(u.main, 9)
		pSetForegroundWindow.Call(u.main)
		return 0
	case wmNotify:
		u.mu.Lock()
		n := u.note
		u.mu.Unlock()
		u.tray(1, "", "BastiON", n)
		return 0
	case wmClose:
		if hwnd == u.main && u.mode == "auto" {
			pShowWindow.Call(hwnd, 0) // automático: fecha só a janela, o agente segue na bandeja
			return 0
		}
		if hwnd == u.main {
			u.end()
			u.tray(2, "", "", "")
			pPostQuitMessage.Call(0)
			return 0
		}
	case wmDestroy:
		return 0
	}
	r, _, _ := pDefWindowProcW.Call(hwnd, msg, wp, lp)
	return r
})

func (u *winUI) end() {
	u.mu.Lock()
	fn := u.onEnd
	u.mu.Unlock()
	if fn != nil {
		go fn()
	}
}

// tray: op 0 = adicionar, 1 = alterar, 2 = remover. info != "" mostra um balão.
func (u *winUI) tray(op uintptr, tip, title, info string) {
	var n notifyIconData
	n.size = uint32(unsafe.Sizeof(n))
	n.hwnd = u.main
	n.id = 1
	n.flags = 0x1 | 0x2 // mensagem, ícone
	n.callbackMsg = wmTray
	n.icon = u.icon
	if tip != "" {
		n.flags |= 0x4
		copyU16(n.tip[:], tip)
	}
	if info != "" {
		n.flags |= 0x10
		copyU16(n.info[:], info)
		copyU16(n.infoTitle[:], title)
		n.infoFlags = 1
	}
	pShellNotifyIconW.Call(op, uintptr(unsafe.Pointer(&n)))
}

func (u *winUI) trayMenu() {
	m, _, _ := pCreatePopupMenu.Call()
	pAppendMenuW.Call(m, 0, idMenuShw, uintptr(unsafe.Pointer(u16("Mostrar ID"))))
	u.mu.Lock()
	in := u.inSess
	u.mu.Unlock()
	if in {
		pAppendMenuW.Call(m, 0, idMenuEnd, uintptr(unsafe.Pointer(u16("Encerrar o acesso agora"))))
	}
	label := "Sair"
	if u.mode == "auto" {
		label = "Sair (volta no próximo logon)"
	}
	pAppendMenuW.Call(m, 0, idMenuQut, uintptr(unsafe.Pointer(u16(label))))
	var pt struct{ x, y int32 }
	pGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	pSetForegroundWindow.Call(u.main)
	cmd, _, _ := pTrackPopupMenu.Call(m, 0x100|0x80, uintptr(pt.x), uintptr(pt.y), 0, u.main, 0)
	pDestroyMenu.Call(m)
	switch cmd {
	case idMenuShw:
		pPostMessageW.Call(u.main, wmShow, 0, 0)
	case idMenuEnd:
		u.end()
	case idMenuQut:
		u.end()
		u.tray(2, "", "", "")
		time.Sleep(300 * time.Millisecond)
		os.Exit(0)
	}
}

func newWinUI(mode string) *winUI {
	u := &winUI{mode: mode, ready: make(chan struct{}), done: make(chan struct{})}
	theUI = u
	go u.loop()
	<-u.ready
	return u
}

func (u *winUI) loop() {
	runtime.LockOSThread()
	u.inst, _, _ = pGetModuleHandleW.Call(0)
	u.icon, _, _ = pLoadIconW.Call(0, 32512) // ícone padrão de aplicativo
	cur, _, _ := pLoadCursorW.Call(0, 32512)
	u.red, _, _ = pCreateSolidBrush.Call(0x001C1CB9) // vermelho (BGR)
	wc := wndClassEx{wndProc: wndProc, instance: u.inst, icon: u.icon, cursor: cur, background: 6, className: u16("BastionRemoteWnd"), iconSm: u.icon}
	wc.size = uint32(unsafe.Sizeof(wc))
	pRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	bc := wndClassEx{wndProc: wndProc, instance: u.inst, cursor: cur, background: u.red, className: u16("BastionRemoteBanner")}
	bc.size = uint32(unsafe.Sizeof(bc))
	pRegisterClassExW.Call(uintptr(unsafe.Pointer(&bc)))

	sw, _, _ := pGetSystemMetrics.Call(0)
	sh, _, _ := pGetSystemMetrics.Call(1)
	W, H := uintptr(420), uintptr(230)
	u.main, _, _ = pCreateWindowExW.Call(0, uintptr(unsafe.Pointer(u16("BastionRemoteWnd"))), uintptr(unsafe.Pointer(u16("BastiON — Acesso Remoto"))),
		0x00C00000|0x00080000|0x00020000, (sw-W)/2, (sh-H)/2, W, H, 0, 0, u.inst, 0)
	big, _, _ := pCreateFontW.Call(^uintptr(33), 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(u16("Segoe UI"))))
	norm, _, _ := pCreateFontW.Call(^uintptr(15), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(u16("Segoe UI"))))
	child := func(class, text string, style, x, y, w, h, id uintptr, font uintptr, parent uintptr) uintptr {
		c, _, _ := pCreateWindowExW.Call(0, uintptr(unsafe.Pointer(u16(class))), uintptr(unsafe.Pointer(u16(text))),
			0x40000000|0x10000000|style, x, y, w, h, parent, id, u.inst, 0)
		pSendMessageW.Call(c, wmSetFont, font, 1)
		return c
	}
	child("STATIC", "Seu ID de acesso:", 1, 10, 14, W-36, 20, 0, norm, u.main)
	u.idLbl = child("STATIC", "…", 1, 10, 38, W-36, 44, 0, big, u.main)
	u.stLbl = child("STATIC", "conectando ao BastiON…", 1, 10, 92, W-36, 44, 0, norm, u.main)
	child("BUTTON", "Fechar", 0, (W-120)/2-8, 146, 120, 30, idClose, norm, u.main)

	u.banner, _, _ = pCreateWindowExW.Call(0x8|0x80, uintptr(unsafe.Pointer(u16("BastionRemoteBanner"))), uintptr(unsafe.Pointer(u16("BastiON"))),
		0x80000000, 0, 0, 560, 36, 0, 0, u.inst, 0)
	u.bnLbl = child("STATIC", "", 0, 6, 9, 410, 20, 0, norm, u.banner)
	child("BUTTON", "Encerrar acesso", 0, 426, 4, 128, 28, idEnd, norm, u.banner)

	u.tray(0, "BastiON Acesso Remoto", "", "")
	if u.mode != "auto" {
		pShowWindow.Call(u.main, 1)
	}
	close(u.ready)
	var m msgT
	for {
		r, _, _ := pGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if r == 0 || int32(r) == -1 {
			break
		}
		pTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		pDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
	close(u.done)
}

func (u *winUI) Status(id, line string) {
	u.mu.Lock()
	u.id, u.line = id, line
	u.mu.Unlock()
	pPostMessageW.Call(u.main, wmStatus, 0, 0)
}

func (u *winUI) Ask(title, text string, timeout time.Duration) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	flags := uintptr(0x4 | 0x20 | 0x40000 | 0x10000 | 0x100) // sim/não, pergunta, por cima, em foco, "não" já selecionado
	var r uintptr
	if pMessageBoxTimeoutW.Find() == nil {
		r, _, _ = pMessageBoxTimeoutW.Call(0, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(title))), flags, 0, uintptr(timeout/time.Millisecond))
	} else {
		r, _, _ = pMessageBoxW.Call(0, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(title))), flags)
	}
	return r == 6
}

func (u *winUI) Banner(op string, on bool) {
	u.mu.Lock()
	u.op, u.inSess = op, on
	u.mu.Unlock()
	v := uintptr(0)
	if on {
		v = 1
	}
	pPostMessageW.Call(u.main, wmBanner, v, 0)
}

func (u *winUI) Notify(text string) {
	u.mu.Lock()
	u.note = text
	u.mu.Unlock()
	pPostMessageW.Call(u.main, wmNotify, 0, 0)
}

func (u *winUI) SetEndHandler(fn func()) {
	u.mu.Lock()
	u.onEnd = fn
	u.mu.Unlock()
}

func msgBox(title, text string) {
	pMessageBoxW.Call(0, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(title))), 0x40|0x40000)
}
