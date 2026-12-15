package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os/exec"
)

// RustCore invoca el binario nativo botica-core.exe (compilado en Rust)
// para Dilithium-5 (ML-DSA-87), AES-256-GCM, diffs y empaquetado ZIP.
type RustCore struct {
	BinPath string
}

func (rc *RustCore) call(subcmd string, req any, resp any) error {
	payload, err := json.Marshal(req)
	if err != nil {
		return err
	}
	cmd := exec.Command(rc.BinPath, subcmd)
	cmd.Stdin = bytes.NewReader(payload)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("botica-core %s error: %v (%s)", subcmd, err, stderr.String())
	}
	if err := json.Unmarshal(stdout.Bytes(), resp); err != nil {
		return fmt.Errorf("botica-core %s JSON decode: %v (raw: %s)", subcmd, err, stdout.String())
	}
	return nil
}

type RustKeygenResp struct {
	OK         bool   `json:"ok"`
	Generation int    `json:"generation"`
	PKB64      string `json:"pk_b64"`
	PKSHA256   string `json:"pk_sha256"`
	PKBytes    int    `json:"pk_bytes"`
	SKBytes    int    `json:"sk_bytes"`
	SaltHex    string `json:"salt_hex"`
	SKDigest   string `json:"sk_digest"`
	NextKeyPEM string `json:"next_key_pem"`
	Filename   string `json:"filename"`
}

func (rc *RustCore) KeygenDilithium5(generation int) (*RustKeygenResp, error) {
	var resp RustKeygenResp
	err := rc.call("keygen-dilithium5", map[string]any{"generation": generation}, &resp)
	return &resp, err
}

type RustVerifyDilithiumResp struct {
	OK     bool   `json:"ok"`
	Valid  bool   `json:"valid"`
	Reason string `json:"reason"`
}

func (rc *RustCore) VerifyDilithium5(rawKey, pkB64, saltHex, skDigest string) (*RustVerifyDilithiumResp, error) {
	var resp RustVerifyDilithiumResp
	err := rc.call("verify-dilithium5", map[string]any{
		"raw_key_text": rawKey,
		"pk_b64":       pkB64,
		"salt_hex":     saltHex,
		"sk_digest":    skDigest,
	}, &resp)
	return &resp, err
}

func (rc *RustCore) VerifyAES(aesBlock map[string]any, expectedPlaintext string) (map[string]any, error) {
	var resp map[string]any
	err := rc.call("verify-aes", map[string]any{
		"aes_gcm":            aesBlock,
		"expected_plaintext": expectedPlaintext,
	}, &resp)
	return resp, err
}

func (rc *RustCore) ParseDiff(rawCode string) (map[string]any, error) {
	var resp map[string]any
	err := rc.call("parse-diff", map[string]any{"raw_code": rawCode}, &resp)
	return resp, err
}

func (rc *RustCore) ExtractPatch(rawCode string) (string, error) {
	var resp struct {
		Patch string `json:"patch"`
	}
	if err := rc.call("extract-patch", map[string]any{"raw_code": rawCode}, &resp); err != nil {
		return rawCode, err
	}
	return resp.Patch, nil
}

func (rc *RustCore) DeterministicIPv6(url, hash string) (string, error) {
	var resp struct {
		IPv6 string `json:"ipv6"`
	}
	if err := rc.call("ipv6", map[string]any{"url": url, "hash": hash}, &resp); err != nil {
		return "", err
	}
	return resp.IPv6, nil
}

type RustBundleResp struct {
	OK         bool   `json:"ok"`
	Filename   string `json:"filename"`
	ZipB64     string `json:"zip_b64"`
	FilesCount int    `json:"files_count"`
	Error      string `json:"error"`
}

func (rc *RustCore) BundleZip(req map[string]any) (*RustBundleResp, error) {
	var resp RustBundleResp
	err := rc.call("bundle-zip", req, &resp)
	return &resp, err
}
