import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function loadInternal() {
  const source = fs.readFileSync(path.join(ROOT, "content/scripts/si-downloader.js"), "utf8");
  const context = {
    Components: { classes: {}, interfaces: {}, results: {} },
    Services: {},
    ChromeUtils: {},
    IOUtils: {},
    PathUtils: {
      join: (...parts) => path.join(...parts),
      parent: (p) => path.dirname(p),
      filename: (p) => path.basename(p),
    },
    Zotero: {
      debug() {},
      logError() {},
      File: {
        getValidFileName(name) {
          return String(name || "")
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
            .replace(/[. ]+$/g, "");
        },
      },
      Items: {
        get() {
          return [];
        },
      },
    },
    URL,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    Set,
    Map,
    Promise,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    encodeURIComponent,
    decodeURIComponent,
  };
  vm.runInNewContext(source, context, { filename: "content/scripts/si-downloader.js" });
  return context.Zotero.SIDownloader._internal;
}

function makeItem(fields = {}) {
  return {
    getField(key) {
      return fields[key] || "";
    },
    getAttachments() {
      return [];
    },
  };
}

function makeAttachment({ title = "", url = "", filename = "" } = {}) {
  return {
    getField(key) {
      if (key === "title") return title;
      if (key === "url") return url;
      return "";
    },
    attachmentFilename: filename,
  };
}

const internal = loadInternal();

test("hasPDFMagic detects %PDF- header with optional leading offset", () => {
  assert.equal(internal.hasPDFMagic(Buffer.from("%PDF-1.7\n...")), true);
  assert.equal(internal.hasPDFMagic(Buffer.concat([Buffer.alloc(32, 0x20), Buffer.from("%PDF-1.5")])), true);
  assert.equal(internal.hasPDFMagic(Buffer.from("<!DOCTYPE html><html>")), false);
  assert.equal(internal.hasPDFMagic(Buffer.from("")), false);
});

test("hasWordOrRTFMagic detects DOCX, DOC (OLE2), and RTF headers", () => {
  assert.equal(internal.hasWordOrRTFMagic(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
  assert.equal(internal.hasWordOrRTFMagic(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1])), true);
  assert.equal(internal.hasWordOrRTFMagic(Buffer.from("{\\rtf1\\ansi")), true);
  assert.equal(internal.hasWordOrRTFMagic(Buffer.from("%PDF-1.7")), false);
});

test("cleanURL resolves relative URLs, strips escapes, and rejects unsafe schemes", () => {
  assert.equal(
    internal.cleanURL("/doi/suppl/10.1021/jacs.1c00001/suppl_file/ja1c00001_si_001.pdf", "https://pubs.acs.org/doi/10.1021/jacs.1c00001"),
    "https://pubs.acs.org/doi/suppl/10.1021/jacs.1c00001/suppl_file/ja1c00001_si_001.pdf"
  );
  assert.equal(internal.cleanURL("//cdn.example.edu/file.pdf"), "https://cdn.example.edu/file.pdf");
  assert.equal(internal.cleanURL("https:\\/\\/example.org\\/a\\u0026b=1"), "https://example.org/a&b=1");
  assert.equal(internal.cleanURL("#sec3"), "");
  assert.equal(internal.cleanURL("javascript:void(0)"), "");
  assert.equal(internal.cleanURL("mailto:test@example.edu"), "");
});

test("parseFilenameFromDisposition handles RFC 5987, quoted, and plain filenames", () => {
  assert.equal(
    internal.parseFilenameFromDisposition("attachment; filename*=UTF-8''Supporting%20Info%20S1.pdf"),
    "Supporting Info S1.pdf"
  );
  assert.equal(
    internal.parseFilenameFromDisposition('attachment; filename="ja1c00001_si_001.pdf"'),
    "ja1c00001_si_001.pdf"
  );
  assert.equal(internal.parseFilenameFromDisposition("inline; filename=mmc1.pdf; size=1234"), "mmc1.pdf");
  assert.equal(internal.parseFilenameFromDisposition(""), "");
});

test("filenameFromURL and ensurePDFExtension normalize generic and nested names", () => {
  assert.equal(
    internal.filenameFromURL("https://onlinelibrary.wiley.com/action/downloadSupplement?doi=10.1002%2Fadma.202400001&file=adma202400001-sup-0001-SuppMat.pdf"),
    "adma202400001-sup-0001-SuppMat.pdf"
  );
  assert.equal(internal.ensurePDFExtension("Supporting_Information.pdf"), "SI_Supporting_Information.pdf");
  assert.equal(internal.ensurePDFExtension("adma2024-sup-0001.docx"), "adma2024-sup-0001.pdf");
});

