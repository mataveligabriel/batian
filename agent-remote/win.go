//go:build windows

package main

// Windows: tela (GDI), mouse/teclado (SendInput), versão, DPAPI e instalação do acesso automático.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	crypt32  = syscall.NewLazyDLL("crypt32.dll")
	ntdll    = syscall.NewLazyDLL("ntdll.dll")

	pGetDC                 = user32.NewProc("GetDC")
	pReleaseDC             = user32.NewProc("ReleaseDC")
	pEnumDisplayMonitors   = user32.NewProc("EnumDisplayMonitors")
	pGetMonitorInfoW       = user32.NewProc("GetMonitorInfoW")
	pSetCursorPos          = user32.NewProc("SetCursorPos")
	pSendInput             = user32.NewProc("SendInput")
	pMapVirtualKeyW        = user32.NewProc("MapVirtualKeyW")
	pGetCursorInfo         = user32.NewProc("GetCursorInfo")
	pGetIconInfo           = user32.NewProc("GetIconInfo")
	pDrawIconEx            = user32.NewProc("DrawIconEx")
	pSetProcessDPIAware    = user32.NewProc("SetProcessDPIAware")
	pSetProcessDpiAwareCtx = user32.NewProc("SetProcessDpiAwarenessContext")

	pCreateCompatibleDC     = gdi32.NewProc("CreateCompatibleDC")
	pCreateCompatibleBitmap = gdi32.NewProc("CreateCompatibleBitmap")
	pSelectObject           = gdi32.NewProc("SelectObject")
	pBitBlt                 = gdi32.NewProc("BitBlt")
	pGetDIBits              = gdi32.NewProc("GetDIBits")
	pDeleteObject           = gdi32.NewProc("DeleteObject")
	pDeleteDC               = gdi32.NewProc("DeleteDC")

	pLocalFree           = kernel32.NewProc("LocalFree")
	pCreateMutexW        = kernel32.NewProc("CreateMutexW")
	pWaitForSingleObject = kernel32.NewProc("WaitForSingleObject")
	pGetExitCodeProcess  = kernel32.NewProc("GetExitCodeProcess")
	pCloseHandle         = kernel32.NewProc("CloseHandle")

	pShellExecuteExW = shell32.NewProc("ShellExecuteExW")

	pCryptProtectData   = crypt32.NewProc("CryptProtectData")
	pCryptUnprotectData = crypt32.NewProc("CryptUnprotectData")

	pRtlGetVersion = ntdll.NewProc("RtlGetVersion")
)

func u16(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }

// ---------- DPI e versão ----------
func setDPIAware() {
	if pSetProcessDpiAwareCtx.Find() == nil {
		if r, _, _ := pSetProcessDpiAwareCtx.Call(^uintptr(3)); r != 0 { // PER_MONITOR_AWARE_V2 (-4)
			return
		}
	}
	pSetProcessDPIAware.Call()
}

type osVersionInfo struct {
	size, major, minor, build, platform uint32
	csd                                 [128]uint16
}

func osName() string {
	var v osVersionInfo
	v.size = uint32(unsafe.Sizeof(v))
	pRtlGetVersion.Call(uintptr(unsafe.Pointer(&v)))
	name := "Windows"
	if v.major == 10 && v.build >= 22000 {
		name = "Windows 11"
	} else if v.major == 10 {
		name = "Windows 10"
	}
	return fmt.Sprintf("%s (%d.%d.%d)", name, v.major, v.minor, v.build)
}

// ---------- monitores ----------
type winRect struct{ Left, Top, Right, Bottom int32 }

type monitorInfo struct {
	size    uint32
	monitor winRect
	work    winRect
	flags   uint32
}

var (
	monMu   sync.Mutex
	monList []rect
	monCB   = syscall.NewCallback(func(h, hdc, lprc, data uintptr) uintptr {
		var mi monitorInfo
		mi.size = uint32(unsafe.Sizeof(mi))
		pGetMonitorInfoW.Call(h, uintptr(unsafe.Pointer(&mi)))
		r := rect{int(mi.monitor.Left), int(mi.monitor.Top), int(mi.monitor.Right - mi.monitor.Left), int(mi.monitor.Bottom - mi.monitor.Top)}
		if mi.flags&1 != 0 { // principal primeiro
			monList = append([]rect{r}, monList...)
		} else {
			monList = append(monList, r)
		}
		return 1
	})
)

type winPlat struct {
	mu      sync.Mutex
	buttons int
}

func (p *winPlat) Monitors() []rect {
	monMu.Lock()
	defer monMu.Unlock()
	monList = nil
	pEnumDisplayMonitors.Call(0, 0, monCB, 0)
	out := append([]rect{}, monList...)
	if len(out) == 0 {
		out = []rect{{0, 0, 1024, 768}}
	}
	return out
}

