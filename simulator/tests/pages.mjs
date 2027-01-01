// Browser test of the finished site as GitHub Pages serves it: under a path of its own, without any headers,
// and with 404.html for unknown addresses. Then the whole of e2e.mjs against the same server.
//   node tests/pages.mjs [folder] [--quick]        default: dist; --quick leaves e2e.mjs out
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const quick = process.argv.includes("--quick");
const root = process.argv.slice(2).find((a) => a !== "--quick") || "dist", BASE = "/nandyard";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".zip": "application/zip", ".txt": "text/plain; charset=utf-8", ".py": "text/plain" };

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === BASE) { response.writeHead(301, { Location: BASE + "/" }).end(); return; }
  if (path.startsWith(BASE + "/")) {
    let file = join(root, normalize(path.slice(BASE.length)));
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      const data = await readFile(file);
      response.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(data);
      return;
    } catch { /* falls through to 404 */ }
  }
  response.writeHead(404, { "Content-Type": TYPES[".html"] }).end(await readFile(join(root, "404.html")));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const site = `http://127.0.0.1:${server.address().port}${BASE}/`;

let failures = 0;
/** Compares a value with its expectation and prints one line. */
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log((ok ? "ok      " : "FAILED  ") + name + (ok ? "" : "   got " + JSON.stringify(actual) + ", expected " + JSON.stringify(expected)));
  if (!ok) failures++;
}

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"], headless: "new" });
const [CODE, ID] = Object.entries(JSON.parse(await readFile(join(root, "api/v1/codes.json"), "utf8")))[0];
const short = CODE.slice(0, 4) + "-" + CODE.slice(4);

for (const [name, address] of [["short address", short], ["short address without a hyphen", CODE], ["address in the fragment", "#" + short]]) {
  const page = await browser.newPage(), problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("status of 404")) problems.push(m.text()); });
  await page.goto(site + address);
  await page.waitForFunction("window.nandyard && nandyard.ready && nandyard.state && nandyard.current.wires.length > 0", { timeout: 90000 });
  check(name + " opens " + ID, new URL(page.url()).pathname, BASE + "/");
  check(name + ": no errors, no blocked files", problems, []);
  await page.close();
}

{ // the exercise mode: the same example without its wires
  const page = await browser.newPage();
  await page.goto(site + short + "/task");
  await page.waitForFunction("window.nandyard && nandyard.ready && nandyard.current.meta.task", { timeout: 90000 });
  check("short address of the exercise", await page.evaluate(() => [location.pathname, window.nandyard.current.wires.length]), [BASE + "/", 0]);
  await page.close();
}
const page = await browser.newPage();
await page.goto(site + "no/such/page");
check("unknown address shows the error page", await page.$eval("h1", (h) => h.textContent), "Page not found");
await page.goto(new URL(site).origin + "//example.invalid/" + short).catch(() => {});
await new Promise((done) => setTimeout(done, 500));
check("a short address cannot lead to another site", new URL(page.url()).origin, new URL(site).origin);
await page.goto(site);
await page.waitForFunction("window.nandyard && nandyard.ready", { timeout: 90000 });
await page.evaluate(() => { const s = document.createElement("script"); s.textContent = "window.inlineRan = true"; document.head.append(s); });
check("the policy blocks scripts inside the page", await page.evaluate(() => window.inlineRan === undefined), true);
const links = await page.evaluate(() => { document.getElementById("b-help").click(); return [...document.querySelectorAll("#d-help-links a")].map((a) => a.href); });
check("the help links to the licences", links.includes(site + "licences.txt"), true);
check("the licences are there", (await (await fetch(site + "licences.txt")).text()).includes("Pyodide"), true);
await browser.close();

let status = 0;
if (!quick) status = await new Promise((done) => spawn(process.execPath, [join(import.meta.dirname, "e2e.mjs"), site], { stdio: "inherit" }).on("exit", (code) => done(code ?? 1)));
server.close();
console.log(failures ? failures + " checks failed" : "all checks of the published site passed");
process.exit(failures || status ? 1 : 0);