test("getDOI, getPII, and extractArxivID parse standard identifiers", () => {
  assert.equal(
    internal.getDOI(makeItem({ DOI: "https://doi.org/10.1021/jacs.4c01234." })),
    "10.1021/jacs.4c01234"
  );
  assert.equal(
    internal.getPII(makeItem({ url: "https://www.sciencedirect.com/science/article/pii/S0092867423001234" })),
    "S0092867423001234"
  );
  assert.equal(internal.extractArxivID("10.48550/arXiv.2401.12345v2", ""), "2401.12345v2");
  assert.equal(internal.extractArxivID("", "https://arxiv.org/abs/2312.00001"), "2312.00001");
});

test("detectPublisher identifies major scientific publishers", () => {
  assert.equal(internal.detectPublisher(makeItem(), "10.1021/jacs.4c01234", ""), "ACS");
  assert.equal(internal.detectPublisher(makeItem(), "10.1002/adma.202400001", ""), "Wiley");
  assert.equal(internal.detectPublisher(makeItem(), "10.1038/s41586-024-00001-1", ""), "Nature/Springer");
  assert.equal(internal.detectPublisher(makeItem(), "10.1016/j.joule.2024.01.001", ""), "Elsevier");
  assert.equal(internal.detectPublisher(makeItem(), "10.1126/science.abc1234", ""), "Science/AAAS");
  assert.equal(internal.detectPublisher(makeItem(), "10.1039/D4EE00001A", ""), "RSC");
  assert.equal(internal.detectPublisher(makeItem(), "10.1103/PhysRevB.109.014501", ""), "APS");
  assert.equal(internal.detectPublisher(makeItem(), "10.48550/arXiv.2401.00001", ""), "arXiv");
});

test("buildArticleURLs constructs publisher-specific article and SI URLs", () => {
  const acs = Array.from(internal.buildArticleURLs(makeItem(), "ACS", "10.1021/jacs.4c01234", ""));
  assert.deepEqual(acs, [
    "https://pubs.acs.org/doi/10.1021/jacs.4c01234",
    "https://pubs.acs.org/doi/suppl/10.1021/jacs.4c01234",
    "https://doi.org/10.1021/jacs.4c01234",
  ]);

  const wileyAdv = Array.from(
    internal.buildArticleURLs(
      makeItem(),
      "Wiley",
      "10.1002/adma.202400001",
      "https://advanced.onlinelibrary.wiley.com/doi/10.1002/adma.202400001"
    )
  );
  assert.equal(wileyAdv[0], "https://advanced.onlinelibrary.wiley.com/doi/10.1002/adma.202400001");
  assert.ok(wileyAdv.includes("https://advanced.onlinelibrary.wiley.com/doi/full/10.1002/adma.202400001"));

  const localOnly = Array.from(
    internal.buildArticleURLs(makeItem(), "ACS", "10.1021/jacs.4c01234", "http://127.0.0.1:8080/mock")
  );
  assert.deepEqual(localOnly, ["http://127.0.0.1:8080/mock"]);
});

test("addWileyConstructedLinks extracts PDF supplements and skips redundant Word when PDF exists", () => {
  const collector = internal.createCollector("https://onlinelibrary.wiley.com/doi/10.1002/adma.202400001");
  const syntheticHtml = `
    <div class="support-info">
      <span>adma202400001-sup-0001-SuppMat.pdf</span>
      <span>adma202400001-sup-0001-SuppMat.docx</span>
    </div>
  `;
  internal.addWileyConstructedLinks(
    syntheticHtml,
    "https://onlinelibrary.wiley.com/doi/10.1002/adma.202400001",
    "10.1002/adma.202400001",
    collector
  );
  assert.equal(collector.candidates.length, 1);
  assert.equal(collector.candidates[0].filename, "adma202400001-sup-0001-SuppMat.pdf");
});

