import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as potd from "./potd.js";

const { parseFeaturedPictures } = potd;

function file(name, alt = "") {
  return `<span typeof="mw:File"><a class="mw-file-description" href="/wiki/${encodeURI(name)}"><img alt="${alt}"></a></span>`;
}

const en = `<div id="mp-tfp"><table><tr><td>${file("File:Blue_bird.jpg", "Bird")}</td>
  <td><p>A <b><a href="/wiki/Bird">blue bird</a></b> in flight.</p>
  <p><small>Photograph: Ada; restored by <a href="/wiki/User:Bea">Bea</a></small></p>
  <div class="potd-recent"><p>Previously: ${file("File:Old.jpg")}</p></div>
  </td></tr></table></div>`;
const zh = `<div id="mp-2012-column-featurepic-block"><ul class="gallery">
  <li class="gallerybox">${file("File:甲.jpg")}<div class="gallerytext">第一幅</div></li>
  <li class="gallerybox">${file("File:乙.jpg")}<div class="gallerytext">第二幅</div></li>
  </ul><footer>${file("File:Feed.svg")}</footer></div>`;
const ja = `<div id="fa&#95;picture"><h2>${file("ファイル:Icon.svg")}</h2>
  <div class="mainpage-content-text"><div>${file("ファイル:写真.jpg", "日の出")}<br>
  <a href="/wiki/海">海</a>からの日の出。</div><div class="hlist">投票</div></div></div>`;

test("English separates editorial credit from the caption and ignores previous selections", () => {
  const [picture, ...others] = parseFeaturedPictures("en", en);
  assert.equal(others.length, 0);
  assert.equal(picture.file_title, "File:Blue bird.jpg");
  assert.equal(picture.alt, "Bird");
  assert.equal(picture.caption, "A blue bird in flight.");
  assert.match(picture.caption_html, /<b><a href="https:\/\/en\.wikipedia\.org\/wiki\/Bird">blue bird<\/a><\/b>/);
  assert.equal(picture.display_credit, "Photograph: Ada; restored by Bea");
  assert.match(picture.display_credit_html, /https:\/\/en\.wikipedia\.org\/wiki\/User:Bea/);
});

test("Chinese gallery preserves file order and per-image captions without picking footer icons", () => {
  assert.deepEqual(parseFeaturedPictures("zh", zh).map(p => [p.file_title, p.caption]), [
    ["File:甲.jpg", "第一幅"], ["File:乙.jpg", "第二幅"],
  ]);
});

test("Japanese extracts the encoded file link and adjacent local caption, not the heading or footer", () => {
  const [picture, ...others] = parseFeaturedPictures("ja", ja);
  assert.equal(others.length, 0);
  assert.equal(picture.file_title, "ファイル:写真.jpg");
  assert.equal(picture.caption, "海からの日の出。");
  assert.equal(picture.caption_html, '<a href="https://ja.wikipedia.org/wiki/%E6%B5%B7">海</a>からの日の出。');
  assert.equal(picture.display_credit, null);
});

test("a missing or empty feature never selects an unrelated main-page image", () => {
  assert.throws(() => parseFeaturedPictures("en", file("File:Wrong.jpg")), /picture/i);
  assert.throws(() => parseFeaturedPictures("en", `<div id="mp-tfp"></div>`), /picture/i);
});

function info(title, extmetadata = {}) {
  return {
    canonicaltitle: title,
    descriptionurl: `https://commons.wikimedia.org/wiki/${title}`,
    url: "https://upload.wikimedia.org/original.jpg", width: 2400, height: 1800, mime: "image/jpeg",
    thumburl: "https://thumb.wikimedia.org/preview.jpg", thumbwidth: 1280, thumbheight: 960,
    extmetadata,
  };
}

function mockWiki(t, respond) {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/w/api.php", "only request wiki API metadata");
    const data = respond(url.hostname.split(".")[0], url.searchParams);
    return Response.json(data);
  });
}

