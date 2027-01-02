# Security

Please report vulnerabilities privately: on GitHub under *Security*, *Report a vulnerability*. Do not open a
public issue for them. Only the latest version receives fixes. The website names the same way in
<https://nandyard.dev/.well-known/security.txt>.

Nandyard has no accounts, no database and no server-side code. The parts most worth a look are what comes from
outside into the browser:

- files that are imported, and benches in shared links (`simulator/src/setup.ts`, `simulator/src/link.ts`, `simulator/src/legacy.ts`)
- the formulas in those files, which the engine evaluates (`simulator/content/catalog/modsim.py`)
- the Content Security Policy (`nginx.conf` and `vite.config.ts` in `simulator/`)
