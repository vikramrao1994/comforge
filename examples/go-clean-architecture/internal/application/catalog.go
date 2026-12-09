// Package application holds the use cases; it depends only on the domain.
package application

import (
	"context"

	"example.com/acme/widgets/internal/domain"
)

// Catalog finds widgets through whatever store the composition root provides.
type Catalog struct{ store domain.WidgetStore }

// NewCatalog returns a catalog over a store.
func NewCatalog(store domain.WidgetStore) *Catalog { return &Catalog{store: store} }

// Find returns one widget.
func (c *Catalog) Find(ctx context.Context, id string) (domain.Widget, error) {
	return c.store.Get(ctx, id)
}