test("addElsevierConstructedLinks infers mmc PDF and Word CDN URLs from synthetic text", () => {
  const baseURL = "https://www.sciencedirect.com/science/article/pii/S0092867423001234";
  const item = makeItem({ url: baseURL });

  const pdfCollector = internal.createCollector(baseURL);
  internal.addElsevierConstructedLinks(
    "<section><p>Download Acrobat PDF file (2MB) — Multimedia component 1</p></section>",
    item,
    baseURL,
    pdfCollector,
    null
  );
  assert.ok(
    Array.from(pdfCollector.candidates)
      .map((c) => c.url)
      .includes("https://ars.els-cdn.com/content/image/1-s2.0-S0092867423001234-mmc1.pdf")
  );

  const wordCollector = internal.createCollector(baseURL);
  internal.addElsevierConstructedLinks(
    "<section><p>Multimedia component 2: Download Word document</p></section>",
    item,
    baseURL,
    wordCollector,
    null
  );
  assert.ok(
    Array.from(wordCollector.candidates)
      .map((c) => c.url)
      .includes("https://ars.els-cdn.com/content/image/1-s2.0-S0092867423001234-mmc2.docx")
  );
});

test("prepareCandidates sorts PDF before Word, drops same-stem Word duplicate, and rejects non-doc extensions", () => {
  const collector = internal.createCollector("https://example.org/article/1");
  collector.add("https://example.org/supp/data_s1.xlsx", { context: "Supplementary data", force: true });
  collector.add("https://example.org/supp/file_s1.docx", { context: "Supporting Information", force: true });
  collector.add("https://example.org/supp/file_s1.pdf", { context: "Supporting Information", force: true });
  collector.add("https://example.org/supp/file_s2.docx", { context: "Supporting Information", force: true });
  collector.add("https://example.org/supp/all_si.zip", { context: "Supporting Information archive", force: true });

  const { pdfCandidates, zipCandidates } = internal.prepareCandidates(collector.candidates);
  assert.deepEqual(
    Array.from(pdfCandidates).map((c) => c.filename),
    ["file_s1.pdf", "file_s2.docx"]
  );
  assert.deepEqual(
    Array.from(zipCandidates).map((c) => c.filename),
    ["all_si.zip"]
  );
});

test("isChallengeText flags Cloudflare challenge but preserves real pages containing SI anchors", () => {
  assert.equal(internal.isChallengeText("Just a moment...", "<div>Checking your browser</div>"), true);
  assert.equal(
    internal.isChallengeText(
      "Article Title",
      '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script><a href="https://static-content.springer.com/esm/art/MediaObjects/123_MOESM1_ESM.pdf">SI</a>'
    ),
    false
  );
});

// ---------------------------------------------------------------------------
// Documented regression cases for upcoming fixes (marked todo until fixed)
// ---------------------------------------------------------------------------

test("isLikelySIChild distinguishes Silicon (Si) paper filenames from real SI attachments", () => {
  assert.equal(
    internal.isLikelySIChild(makeAttachment({ title: "全文", filename: "Li_2023_Si_nanowire.pdf" })),
    false
  );
  assert.equal(
    internal.isLikelySIChild(makeAttachment({ title: "Full Text PDF", filename: "Wang_2024_Si-C_composite.pdf" })),
    false
  );
  assert.equal(
    internal.isLikelySIChild(makeAttachment({ title: "Supporting Information — s1.pdf", filename: "s1.pdf" })),
    true
  );
  assert.equal(
    internal.isLikelySIChild(makeAttachment({ title: "Attachment", filename: "ja1c00001_si_001.pdf" })),
    true
  );
  assert.equal(
    internal.isLikelySIChild(makeAttachment({ title: "Attachment", filename: "1-s2.0-S0092867423001234-mmc1.pdf" })),
    true
  );
});

test("buildArticleURLs maps non-PRL APS journals (e.g., PhysRevB -> prb)", () => {
  const urls = Array.from(internal.buildArticleURLs(makeItem(), "APS", "10.1103/PhysRevB.109.014501", ""));
  assert.ok(urls.includes("https://journals.aps.org/prb/supplemental/10.1103/PhysRevB.109.014501"));
  assert.ok(!urls.some((u) => u.includes("/prl/supplemental/")));
});

test("target identity helpers normalize DOIs, %2F escapes, Nature tokens, and Elsevier PIIs", () => {
  assert.equal(
    internal.normalizeDOI("https://doi.org/10.1002%2FADMA.202400001."),
    "10.1002/adma.202400001"
  );
  assert.equal(internal.normalizePII("s0092-8674(24)00111-1"), "S0092867424001111");

  const target = internal.normalizeTargetIdentity({
    doi: "10.1038/S41586-024-00001-1;",
    pii: "S0092867424001111",
  });
  assert.equal(target.doi, "10.1038/s41586-024-00001-1");
  assert.equal(target.natureToken, "41586:2024:1");
  assert.equal(target.pii, "S0092867424001111");

  const encodedIds = internal.extractIdentifiersFromURL(
    "https://onlinelibrary.wiley.com/action/downloadSupplement?doi=10.1002%2Fadma.202400001&file=adma202400001-sup-0001.pdf"
  );
  assert.deepEqual(Array.from(encodedIds.dois), ["10.1002/adma.202400001"]);
});

