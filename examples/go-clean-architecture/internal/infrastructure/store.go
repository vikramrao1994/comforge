// Package infrastructure implements the domain's ports with real I/O.
package infrastructure

import (
	"context"
	"database/sql"

	"example.com/acme/widgets/internal/domain"
)

// WidgetStore reads widgets from SQL.
type WidgetStore struct{ db *sql.DB }

// NewWidgetStore returns a store over a database handle.
func NewWidgetStore(db *sql.DB) *WidgetStore { return &WidgetStore{db: db} }

// Get implements domain.WidgetStore.
func (s *WidgetStore) Get(ctx context.Context, id string) (domain.Widget, error) {
	if s.db == nil {
		return domain.Widget{}, domain.ErrNotFound
	}
	w := domain.Widget{ID: id}
	err := s.db.QueryRowContext(ctx, "SELECT name FROM widgets WHERE id = ?", id).Scan(&w.Name)
	if err == sql.ErrNoRows {
		return domain.Widget{}, domain.ErrNotFound
	}
	return w, err
}
