package cni

import (
	"strings"
	"testing"
)

const good = `{"cniVersion":"1.0.0","name":"studio-network","plugins":[{"type":"bridge","bridge":"cni0","isGateway":true,"ipMasq":true,
 "ipam":{"type":"host-local","ranges":[[{"subnet":"10.88.0.0/16"}]]}},{"type":"portmap","capabilities":{"portMappings":true}}]}`

func TestValidList(t *testing.T) {
	r := Validate(good)
	if !r.Valid || !r.List || r.Name != "studio-network" || len(r.Plugins) != 2 {
		t.Fatalf("expected a valid list, got %+v", r)
	}
	rg := r.Plugins[0].Ranges[0][0]
	if rg.Gateway != "10.88.0.1" || rg.RangeStart != "10.88.0.1" || rg.RangeEnd != "10.88.255.254" {
		t.Fatalf("host-local canonicalization: %+v", rg)
	}
}

func TestSingleConf(t *testing.T) {
	r := Validate(`{"cniVersion":"0.4.0","name":"n","type":"macvlan","master":"eth0","ipam":{"type":"dhcp"}}`)
	if !r.Valid || r.List || r.Plugins[0].Type != "macvlan" || r.Plugins[0].IPAMType != "dhcp" {
		t.Fatalf("%+v", r)
	}
}

// host-local itself accepts a gateway outside its subnet (Range.Canonicalize does not check it): the engine must not invent a
// rejection the real plugin does not make. The studio's own validator warns about it instead (src/core/networkValidator.ts).
func TestGatewayOutsideSubnetIsAcceptedByHostLocal(t *testing.T) {
	r := Validate(`{"cniVersion":"1.0.0","name":"x","plugins":[{"type":"bridge","ipam":{"type":"host-local","ranges":[[{"subnet":"10.0.0.0/24","gateway":"10.9.0.1"}]]}}]}`)
	if !r.Valid {
		t.Fatalf("host-local accepts it: %v", r.Errors)
	}
}

func TestRejections(t *testing.T) {
	cases := map[string]string{
		`{`: "JSON no válido",
		`{"cniVersion":"1.0.0","plugins":[{"type":"bridge"}]}`:            "libcni",
		`{"cniVersion":"1.0.0","name":"x","plugins":[]}`:                  "libcni",
		`{"cniVersion":"9.9.9","name":"x","plugins":[{"type":"bridge"}]}`: "",
		`{"cniVersion":"1.0.0","name":"x","plugins":[{"type":"bridge","ipam":{"type":"host-local","ranges":[[{"subnet":"10.0.0.0/24"},{"subnet":"10.0.0.128/25"}]]}}]}`: "overlap",
	}
	for in, want := range cases {
		r := Validate(in)
		if r.Valid {
			t.Fatalf("%s should be rejected", in)
		}
		if want != "" && !strings.Contains(strings.Join(r.Errors, " "), want) {
			t.Fatalf("%s: expected %q in %v", in, want, r.Errors)
		}
	}
}
