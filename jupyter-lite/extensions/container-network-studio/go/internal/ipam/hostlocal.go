// Package ipam runs the real host-local allocator (github.com/containernetworking/plugins/plugins/ipam/host-local/backend/allocator)
// over an in-memory store, so the IP Address Manager and the simulator hand out addresses exactly as host-local would, in order,
// skipping the gateway and the reserved ones. The store lives in the browser: these are SIMULATED reservations, never written to
// a host's /var/lib/cni/networks.
package ipam

import (
	"encoding/json"
	"fmt"
	"net"
	"sort"
	"strconv"

	"github.com/containernetworking/plugins/plugins/ipam/host-local/backend/allocator"
)

// RangeView is a range after the allocator canonicalized it (start, end and gateway filled in as host-local does).
type RangeView struct {
	Subnet     string `json:"subnet"`
	RangeStart string `json:"rangeStart"`
	RangeEnd   string `json:"rangeEnd"`
	Gateway    string `json:"gateway"`
}

func view(rs allocator.RangeSet) []RangeView {
	out := make([]RangeView, 0, len(rs))
	for _, r := range rs {
		out = append(out, RangeView{Subnet: (&net.IPNet{IP: r.Subnet.IP, Mask: r.Subnet.Mask}).String(), RangeStart: r.RangeStart.String(), RangeEnd: r.RangeEnd.String(), Gateway: r.Gateway.String()})
	}
	return out
}

// plugin bytes may come from a list, where name/cniVersion live at the top: put them back for LoadIPAMConfig.
func withNetwork(plugin []byte, name, cniVersion string) ([]byte, error) {
	var m map[string]any
	if err := json.Unmarshal(plugin, &m); err != nil {
		return nil, err
	}
	if _, ok := m["name"]; !ok {
		m["name"] = name
	}
	if _, ok := m["cniVersion"]; !ok {
		m["cniVersion"] = cniVersion
	}
	return json.Marshal(m)
}

// LoadHostLocal loads the ipam block with the allocator's own LoadIPAMConfig (canonicalization, overlap and family checks).
func LoadHostLocal(plugin []byte, name, cniVersion string) ([][]RangeView, error) {
	b, err := withNetwork(plugin, name, cniVersion)
	if err != nil {
		return nil, err
	}
	conf, _, err := allocator.LoadIPAMConfig(b, "")
	if err != nil {
		return nil, err
	}
	out := make([][]RangeView, 0, len(conf.Ranges))
	for _, rs := range conf.Ranges {
		out = append(out, view(rs))
	}
	return out, nil
}

// Reservation is one simulated lease.
type Reservation struct {
	IP      string `json:"ip"`
	ID      string `json:"id"`
	IfName  string `json:"ifname"`
	RangeID string `json:"rangeId"`
}

// memStore implements backend.Store in memory (the disk store keeps the same three facts: ip → id/ifname, last reserved per range).
type memStore struct {
	byIP map[string]Reservation
	last map[string]string
}

func (s *memStore) Lock() error   { return nil }
func (s *memStore) Unlock() error { return nil }
func (s *memStore) Close() error  { return nil }
func (s *memStore) Reserve(id, ifname string, ip net.IP, rangeID string) (bool, error) {
	k := ip.String()
	if _, taken := s.byIP[k]; taken {
		return false, nil
	}
	s.byIP[k] = Reservation{IP: k, ID: id, IfName: ifname, RangeID: rangeID}
	s.last[rangeID] = k
	return true, nil
}
func (s *memStore) LastReservedIP(rangeID string) (net.IP, error) {
	v, ok := s.last[rangeID]
	if !ok {
		return nil, fmt.Errorf("no last reserved ip")
	}
	return net.ParseIP(v), nil
}
func (s *memStore) ReleaseByID(id, ifname string) error {
	for k, r := range s.byIP {
		if r.ID == id && r.IfName == ifname {
			delete(s.byIP, k)
		}
	}
	return nil
}
func (s *memStore) GetByID(id, ifname string) []net.IP {
	var out []net.IP
	for _, r := range s.byIP {
		if r.ID == id && r.IfName == ifname {
			out = append(out, net.ParseIP(r.IP))
		}
	}
	return out
}

