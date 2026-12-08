// Command api is the composition root: the one place that wires adapters to use cases.
package main

import (
	"log"
	"net/http"

	"example.com/acme/widgets/internal/application"
	"example.com/acme/widgets/internal/infrastructure"
	"example.com/acme/widgets/internal/transport"
)

func main() {
	catalog := application.NewCatalog(infrastructure.NewWidgetStore(nil))
	log.Fatal(http.ListenAndServe("127.0.0.1:8080", transport.Routes(catalog)))
}
