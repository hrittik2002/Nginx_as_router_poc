# Nginx as Router — POC

A learning project teaching Nginx as a reverse proxy / router in front of microservices.

## Goal

Demonstrate how Nginx routes requests to backend services by path prefix:

```
Client → Nginx (:80)
              → /books/* → Books Service (:8000)
              → /users/* → User Service (:8001)
              → /        → Frontend (:3000)
```

## Architecture

| Component | Port | Path prefix |
|---|---|---|
| Nginx | 80 | entry point for all traffic |
| Books Service | 8000 | `/books` |
| User Service | 8001 | `/users` |
| Frontend | 3000 | `/` |

## Folder Structure

```
nginx_as_router_poc/
├── CLAUDE.md
├── docs/
│   ├── context.md
│   ├── prompt.md
│   └── nginx_internals.md     ← deep dive into Nginx internals
├── books/
│   ├── index.ts               ← Express service on :8000
│   └── package.json
├── user/
│   ├── index.ts               ← Express service on :8001
│   └── package.json
├── client/
│   ├── server.ts              ← Express server on :3000 (compiles script.ts on startup)
│   ├── index.html
│   ├── script.ts              ← client-side TypeScript (compiled → script.js by server)
│   ├── styles.css
│   └── package.json
└── proxy/
    └── nginx.conf             ← Nginx router config
```

## Running Everything

Start all four components — each in its own terminal:

```bash
# Terminal 1 — Books Service
cd books && npm install && npm start

# Terminal 2 — User Service
cd user && npm install && npm start

# Terminal 3 — Frontend
cd client && npm install && npm start

# Terminal 4 — Nginx (point it at the config in this repo)
nginx -c /absolute/path/to/proxy/nginx.conf

# Then open: http://localhost
```

To stop Nginx:
```bash
nginx -s stop
```

To reload config without dropping connections:
```bash
nginx -s reload
```

## Key Concepts

- Nginx strips the location prefix before forwarding (trailing slash rule — see nginx_internals.md)
- Each service is completely isolated — knows nothing about the other services
- Nginx is the only component that knows the full routing table
