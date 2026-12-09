// Package transport adapts HTTP to the application's use cases.
package transport

import (
	"encoding/json"
	"net/http"

	"example.com/acme/widgets/internal/application"
)

// Routes serves the catalog.
func Routes(catalog *application.Catalog) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /widgets/{id}", func(w http.ResponseWriter, r *http.Request) {
		widget, err := catalog.Find(r.Context(), r.PathValue("id"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		_ = json.NewEncoder(w).Encode(widget)
	})
	return mux
}
