// Package cni validates network configurations with the official CNI library (github.com/containernetworking/cni/libcni) — the
// same parser container runtimes use — and reports, per plugin, what the library accepted or rejected. Nothing here executes a
// plugin: CNI plugins configure Linux network namespaces and need a runtime; this package only reads configuration.
package cni

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/containernetworking/cni/libcni"
	"github.com/containernetworking/cni/pkg/version"

	"hashcod.dev/container-network-studio/internal/ipam"
)

// Plugin is what the library understood of one plugin of the list.
type Plugin struct {
	Index      int                `json:"index"`
	Type       string             `json:"type"`
	CNIVersion string             `json:"cniVersion"`
	IPAMType   string             `json:"ipamType,omitempty"`
	Ranges     [][]ipam.RangeView `json:"ranges,omitempty"`
	Errors     []string           `json:"errors,omitempty"`
}

// Report of one validation. Valid means libcni parsed it, the version is supported and every host-local IPAM block loaded.
type Report struct {
	Valid             bool     `json:"valid"`
	Name              string   `json:"name"`
	CNIVersion        string   `json:"cniVersion"`
	List              bool     `json:"list"`
	DisableCheck      bool     `json:"disableCheck"`
	Plugins           []Plugin `json:"plugins"`
	Errors            []string `json:"errors"`
	SupportedVersions []string `json:"supportedVersions"`
	Library           string   `json:"library"`
}

// LibraryVersion is the module version this engine was built with (kept in sync with go.mod by the build).
const LibraryVersion = "github.com/containernetworking/cni v1.3.1 · github.com/containernetworking/plugins v1.9.0 (host-local allocator)"

func supported(v string) bool {
	for _, s := range version.All.SupportedVersions() {
		if s == v {
			return true
		}
	}
	return false
}

// Validate parses text as a network configuration list ({"plugins": [...]}) or a single-plugin configuration.
func Validate(text string) Report {
	r := Report{SupportedVersions: version.All.SupportedVersions(), Library: LibraryVersion, Plugins: []Plugin{}, Errors: []string{}}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal([]byte(text), &probe); err != nil {
		r.Errors = append(r.Errors, "JSON no válido: "+err.Error())
		return r
	}
	var list *libcni.NetworkConfigList
	var err error
	if _, ok := probe["plugins"]; ok {
		r.List = true
		list, err = libcni.ConfListFromBytes([]byte(text))
	} else {
		var conf *libcni.NetworkConfig
		conf, err = libcni.ConfFromBytes([]byte(text))
		if err == nil {
			list, err = libcni.ConfListFromConf(conf)
		}
	}
	if err != nil {
		r.Errors = append(r.Errors, "libcni: "+err.Error())
		return r
	}
	r.Name, r.CNIVersion, r.DisableCheck = list.Name, list.CNIVersion, list.DisableCheck
	if !supported(list.CNIVersion) {
		r.Errors = append(r.Errors, fmt.Sprintf("cniVersion %q no está entre las versiones de la especificación (%s)", list.CNIVersion, strings.Join(r.SupportedVersions, ", ")))
	}
	for i, p := range list.Plugins {
		pl := Plugin{Index: i, Type: p.Network.Type, CNIVersion: list.CNIVersion, Errors: []string{}}
		if p.Network.IPAM.Type != "" {
			pl.IPAMType = p.Network.IPAM.Type
		}
		if pl.IPAMType == "host-local" {
			ranges, err := ipam.LoadHostLocal(p.Bytes, list.Name, list.CNIVersion)
			if err != nil {
				pl.Errors = append(pl.Errors, "host-local: "+err.Error())
			} else {
				pl.Ranges = ranges
			}
		}
		if len(pl.Errors) > 0 {
			r.Errors = append(r.Errors, fmt.Sprintf("plugin %d (%s): %s", i, pl.Type, strings.Join(pl.Errors, "; ")))
		}
		r.Plugins = append(r.Plugins, pl)
	}
	r.Valid = len(r.Errors) == 0
	return r
}
