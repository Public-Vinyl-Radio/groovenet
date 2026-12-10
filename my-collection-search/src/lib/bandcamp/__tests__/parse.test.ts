import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BandcampParseError,
  inStock,
  parseAlbumPage,
  parseDiscographyPage,
  parseSearchResults,
} from "../parse";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const json = (name: string) => JSON.parse(fixture(name));

describe("parseSearchResults() (#1397)", () => {
  it("reads albums with their title, artist and page", () => {
    expect(parseSearchResults(json("search-khruangbin.json"))[0]).toEqual({
      title: "Con Todo El Mundo (N & S America Edition)",
      artist: "Khruangbin",
      url: "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition",
    });
    expect(parseSearchResults(json("search-khruangbin.json"))).toHaveLength(4);
  });

  it("keeps albums only, and skips results missing a field", () => {
    expect(
      parseSearchResults({
        auto: {
          results: [
            {
              type: "b",
              name: "A band",
              band_name: "A band",
              item_url_path: "https://x.bandcamp.com",
            },
            { type: "a", name: "No url", band_name: "X" },
            "junk",
            {
              type: "a",
              name: "Ok",
              band_name: "X",
              item_url_path: "https://x.bandcamp.com/album/ok",
            },
          ],
        },
      }),
    ).toEqual([{ title: "Ok", artist: "X", url: "https://x.bandcamp.com/album/ok" }]);
  });

  it("throws on a shape it does not know", () => {
    for (const bad of [null, {}, { auto: {} }, { auto: { results: "x" } }, []]) {
      expect(() => parseSearchResults(bad)).toThrow(BandcampParseError);
    }
  });
});

