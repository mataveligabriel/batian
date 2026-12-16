package main

// Aperto de mão e canal cifrado — o mesmo de backend/remoteacc.py (X25519 + HKDF-SHA256 + AES-256-GCM).

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
)

var magic = []byte("BRA1")

const (
	tCtrl  = 1
	tFrame = 2
)

type channel struct {
	tx, rx   cipher.AEAD
	ntx, nrx uint64
}

func nonce(n uint64) []byte {
	b := make([]byte, 12)
	binary.BigEndian.PutUint64(b[4:], n)
	return b
}

func (c *channel) seal(kind byte, payload []byte) []byte {
	pt := make([]byte, 1+len(payload))
	pt[0] = kind
	copy(pt[1:], payload)
	out := c.tx.Seal(nil, nonce(c.ntx), pt, nil)
	c.ntx++
	return out
}

func (c *channel) open(data []byte) (byte, []byte, error) {
	pt, err := c.rx.Open(nil, nonce(c.nrx), data, nil)
	if err != nil {
		return 0, nil, errors.New("mensagem do servidor não confere (não é o BastiON configurado?)")
	}
	c.nrx++
	if len(pt) == 0 {
		return 0, nil, errors.New("mensagem vazia")
	}
	return pt[0], pt[1:], nil
}

func gcm(k []byte) cipher.AEAD {
	b, _ := aes.NewCipher(k)
	g, _ := cipher.NewGCM(b)
	return g
}

// handshake: manda a chave efêmera do agente, recebe a do servidor e deriva as chaves dos dois sentidos.
func handshake(ws *wsConn, staticPubB64 string) (*channel, error) {
	sp, err := base64.StdEncoding.DecodeString(staticPubB64)
	if err != nil || len(sp) != 32 {
		return nil, errors.New("chave do BastiON inválida no agente (baixe o agente de novo pelo BastiON)")
	}
	curve := ecdh.X25519()
	eph, err := curve.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	ea := eph.PublicKey().Bytes()
	if err := ws.WriteBinary(append(append([]byte{}, magic...), ea...)); err != nil {
		return nil, err
	}
	reply, err := ws.ReadMessage(1024)
	if err != nil {
		return nil, err
	}
	if len(reply) != 36 || !bytes.Equal(reply[:4], magic) {
		return nil, errors.New("o servidor não respondeu como um BastiON com acesso remoto")
	}
	es := reply[4:]
	spk, err := curve.NewPublicKey(sp)
	if err != nil {
		return nil, err
	}
	esk, err := curve.NewPublicKey(es)
	if err != nil {
		return nil, err
	}
	dh1, err := eph.ECDH(spk)
	if err != nil {
		return nil, err
	}
	dh2, err := eph.ECDH(esk)
	if err != nil {
		return nil, err
	}
	salt := append(append(append([]byte{}, ea...), es...), sp...)
	okm, err := hkdf.Key(sha256.New, append(dh1, dh2...), salt, "bastion-remote v1", 64)
	if err != nil {
		return nil, err
	}
	return &channel{tx: gcm(okm[:32]), rx: gcm(okm[32:])}, nil
}

// ---------- configuração gravada no fim do .exe pelo BastiON (URL + chave pública; nada secreto) ----------
type agentCfg struct {
	URL string `json:"url"`
	Pub string `json:"pub"`
}

var cfgStart = []byte("\n--BASTIONCFG--")
var cfgEnd = []byte("--END--\n")

func readOwnConfig() (*agentCfg, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	f, err := os.Open(exe)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	n := int64(4096)
	if st.Size() < n {
		n = st.Size()
	}
	tail := make([]byte, n)
	if _, err := f.ReadAt(tail, st.Size()-n); err != nil {
		return nil, err
	}
	i := bytes.LastIndex(tail, cfgStart)
	j := bytes.LastIndex(tail, cfgEnd)
	if i < 0 || j < i {
		return nil, errors.New("este agente não tem o endereço do BastiON: baixe pelo BastiON (Acesso Remoto > Baixar agente)")
	}
	var c agentCfg
	if err := json.Unmarshal(tail[i+len(cfgStart):j], &c); err != nil {
		return nil, err
	}
	if c.URL == "" || c.Pub == "" {
		return nil, errors.New("configuração do agente incompleta")
	}
	return &c, nil
}
