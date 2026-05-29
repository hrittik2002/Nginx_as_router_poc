import express from "express";
import path from "path";
import { buildSync } from "esbuild";

const app = express();
const PORT = 3000;

// Compile script.ts → script.js every time the server starts.
// esbuild is extremely fast (~10ms) so this adds zero meaningful startup time.
// "bundle: true" inlines all imports so the browser gets one clean .js file.
buildSync({
  entryPoints: [path.join(__dirname, "script.ts")],
  outfile: path.join(__dirname, "script.js"),
  bundle: true,
  platform: "browser",
  target: "es2020",
});

// Serve everything in the client/ folder as static files.
// index.html, styles.css, and the compiled script.js all come from here.
app.use(express.static(__dirname));

app.listen(PORT, () => {
  console.log(`Frontend running on http://localhost:${PORT}`);
  console.log(`  Compiled script.ts → script.js`);
  console.log(``);
  console.log(`  Note: the page fetches /books and /users.`);
  console.log(`  These calls go through Nginx (port 80) which routes them`);
  console.log(`  to Books Service (:8000) and User Service (:8001).`);
  console.log(`  → Nginx must be running for the data to load.`);
});
