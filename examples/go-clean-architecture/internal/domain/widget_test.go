package domain_test

import (
	"testing"

	"example.com/acme/widgets/internal/domain"
)

func TestErrNotFound(t *testing.T) {
	if domain.ErrNotFound.Error() != "widget not found" {
		t.Fatal(domain.ErrNotFound)
	}
}