describe("parseAlbumPage() (#1397)", () => {
  it("reads an LP in stock beside a CD and a sold-out cassette", () => {
    const album = parseAlbumPage(fixture("album-lp-in-stock.html"));
    expect(album).toMatchObject({
      url: "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition",
      title: "Con Todo El Mundo (N & S America Edition)",
      artist: "Khruangbin",
      label: "Dead Oceans",
      packages_known: true,
    });
    // Only vinyl is kept: the CD and the cassette are not LPs.
    expect(album.vinyl).toEqual([
      {
        title: "Retail Black Vinyl",
        format: "Vinyl LP",
        price: 17.99,
        currency: "USD",
        sold_out: false,
        quantity: 138,
      },
    ]);
    expect(album.vinyl.every(inStock)).toBe(true);
    expect(album.digital).toEqual({ available: true, price: 10, currency: "USD", free: false });
    expect(album.tracks).toHaveLength(10);
    expect(album.tracks[0]).toBe("Como Me Quieres");
  });

  it("reads several packages, one variant sold out and one in stock", () => {
    const { vinyl } = parseAlbumPage(fixture("album-lp-variants.html"));
    expect(vinyl.map((p) => [p.title, p.sold_out, p.quantity])).toEqual([
      ["Sky Blue Vinyl", true, 0],
      ["Black Vinyl", false, 54],
    ]);
    expect(vinyl.map(inStock)).toEqual([false, true]);
  });

  it("reads a double LP in its own currency, and the bonus tracks", () => {
    const album = parseAlbumPage(fixture("album-double-lp.html"));
    expect(album.vinyl).toEqual([
      expect.objectContaining({
        format: "2 x Vinyl LP",
        price: 26.99,
        currency: "GBP",
        sold_out: false,
      }),
    ]);
    expect(album.tracks.some((t) => /bonus/i.test(t))).toBe(true);
  });

  it("reads a sold-out LP", () => {
    const { vinyl } = parseAlbumPage(fixture("album-lp-sold-out.html"));
    expect(vinyl.length).toBeGreaterThan(0);
    expect(vinyl.every((p) => p.sold_out)).toBe(true);
    expect(vinyl.some(inStock)).toBe(false);
  });

  it("reads a page with no vinyl at all", () => {
    const album = parseAlbumPage(fixture("album-no-vinyl.html"));
    expect(album.vinyl).toEqual([]);
    expect(album.packages_known).toBe(true);
  });

  it("reads a digital-only page: no packages, a digital price", () => {
    const album = parseAlbumPage(fixture("album-digital-only.html"));
    expect(album.vinyl).toEqual([]);
    expect(album.packages_known).toBe(true);
    expect(album.digital).toMatchObject({ available: true, price: 7, free: false });
  });

  it("knows when the page has no package data at all", () => {
    const album = parseAlbumPage(fixture("album-no-package-data.html"));
    expect(album.packages_known).toBe(false);
    expect(album.vinyl).toEqual([]);
    expect(album.label).toBeNull();
  });

  it("throws when the page's markup has changed", () => {
    expect(() => parseAlbumPage(fixture("album-markup-changed.html"))).toThrow(
      /no album data on the page/,
    );
  });

  const withData = (data: unknown, ld = "") =>
    `<script type="application/ld+json">${ld}</script><div data-tralbum="${JSON.stringify(data)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")}"></div>`;
  const base = {
    current: { title: "T" },
    url: "https://a.bandcamp.com/album/t",
    trackinfo: [{ title: "One" }, { title: "" }, "x"],
  };

  it("throws on data that is not JSON or has an unknown shape", () => {
    expect(() => parseAlbumPage('<div data-tralbum="{nope"></div>')).toThrow(/not JSON/);
    expect(() => parseAlbumPage(withData([]))).toThrow(/unknown shape/);
    expect(() => parseAlbumPage(withData({ current: {}, trackinfo: [] }))).toThrow(
      /unknown shape|title or address/,
    );
    expect(() => parseAlbumPage(withData({ ...base, current: {} }))).toThrow(/title or address/);
  });

  it("falls back on the artist in the page's own data, then the ld+json block", () => {
    expect(
      parseAlbumPage(withData({ ...base, current: { title: "T", artist: "Cur" } })).artist,
    ).toBe("Cur");
    const ld = JSON.stringify({ byArtist: { name: "From ld" } });
    expect(parseAlbumPage(withData(base, ld)).artist).toBe("From ld");
    expect(parseAlbumPage(withData(base, "not json")).artist).toBeNull();
    expect(parseAlbumPage(withData(base, "[]")).artist).toBeNull();
    expect(parseAlbumPage(withData(base)).tracks).toEqual(["One"]);
  });

  it("decodes numeric and named entities in the attribute", () => {
    const html = `<div data-tralbum="{&#34;current&#34;:{&#x22;title&#x22;:&quot;A &amp; B &lt;&gt; &apos;x&apos; &#0; &bogus;&quot;},&quot;url&quot;:&quot;https://a.bandcamp.com/album/t&quot;,&quot;trackinfo&quot;:[]}"></div>`;
    expect(parseAlbumPage(html).title).toBe("A & B <> 'x' &#0; &bogus;");
  });

  it("falls back on the download setting when there is no digital offer", () => {
    const paid = parseAlbumPage(
      withData({ ...base, current: { title: "T", download_pref: 2, minimum_price: 6 } }),
    );
    expect(paid.digital).toEqual({ available: true, price: 6, currency: null, free: false });
    const other = parseAlbumPage(
      withData({ ...base, PAID: 3, current: { title: "T", download_pref: 2 } }),
    );
    expect(other.digital).toBeNull();
  });

  it("reads digital offers that are free, sold out or free through a download page", () => {
    const ld = (offer: object) =>
      JSON.stringify({ albumRelease: [{ musicReleaseFormat: "DigitalFormat", offers: offer }, 1] });
    expect(parseAlbumPage(withData(base, ld({ price: 0, priceCurrency: "USD" }))).digital).toEqual({
      available: true,
      price: 0,
      currency: "USD",
      free: true,
    });
    expect(
      parseAlbumPage(withData(base, ld({ price: 5, availability: "SoldOut" }))).digital,
    ).toMatchObject({ available: false, price: 5, currency: null });
    expect(
      parseAlbumPage(withData({ ...base, freeDownloadPage: "https://x" }, ld({ price: 5 })))
        .digital,
    ).toMatchObject({ free: true });
  });

  it("takes the label from the ld+json record label, and names an unnamed package by its format", () => {
    const ld = JSON.stringify({
      albumRelease: [
        { musicReleaseFormat: "DigitalFormat", recordLabel: { name: "Label Co" }, offers: null },
      ],
    });
    const album = parseAlbumPage(
      withData(
        {
          ...base,
          packages: [
            { type_name: '7" Vinyl', price: 5, quantity_available: null },
            null,
            { type_name: "Cassette" },
          ],
        },
        ld,
      ),
    );
    expect(album.label).toBe("Label Co");
    expect(album.vinyl).toEqual([
      {
        title: '7" Vinyl',
        format: '7" Vinyl',
        price: 5,
        currency: null,
        sold_out: false,
        quantity: null,
      },
    ]);
  });
});

