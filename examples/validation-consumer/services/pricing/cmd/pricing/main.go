// Command pricing serves shape prices over HTTP; web/src/api calls it (a declared relationship).
package main

import (
	"encoding/json"
	"net/http"

	"example.com/pricing/internal/quote"
	"example.com/pricing/internal/store"
)

func main() {
	prices := store.Open()
	http.HandleFunc("/price", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(quote.For(r.URL.Query().Get("shape"), prices))
	})
	_ = http.ListenAndServe("127.0.0.1:8080", nil)
}
