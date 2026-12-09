package api

import (
	"example.com/widgets/internal/domain"
	"github.com/acme/telemetry"
)

func Show(w domain.Widget) string {
	telemetry.Span("show")
	return w.ID
}
