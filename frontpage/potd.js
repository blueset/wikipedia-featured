import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { load } from "cheerio";
import { wikimediaFetch } from "../src/fetch.js";

const editions = {
  en: { page: "Main Page", section: "mp-tfp" },
  zh: { page: "Wikipedia:首页", section: "mp-2012-column-featurepic-block" },
  ja: { page: "メインページ", section: "fa_picture" },
};

function sourceUrl(language) {
  const { page, section } = editions[language];
  return `https://${language}.wikipedia.org/wiki/${page.replaceAll(" ", "_")}#${section}`;
}

function httpUrl(value, base) {
  if (!value || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  return ["http:", "https:"].includes(url.protocol) ? url.href : null;
}

// Keep editorial formatting and attribution links, not wiki layout, images or controls.
function richText(markup, base) {
  const $ = load(markup || "", null, false);
  $("style, script, link, img, figure, [typeof~='mw:File'], .mw-editsection").remove();
  $("*").each((_, el) => {
    const node = $(el);
    const href = el.name === "a" && httpUrl(node.attr("href"), base);
    for (const attr of Object.keys(el.attribs)) node.removeAttr(attr);
    if (href) {
      node.attr("href", href);
    } else if (!["b", "strong", "i", "em", "sup", "sub", "br", "p"].includes(el.name)) {
      if (["div", "li", "tr", "td"].includes(el.name)) node.append("\n");
      node.replaceWith(node.contents());
    }
  });
  const html = $.root().html().trim();
  $("br").replaceWith("\n");
  $("p").append("\n");
  const text = $.root().text().replace(/\s+/g, " ").trim();
  return { text: text || null, html: text ? html : null };
}

export function parseFeaturedPictures(language, html) {
  const $ = load(html);
  const base = sourceUrl(language);
  const section = $(`#${editions[language].section}`);
  section.find(".potd-recent, .potd-footer, .hlist, footer, .mw-editsection").remove();
  let candidates;
  let sharedCaption;
  let displayCredit;
  switch (language) {
    case "en": {
      const credit = section.find("p > small:only-child");
      displayCredit = richText(credit.map((_, el) => $(el).html()).get().join("<br>"), base);
      credit.remove();
      sharedCaption = section.find("p").map((_, el) => $(el).html().trim()).get().filter(Boolean).join("<br><br>");
      candidates = section;
      break;
    }
    case "zh":
      candidates = section.find(".gallerybox");
      break;
    case "ja":
      candidates = section.find(".mainpage-content-text");
      candidates.find("[typeof~='mw:File'] + br").remove();
      break;
  }

  const pictures = new Map();
  for (const el of candidates.find("a.mw-file-description:has(img)")) {
    const link = $(el);
    const url = new URL(link.attr("href"), base);
    if (!url.pathname.startsWith("/wiki/")) throw new Error(`Unexpected picture link: ${url}`);
    const title = decodeURIComponent(url.pathname.slice("/wiki/".length)).replaceAll("_", " ");
    if (pictures.has(title)) continue;
    const perImageCaption = link.closest(".gallerybox, figure").find(".gallerytext, figcaption");
    const markup = perImageCaption.length ? perImageCaption.html() :
      language === "ja" ? link.closest("div").html() : sharedCaption;
    const caption = richText(markup, base);
    pictures.set(title, {
      file_title: title,
      alt: link.find("img").attr("alt")?.trim() || null,
      caption: caption.text,
      caption_html: caption.html,
      display_credit: displayCredit?.text ?? null,
      display_credit_html: displayCredit?.html ?? null,
    });
  }
  if (!pictures.size) throw new Error(`No featured picture in ${language} section #${editions[language].section}`);
  return [...pictures.values()];
}

async function wikiApi(language, params) {
  const url = new URL(`https://${language}.wikipedia.org/w/api.php`);
  url.search = new URLSearchParams({ ...params, format: "json", formatversion: "2" });
  const response = await wikimediaFetch(url.href, {
    headers: {
      accept: "application/json",
      "user-agent": "wikipedia-featured-json/1.0 (https://github.com/blueset/wikipedia-featured)",
    },
  });
  if (response === null) throw new Error("Rate limited (HTTP 429)");
  const data = await response.json();
  if (data.error) throw new Error(`MediaWiki ${data.error.code}: ${data.error.info}`);
  return data;
}

function withImageInfo(picture, info) {
  const original = httpUrl(info?.url);
  const filePage = httpUrl(info?.descriptionurl);
  if (!original || !filePage) throw new Error(`Missing imageinfo URLs for ${picture.file_title}`);
  const thumb = httpUrl(info.thumburl, filePage);
  const meta = info.extmetadata ?? {};
  const read = key => richText(meta[key]?.value, filePage);
  const artist = read("Artist");
  const credit = read("Credit");
  const attribution = read("Attribution");
  const name = read("LicenseShortName").text ?? read("UsageTerms").text;
  const url = httpUrl(meta.LicenseUrl?.value, filePage);
  return {
    ...picture,
    file_title: info.canonicaltitle || picture.file_title,
    file_page_url: filePage,
    original: { url: original, width: info.width ?? null, height: info.height ?? null, mime: info.mime ?? null },
    thumbnail: thumb ? { url: thumb, width: info.thumbwidth ?? null, height: info.thumbheight ?? null } : null,
    description: read("ImageDescription").text,
    artist: artist.text, artist_html: artist.html,
    credit: credit.text, credit_html: credit.html,
    attribution: attribution.text, attribution_html: attribution.html,
    license: name || url ? { name, url } : null,
  };
}

export async function fetchFeaturedPictures(language) {
  const { parse } = await wikiApi(language, { action: "parse", page: editions[language].page, prop: "text" });
  const pictures = parseFeaturedPictures(language, parse?.text ?? "");
  const { query } = await wikiApi(language, {
    action: "query", prop: "imageinfo", redirects: "1",
    titles: pictures.map(p => p.file_title).join("|"),
    iiprop: "canonicaltitle|url|size|mime|extmetadata", iiurlwidth: "1280",
    iiextmetadatalanguage: language,
    iiextmetadatafilter: "Artist|Credit|Attribution|LicenseShortName|UsageTerms|LicenseUrl|ImageDescription",
  });
  const pages = new Map(query.pages.map(p => [p.title, p.imageinfo?.[0]]));
  const aliases = new Map([...(query.normalized ?? []), ...(query.redirects ?? [])].map(r => [r.from, r.to]));
  return pictures.map(picture => {
    let title = picture.file_title;
    const seen = new Set();
    while (aliases.has(title) && !seen.has(title)) {
      seen.add(title);
      title = aliases.get(title);
    }
    return withImageInfo(picture, pages.get(title));
  });
}

export async function pictureOfTheDay(outputDir = "dist") {
  for (const language of Object.keys(editions)) {
    const snapshot = { language, source_url: sourceUrl(language), retrieved_at: new Date().toISOString() };
    try {
      snapshot.images = await fetchFeaturedPictures(language);
    } catch (error) {
      snapshot.error = error.message;
      console.error(`Failed ${language} picture of the day: ${snapshot.error}`);
    }
    await writeFile(join(outputDir, `${language}_potd.json`), JSON.stringify(snapshot, null, 2), "utf8");
  }
}
