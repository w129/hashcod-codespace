// Package diagnostics holds the stable identifiers the engine uses in its messages, shared with the frontend (src/core/diagnostics.ts).
package diagnostics

const (
	JSONInvalid       = "CNS-CFG-001"
	LibcniRejected    = "CNS-CFG-002"
	VersionUnknown    = "CNS-CFG-003"
	HostLocalRejected = "CNS-IPAM-001"
	PoolExhausted     = "CNS-IPAM-002"
)