// ---------- captura ----------
type bitmapInfoHeader struct {
	size                   uint32
	width, height          int32
	planes, bitCount       uint16
	compression, sizeImage uint32
	xPels, yPels           int32
	clrUsed, clrImportant  uint32
	colors                 [4]byte
}

type cursorInfo struct {
	size, flags uint32
	cursor      uintptr
	x, y        int32
}

type iconInfo struct {
	fIcon             int32
	xHot, yHot        uint32
	hbmMask, hbmColor uintptr
}

func (p *winPlat) Capture(r rect) ([]byte, error) {
	if r.W <= 0 || r.H <= 0 {
		return nil, errors.New("monitor sem tamanho")
	}
	screen, _, _ := pGetDC.Call(0)
	if screen == 0 {
		return nil, errors.New("GetDC falhou")
	}
	defer pReleaseDC.Call(0, screen)
	mem, _, _ := pCreateCompatibleDC.Call(screen)
	if mem == 0 {
		return nil, errors.New("CreateCompatibleDC falhou")
	}
	defer pDeleteDC.Call(mem)
	bmp, _, _ := pCreateCompatibleBitmap.Call(screen, uintptr(r.W), uintptr(r.H))
	if bmp == 0 {
		return nil, errors.New("CreateCompatibleBitmap falhou")
	}
	defer pDeleteObject.Call(bmp)
	old, _, _ := pSelectObject.Call(mem, bmp)
	ok, _, _ := pBitBlt.Call(mem, 0, 0, uintptr(r.W), uintptr(r.H), screen, uintptr(int32(r.X)), uintptr(int32(r.Y)), 0x00CC0020|0x40000000)
	if ok == 0 {
		pSelectObject.Call(mem, old)
		return nil, errors.New("BitBlt falhou")
	}
	// ponteiro do mouse (a captura de tela não inclui)
	var ci cursorInfo
	ci.size = uint32(unsafe.Sizeof(ci))
	if c, _, _ := pGetCursorInfo.Call(uintptr(unsafe.Pointer(&ci))); c != 0 && ci.flags&1 != 0 && ci.cursor != 0 {
		var ii iconInfo
		if g, _, _ := pGetIconInfo.Call(ci.cursor, uintptr(unsafe.Pointer(&ii))); g != 0 {
			x := int(ci.x) - r.X - int(ii.xHot)
			y := int(ci.y) - r.Y - int(ii.yHot)
			pDrawIconEx.Call(mem, uintptr(int32(x)), uintptr(int32(y)), ci.cursor, 0, 0, 0, 0, 3)
			if ii.hbmMask != 0 {
				pDeleteObject.Call(ii.hbmMask)
			}
			if ii.hbmColor != 0 {
				pDeleteObject.Call(ii.hbmColor)
			}
		}
	}
	pSelectObject.Call(mem, old)
	bi := bitmapInfoHeader{width: int32(r.W), height: -int32(r.H), planes: 1, bitCount: 32}
	bi.size = 40
	buf := make([]byte, r.W*r.H*4)
	n, _, _ := pGetDIBits.Call(mem, bmp, 0, uintptr(r.H), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bi)), 0)
	if n == 0 {
		return nil, errors.New("GetDIBits falhou")
	}
	return buf, nil
}

// ---------- mouse e teclado ----------
type mouseInput struct {
	typ       uint32
	_         uint32
	dx, dy    int32
	mouseData uint32
	flags     uint32
	time      uint32
	_         uint32
	extra     uintptr
}

type keyInput struct {
	typ   uint32
	_     uint32
	vk    uint16
	scan  uint16
	flags uint32
	time  uint32
	_     uint32
	extra uintptr
	_     [8]byte
}

func sendMouse(flags uint32, data int32) {
	in := mouseInput{typ: 0, flags: flags, mouseData: uint32(data)}
	pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
}

func sendKey(vk, scan uint16, flags uint32) {
	in := keyInput{typ: 1, vk: vk, scan: scan, flags: flags}
	pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
}

func (p *winPlat) Mouse(r rect, x, y, buttons, wheel int) {
	px := r.X + x*r.W/65536
	py := r.Y + y*r.H/65536
	pSetCursorPos.Call(uintptr(int32(px)), uintptr(int32(py)))
	p.mu.Lock()
	prev := p.buttons
	p.buttons = buttons
	p.mu.Unlock()
	for _, b := range []struct {
		bit      int
		down, up uint32
	}{{1, 0x2, 0x4}, {2, 0x8, 0x10}, {4, 0x20, 0x40}} {
		if buttons&b.bit != 0 && prev&b.bit == 0 {
			sendMouse(b.down, 0)
		} else if buttons&b.bit == 0 && prev&b.bit != 0 {
			sendMouse(b.up, 0)
		}
	}
	if wheel != 0 {
		sendMouse(0x0800, int32(wheel*120))
	}
}

