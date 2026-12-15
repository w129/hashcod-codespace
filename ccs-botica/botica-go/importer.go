package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	qrcode "github.com/skip2/go-qrcode"
	"gopkg.in/yaml.v3"
)

var authorRe = regexp.MustCompile(`(?m)^Author:\s*(.+)$`)

func computeDiffBars(rawCode string) []map[string]any {
	lines := strings.Split(rawCode, "\n")
	adds, dels, files := 0, 0, 0
	for _, ln := range lines {
		if strings.HasPrefix(ln, "+") && !strings.HasPrefix(ln, "+++") {
			adds++
		} else if strings.HasPrefix(ln, "-") && !strings.HasPrefix(ln, "---") {
			dels++
		} else if strings.HasPrefix(ln, "diff --git ") {
			files++
		}
	}
	clamp := func(v, lo int) int {
		if v < lo {
			return lo
		}
		if v > 100 {
			return 100
		}
		return v
	}
	return []map[string]any{
		{"label": "Diff lines", "value": clamp(len(lines), 12), "color": "#18181b"},
		{"label": "Additions", "value": clamp(adds*2, 8), "color": "#52525b"},
		{"label": "Deletions", "value": clamp(dels*2, 8), "color": "#a1a1aa"},
		{"label": "Files", "value": clamp(files*18, 10), "color": "#27272a"},
	}
}

func buildCoffeeWrapper(c Capsule) string {
	safeCode := strings.ReplaceAll(c.RawCode, `"""`, `\"""`)
	q := func(s string) string {
		b, _ := json.Marshal(s)
		return string(b)
	}
	return fmt.Sprintf(
		"# #!ccs commit capsule — %s #%d\n# IPv6: %s\n# Hash: %s\ncapsule =\n  repo: %s\n  hash: %s\n  author: %s\n  subject: %s\n  eer_type: %s\n  code: \"\"\"\n%s\n\"\"\"\n",
		c.Repo, c.Row, c.IPv6, c.Hash, q(c.Repo), q(c.Hash), q(c.Author), q(c.Subject), q(c.EerType), safeCode,
	)
}

func buildCSharpWrapper(c Capsule) string {
	q := func(s string) string {
		b, _ := json.Marshal(s)
		return string(b)
	}
	safeRaw := strings.ReplaceAll(c.RawCode, `""""`, `\"\"\"\"`)
	return fmt.Sprintf(`// #!ccs Commit Capsule — %s #%d
// IPv6: %s | Hash: %s
using System;

namespace CcsBotica.Capsules;

public sealed record CommitCapsule(
    int Row,
    string Repo,
    string Hash,
    string IPv6,
    string Author,
    string Subject,
    string EerType,
    string Code
);

public static class Capsule_%s
{
    public static CommitCapsule Create() => new(
        Row: %d,
        Repo: %s,
        Hash: %s,
        IPv6: %s,
        Author: %s,
        Subject: %s,
        EerType: %s,
        Code: """"
%s
""""
    );
}
`,
		c.Repo, c.Row, c.IPv6, c.Hash,
		safeIdent(c.Hash),
		c.Row, q(c.Repo), q(c.Hash), q(c.IPv6), q(c.Author), q(c.Subject), q(c.EerType),
		safeRaw,
	)
}

func safeIdent(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
		if b.Len() >= 10 {
			break
		}
	}
	if b.Len() == 0 {
		return "Default"
	}
	return b.String()
}

func strField(m map[string]any, key string) string {
	if v, ok := m[key]; ok && v != nil {
		return fmt.Sprintf("%v", v)
	}
	return ""
}

func intField(m map[string]any, key string, def int) int {
	v, ok := m[key]
	if !ok || v == nil {
		return def
	}
	switch n := v.(type) {
	case int:
		return n
	case int64:
		return int(n)
	case float64:
		return int(n)
	default:
		return def
	}
}

func extractAesBlockFromYAML(yamlText string) map[string]any {
	if strings.TrimSpace(yamlText) == "" {
		return nil
	}
	var root map[string]any
	if err := yaml.Unmarshal([]byte(yamlText), &root); err != nil || root == nil {
		return nil
	}
	target := root
	if sub, ok := root["commit"].(map[string]any); ok {
		target = sub
	}
	if aesBlk, ok := target["aes_gcm"].(map[string]any); ok {
		return aesBlk
	}
	return nil
}

