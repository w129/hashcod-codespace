package main

// Configuración del equipo: dirección, carpeta y el token protegido (DPAPI en Windows: solo tu usuario de Windows lo descifra).
// Vive en %APPDATA%\GitDockHashcod\config.json (o en GITDOCK_CONFIG_DIR).

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

type config struct {
	URL       string `json:"url"`
	Folder    string `json:"carpeta"`
	Protected string `json:"token_protegido"` // base64 de lo que devuelve protect()
	Scheme    string `json:"proteccion"`      // "dpapi" en Windows
	Prefix    string `json:"token_prefijo"`
}

func configDir() (string, error) {
	if d := os.Getenv("GITDOCK_CONFIG_DIR"); d != "" {
		return d, nil
	}
	d, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(d, "GitDockHashcod"), nil
}

func configPath() (string, error) {
	d, err := configDir()
	return filepath.Join(d, "config.json"), err
}

var errNoConfig = errors.New("este equipo todavía no está conectado: usa «gitdock-hashcod conectar --url … --token …» o abre el programa con doble clic")

func loadConfig() (*config, string, error) {
	p, err := configPath()
	if err != nil {
		return nil, "", err
	}
	raw, err := os.ReadFile(p)
	if errors.Is(err, os.ErrNotExist) {
		return nil, "", errNoConfig
	}
	if err != nil {
		return nil, "", err
	}
	var c config
	if json.Unmarshal(raw, &c) != nil || c.URL == "" || c.Protected == "" {
		return nil, "", errors.New("la configuración está dañada: vuelve a conectar este equipo")
	}
	blob, err := base64.StdEncoding.DecodeString(c.Protected)
	if err != nil {
		return nil, "", errors.New("la configuración está dañada: vuelve a conectar este equipo")
	}
	tok, err := unprotect(blob)
	if err != nil {
		return nil, "", errors.New("no se pudo descifrar el token (¿otro usuario de Windows?): vuelve a conectar este equipo")
	}
	return &c, string(tok), nil
}

func saveConfig(c *config, token string) error {
	blob, scheme, err := protect([]byte(token))
	if err != nil {
		return err
	}
	c.Protected, c.Scheme = base64.StdEncoding.EncodeToString(blob), scheme
	if len(token) >= 9 {
		c.Prefix = token[:9]
	}
	p, err := configPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func defaultFolder() string {
	if h, err := os.UserHomeDir(); err == nil {
		return filepath.Join(h, "Documents", "GitDock")
	}
	return "GitDock"
}