test("extractFulltextURLsFromHTML excludes foreign Wiley sidebar links and keeps target wiley-constructed-ft top-ranked", () => {
  const targetDOI = "10.1002/adma.202400001";
  const baseURL = `https://onlinelibrary.wiley.com/doi/${targetDOI}`;
  const rawHTML = `
    <html>
      <head><meta name="citation_doi" content="${targetDOI}"></head>
      <body>
        <aside class="related-articles">
          <a href="https://onlinelibrary.wiley.com/doi/pdfdirect/10.1002/adma.202299999">Download PDF</a>
        </aside>
      </body>
    </html>
  `;
  const domLinks = [
    {
      url: "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1002/adma.202299999",
      label: "Download PDF",
      context: "Recommended article",
    },
    {
      url: "https://onlinelibrary.wiley.com/doi/epdf/10.1002/adma.202299999",
      label: "View PDF",
      context: "Sidebar recommendation",
    },
  ];

  const results = Array.from(
    internal.extractFulltextURLsFromHTML(null, rawHTML, baseURL, "Wiley", targetDOI, domLinks)
  );
  assert.ok(!results.some((r) => r.url.includes("10.1002/adma.202299999")));
  assert.equal(results[0]?.source, "wiley-constructed-ft");
  assert.equal(results[0]?.url, `https://onlinelibrary.wiley.com/doi/pdfdirect/${targetDOI}`);
});

test("scanDocumentAndLinks and createCollector reject foreign Nature MOESM SI links even with force: true", () => {
  const targetDOI = "10.1038/s41586-024-00001-1";
  const baseURL = "https://www.nature.com/articles/s41586-024-00001-1";
  const foreignURL = "https://static-content.springer.com/esm/art/MediaObjects/41586_2023_99999_MOESM1_ESM.pdf";
  const targetURL = "https://static-content.springer.com/esm/art/MediaObjects/41586_2024_00001_MOESM1_ESM.pdf";

  const collector = internal.createCollector(baseURL, { doi: targetDOI });
  collector.add(foreignURL, { context: "Supporting Information", force: true });
  assert.equal(collector.candidates.length, 0);

  const rawHTML = `
    <html>
      <head><meta name="citation_doi" content="${targetDOI}"></head>
      <body>
        <section id="supplementary-information">
          <a href="${targetURL}">Supplementary Information 1</a>
        </section>
        <aside>
          <a href="${foreignURL}">Related Paper SI</a>
        </aside>
      </body>
    </html>
  `;
  const domLinks = [
    { url: foreignURL, label: "Related SI", context: "Supporting Information" },
    { url: targetURL, label: "Supplementary Information", context: "Supporting Information" },
  ];

  internal.scanDocumentAndLinks(null, rawHTML, baseURL, collector, domLinks, { doi: targetDOI });
  const urls = Array.from(collector.candidates).map((c) => c.url);
  assert.deepEqual(urls, [targetURL]);
});

