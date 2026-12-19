"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const CONTENT_JS = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");

const MIN_10K_VIEWS = { viewCountEnabled: true, viewCountMin: 10_000 };
const MAX_30_DAYS = { publishDateEnabled: true, publishDateMaxDays: 30 };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Run the real content script against a home page that contains `cards`. */
async function loadHome(cards, settings) {
  const dom = new JSDOM(`<body><div id="contents">${cards}</div></body>`, {
    url: "https://www.youtube.com/",
    runScripts: "outside-only",
  });
  dom.window.chrome = {
    storage: {
      sync: { get: (defaults, done) => done({ ...defaults, ...settings }) },
      onChanged: { addListener() {} },
    },
    runtime: { onMessage: { addListener() {} } },
  };
  dom.window.eval(CONTENT_JS);
  await tick();
  return dom.window.document;
}

const marks = (document) =>
  [...document.querySelectorAll("ytd-rich-item-renderer")].map((el) =>
    el.getAttribute("data-yt-filtered")
  );

const card = (inner) =>
  `<ytd-rich-item-renderer><div id="content"><h3>Title 2024</h3>${inner}</div></ytd-rich-item-renderer>`;

// ─── Class naming conventions ───────────────────────────────────────

const pascal = (words) => words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");

/** Each convention renders a class from the block's words and the element's words. */
const NAMING_CONVENTIONS = {
  "BEM (block__element)": (b, e) => b.join("-") + (e.length ? "__" + e.join("-") : ""),
  "BEM with modifier": (b, e) => {
    const name = b.join("-") + (e.length ? "__" + e.join("-") : "");
    return `${name} ${name}--medium-text`;
  },
  camelCase: (b, e) => b[0] + pascal([...b.slice(1), ...e]),
  PascalCase: (b, e) => pascal([...b, ...e]),
  snake_case: (b, e) => [...b, ...e].join("_"),
  SCREAMING_SNAKE_CASE: (b, e) => [...b, ...e].join("_").toUpperCase(),
  "kebab-case": (b, e) => [...b, ...e].join("-"),
  "Train-Case": (b, e) => [...b, ...e].map((w) => pascal([w])).join("-"),
  Pascal_Snake_Case: (b, e) => [...b, ...e].map((w) => pascal([w])).join("_"),
  "SUIT CSS (Block-element)": (b, e) =>
    pascal(b) + (e.length ? "-" + e[0] + pascal(e.slice(1)) : ""),
  flatcase: (b, e) => [...b, ...e].join(""),
  "CSS Modules (hashed suffix)": (b, e) => `${b.join("-")}_${e.join("-") || "host"}__x7Yz1`,
};

const BLOCK = ["yt", "content", "metadata", "view", "model"];

/** The single-row layout served since late 2026, as captured from youtube.com. */
function singleRowMeta({ views, viewsLabel, date, channel = "Channel" }, cls, tag) {
  const c = (...words) => `class="${cls(BLOCK, words)}"`;
  const text = c("metadata", "text");
  return `<${tag} ${c()}><div ${c("metadata", "row")}>
    <span ${text}><span><a href="/@c">${channel}</a></span></span>
    <span ${c("delimiter")}></span>
    <span ${c("leading", "icon")}><svg></svg></span>
    <span ${text}${viewsLabel ? ` aria-label="${viewsLabel}"` : ""}>${views}</span>
    <span ${c("delimiter")}></span>
    <span ${text} aria-label="${date}">${date}</span>
  </div></${tag}>`;
}

/** The earlier layout: channel in row 0, views and date in row 1. */
function twoRowMeta({ views, date }, cls, tag) {
  const c = (...words) => `class="${cls(BLOCK, words)}"`;
  const text = c("metadata", "text");
  return `<${tag} ${c()}>
    <div ${c("metadata", "row")}><span ${text}>Channel</span></div>
    <div ${c("metadata", "row")}><span ${text}>${views}</span>
      <span ${c("delimiter")}> • </span><span ${text}>${date}</span></div>
  </${tag}>`;
}

const camel = NAMING_CONVENTIONS.camelCase;
const HOST = "yt-content-metadata-view-model";
const single = (video) => card(singleRowMeta(video, camel, HOST));

const LOW = { views: "4910", viewsLabel: "4,910回視聴", date: "3 時間前" };
const HIGH = { views: "6.5万", viewsLabel: "6.5万回視聴", date: "2 年前" };
const LOW_2 = { views: "4910 回視聴", date: "3 時間前" };
const HIGH_2 = { views: "6.5万 回視聴", date: "2 年前" };

for (const [name, cls] of Object.entries(NAMING_CONVENTIONS)) {
  for (const tag of [HOST, "div"]) {
    test(`class names in ${name}, container <${tag}>`, async () => {
      const cards = [
        card(singleRowMeta(LOW, cls, tag)),
        card(singleRowMeta(HIGH, cls, tag)),
        card(twoRowMeta(LOW_2, cls, tag)),
        card(twoRowMeta(HIGH_2, cls, tag)),
      ].join("");
      assert.deepEqual(marks(await loadHome(cards, MIN_10K_VIEWS)), ["hide", "show", "hide", "show"]);
      assert.deepEqual(marks(await loadHome(cards, MAX_30_DAYS)), ["show", "hide", "show", "hide"]);
    });
  }
}

// Related-video texts after the metadata: they win if the whole card is read,
// so this passes only when the container itself is recognized by its name.
const DECOY = "<p>9億回視聴</p><p>1 分前</p>";