describe("parseDiscographyPage() (#1430)", () => {
  const artistPage = "https://orchestre.bandcamp.com/music";

  it("reads an artist's grid: title, address, cover and year when shown", () => {
    expect(parseDiscographyPage(fixture("music-artist.html"), artistPage)).toEqual([
      {
        title: "Soleil Levant",
        url: "https://orchestre.bandcamp.com/album/soleil-levant",
        kind: "album",
        cover_url: "https://f4.bcbits.com/img/a3333333301_9.jpg",
        year: 2021,
        artist: "Orchestre Example",
      },
      {
        title: "Nuit & Jour (Remastered)",
        url: "https://orchestre.bandcamp.com/album/nuit-jour",
        kind: "album",
        // The lazy-loaded image's real address, not the placeholder.
        cover_url: "https://f4.bcbits.com/img/a3333333302_9.jpg",
        year: null,
        artist: null,
      },
      {
        title: "Single Only",
        url: "https://orchestre.bandcamp.com/track/single-only",
        kind: "track",
        // No markup for it: built from the art id.
        cover_url: "https://f4.bcbits.com/img/a3333333303_9.jpg",
        year: null,
        artist: null,
      },
    ]);
  });

  it("skips repeats, merch and links that leave Bandcamp", () => {
    const urls = parseDiscographyPage(fixture("music-artist.html"), artistPage).map((r) => r.url);
    expect(urls).toHaveLength(3);
    expect(urls.every((url) => new URL(url).hostname === "orchestre.bandcamp.com")).toBe(true);
  });

  it("reads a label page: releases by other artists on their own pages, https only", () => {
    const releases = parseDiscographyPage(
      fixture("music-label.html"),
      "https://examplerecords.bandcamp.com/music",
    );
    expect(releases.map((r) => [r.artist, r.title, r.url, r.year])).toEqual([
      [
        "Various Artists",
        "Compilation One",
        "https://examplerecords.bandcamp.com/album/compilation-one",
        null,
      ],
      ["Alpha Band", "Les Nuits", "https://alphaband.bandcamp.com/album/les-nuits", null],
      ["Beta Sound", "Dub Versions", "https://betasound.bandcamp.com/album/dub-versions", 2019],
    ]);
  });

  it("reads the grid's markup alone when the page carries no JSON", () => {
    const html = `<ol id="music-grid">
      <li class="music-grid-item"><a href="/album/one"><img src="https://f4.bcbits.com/img/a1_9.jpg"><p class="title">One<br><span class="artist-override">X</span></p></a></li>
      <li class="music-grid-item"><a href="/track/two"><img src="https://tracker.example/pixel.gif"><p class="title">Two</p></a></li>
      <li class="music-grid-item"><a href="/album/untitled"></a></li>
      <li class="music-grid-item"><a href="https://evil.example/album/x"><p class="title">Off</p></a></li>
      <li class="music-grid-item"><p class="title">No link</p></li>
    </ol>`;
    expect(parseDiscographyPage(html, artistPage)).toEqual([
      {
        title: "One",
        url: "https://orchestre.bandcamp.com/album/one",
        kind: "album",
        cover_url: "https://f4.bcbits.com/img/a1_9.jpg",
        year: null,
        artist: null,
      },
      {
        title: "Two",
        url: "https://orchestre.bandcamp.com/track/two",
        kind: "track",
        // An image from another host is never kept.
        cover_url: null,
        year: null,
        artist: null,
      },
    ]);
  });

  it("skips an address or image that is not a valid URL", () => {
    const html = `<ol id="music-grid">
      <li class="music-grid-item"><a href="http://[bad"><p class="title">Bad link</p></a></li>
      <li class="music-grid-item"><a href="/album/ok"><img src="https://"><p class="title">Ok</p></a></li>
    </ol>`;
    expect(parseDiscographyPage(html, artistPage).map((r) => [r.title, r.cover_url])).toEqual([
      ["Ok", null],
    ]);
  });

  it("returns an empty list for an empty grid", () => {
    expect(parseDiscographyPage('<ol id="music-grid"></ol>', artistPage)).toEqual([]);
    expect(
      parseDiscographyPage('<ol id="music-grid" data-client-items="[]"></ol>', artistPage),
    ).toEqual([]);
  });

  it("drops covers whose art id is not a number", () => {
    const html = `<ol id="music-grid" data-client-items="[{&quot;title&quot;:&quot;A&quot;,&quot;page_url&quot;:&quot;/album/a&quot;,&quot;type&quot;:&quot;album&quot;,&quot;art_id&quot;:&quot;x&quot;},{&quot;title&quot;:&quot;B&quot;,&quot;page_url&quot;:&quot;/album/b&quot;,&quot;type&quot;:&quot;album&quot;,&quot;art_id&quot;:&quot;42&quot;}]"></ol>`;
    expect(parseDiscographyPage(html, artistPage).map((r) => r.cover_url)).toEqual([
      null,
      "https://f4.bcbits.com/img/a42_9.jpg",
    ]);
  });

  it("throws on a page with no music grid", () => {
    expect(() => parseDiscographyPage(fixture("music-unknown.html"), artistPage)).toThrow(
      BandcampParseError,
    );
  });

  it("throws on grid data that is not JSON, is not a list, or lists non-objects", () => {
    const grid = (attr: string) => `<ol id="music-grid" data-client-items="${attr}"></ol>`;
    expect(() => parseDiscographyPage(grid("not json"), artistPage)).toThrow(BandcampParseError);
    expect(() => parseDiscographyPage(grid("{&quot;a&quot;:1}"), artistPage)).toThrow(
      BandcampParseError,
    );
    expect(() => parseDiscographyPage(grid("[1]"), artistPage)).toThrow(BandcampParseError);
  });

  it("throws when the markup has items but none can be read", () => {
    expect(() =>
      parseDiscographyPage(
        '<ol id="music-grid"><li class="music-grid-item"><a href="/album/x"></a></li></ol>',
        artistPage,
      ),
    ).toThrow(BandcampParseError);
  });
});
