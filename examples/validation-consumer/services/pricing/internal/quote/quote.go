// Package quote prices a shape: pure rules, no I/O.
package quote

// Prices looks up a base price by shape id.
type Prices interface {
	Base(shape string) (float64, bool)
}

// For returns the quoted price, zero for an unknown shape.
func For(shape string, prices Prices) float64 {
	if base, ok := prices.Base(shape); ok {
		return base * 1.2
	}
	return 0
}
