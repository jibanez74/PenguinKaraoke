// Command fakeopenai serves the openaitest fake for the browser tests.
package main

import (
	"flag"
	"log"
	"net/http"

	"github.com/jibanez74/PenguinKaraoke/internal/openaitest"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:18799", "listen address")
	flag.Parse()
	log.Fatal(http.ListenAndServe(*addr, openaitest.New()))
}