func verifyCapsuleIntegrity(rust *RustCore, c *Capsule) map[string]any {
	baseContent := c.RawCode
	if baseContent == "" {
		baseContent = c.Coffeescript
	}
	if baseContent == "" {
		baseContent = c.YAML
	}
	computed := sha256Text(baseContent)
	shaOK := c.SHA256 == "" || c.SHA256 == computed

	aesBlk := extractAesBlockFromYAML(c.YAML)
	aesRes, err := rust.VerifyAES(aesBlk, c.RawCode)
	if err != nil || aesRes == nil {
		aesRes = map[string]any{
			"has_aes_gcm": false,
			"verified":    false,
			"method":      "SHA-256",
			"message":     "Verificado por huella SHA-256 del contenido.",
		}
	}
	hasAes, _ := aesRes["has_aes_gcm"].(bool)
	aesVer, _ := aesRes["verified"].(bool)
	overall := shaOK && (!hasAes || aesVer)

	return map[string]any{
		"ok":            overall,
		"sha256":        computed,
		"stored_sha256": c.SHA256,
		"sha256_match":  shaOK,
		"yaml_sha256":   sha256Text(c.YAML),
		"coffee_sha256": sha256Text(c.Coffeescript),
		"aes_gcm":       aesRes,
	}
}

func parseYAMLCapsule(rust *RustCore, yamlText, sourceName string) (*Capsule, error) {
	var root map[string]any
	if err := yaml.Unmarshal([]byte(yamlText), &root); err != nil {
		return nil, err
	}
	if root == nil {
		return nil, fmt.Errorf("YAML vacío")
	}
	cm := root
	if sub, ok := root["commit"].(map[string]any); ok {
		cm = sub
	}
	rawCode := strField(cm, "code")
	author := strField(cm, "author")
	if author == "" && rawCode != "" {
		if m := authorRe.FindStringSubmatch(rawCode); len(m) > 1 {
			author = strings.TrimSpace(m[1])
		}
	}
	if author == "" {
		author = "unknown"
	}
	repo := strField(cm, "repo")
	if repo == "" {
		repo = strings.TrimSuffix(filepath.Base(sourceName), filepath.Ext(sourceName))
	}
	if repo == "" {
		repo = "local"
	}
	urlStr := strField(cm, "url")
	commitHash := strField(cm, "commit_hash")
	capHash := strField(cm, "hash")
	if commitHash == "" {
		commitHash = capHash
	}
	if capHash == "" {
		capHash = commitHash
	}
	if capHash == "" {
		capHash = sha256Text(yamlText)[:12]
		commitHash = capHash
	}
	ipv6 := strings.TrimSpace(strField(cm, "ipv6"))
	if ipv6 == "" {
		seed := urlStr
		if seed == "" {
			seed = repo
		}
		if addr, err := rust.DeterministicIPv6(seed, commitHash); err == nil && addr != "" {
			ipv6 = addr
		} else {
			ipv6 = "fdcc::" + capHash[:8]
		}
	}
	eerType := strField(cm, "eer_type")
	if eerType == "" {
		eerType = "commit"
	}
	subject := strField(cm, "subject")
	if subject == "" {
		subject = "Capsule " + commitHash
	}
	tags := []string{}
	if rawTags, ok := cm["tags"].([]any); ok {
		for _, t := range rawTags {
			if ts := strings.TrimSpace(fmt.Sprintf("%v", t)); ts != "" {
				tags = append(tags, ts)
			}
		}
	} else if eerType != "" {
		tags = []string{eerType}
	}

	aesBlk, _ := cm["aes_gcm"].(map[string]any)
	aesRes, _ := rust.VerifyAES(aesBlk, rawCode)
	verified, _ := aesRes["verified"].(bool)
	aesTag := ""
	if aesBlk != nil {
		aesTag = strField(aesBlk, "tag")
	}
	if aesTag == "" {
		aesTag = capHash
	}

	shortHash := commitHash
	if len(shortHash) > 10 {
		shortHash = shortHash[:10]
	}
	c := Capsule{
		IPv6:       ipv6,
		Hash:       capHash,
		CommitHash: commitHash,
		Row:        intField(cm, "row", 1),
		Repo:       repo,
		URL:        urlStr,
		Author:     author,
		Subject:    subject,
		EerType:    eerType,
		Filename:   fmt.Sprintf("%s_%s.coffee", repo, shortHash),
		AesGcmHash: aesTag,
		Status:     "borrador",
		Tags:       tags,
		RawCode:    rawCode,
		YAML:       yamlText,
		Bars:       computeDiffBars(rawCode),
		SHA256:     sha256Text(rawCode),
		Verified:   verified,
		SourceFile: sourceName,
	}
	if verified {
		c.Status = "verificada"
	}
	if c.SHA256 == sha256Text("") {
		c.SHA256 = sha256Text(yamlText)
	}
	c.Coffeescript = buildCoffeeWrapper(c)
	return &c, nil
}

