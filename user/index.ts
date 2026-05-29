import express from "express";

const app = express();
const PORT = 8001;

// In-memory data store — no database needed for this POC
const users: string[] = [
  "Alice Johnson",
  "Bob Martinez",
  "Charlie Chen",
  "Diana Patel",
  "Ethan Williams",
];

// GET /users
// Returns all users in the system.
//
// Same trailing slash rule applies here:
//   location /users/ { proxy_pass http://localhost:8001/; }
// So Nginx strips /users and this service sees GET / directly.
app.get("/", (req, res) => {
  res.json({
    service: "user-service",
    port: PORT,
    users,
  });
});

app.listen(PORT, () => {
  console.log(`User Service running on http://localhost:${PORT}`);
  console.log(`  GET /  → returns all users`);
  console.log(`  (Nginx will route /users/* here and strip the /users prefix)`);
});