for (const [name, cls] of Object.entries(NAMING_CONVENTIONS)) {
  test(`container is recognized by a class in ${name}`, async () => {
    const cards = card(singleRowMeta(LOW, cls, "div") + DECOY);
    assert.deepEqual(marks(await loadHome(cards, MIN_10K_VIEWS)), ["hide"]);
  });
}

test("class names that carry no meaning at all", async () => {
  const cls = () => "x1a2b3";
  const cards = card(singleRowMeta(LOW, cls, "div")) + card(singleRowMeta(HIGH, cls, "div"));
  assert.deepEqual(marks(await loadHome(cards, MIN_10K_VIEWS)), ["hide", "show"]);
});

test("legacy #metadata-line layout", async () => {
  const line = (views, date) =>
    card(`<div id="metadata-line"><span class="inline-metadata-item">${views}</span>
      <span class="inline-metadata-item">${date}</span></div>`);
  const document = await loadHome(
    line("9K views", "1 day ago") + line("1.2M views", "6 years ago"),
    MIN_10K_VIEWS
  );
  assert.deepEqual(marks(document), ["hide", "show"]);
});

// ─── Text formats ───────────────────────────────────────────────────

for (const [views, viewsLabel, expected] of [
  ["9999", null, "hide"],
  ["1万", null, "show"],
  ["1.7億", null, "show"],
  ["9.9K", null, "hide"],
  ["1.2M", null, "show"],
  ["9.9K", "9.9 thousand views", "hide"],
  ["1.2M", "1.2 million views", "show"],
  ["1B", "1 billion views", "show"],
  ["12,345 views", null, "show"],
  ["1 view", null, "hide"],
]) {
  test(`view count "${views}" (aria-label ${viewsLabel})`, async () => {
    const document = await loadHome(single({ views, viewsLabel, date: "1 day ago" }), MIN_10K_VIEWS);
    assert.deepEqual(marks(document), [expected]);
  });
}

for (const [date, expected] of [
  ["4 週間前 に配信済み", "show"],
  ["6 か月前", "hide"],
  ["Streamed 2 weeks ago", "show"],
  ["1 year ago", "hide"],
]) {
  test(`publish date "${date}"`, async () => {
    const document = await loadHome(single({ ...LOW, date }), MAX_30_DAYS);
    assert.deepEqual(marks(document), [expected]);
  });
}

test("a channel name that looks like a number is not a view count", async () => {
  const document = await loadHome(
    single({ ...LOW, channel: "99999" }) + single({ ...HIGH, channel: "100 views" }),
    MIN_10K_VIEWS
  );
  assert.deepEqual(marks(document), ["hide", "show"]);
});

test("a numeric channel name without a view count leaves the video visible", async () => {
  const meta = `<${HOST}><div><span>123</span><span>1 day ago</span></div></${HOST}>`;
  assert.deepEqual(marks(await loadHome(card(meta), MIN_10K_VIEWS)), ["show"]);
});

for (const [views, viewsLabel] of [["No views", null], ["1.2 lakh views", null], ["メンバー限定", null]]) {
  test(`the date filter still applies when the view count is "${views}"`, async () => {
    const document = await loadHome(
      single({ views, viewsLabel, date: "2 years ago" }) + single({ views, viewsLabel, date: "2 days ago" }),
      MAX_30_DAYS
    );
    assert.deepEqual(marks(document), ["hide", "show"]);
  });
}

test("the visible text is used when the aria-label cannot be parsed", async () => {
  const meta = `<${HOST}><div><span>Channel</span><span aria-label="視聴回数 4,910 回">4910</span>
    <span aria-label="2024/12/19">2 年前</span></div></${HOST}>`;
  assert.deepEqual(marks(await loadHome(card(meta), MIN_10K_VIEWS)), ["hide"]);
  assert.deepEqual(marks(await loadHome(card(meta), MAX_30_DAYS)), ["hide"]);
});

// ─── Cards that cannot be evaluated stay visible ────────────────────

for (const [name, inner] of Object.entries({
  "live stream": `<${HOST}><div><span>Channel</span><span aria-label="19 人が視聴中">19 人が視聴中</span></div></${HOST}>`,
  playlist: `<${HOST}><div><span>LISA など</span><span>プレイリスト</span></div></${HOST}>`,
  short: `<ytm-shorts-lockup-view-model-v2><h3>10年前の話</h3><span>12 回視聴</span></ytm-shorts-lockup-view-model-v2>`,
  "empty card": "",
})) {
  test(`${name} stays visible`, async () => {
    const document = await loadHome(card(inner), { ...MIN_10K_VIEWS, ...MAX_30_DAYS });
    assert.deepEqual(marks(document), ["show"]);
  });
}

test("global switch off shows everything", async () => {
  const document = await loadHome(single(LOW), { ...MIN_10K_VIEWS, globalEnabled: false });
  assert.deepEqual(marks(document), ["show"]);
});

// ─── Late rendering ─────────────────────────────────────────────────

test("a card is re-evaluated when its metadata arrives later or changes", async () => {
  const document = await loadHome(card(""), MIN_10K_VIEWS);
  assert.deepEqual(marks(document), ["show"]);

  document.querySelector("#content").insertAdjacentHTML("beforeend", singleRowMeta(LOW, camel, HOST));
  await tick();
  assert.deepEqual(marks(document), ["hide"], "metadata inserted into an existing card");

  const views = document.querySelector("[aria-label$='回視聴']");
  views.setAttribute("aria-label", "6.5万回視聴");
  views.firstChild.data = "6.5万";
  await tick();
  assert.deepEqual(marks(document), ["show"], "card reused for another video");
});
