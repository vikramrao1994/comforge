package storage

import "example.com/widgets/internal/domain"

func Find(id string) domain.Widget {
	return domain.Widget{ID: id}
}
