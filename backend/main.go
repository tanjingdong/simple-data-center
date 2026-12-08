package main

import (
	"log"
	"os"

	"github.com/pocketbase/pocketbase"
	"github.com/s-petr/longhabit/frpc"
)

// application holds the core application state and configuration.
type application struct {
	pb          *pocketbase.PocketBase
	config      appConfig
	frpc        *frpc.Manager
	rateLimiter *apiRateLimiter
}

// appConfig holds the application's configuration settings.
type appConfig struct {
	dbDir string
}

// newApplication creates and initializes a new application instance.
func newApplication() *application {
	dbDir := getEnvOrDefault("DB_DIR", "db")

	return &application{
		pb: pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: dbDir}),
		config: appConfig{
			dbDir: dbDir,
		},
	}
}

func main() {
	app := newApplication()

	app.mountFs()
	app.setupAuthHooks()
	app.setupAuthz()
	app.setupSocialRoutes()
	app.setupPimHooks()
	app.setupPimMergeRoutes()
	app.setupHealthHooks()
	app.setupHealthRoutes()
	app.setupChronicle()
	app.disableHealthRouteLogging()

	app.frpc = frpc.NewManager(app.pb)
	app.setupFrpc()

	app.setupFilestore()
	app.setupLinks()
	app.setupUsertoken()
	app.setupAPIMiddleware()
	app.setupHelp()

	if err := app.pb.Start(); err != nil {
		log.Fatal(err)
	}
}

// getEnvOrDefault retrieves the value of an environment variable by key.
// If the environment variable is empty or not set, it returns the defaultValue.
func getEnvOrDefault(key, defaultValue string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return defaultValue
}
