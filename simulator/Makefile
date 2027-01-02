# Nandyard
ENGINE  ?= $(shell command -v podman >/dev/null 2>&1 && echo podman || echo docker)
PORT    ?= 8080
# 127.0.0.1: this machine only; make run HOST=0.0.0.0 opens the port to the network
HOST    ?= 127.0.0.1
PYODIDE_VERSION ?= 314.0.8
# SHA-512 of the Pyodide package; change it together with the version (see Containerfile)
PYODIDE_SHA512  ?= ef85aad645ce0be08213301fc6e4403bbd359c070230b8dff0daf0bd6a6ef12e35755317c1798b434e5d601f85e1ee3a01d9c6a34a2aed81d2554a47b286ab2d
NAME    := nandyard

.PHONY: help data locales test test-python test-node lint pyodide dev build-web e2e pages-test build run stop logs

help:
	@echo "make data       build the catalog API (public/api/v1) and the engine (public/py) from content/catalog"
	@echo "make locales    check that every language file has every key"
	@echo "make test       engine tests, session tests, locale check, type check"
	@echo "make test-python, make test-node   the two halves of the tests, each needs make data first"
	@echo "make pyodide    fetch Pyodide into public/pyodide (needed once for development)"
	@echo "make dev        development server with hot reload on port 8090"
	@echo "make build-web  type check and build the frontend into dist/"
	@echo "make e2e        browser test against http://localhost:$(PORT)/ (needs Chrome)"
	@echo "make pages-test browser test of dist/ as GitHub Pages serves it (needs Chrome)"
	@echo "make build      build the container image ($(ENGINE))"
	@echo "make run        start the container on $(HOST):$(PORT)"
	@echo "make stop       stop and remove the container"

data:
	python3 tools/build_data.py content/catalog public

locales:
	python3 tools/check_locales.py
	python3 tools/make_codes.py --check
	python3 tools/make_states.py --check

# The one list of the tests without a browser. Whoever runs tests elsewhere calls these targets instead of
# repeating the list, so that no place can fall behind.
NODE_TEST := node --experimental-strip-types --no-warnings

test: data locales test-python test-node lint
	npx tsc --noEmit

lint:
	npx eslint .

test-python:
	python3 content/catalog/modsim.py
	python3 tests/test_engine.py
	python3 tests/test_sim_live.py
	python3 tests/test_wokwi_chips.py

test-node:
	$(NODE_TEST) tests/breadboard.test.mjs
	$(NODE_TEST) tests/wokwi.test.mjs
	$(NODE_TEST) tests/untrusted.test.mjs
	$(NODE_TEST) tests/calls.test.mjs
	$(NODE_TEST) tests/setup.test.mjs
	$(NODE_TEST) tests/own.test.mjs
	$(NODE_TEST) tests/engine.test.mjs
	$(NODE_TEST) tests/page.test.mjs
	$(NODE_TEST) tests/legacy.test.mjs
	$(NODE_TEST) tests/hint.test.mjs
	$(NODE_TEST) tests/input-keys.test.mjs
	$(NODE_TEST) tests/formula.test.mjs

pyodide: data
	rm -rf .pyodide && mkdir .pyodide && cd .pyodide && npm pack pyodide@$(PYODIDE_VERSION) >/dev/null \
	 && echo "$(PYODIDE_SHA512)  pyodide-$(PYODIDE_VERSION).tgz" | sha512sum -c - \
	 && tar xzf pyodide-$(PYODIDE_VERSION).tgz
	node tools/prepare_pyodide.mjs .pyodide/package public/pyodide
	rm -rf .pyodide

dev: data
	npx vite

build-web: data
	npm run build

e2e:
	node tests/e2e.mjs http://localhost:$(PORT)/

pages-test:
	$(NODE_TEST) tests/pyodide.test.mjs
	node tests/pages.mjs dist

build:
	$(ENGINE) build -f Containerfile --build-arg VITE_SOURCE_URL="$(VITE_SOURCE_URL)" --build-arg VITE_LEGAL_URL="$(VITE_LEGAL_URL)" -t $(NAME) .

run:
	$(ENGINE) run -d --name $(NAME) --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL \
	  --security-opt no-new-privileges -p $(HOST):$(PORT):8080 $(NAME)

stop:
	-$(ENGINE) rm -f $(NAME)

logs:
	$(ENGINE) logs -f $(NAME)