test("imageinfo joins normalized and redirected files in editorial order and preserves credit links", async t => {
  const first = info("File:Shared.jpg", {
    Artist: { value: '<a href="/wiki/User:Ada">Ada</a>' },
    Credit: { value: "The <i>archive</i>" },
    Attribution: { value: "Ada via The archive" },
    ImageDescription: { value: "File description" },
    LicenseShortName: { value: "CC BY 4.0" },
    LicenseUrl: { value: "//creativecommons.org/licenses/by/4.0/" },
  });
  const second = { ...info("File:Local.jpg", { UsageTerms: { value: "Public domain" } }),
    descriptionurl: "https://zh.wikipedia.org/wiki/File:Local.jpg" };
  mockWiki(t, (language, params) => {
    assert.equal(language, "zh");
    if (params.get("action") === "parse") return { parse: { text: zh } };
    assert.equal(params.get("prop"), "imageinfo");
    assert.equal(params.get("titles"), "File:甲.jpg|File:乙.jpg");
    assert.equal(params.get("iiextmetadatalanguage"), "zh");
    return { query: {
      normalized: [{ from: "File:甲.jpg", to: "文件:甲.jpg" }, { from: "File:乙.jpg", to: "文件:乙.jpg" }],
      redirects: [{ from: "文件:甲.jpg", to: "文件:Shared.jpg" }, { from: "文件:乙.jpg", to: "文件:Local.jpg" }],
      pages: [{ title: "文件:Local.jpg", imageinfo: [second] },
        { title: "文件:Shared.jpg", missing: true, imagerepository: "shared", imageinfo: [first] }],
    } };
  });
  const [a, b] = await potd.fetchFeaturedPictures("zh");
  assert.equal(a.file_title, "File:Shared.jpg");
  assert.equal(a.caption, "第一幅");
  assert.equal(a.description, "File description");
  assert.equal(a.artist, "Ada");
  assert.match(a.artist_html, /https:\/\/commons\.wikimedia\.org\/wiki\/User:Ada/);
  assert.equal(a.credit, "The archive");
  assert.equal(a.attribution, "Ada via The archive");
  assert.deepEqual(a.original, { url: first.url, width: 2400, height: 1800, mime: "image/jpeg" });
  assert.deepEqual(a.thumbnail, { url: first.thumburl, width: 1280, height: 960 });
  assert.deepEqual(a.license, { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" });
  assert.equal(b.caption, "第二幅");
  assert.equal(b.file_page_url, second.descriptionurl);
  assert.deepEqual(b.license, { name: "Public domain", url: null });
});

test("missing rights and thumbnail do not suppress a file or its editorial credit", async t => {
  const title = "File:Blue bird.jpg";
  const image = { ...info(title), thumburl: undefined, extmetadata: undefined };
  mockWiki(t, (_, params) => params.get("action") === "parse" ? { parse: { text: en } } :
    { query: { pages: [{ title, imageinfo: [image] }] } });
  const [picture] = await potd.fetchFeaturedPictures("en");
  assert.equal(picture.license, null);
  assert.equal(picture.artist, null);
  assert.equal(picture.thumbnail, null);
  assert.equal(picture.file_page_url, "https://commons.wikimedia.org/wiki/File:Blue%20bird.jpg");
  assert.match(picture.display_credit, /restored by Bea/);
});

test("publishes all three named snapshots even when one edition returns an API error", async t => {
  const dir = await mkdtemp(join(tmpdir(), "potd-snapshots-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  mockWiki(t, (language, params) => {
    if (language === "zh") return { error: { code: "missingtitle", info: "Page not found" } };
    if (params.get("action") === "parse") return { parse: { text: language === "ja" ? ja : en } };
    const title = params.get("titles");
    return { query: { pages: [{ title, imageinfo: [info(title)] }] } };
  });
  const log = t.mock.method(console, "error", () => {});
  await potd.pictureOfTheDay(dir);
  assert.deepEqual((await readdir(dir)).sort(), ["en_potd.json", "ja_potd.json", "zh_potd.json"]);
  const read = async lang => JSON.parse(await readFile(join(dir, `${lang}_potd.json`), "utf8"));
  const failed = await read("zh");
  assert.equal(failed.language, "zh");
  assert.match(failed.error, /missingtitle/);
  assert.equal(failed.images, undefined);
  assert.ok(log.mock.calls.some(c => c.arguments.join(" ").includes("zh")));
  for (const [language, caption] of [["en", "A blue bird in flight."], ["ja", "海からの日の出。"]]) {
    const snapshot = await read(language);
    assert.equal(snapshot.language, language);
    assert.equal(new URL(snapshot.source_url).hostname, `${language}.wikipedia.org`);
    assert.ok(Number.isFinite(Date.parse(snapshot.retrieved_at)));
    assert.equal(snapshot.images[0].caption, caption);
    assert.equal(snapshot.images[0].license, null);
    assert.equal(snapshot.error, undefined);
  }
});

test("a missing original URL is a collection failure, unlike missing optional license metadata", async t => {
  const title = "File:Blue bird.jpg";
  mockWiki(t, (_, params) => params.get("action") === "parse" ? { parse: { text: en } } :
    { query: { pages: [{ title, imageinfo: [{ ...info(title), url: undefined }] }] } });
  await assert.rejects(potd.fetchFeaturedPictures("en"), /Missing imageinfo URLs for File:Blue bird.jpg/);
});