func importBytesIntoDB(db *BoticaDB, rust *RustCore, filename string, raw []byte) ([]Capsule, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	var imported []Capsule

	if ext == ".zip" {
		zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if err != nil {
			return nil, err
		}
		for _, f := range zr.File {
			if f.FileInfo().IsDir() {
				continue
			}
			ie := strings.ToLower(filepath.Ext(f.Name))
			if ie == ".yaml" || ie == ".yml" || ie == ".json" || ie == ".coffee" || ie == ".cs" {
				rc, err := f.Open()
				if err != nil {
					continue
				}
				data, _ := io.ReadAll(io.LimitReader(rc, 10<<20))
				rc.Close()
				sub, _ := importBytesIntoDB(db, rust, f.Name, data)
				imported = append(imported, sub...)
			}
		}
		return imported, nil
	}

	text := string(raw)
	if ext == ".yaml" || ext == ".yml" {
		c, err := parseYAMLCapsule(rust, text, filename)
		if err != nil {
			return nil, err
		}
		saved, err := db.UpsertCapsule(*c)
		if err != nil {
			return nil, err
		}
		return []Capsule{*saved}, nil
	}

	if ext == ".cs" {
		c, err := parseCSharpCapsule(rust, text, filename)
		if err != nil {
			return nil, err
		}
		saved, err := db.UpsertCapsule(*c)
		if err != nil {
			return nil, err
		}
		return []Capsule{*saved}, nil
	}

	if ext == ".coffee" {
		stem := strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename))
		h := sha256Text(text)[:12]
		ipv6, _ := rust.DeterministicIPv6(stem, h)
		c := Capsule{
			IPv6:         ipv6,
			Hash:         h,
			CommitHash:   h,
			Row:          1,
			Repo:         stem,
			Author:       "unknown",
			Subject:      "CoffeeScript capsule (" + stem + ")",
			EerType:      "coffee",
			Filename:     filename,
			Status:       "borrador",
			Tags:         []string{"coffeescript"},
			RawCode:      text,
			Coffeescript: text,
			Bars:         computeDiffBars(text),
			SHA256:       sha256Text(text),
			SourceFile:   filename,
		}
		saved, err := db.UpsertCapsule(c)
		if err != nil {
			return nil, err
		}
		return []Capsule{*saved}, nil
	}

	// JSON o texto genérico -> intenta YAML primero
	if c, err := parseYAMLCapsule(rust, text, filename); err == nil && c != nil {
		saved, err := db.UpsertCapsule(*c)
		if err == nil {
			return []Capsule{*saved}, nil
		}
	}
	return imported, nil
}

func scanDirectoryIntoDB(db *BoticaDB, rust *RustCore, dir string) map[string]any {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return map[string]any{"ok": false, "imported": 0, "files_scanned": 0, "error": err.Error()}
	}
	scanned, imported := 0, 0
	var errs []string
	for _, ent := range entries {
		if ent.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(ent.Name()))
		if ext != ".yaml" && ext != ".yml" && ext != ".coffee" && ext != ".cs" && ext != ".zip" {
			continue
		}
		scanned++
		raw, err := os.ReadFile(filepath.Join(dir, ent.Name()))
		if err != nil {
			errs = append(errs, ent.Name()+": "+err.Error())
			continue
		}
		res, err := importBytesIntoDB(db, rust, ent.Name(), raw)
		if err != nil {
			errs = append(errs, ent.Name()+": "+err.Error())
			continue
		}
		imported += len(res)
	}
	return map[string]any{
		"ok":            true,
		"directory":     dir,
		"files_scanned": scanned,
		"imported":      imported,
		"errors":        errs,
	}
}

func generateQRSVG(content string) []byte {
	qr, err := qrcode.New(content, qrcode.Medium)
	if err != nil {
		return []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><text x="8" y="24" font-size="10">QR Error</text></svg>`)
	}
	bm := qr.Bitmap()
	n := len(bm)
	border := 2
	size := n + border*2
	var b strings.Builder
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges">`, size, size)
	fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="#ffffff"/>`, size, size)
	b.WriteString(`<path fill="#09090b" d="`)
	for y := 0; y < n; y++ {
		for x := 0; x < n; x++ {
			if bm[y][x] {
				fmt.Fprintf(&b, "M%d %dh1v1h-1z", x+border, y+border)
			}
		}
	}
	b.WriteString(`"/></svg>`)
	return []byte(b.String())
}
