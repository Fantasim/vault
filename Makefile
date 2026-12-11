# Vault. GOTOOLCHAIN=local keeps the build on the installed Go (1.25.x) instead of silently downloading another.
export GOTOOLCHAIN=local
export PATH := $(HOME)/.local/bin:$(PATH)
VERSION := $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: build build-linux web dev dev-web test test-go test-web e2e vet clean

web:
	cd web && pnpm install --frozen-lockfile --ignore-scripts && pnpm build && touch dist/.gitkeep

# Single static binary with the frontend embedded (web/dist)
build: web
	CGO_ENABLED=0 go build -trimpath -ldflags '$(LDFLAGS)' -o vault ./cmd/vault

build-linux: web
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags '$(LDFLAGS)' -o vault-linux-amd64 ./cmd/vault

# Server on 127.0.0.1:8091 with files in ./data/files; run `make dev-web` in another terminal for hot reload
dev:
	VAULT_DEV_MODE=true VAULT_DATA_DIR=./data VAULT_STORAGE=dir:./data/files VAULT_SECRET=dev-secret-dev-secret-dev-secret-0000 \
	VAULT_BACKUP_KEY=0000000000000000000000000000000000000000000000000000000000000000 go run ./cmd/vault serve

dev-web:
	cd web && pnpm dev

vet:
	go vet ./...

test-go: vet
	go test -race -count=1 ./...

test-web:
	cd web && pnpm test && pnpm typecheck

test: test-go test-web

e2e: build
	cd e2e && pnpm install --frozen-lockfile --ignore-scripts && pnpm test

clean:
	rm -rf vault vault-linux-amd64 web/dist
