package domain

import "example.com/widgets/internal/storage"

type Widget struct {
	ID string
}

func Load(id string) Widget {
	return Widget{ID: storage.Lookup(id)}
}