var extendedVK = map[int]bool{0x21: true, 0x22: true, 0x23: true, 0x24: true, 0x25: true, 0x26: true, 0x27: true, 0x28: true,
	0x2D: true, 0x2E: true, 0x5B: true, 0x5C: true, 0x5D: true, 0x6F: true, 0x90: true, 0xA3: true, 0xA5: true}

func (p *winPlat) Key(vk int, down bool) {
	scan, _, _ := pMapVirtualKeyW.Call(uintptr(vk), 0)
	var fl uint32
	if extendedVK[vk] {
		fl |= 1
	}
	if !down {
		fl |= 2
	}
	sendKey(uint16(vk), uint16(scan), fl)
}

func (p *winPlat) Unicode(ch rune) {
	for _, c := range utf16.Encode([]rune{ch}) {
		sendKey(0, c, 4)
		sendKey(0, c, 4|2)
	}
}

// ---------- estado (ID + segredo do agente), protegido pelo DPAPI do Windows ----------
type dataBlob struct {
	n uint32
	p *byte
}

func dpapi(protect bool, in []byte, machine bool) ([]byte, error) {
	if len(in) == 0 {
		return nil, errors.New("vazio")
	}
	src := dataBlob{n: uint32(len(in)), p: &in[0]}
	var dst dataBlob
	flags := uintptr(1) // sem janelas
	if machine {
		flags |= 4 // CRYPTPROTECT_LOCAL_MACHINE: o agente automático abre com qualquer usuário do computador
	}
	var r uintptr
	if protect {
		r, _, _ = pCryptProtectData.Call(uintptr(unsafe.Pointer(&src)), 0, 0, 0, 0, flags, uintptr(unsafe.Pointer(&dst)))
	} else {
		r, _, _ = pCryptUnprotectData.Call(uintptr(unsafe.Pointer(&src)), 0, 0, 0, 0, flags, uintptr(unsafe.Pointer(&dst)))
	}
	if r == 0 {
		return nil, errors.New("DPAPI falhou")
	}
	defer pLocalFree.Call(uintptr(unsafe.Pointer(dst.p)))
	return append([]byte{}, unsafe.Slice(dst.p, dst.n)...), nil
}

func stateDir(mode string) string {
	if mode == "auto" {
		return filepath.Join(os.Getenv("ProgramData"), "BastiON Remote")
	}
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "BastiON Remote")
}

func loadState(mode string) state {
	var s state
	b, err := os.ReadFile(filepath.Join(stateDir(mode), "agent.dat"))
	if err != nil {
		return s
	}
	if pt, err := dpapi(false, b, mode == "auto"); err == nil {
		json.Unmarshal(pt, &s)
	}
	return s
}

func saveState(mode string, s state) error {
	b, _ := json.Marshal(s)
	ct, err := dpapi(true, b, mode == "auto")
	if err != nil {
		return err
	}
	os.MkdirAll(stateDir(mode), 0700)
	return os.WriteFile(filepath.Join(stateDir(mode), "agent.dat"), ct, 0600)
}

func removeState(mode string) { os.Remove(filepath.Join(stateDir(mode), "agent.dat")) }

// ---------- acesso automático: copia para Arquivos de Programas e cria tarefa no logon de qualquer usuário ----------
const taskName = "BastiON Acesso Remoto"

func installDir() string   { return filepath.Join(os.Getenv("ProgramFiles"), "BastiON Remote") }
func installedExe() string { return filepath.Join(installDir(), "bastion-remote.exe") }

type shellExecuteInfo struct {
	size      uint32
	mask      uint32
	hwnd      uintptr
	verb      *uint16
	file      *uint16
	params    *uint16
	dir       *uint16
	show      int32
	instApp   uintptr
	idList    uintptr
	class     *uint16
	hkeyClass uintptr
	hotKey    uint32
	iconOrMon uintptr
	process   uintptr
}

// runElevated pede o UAC e espera o processo terminar; devolve o código de saída.
func runElevated(params string) (uint32, error) {
	exe, _ := os.Executable()
	si := shellExecuteInfo{mask: 0x40, verb: u16("runas"), file: u16(exe), params: u16(params), show: 0}
	si.size = uint32(unsafe.Sizeof(si))
	if r, _, e := pShellExecuteExW.Call(uintptr(unsafe.Pointer(&si))); r == 0 {
		return 1, fmt.Errorf("permissão de administrador não concedida (%v)", e)
	}
	if si.process == 0 {
		return 1, errors.New("não acompanhou a instalação")
	}
	defer pCloseHandle.Call(si.process)
	pWaitForSingleObject.Call(si.process, 0xFFFFFFFF)
	var code uint32
	pGetExitCodeProcess.Call(si.process, uintptr(unsafe.Pointer(&code)))
	return code, nil
}

