package hostparse

import "net"

// Parse is legitimate host parsing.
func Parse(s string) (net.IP, string, error) {
	host, port, err := net.SplitHostPort(s)
	return net.ParseIP(host), port, err
}

// Probe dials: forbidden for a parser.
func Probe(s string) { net.DialTimeout("tcp", s, 0) }