test("Elsevier foreign-PII links and unscoped links from mismatched citation_doi pages are rejected while target constructed links remain", () => {
  const targetPII = "S0092867424001111";
  const targetDOI = "10.1016/j.cell.2024.01.001";
  const foreignPII = "S0092867423009999";
  const baseURL = `https://www.sciencedirect.com/science/article/pii/${targetPII}`;
  const foreignMmcURL = `https://ars.els-cdn.com/content/image/1-s2.0-${foreignPII}-mmc1.pdf`;
  const unscopedOpaqueURL = "https://cdn.example.org/files/opaque_si_999.pdf";

  // 1) Direct foreign-PII rejection on collector (even with force: true)
  const piiCollector = internal.createCollector(baseURL, { pii: targetPII });
  piiCollector.add(foreignMmcURL, { context: "Supporting Information", force: true });
  assert.equal(piiCollector.candidates.length, 0);

  // 2) Redirected / mismatched citation_doi page rejects both foreign-PII and unscoped links
  const mismatchedHTML = `
    <html>
      <head>
        <meta name="citation_doi" content="10.1016/j.cell.2023.99.999">
        <meta name="citation_pdf_url" content="https://cdn.example.org/files/wrong_article.pdf">
      </head>
      <body>
        <a href="${foreignMmcURL}">Multimedia component 1</a>
        <a href="${unscopedOpaqueURL}">Supporting Information</a>
        <p>Download Acrobat PDF file (2MB) — Multimedia component 1</p>
      </body>
    </html>
  `;
  const mismatchCollector = internal.createCollector(baseURL, { doi: targetDOI, pii: targetPII });
  internal.scanDocumentAndLinks(
    null,
    mismatchedHTML,
    baseURL,
    mismatchCollector,
    [
      { url: foreignMmcURL, label: "SI PDF", context: "Supporting Information" },
      { url: unscopedOpaqueURL, label: "Supporting Information PDF", context: "Supporting Information" },
    ],
    { doi: targetDOI, pii: targetPII }
  );
  assert.equal(mismatchCollector.candidates.length, 0);

  // Target-constructed Elsevier link still succeeds even after mismatched page scan
  const item = makeItem({ url: baseURL, DOI: targetDOI });
  internal.addElsevierConstructedLinks(mismatchedHTML, item, baseURL, mismatchCollector, null);
  assert.deepEqual(
    Array.from(mismatchCollector.candidates).map((c) => c.url),
    [`https://ars.els-cdn.com/content/image/1-s2.0-${targetPII}-mmc1.pdf`]
  );

  // 3) Fulltext extractor also rejects unscoped links on mismatched page while keeping target constructed URL
  const wileyMismatched = Array.from(
    internal.extractFulltextURLsFromHTML(
      null,
      mismatchedHTML,
      "https://onlinelibrary.wiley.com/doi/10.1002/adma.202400001",
      "Wiley",
      "10.1002/adma.202400001",
      [{ url: "https://cdn.example.org/files/wrong_article.pdf", label: "Download PDF", context: "Full Text PDF" }]
    )
  );
  assert.ok(!wileyMismatched.some((r) => r.url.includes("wrong_article.pdf")));
  assert.equal(wileyMismatched[0]?.source, "wiley-constructed-ft");
});

test("opaque CDN URLs without embedded DOI or PII pass when page identity matches or is absent", () => {
  const targetDOI = "10.1021/jacs.4c01234";
  const baseURL = `https://pubs.acs.org/doi/${targetDOI}`;
  const opaqueSI = "https://ndownloader.figshare.com/files/55512345";
  const opaquePDF = "https://cdn.publisher.example/download/article-main.pdf";

  const matchingHTML = `
    <html>
      <head><meta name="citation_doi" content="${targetDOI}"></head>
      <body><a href="${opaqueSI}">Supporting Information</a></body>
    </html>
  `;
  const collector = internal.createCollector(baseURL, { doi: targetDOI });
  internal.scanDocumentAndLinks(
    null,
    matchingHTML,
    baseURL,
    collector,
    [{ url: opaqueSI, label: "Supporting Information PDF", context: "Supporting Information" }],
    { doi: targetDOI }
  );
  assert.ok(Array.from(collector.candidates).some((c) => c.url === opaqueSI));

  const ftMatching = Array.from(
    internal.extractFulltextURLsFromHTML(
      null,
      matchingHTML,
      baseURL,
      "ACS",
      targetDOI,
      [{ url: opaquePDF, label: "Download PDF", context: "Full Text PDF" }]
    )
  );
  assert.ok(ftMatching.some((r) => r.url === opaquePDF));

  // Page without citation_doi metadata also preserves opaque CDN links
  const neutralHTML = "<html><body><p>Article body</p></body></html>";
  const ftNeutral = Array.from(
    internal.extractFulltextURLsFromHTML(
      null,
      neutralHTML,
      "https://publisher.example/article",
      "Publisher",
      targetDOI,
      [{ url: opaquePDF, label: "Download PDF", context: "Full Text PDF" }]
    )
  );
  assert.ok(ftNeutral.some((r) => r.url === opaquePDF));
});

test(
  "regression: isChallengeText should not false-positive on normal article HTML embedding recaptcha",
  { todo: "Track for fix/zotero7-compat PR: guard against recaptcha widgets on real article pages" },
  () => {
    const articleHtml =
      '<html><head><meta name="citation_title" content="Catalysis Study"></head><body><div class="g-recaptcha"></div><a href="/supp/si.pdf">Supporting Information</a></body></html>';
    assert.equal(internal.isChallengeText("Catalysis Study", articleHtml), false);
  }
);
