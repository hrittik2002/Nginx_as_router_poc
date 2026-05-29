# 🌐 Nginx — Deep Internals

> _"Nginx is not just a web server. It's a window into how the OS, networking, and concurrency actually work."_

---

## 📌 Table of Contents

- [[#What is Nginx Really?]]
- [[#The Core Problem — Handling Thousands of Connections]]
- [[#How the OS and Sockets Work]]
- [[#Ports vs Sockets — The Most Confused Concept]]
- [[#epoll — The Secret Weapon]]
- [[#Why Not Node.js as a Proxy?]]
- [[#Why Not Python as a Proxy?]]
- [[#Why Not Write Your Own C Proxy?]]
- [[#Nginx Worker Architecture]]
- [[#Writing an Nginx Config — From Zero]]
- [[#Location Block Matching Rules]]
- [[#The Trailing Slash Rule]]
- [[#Upstream Blocks]]
- [[#Scaling Beyond One Nginx — Real World]]
- [[#DNS Load Balancing and Anycast]]
- [[#Interview Q&A]]
- [[#Related Notes]]

---

## What is Nginx Really?

Most people think Nginx is just a "web server." That's underselling it.

Nginx is a **reverse proxy** — it sits between the client and your actual backend services. It receives all incoming requests and decides where to send them.

```
Browser → Nginx → Book Service   (:8000)
               → Library Service (:8001)
               → Static Files    (disk)
```

Your backend services never touch the internet directly. Nginx is the gatekeeper.

**Why is this powerful?**

- One entry point for all traffic
- SSL handled in one place
- Rate limiting, caching, compression — all at the proxy layer
- Your Node/Python apps only do business logic

---

## The Core Problem — Handling Thousands of Connections

Imagine 10,000 users hit your server at the same time.

The naive approach — **one thread per connection:**

```
Connection 1  → Thread 1  (uses RAM, uses CPU)
Connection 2  → Thread 2  (uses RAM, uses CPU)
Connection 3  → Thread 3  (uses RAM, uses CPU)
...
Connection 10,000 → Thread 10,000 → SERVER DIES
```

Each thread consumes ~1-2MB of RAM. 10,000 threads = 10-20GB RAM just for threads. This is how Apache used to work. It collapsed under load.

**The smart approach — event loop + async I/O:**

```
One thread.
Handles all 10,000 connections by taking turns.
Never blocks. Never waits.
```

This is what Nginx does. And this is why it's fast.

---

## How the OS and Sockets Work

Before understanding Nginx, you need to understand what a socket is.

### Port — The Door

```
Your server has one IP: 142.250.1.1
It opens port 80 for HTTP traffic.
All requests come through this one door.
```

### Socket — The Pipe

When a client connects, the OS **instantly creates a unique pipe** for that specific connection. This is called a **socket**.

```
Client A (192.168.1.10:54231) ←──socket──→ Server (142.250.1.1:80)
Client B (192.168.1.20:49233) ←──socket──→ Server (142.250.1.1:80)
Client C (192.168.1.30:61022) ←──socket──→ Server (142.250.1.1:80)
```

Same port 80. But three completely separate pipes.

### Key insight — sockets are dynamic

Sockets are **not predefined**. They are born when a connection opens, and die when it closes. The OS creates and destroys them on demand.

```
No clients → zero sockets exist
Client connects → OS creates socket instantly
Client disconnects → socket is destroyed
```

### Socket identity — 4-tuple

Every socket in the world is uniquely identified by:

```
(client IP : client port : server IP : server port)

Example:
192.168.1.10 : 54231 : 142.250.1.1 : 80

No two sockets anywhere on the internet share this combination.
```

The client port (54231) is **randomly picked by the OS** on the client side. You never set it manually.

### What travels through a socket?

Raw bytes. The socket doesn't know or care about HTTP. It just moves data. HTTP is just a **text format agreement** between client and server.

```
Client → Server:  "GET /books/all HTTP/1.1\r\nHost: mysite.com\r\n..."
Server → Client:  "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n..."
```

---

## epoll — The Secret Weapon

This is the core of why Nginx is fast.

### The naive way — polling

```javascript
// Check every socket manually, in a loop
while (true) {
    for (socket of all_sockets) {
        if (socket.hasData()) {
            handle(socket)
        }
    }
}
```

This wastes CPU. You're looping 10,000 times checking sockets that have no data.

### The smart way — epoll

Nginx asks the Linux kernel:

```
"Hey kernel, I'm giving you a list of 10,000 sockets.
Watch them for me.
When ANY of them gets data, wake me up and tell me exactly which ones."
```

Nginx then goes to sleep. The OS kernel watches everything. The moment data arrives:

```
OS kernel → "Socket 4372 has data!" → Nginx wakes up → handles it → sleeps again
OS kernel → "Socket 891 has data!"  → Nginx wakes up → handles it → sleeps again
```

**Nginx does zero work while waiting.** The OS does the watching for free at the kernel level.

```
Nginx process
│
└── epoll_wait()  ← single system call, kernel does all the watching
         │
         OS kernel watching 10,000 sockets...
         │
         "socket X got data!" → returns to Nginx with the list
```

```
Time 0:
  No users. Zero sockets exist.
  Nginx is running. epoll_wait() is active. Nginx is sleeping.

──────────────────────────────────────────────

Time 1:
  Users start connecting.

  Client A connects → OS creates Socket 1
  Client B connects → OS creates Socket 2
  Client C connects → OS creates Socket 3

  Each socket is just an open pipe right now.
  No HTTP data has arrived yet. Just a connection.

──────────────────────────────────────────────

Time 2:
  Nginx registers all 3 sockets with epoll.

  Nginx tells kernel:
  "Watch Socket 1, Socket 2, Socket 3.
   Wake me up when ANY of them sends data."

  Nginx goes back to sleep.

──────────────────────────────────────────────

Time 3:
  Client A sends:  GET /books/all HTTP/1.1

  Kernel: "Socket 1 has data!" → wakes Nginx

  Nginx wakes up.
  Nginx reads raw bytes from Socket 1.
  Nginx parses the HTTP request → finds path: /books/all

──────────────────────────────────────────────

Time 4:
  Nginx checks its location blocks:

  /books/all → starts with /books/ → MATCH
               → proxy_pass to Books backend :3001

  /library/* → no match. ignored.

──────────────────────────────────────────────

Time 5:
  Nginx opens a connection to Books backend :3001
  Nginx sends:  GET /all HTTP/1.1   ← prefix /books stripped
                X-Real-IP: Client A's IP
                X-Forwarded-Proto: http

  Nginx does NOT wait for the response.
  Nginx registers this backend socket with epoll too.
  Nginx goes back to sleep.

──────────────────────────────────────────────

Time 6:
  While Books backend is processing...
  Client B sends:  GET /library/shelf/3 HTTP/1.1

  Kernel: "Socket 2 has data!" → wakes Nginx

  Nginx wakes up.
  Nginx reads Socket 2 → finds path: /library/shelf/3

  /library/shelf/3 → starts with /library/ → MATCH
                   → proxy_pass to Library backend :3002

  Nginx forwards to Library backend :3002
  Nginx goes back to sleep again.

──────────────────────────────────────────────

Time 7:
  Books backend finishes. Sends response back to Nginx.

  Kernel: "Books backend socket has data!" → wakes Nginx

  Nginx reads the response.
  Nginx writes it back to Socket 1 (Client A).
  Client A receives:  HTTP/1.1 200 OK → book list data

  Socket 1 closed. Destroyed.

──────────────────────────────────────────────

Time 8:
  Library backend finishes. Sends response back to Nginx.

  Kernel: "Library backend socket has data!" → wakes Nginx

  Nginx reads the response.
  Nginx writes it back to Socket 2 (Client B).
  Client B receives:  HTTP/1.1 200 OK → shelf data

  Socket 2 closed. Destroyed.

──────────────────────────────────────────────

Time 9:
  Client C still hasn't sent any data.
  Socket 3 still exists, still open, still registered with epoll.
  Nginx is sleeping, waiting.
  Zero CPU used. Zero work done. Just watching.

──────────────────────────────────────────────

Key point:
  One Nginx thread handled Client A and Client B
  at the same time — not truly in parallel,
  but by switching between them so fast
  it appears simultaneous.

  Books backend and Library backend
  never talk to each other.
  Neither knows the other exists.
  Nginx is the only one in the middle.
```


### Socket limits — three layers

|Limit|What it is|Default|Can increase?|
|---|---|---|---|
|OS file descriptors|Each socket = one file in Linux|1024 per process|Yes — `ulimit -n 65535`|
|Nginx `worker_connections`|Max sockets per worker|1024|Yes — set higher|
|RAM|Each socket ≈ 10–50KB|Depends on server|Buy more RAM|

```bash
# Increase OS limit
ulimit -n 65535
```

Real world capacity on a tuned server: **~1 million simultaneous connections**.

---

## Why Not Node.js as a Proxy?

Node also uses epoll underneath (through libuv). So the proxying logic is equally async. So why not use Node?

**One reason: Garbage Collector.**

Node runs on the V8 JavaScript engine. V8 has a garbage collector that runs automatically. When GC fires — **everything freezes**. Every active connection waits.

```
Request path in Node:
OS → libuv (C) → V8 JavaScript engine → your JS code → GC might pause → done

Request path in Nginx:
OS → Nginx C code → done
```

```
Nginx:   never pauses. ever.
Node:    pauses randomly — 10ms to 50ms per GC cycle.
         at 100,000 requests/sec → catastrophic.
```

You cannot control when GC fires. It's automatic. For a reverse proxy handling pure routing — there is no business logic, no reason to use a runtime with GC overhead. Nginx does the same job with zero pauses.

```
Time 0:
  No users. Zero connections.
  Node.js server is running.
  Event loop is active. libuv is watching for connections.

──────────────────────────────────────────────

Time 1:
  Users start connecting.

  Client A connects → OS creates Socket 1
  Client B connects → OS creates Socket 2
  Client C connects → OS creates Socket 3

  Same as Nginx so far. No difference yet.
  libuv (Node's C layer) registers sockets with epoll.
  Node goes to sleep. Waiting for data.

──────────────────────────────────────────────

Time 2:
  Client A sends:  GET /books/all HTTP/1.1

  Kernel: "Socket 1 has data!" → wakes Node

  Node wakes up.
  libuv reads the raw bytes.
  Passes to V8 JavaScript engine.
  Your JS code runs:

    app.get('/books/*', (req, res) => {
      fetch('http://localhost:3001/all')  ← forward to backend
        .then(response => res.send(response))
    })

  Node forwards request to Books backend :3001.
  Node does NOT wait. Goes back to sleep.

  So far — identical to Nginx. Still fine.

──────────────────────────────────────────────

Time 3:
  Client B sends:  GET /library/shelf/3 HTTP/1.1

  Kernel: "Socket 2 has data!" → wakes Node

  Node wakes up.
  libuv reads bytes → passes to V8 → JS code runs.
  Node forwards to Library backend :3002.
  Goes back to sleep.

  Still fine. Still fast.

──────────────────────────────────────────────

Time 4:  ← THIS IS WHERE THE PROBLEM STARTS
  
  Node has been creating JS objects this whole time.
  Every request → req object, res object, headers object,
                  buffer objects, promise objects...
  
  V8 has been quietly filling up its memory heap.
  
  V8 decides: "I need to clean up unused memory."
  
  THE GARBAGE COLLECTOR FIRES.

  ⚠️  EVERYTHING STOPS.  ⚠️

  Socket 1 → waiting. Client A is frozen.
  Socket 2 → waiting. Client B is frozen.
  Socket 3 → waiting. Client C is frozen.
  Books backend responded? → Nginx can't read it. Frozen.
  Library backend responded? → Nginx can't read it. Frozen.
  New requests arriving? → Nobody is home. Frozen.

  GC is running. Scanning heap. Freeing memory.
  This takes: 10ms to 100ms depending on heap size.

  You cannot stop this.
  You cannot control when it fires.
  You cannot predict how long it takes.

──────────────────────────────────────────────

Time 5:
  GC finishes.
  Node wakes back up.
  Everything resumes.

  Client A has been waiting 50ms doing nothing.
  Client B has been waiting 50ms doing nothing.
  All new requests that arrived during GC
  are now backed up in a queue.

  At low traffic → 50ms pause. Annoying but okay.

  At 100,000 requests/second:
  50ms pause = 5,000 requests piled up in queue
  All waiting. All timing out. All failing.

──────────────────────────────────────────────

Time 6:
  GC fires again. And again. And again.
  
  More traffic → more JS objects created → 
  more GC cycles → more pauses → more failures.

  The higher the traffic, the worse the GC problem gets.
  It is a death spiral.

──────────────────────────────────────────────

Now compare side by side:

  Nginx turn:
    Kernel wakes Nginx → read socket → forward → sleep
    Written in C. Zero objects created. Zero GC. Ever.
    Time per turn: microseconds. Always.

  Node turn:
    Kernel wakes Node → libuv → V8 → JS code runs →
    objects created → req, res, buffers, promises →
    heap fills → GC fires → everything freezes
    Time per turn: microseconds. Until GC. Then 50ms+.

──────────────────────────────────────────────

The core question:

  For a reverse proxy, what is the actual job?
  
  Read path from request → decide backend → forward → return response.
  
  That is pure I/O. Zero business logic.
  No database queries. No calculations. No transformations.
  
  Running that through a full JavaScript runtime
  with a garbage collector is like hiring a surgeon
  to deliver your mail.
  The surgeon can do it.
  But every 10 minutes they stop to wash their hands
  and all the mail piles up at the door.

──────────────────────────────────────────────

Bottom line:

  Node.js is excellent for:
    APIs, business logic, database queries,
    real-time apps, WebSockets — anything where
    you are writing application code.

  Node.js is a poor choice for:
    Pure reverse proxy at high volume —
    because you pay the GC cost
    for zero benefit in return.

  Nginx is pure C. No runtime. No GC. Ever.
  It does one job and does it perfectly.
```


---

## Why Not Python as a Proxy?

Python has a fundamental language-level constraint called the **GIL — Global Interpreter Lock.**

The GIL is a hard rule baked into Python's core:

```
Only one thread can execute Python code at any moment. Always.
```

Even if you create 1000 threads:

```
Thread 1: handling request A → holds GIL → running
Thread 2: handling request B → waiting for GIL → FROZEN
Thread 3: handling request C → waiting for GIL → FROZEN
...
Thread 1000: waiting for GIL → FROZEN
```

This is not a bug. It cannot be fixed without replacing Python itself. For a proxy handling pure I/O — this is a death sentence under load.

```
10,000 connections arrive simultaneously:

Nginx:   handles all 10,000 with async turns  ✅
Python:  effectively handles 1 at a time       ❌
```

---

## Why Not Write Your Own C Proxy?

Technically — you can. A C proxy would be fast. But here's what you'd have to build:

```
□ TCP socket management from scratch
□ Full HTTP/1.1 parser (edge cases take months)
□ HTTP/2 support
□ SSL/TLS — wire up OpenSSL correctly
□ epoll event loop implementation
□ Connection pooling to backends
□ Header rewriting logic
□ Buffer management — no memory leaks
□ Graceful reload without dropping connections
□ Security patches as CVEs are discovered forever
```

Nginx is exactly that C program — already written, already correct, already battle-hardened. You'd spend 2-3 years rebuilding it, worse.

**The question is not "can you?" — it's "should you spend that engineering time here instead of your actual product?"**

---

## Nginx Worker Architecture

Nginx is **not multithreaded**. It uses multiple processes — one per CPU core.

```
Your server (4 CPU cores):
│
├── CPU Core 1 → Worker Process 1  (event loop, handles ~thousands of connections)
├── CPU Core 2 → Worker Process 2  (event loop, handles ~thousands of connections)
├── CPU Core 3 → Worker Process 3  (event loop, handles ~thousands of connections)
└── CPU Core 4 → Worker Process 4  (event loop, handles ~thousands of connections)
```

Each worker is a **single process with an event loop inside** — exactly like Node.js. No threads. No shared memory between workers. No locking problems.

`worker_processes auto` = Nginx detects your CPU core count and spawns exactly one worker per core. You don't set the number manually.

`worker_connections 1024` = each worker handles max 1024 simultaneous connections.

```
Total capacity = worker_processes × worker_connections
4 cores × 1024 = 4096 simultaneous connections (default)

Tune it:
4 cores × 10000 = 40,000 simultaneous connections
```

### The single thread illusion — how "parallel" actually works

None of Node, Nginx, or Python are truly running things simultaneously. They are all **taking turns — very fast.**

```
10,000 connections arrive.

Nginx starts request 1 → sends to backend → while waiting, moves to request 2
Nginx starts request 2 → sends to backend → while waiting, moves to request 3
...
Backend responds to request 1 → Nginx picks it up → sends response → done
```

One thread. 10,000 requests "in progress". Nobody truly runs simultaneously. It's async turns so fast it feels parallel.

```
The difference between Node and Nginx is not parallelism.
It's the cost of each turn:

Nginx turn:  microseconds. always.
Node turn:   microseconds. but GC randomly makes one turn take 50ms.
Python turn: slower. GIL adds friction to every single turn.
```

---

## Writing an Nginx Config — From Zero

### Mental model first — nested boxes

```
nginx.conf
 └── http { }           ← all web traffic settings
      └── server { }    ← one domain / virtual host
           └── location { }  ← one URL path rule
```

Like folders:

```
📁 http          (global settings)
 └── 📁 server   (your domain: api.mysite.com)
      ├── 📄 location /books/    → route to :8000
      └── 📄 location /library/ → route to :8001
```

### The minimal working config

```nginx
events {}   # required by Nginx syntax, leave empty for now

http {
    server {
        listen 80;          # Nginx listens on port 80

        location /books/ {
            proxy_pass http://localhost:8000/;
        }

        location /library/ {
            proxy_pass http://localhost:8001/;
        }
    }
}
```

**That's it. 7 lines. This works.**

Everything else — `worker_processes`, `keepalive_timeout`, `upstream` — are optimisations. Add them later.

### What happens step by step

```
1. Browser hits → http://yoursite.com/books/all

2. Nginx sees → path starts with /books/
               → match! → proxy_pass to localhost:8000

3. Book service → receives request at :8000
                → processes it
                → sends response

4. Nginx → forwards response back to browser
```

Nginx is a traffic cop. It reads the URL, checks rules, says "you — go there."

---

## Location Block Matching Rules

|Syntax|Type|Behaviour|
|---|---|---|
|`location /books/`|Prefix match|matches `/books/all`, `/books/123`|
|`location = /books`|Exact match|only `/books`, nothing else|
|`location ~ /books/[0-9]+`|Regex match|`/books/42` but not `/books/abc`|
|`location ^~ /books/`|Priority prefix|matches prefix, skips regex checking|

For microservice routing — **prefix match** is what you almost always want.

### Nginx matching priority order

```
1. Exact match (=)         ← checked first
2. Priority prefix (^~)    ← if matched, stop here
3. Regex match (~)         ← in order of appearance
4. Prefix match            ← longest match wins
```

---

## The Trailing Slash Rule

This confuses everyone. Pay attention.

```nginx
# WITHOUT trailing slash on proxy_pass:
location /books/ {
    proxy_pass http://localhost:8000;
}
# Request: /books/all → forwarded as: /books/all
# Backend receives the full path including /books/

# WITH trailing slash on proxy_pass:
location /books/ {
    proxy_pass http://localhost:8000/;
}
# Request: /books/all → forwarded as: /all
# Nginx strips the /books/ prefix before forwarding
```

**Rule of thumb:** Use trailing slash. Your backend service shouldn't need to know it's living under `/books/`. It should just receive `/all`, `/123` etc. Clean separation.

---

## Upstream Blocks

Instead of writing `proxy_pass http://localhost:8000/` directly, name your backends:

```nginx
http {

    upstream book_service {
        server localhost:8000;
        # add more for load balancing:
        # server localhost:8002;
        # server localhost:8003;
    }

    upstream library_service {
        server localhost:8001;
    }

    server {
        listen 80;

        location /books/ {
            proxy_pass http://book_service/;

            # Tell backend who the real client is
            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        location /library/ {
            proxy_pass http://library_service/;

            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }
    }
}
```

**Why upstream blocks?**

|Direct `proxy_pass`|`upstream` block|
|---|---|
|`proxy_pass http://localhost:8000/`|`proxy_pass http://book_service/`|
|Hard to add load balancing|Add a second `server` line — done|
|Address repeated everywhere|Changed in one place|
|No health check support|Supports health checks|

### What are those proxy_set_header lines?

When Nginx forwards a request, the backend only sees Nginx's IP — not the real client's IP. These headers pass the original client info through:

```
X-Real-IP         → the actual client's IP address
X-Forwarded-For   → full chain of proxies the request passed through
X-Forwarded-Proto → was the original request HTTP or HTTPS?
Host              → the original domain name the client requested
```

Your Node/Python service reads these headers to know who actually made the request.

---

## Scaling Beyond One Nginx — Real World

One Nginx on one server has three hard physical limits:

```
CPU       → can only process so many turns per second
RAM       → each socket consumes memory
Network   → your network card has a bandwidth ceiling
```

No matter how good Nginx is — one machine has a ceiling. So real products do this:

```
                     Internet
                        │
               ┌────────▼────────┐
               │  Load Balancer  │  ← splits traffic
               │  (AWS ALB/GCP)  │
               └────────┬────────┘
        ┌───────────────┼───────────────┐
        ▼               ▼               ▼
   ┌─────────┐     ┌─────────┐     ┌─────────┐
   │ Nginx 1 │     │ Nginx 2 │     │ Nginx 3 │
   └────┬────┘     └────┬────┘     └────┬────┘
        │               │               │
   your services   your services   your services
```

Each Nginx handles ~100,000 req/sec. You add more Nginx servers as traffic grows.

```
1 Nginx  → ~100k req/sec
10 Nginx → ~1M req/sec
100 Nginx → ~10M req/sec
```

This is **horizontal scaling** — not making one machine stronger, but adding more machines.

---

## DNS Load Balancing and Anycast

### But wait — the load balancer is also just a server. Same problem?

Yes. You caught it. So how is the load balancer itself handled?

**Two solutions:**

### Solution 1 — DNS Load Balancing

```
User types: google.com
      ↓
DNS responds — but with MULTIPLE IP addresses
      ↓
User A → gets IP: 142.250.1.1  → goes to US data center
User B → gets IP: 74.125.24.1  → goes to EU data center
User C → gets IP: 216.58.11.1  → goes to Asia data center
```

Traffic is split before it even reaches any server. At the DNS level itself.

### Solution 2 — Anycast (what Google and Cloudflare actually use)

Normal internet — one IP = one machine. This is called **Unicast**.

```
Unicast:  142.250.1.1  →  one specific server in one location
Anycast:  142.250.1.1  →  hundreds of servers across the world
                           user always routed to the nearest one
```

Same IP. Hundreds of physical machines. The internet's routing protocol (BGP) automatically sends each user to the geographically nearest server.

```
How BGP works:
Mumbai server announces:   "I can reach 142.250.1.1"
London server announces:   "I can reach 142.250.1.1"
New York server announces: "I can reach 142.250.1.1"

User in Mumbai → routers say "Mumbai is closest" → goes to Mumbai server
User in London → routers say "London is closest" → goes to London server
```

**Result — no single point of failure exists:**

```
Without Anycast:
You in Mumbai → request travels to US → comes back → slow (200ms+)

With Anycast:
You in Mumbai → request goes to Mumbai server → comes back → fast (5ms)
```

This is why google.com loads instantly anywhere in the world.

### Mental model summary

|Type|One IP = ?|Used for|
|---|---|---|
|Unicast|One machine|Normal servers, your apps|
|Anycast|Many machines, nearest wins|Google, Cloudflare, DNS servers|
|DNS LB|Many IPs, DNS picks one|Large scale distributed systems|

---

## Interview Q&A

**Q: What is Nginx and why do we use it instead of exposing Node.js directly?**

> Nginx is a reverse proxy written in C. It sits between clients and backend services. We use it because it handles SSL termination, static file serving, rate limiting, and routing — all at near-OS speed with no garbage collector pauses. Node.js has GC pauses that can freeze connections. Nginx never pauses.

**Q: What is the difference between a port and a socket?**

> A port is a single entry point on a server — like one door. A socket is a unique two-way pipe created by the OS for each individual client connection. Many sockets can exist on the same port simultaneously, each identified by the 4-tuple: client IP, client port, server IP, server port.

**Q: How does Nginx handle 10,000 concurrent connections on a single thread?**

> It uses epoll — a Linux kernel feature. Nginx registers all active sockets with the kernel using one system call, then sleeps. The kernel watches all sockets. When any socket gets data, the kernel wakes Nginx and tells it exactly which socket. Nginx never polls or loops — it just reacts. This means zero CPU waste while waiting.

**Q: Why is Python bad for a reverse proxy?**

> Python has the GIL — Global Interpreter Lock. Only one thread executes Python code at any moment, regardless of how many threads you create. For a proxy handling thousands of concurrent connections, this means effectively handling one at a time. It's a fundamental language constraint, not a fixable bug.

**Q: Why is Node.js worse than Nginx as a proxy despite also being async?**

> Node also uses epoll under the hood, so async I/O is equally fast. The difference is the V8 garbage collector. GC runs automatically and pauses all execution — every connection waits. For pure routing with no business logic, running requests through a full JavaScript runtime with GC overhead is wasteful. Nginx is C — no runtime, no GC, just the OS.

**Q: How does Google handle billions of requests if one load balancer is also just a server?**

> Google uses Anycast — one IP address is announced from hundreds of data centers worldwide via BGP. The internet's routing automatically sends each user to the nearest data center. No single machine ever receives all traffic. The internet itself acts as the load balancer.

**Q: What is the trailing slash rule in Nginx proxy_pass?**

> Without trailing slash — Nginx forwards the full path including the location prefix. With trailing slash — Nginx strips the location prefix before forwarding. Example: `proxy_pass http://localhost:8000/` with `location /books/` means a request to `/books/all` is forwarded as `/all`. The backend service doesn't need to know it lives under `/books/`.

---

## 🔗 Related Notes

- [[TCP and UDP Deep Dive]]
- [[Linux epoll and Event Driven I/O]]
- [[Node.js Event Loop Internals]]
- [[DNS — How Domain Resolution Works]]
- [[System Design — Load Balancing Strategies]]
- [[Docker and Nginx — Containerised Reverse Proxy]]
- [[SSL TLS Termination]]

---

_Last updated: 2026-05 | Source: First principles conversation + Nginx internals_