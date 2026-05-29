# Nginx as Router — POC

A hands-on project demonstrating how Nginx works as a reverse proxy and router in front of microservices.

```
Browser
  │
  ▼
Nginx  (port 80)          ← single entry point
  │
  ├── /books/  ────────►  Books Service  (port 8000)
  ├── /users/  ────────►  User Service   (port 8001)
  └── /        ────────►  Frontend       (port 3000)
```

---

## Prerequisites

- [Node.js](https://nodejs.org) v18 or higher
- [Nginx](https://nginx.org) — install via Homebrew on macOS:

```bash
brew install nginx
```

---

## Installation

Install dependencies for each service:

```bash
cd books  && npm install && cd ..
cd user   && npm install && cd ..
cd client && npm install && cd ..
```

---

## Running the Project

You need **4 terminals** — one for each component.

### Terminal 1 — Books Service

```bash
cd books
npm start
# Running on http://localhost:8000
```

### Terminal 2 — User Service

```bash
cd user
npm start
# Running on http://localhost:8001
```

### Terminal 3 — Frontend

```bash
cd client
npm start
# Running on http://localhost:3000
```

### Terminal 4 — Nginx

```bash
nginx -c $(pwd)/proxy/nginx.conf
```

> **Note:** `$(pwd)` expands to the absolute path of the project root. Run this command from the project root directory, not from inside a subfolder.

---

## Open in Browser

Once all four are running, open:

```
http://localhost
```

Nginx receives the request on port 80, serves the frontend, which then fetches `/books/` and `/users/` — Nginx routes those to the correct services behind the scenes.

---

## Stopping Nginx

```bash
nginx -s stop
```

To reload the config without dropping active connections:

```bash
nginx -s reload
```

---

## Nginx Logs

Logs are at `/opt/homebrew/var/log/nginx/` (Homebrew on Apple Silicon).

Watch live access logs (every request Nginx handles):

```bash
tail -f /opt/homebrew/var/log/nginx/access.log
```

Watch error logs (config issues, failed proxies):

```bash
tail -f /opt/homebrew/var/log/nginx/error.log
```

Watch both at the same time:

```bash
tail -f /opt/homebrew/var/log/nginx/access.log /opt/homebrew/var/log/nginx/error.log
```

> **Note:** If you are on an Intel Mac, the path is `/usr/local/var/log/nginx/` instead.

---

## Project Structure

```
nginx_as_router_poc/
├── proxy/
│   └── nginx.conf      ← routing rules
├── books/
│   └── index.ts        ← Express API on :8000  GET /books/
├── user/
│   └── index.ts        ← Express API on :8001  GET /users/
├── client/
│   ├── server.ts       ← Express static server on :3000
│   ├── index.html
│   ├── script.ts       ← fetches /books/ and /users/ through Nginx
│   └── styles.css
└── docs/
    └── nginx_internals.md   ← deep dive into how Nginx works internally
```
