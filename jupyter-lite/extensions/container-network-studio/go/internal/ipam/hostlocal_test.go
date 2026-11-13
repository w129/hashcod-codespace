package ipam

import (
	"strings"
	"testing"
)

const plugin = `{"type":"bridge","ipam":{"type":"host-local","ranges":[[{"subnet":"10.10.0.0/29"}],[{"subnet":"fd00::/120"}]]}}`

func TestAllocateInOrderDualStack(t *testing.T) {
	out, st, err := Allocate([]byte(plugin), "n", "1.0.0", State{}, []Request{{ID: "a"}, {ID: "b"}})
	if err != nil {
		t.Fatal(err)
	}
	if out[0].Address[0] != "10.10.0.2/29" || out[1].Address[0] != "10.10.0.3/29" || out[0].Address[1] != "fd00::2/120" || out[0].Gateway[0] != "10.10.0.1" {
		t.Fatalf("unexpected: %+v", out)
	}
	if len(st.Reservations) != 4 {
		t.Fatalf("state: %+v", st)
	}
	// carry the state: the next one continues after the last reserved, like the disk store
	out, _, _ = Allocate([]byte(plugin), "n", "1.0.0", st, []Request{{ID: "c"}})
	if out[0].Address[0] != "10.10.0.4/29" {
		t.Fatalf("continuation: %+v", out)
	}
}

func TestRequestedAndExhausted(t *testing.T) {
	out, st, _ := Allocate([]byte(plugin), "n", "1.0.0", State{}, []Request{{ID: "a", IP: "10.10.0.5"}, {ID: "b", IP: "10.10.0.5"}, {ID: "z", IP: "192.168.1.1"}})
	if out[0].Address[0] != "10.10.0.5/29" || out[1].Error == "" || !strings.Contains(out[2].Error, "rango") {
		t.Fatalf("%+v", out)
	}
	reqs := []Request{}
	for _, id := range []string{"1", "2", "3", "4", "5", "6"} {
		reqs = append(reqs, Request{ID: id})
	}
	out, _, _ = Allocate([]byte(plugin), "n", "1.0.0", st, reqs)
	if out[len(out)-1].Error == "" || !strings.Contains(out[len(out)-1].Error, "no IP addresses available") {
		t.Fatalf("a /29 has 5 usable addresses, one taken: the 5th request must fail: %+v", out)
	}
}
