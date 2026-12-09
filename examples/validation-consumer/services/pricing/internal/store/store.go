// Package store owns the price database: the only database/sql user in the service.
package store

import (
	"database/sql"

	"example.com/pricing/internal/quote"
)

type prices struct{ db *sql.DB }

// Open returns the price table as quote.Prices.
func Open() quote.Prices { return prices{} }

func (p prices) Base(shape string) (float64, bool) {
	if p.db == nil {
		return 0, false
	}
	var base float64
	err := p.db.QueryRow("SELECT base FROM prices WHERE shape = ?", shape).Scan(&base)
	return base, err == nil
}
