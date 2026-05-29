// All API calls use relative paths — no port numbers here.
//
// Why? Because this frontend is served through Nginx on port 80.
// So when the browser is at http://localhost, a fetch to "/books/"
// hits Nginx at port 80, and Nginx routes it to the Books Service at :8000.
//
// The frontend has zero knowledge of which port the services are on.
// That is the entire point of Nginx as a router.
//
//   Browser → GET /books/  →  Nginx  →  Books Service :8000  (receives GET /)
//   Browser → GET /users/  →  Nginx  →  User Service  :8001  (receives GET /)
//
// Trailing slashes are required to match the Nginx location blocks:
//   location /books/ { ... }   ← matches /books/ but NOT /books
//   location /users/ { ... }   ← matches /users/ but NOT /users

async function fetchBooks(): Promise<string[]> {
  const res = await fetch("/books/");
  const data = await res.json();
  return data.books as string[];
}

async function fetchUsers(): Promise<string[]> {
  const res = await fetch("/users/");
  const data = await res.json();
  return data.users as string[];
}

function renderList(containerId: string, items: string[]): void {
  const container = document.getElementById(containerId)!;
  container.innerHTML = items
    .map((item) => `<li>${item}</li>`)
    .join("");
}

function renderError(containerId: string, error: string): void {
  const container = document.getElementById(containerId)!;
  container.innerHTML = `<li class="error">${error}</li>`;
}

async function init(): Promise<void> {
  // Fetch both in parallel — no reason to wait for one before the other
  const [booksResult, usersResult] = await Promise.allSettled([
    fetchBooks(),
    fetchUsers(),
  ]);

  if (booksResult.status === "fulfilled") {
    renderList("books-list", booksResult.value);
  } else {
    // Most likely cause: Nginx not running yet
    renderError("books-list", "Could not load books — is Nginx running?");
  }

  if (usersResult.status === "fulfilled") {
    renderList("users-list", usersResult.value);
  } else {
    renderError("users-list", "Could not load users — is Nginx running?");
  }
}

document.addEventListener("DOMContentLoaded", init);