func installAuto(s state) error {
	tmp := filepath.Join(os.TempDir(), fmt.Sprintf("bastion-remote-%d.tmp", os.Getpid()))
	b, _ := json.Marshal(s)
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	defer os.Remove(tmp)
	code, err := runElevated(`--instalar "` + tmp + `"`)
	if err != nil {
		return err
	}
	if code != 0 {
		msg, _ := os.ReadFile(tmp + ".err")
		os.Remove(tmp + ".err")
		if len(msg) > 0 {
			return errors.New(string(msg))
		}
		return fmt.Errorf("a instalação terminou com código %d", code)
	}
	return nil
}

// doInstall roda já como administrador (chamado por --instalar).
func doInstall(tmp string) int {
	fail := func(err error) int {
		os.WriteFile(tmp+".err", []byte(err.Error()), 0600)
		return 2
	}
	var s state
	b, err := os.ReadFile(tmp)
	if err != nil {
		return fail(err)
	}
	if json.Unmarshal(b, &s) != nil || s.ID == "" {
		return fail(errors.New("dados do agente inválidos"))
	}
	if err := os.MkdirAll(installDir(), 0755); err != nil {
		return fail(err)
	}
	me, _ := os.Executable()
	if !samePath(me, installedExe()) {
		exec.Command("taskkill", "/F", "/IM", "bastion-remote.exe", "/FI", fmt.Sprintf("PID ne %d", os.Getpid())).Run()
		data, err := os.ReadFile(me)
		if err != nil {
			return fail(err)
		}
		if err := os.WriteFile(installedExe(), data, 0755); err != nil {
			return fail(fmt.Errorf("não copiou o agente: %v", err))
		}
	}
	if err := saveState("auto", s); err != nil {
		return fail(err)
	}
	xml := `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>BastiON - acesso remoto automático (autorizado no computador). Remover: "` + installedExe() + `" --remover</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><GroupId>S-1-5-32-545</GroupId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>` + installedExe() + `</Command><Arguments>--auto</Arguments></Exec></Actions>
</Task>`
	xf := filepath.Join(installDir(), "tarefa.xml")
	u := utf16.Encode([]rune(xml))
	out := []byte{0xFF, 0xFE}
	for _, c := range u {
		out = append(out, byte(c), byte(c>>8))
	}
	if err := os.WriteFile(xf, out, 0644); err != nil {
		return fail(err)
	}
	defer os.Remove(xf)
	if o, err := exec.Command("schtasks", "/Create", "/TN", taskName, "/XML", xf, "/F").CombinedOutput(); err != nil {
		return fail(fmt.Errorf("schtasks: %v %s", err, string(o)))
	}
	return 0
}

func samePath(a, b string) bool {
	x, _ := filepath.Abs(a)
	y, _ := filepath.Abs(b)
	return equalFold(x, y)
}

func equalFold(a, b string) bool { return len(a) == len(b) && (a == b || lower(a) == lower(b)) }
func lower(s string) string {
	r := []rune(s)
	for i, c := range r {
		if c >= 'A' && c <= 'Z' {
			r[i] = c + 32
		}
	}
	return string(r)
}

// startAutoTask: abre o agente instalado agora mesmo (sem esperar o próximo logon).
func startAutoTask() { exec.Command(installedExe(), "--auto").Start() }

// uninstallAuto: tira a tarefa e o estado (o .exe fica; quem remove de vez é --remover como administrador).
func uninstallAuto() {
	exec.Command("schtasks", "/Delete", "/TN", taskName, "/F").Run()
	removeState("auto")
}

// doRemove roda como administrador (--remover-admin): tira tarefa, estado e arquivos.
func doRemove() int {
	exec.Command("schtasks", "/Delete", "/TN", taskName, "/F").Run()
	exec.Command("taskkill", "/F", "/IM", "bastion-remote.exe", "/FI", fmt.Sprintf("PID ne %d", os.Getpid())).Run()
	removeState("auto")
	me, _ := os.Executable()
	if samePath(me, installedExe()) {
		// não dá para apagar o próprio .exe aberto: apaga a pasta logo depois de sair
		exec.Command("cmd", "/C", "ping -n 3 127.0.0.1 >NUL & rmdir /S /Q \""+installDir()+"\"").Start()
	} else {
		os.RemoveAll(installDir())
	}
	return 0
}

// ---------- uma cópia só ----------
func singleInstance(name string) bool {
	h, _, e := pCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(u16(name))))
	return h != 0 && e != syscall.ERROR_ALREADY_EXISTS
}