// Request asks for one interface's addresses; IP optionally requests a specific address (host-local's "ips" argument).
type Request struct {
	ID     string `json:"id"`
	IfName string `json:"ifname"`
	IP     string `json:"ip,omitempty"`
}

// Assigned is the result for one request: one address per range set (IPv4 and/or IPv6), or the allocator's error.
type Assigned struct {
	ID      string   `json:"id"`
	IfName  string   `json:"ifname"`
	Address []string `json:"addresses"`
	Gateway []string `json:"gateways"`
	Error   string   `json:"error,omitempty"`
}

// State is the simulated lease table carried between calls.
type State struct {
	Reservations []Reservation     `json:"reservations"`
	Last         map[string]string `json:"last"`
}

// Allocate runs allocator.IPAllocator.Get for each request, like host-local's ADD does for every range set.
func Allocate(plugin []byte, name, cniVersion string, state State, reqs []Request) ([]Assigned, State, error) {
	b, err := withNetwork(plugin, name, cniVersion)
	if err != nil {
		return nil, state, err
	}
	conf, _, err := allocator.LoadIPAMConfig(b, "")
	if err != nil {
		return nil, state, err
	}
	st := &memStore{byIP: map[string]Reservation{}, last: map[string]string{}}
	for _, r := range state.Reservations {
		st.byIP[r.IP] = r
	}
	for k, v := range state.Last {
		st.last[k] = v
	}
	out := make([]Assigned, 0, len(reqs))
	for _, q := range reqs {
		a := Assigned{ID: q.ID, IfName: q.IfName, Address: []string{}, Gateway: []string{}}
		if q.IfName == "" {
			a.IfName = "eth0"
		}
		var requested net.IP
		if q.IP != "" {
			if requested = net.ParseIP(q.IP); requested == nil {
				a.Error = "dirección pedida no válida: " + q.IP
				out = append(out, a)
				continue
			}
		}
		for idx := range conf.Ranges {
			alloc := allocator.NewIPAllocator(&conf.Ranges[idx], st, idx)
			var want net.IP
			if requested != nil && conf.Ranges[idx].Contains(requested) {
				want = requested
			}
			ipc, err := alloc.Get(a.ID, a.IfName, want)
			if err != nil {
				a.Error = err.Error()
				_ = st.ReleaseByID(a.ID, a.IfName)
				a.Address, a.Gateway = []string{}, []string{}
				break
			}
			a.Address = append(a.Address, ipc.Address.String())
			if ipc.Gateway != nil {
				a.Gateway = append(a.Gateway, ipc.Gateway.String())
			}
		}
		if a.Error == "" && requested != nil && !containsAny(conf.Ranges, requested) {
			a.Error = fmt.Sprintf("la dirección %s no está en ningún rango configurado", requested)
			_ = st.ReleaseByID(a.ID, a.IfName)
			a.Address, a.Gateway = []string{}, []string{}
		}
		out = append(out, a)
	}
	next := State{Reservations: []Reservation{}, Last: st.last}
	for _, r := range st.byIP {
		next.Reservations = append(next.Reservations, r)
	}
	sort.Slice(next.Reservations, func(i, j int) bool {
		return next.Reservations[i].RangeID+next.Reservations[i].IP < next.Reservations[j].RangeID+next.Reservations[j].IP
	})
	return out, next, nil
}

func containsAny(sets []allocator.RangeSet, ip net.IP) bool {
	for i := range sets {
		if sets[i].Contains(ip) {
			return true
		}
	}
	return false
}

// RangeID is how host-local names a range set's last-reserved file (its index).
func RangeID(i int) string { return strconv.Itoa(i) }
