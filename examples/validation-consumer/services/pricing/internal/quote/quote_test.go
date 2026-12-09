package quote

import "testing"

type fixed map[string]float64

func (f fixed) Base(shape string) (float64, bool) { v, ok := f[shape]; return v, ok }

func TestFor(t *testing.T) {
	if For("square", fixed{"square": 10}) != 12 {
		t.Fatal("unexpected price")
	}
}
