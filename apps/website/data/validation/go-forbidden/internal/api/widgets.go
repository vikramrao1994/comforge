package api

import "example.com/widgets/internal/domain"

func Show(w domain.Widget) string {
	return w.ID
}
