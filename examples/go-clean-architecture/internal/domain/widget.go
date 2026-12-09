// Package domain is the model: no framework, no database, no imports of other layers.
package domain

import (
	"context"
	"errors"
)

// ErrNotFound reports an unknown widget.
var ErrNotFound = errors.New("widget not found")

// Widget is the catalog's entity.
type Widget struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// WidgetStore is the port the infrastructure implements.
type WidgetStore interface {
	Get(ctx context.Context, id string) (Widget, error)
}
