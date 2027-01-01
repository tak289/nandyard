#!/usr/bin/env node
// Renders a setup to vector graphics with a headless browser, for typesetting.
//
//   node tools/export-svg.mjs --url http://127.0.0.1:8080/ --out figures/ [--light] [--used] [--step N] <setup.json | CODE | example name> ...
//
// CODE may name a state as well, K7M2-Q9XD-HJKL; the files then carry the last four characters.
// For every setup it writes <name>-bench.svg, <name>-breadboard.svg and <name>-timing.svg.
// --light   light version for print        --step N   state after the first N test steps
// --used    bench as print drawing with only the groups that carry a wire
// Needs a running Nandyard (--url) and Chrome or Chromium (CHROME=/path/to/chrome).
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2), opt = { url: "http://127.0.0.1:8080/", out: ".", light: false, used: false, step: 0 }, inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--url") opt.url = args[++i];
  else if (args[i] === "--out") opt.out = args[++i];
  else if (args[i] === "--light") opt.light = true;
  else if (args[i] === "--used") opt.used = true;
  else if (args[i] === "--step") opt.step = Number(args[++i]);
  else inputs.push(args[i]);
}
if (!inputs.length) { console.error("usage: export-svg.mjs --url URL --out DIR [--light] [--step N] <setup.json | CODE | example name> ..."); process.exit(2); }
const chrome = process.env.CHROME || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((f) => fs.existsSync(f));
const browser = await puppeteer.launch({ executablePath: chrome, args: ["--no-sandbox"], headless: "new" });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
await page.goto(opt.url);
await page.waitForFunction("window.bitbench && window.bitbench.ready", { timeout: 120000 });
fs.mkdirSync(opt.out, { recursive: true });
const idle = async () => { await new Promise((r) => setTimeout(r, 80)); await page.waitForFunction("window.bitbench.pending === 0"); };
for (const input of inputs) {
  const file = fs.existsSync(input) ? JSON.parse(fs.readFileSync(input, "utf8")) : null;
  const compact = input.replaceAll("-", "").toUpperCase(), state = !file && /^[2-9A-Z]{12}$/.test(compact) ? compact : "";
  const name = await page.evaluate(async (setup, code, stateId) => {
    const b = window.bitbench;
    if (stateId) {
      const found = await b.states.open(stateId, (example) => b.bench.loadFresh(example));
      if (found !== "state") throw new Error("no state " + stateId);
      b.timing.show(true);
      return b.current.meta.name;
    }
    if (!setup) {
      const id = (await b.api.codes())[code.replaceAll("-", "").toUpperCase()] || code;      // code or example name
      setup = await b.api.example(id);
    }
    await b.bench.loadFresh(setup);
    b.timing.show(true);
    return setup.name || "setup";
  }, file, input, state);
  await idle();
  for (let i = 0; i < opt.step; i++) { await page.evaluate(() => window.bitbench.tests.runNext()); await page.waitForFunction("window.bitbench.tests.waiting === null"); await idle(); }
  const images = await page.evaluate(async (light, usedOnly) => {
    const b = window.bitbench;
    await b.breadboard.buildPrintPage();
    return { bench: usedOnly ? b.vector.benchPrint(true) : b.vector.benchSvg(light), timing: b.vector.timingSvg(light), breadboard: [...document.querySelectorAll("#print svg")].map((s) => s.outerHTML) };
  }, opt.light, opt.used);
  const base = path.join(opt.out, (file ? path.basename(input, ".json") : name) + (state ? "-" + state.slice(8) : "") + (opt.step ? "-step" + opt.step : ""));
  fs.writeFileSync(base + "-bench.svg", images.bench);
  fs.writeFileSync(base + "-timing.svg", images.timing);
  images.breadboard.forEach((s, i) => fs.writeFileSync(base + "-breadboard" + (images.breadboard.length > 1 ? "-" + (i + 1) : "") + ".svg", '<?xml version="1.0" encoding="UTF-8"?>\n' + s));
  console.log(base);
}
await browser.close();
