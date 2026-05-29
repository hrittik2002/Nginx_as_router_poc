import express from "express";

const app = express();
const PORT = 8000;

// In-memory data store — no database needed for this POC
const books: string[] = [
  "The Pragmatic Programmer",
  "Clean Code",
  "Designing Data-Intensive Applications",
  "The Art of Computer Programming",
  "Structure and Interpretation of Computer Programs",
];

// GET /books
// Returns all books in the library.
//
// Note: Nginx strips the /books prefix before forwarding here,
// so this service sees the request as GET / not GET /books.
// That's the trailing slash rule from nginx.conf:
//   location /books/ { proxy_pass http://localhost:8000/; }
//                                                       ^ trailing slash = prefix stripped
app.get("/", (req, res) => {
  res.json({
    service: "books-service",
    port: PORT,
    books,
  });
});

app.listen(PORT, () => {
  console.log(`Books Service running on http://localhost:${PORT}`);
  console.log(`  GET /  → returns all books`);
  console.log(`  (Nginx will route /books/* here and strip the /books prefix)`);
});
