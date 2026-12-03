# Open-data fixtures (#1333)

Recorded on 2026-12-01 with the generic User-Agent
`Groovenet/0.4.3 (+https://github.com/Public-Vinyl-Radio/groovenet)`, no
credentials and nothing about the owner. Pretty-printed; trimmed where noted,
recorded values otherwise unchanged.

- `wikipedia_santana_band.json`: REST page summary for `Santana_(band)`, the
  Wikipedia link in the Discogs fixture `artist_30724.json` (an exact link match).
- `wikipedia_santana_disambiguation.json`: REST page summary for `Santana`, a
  disambiguation page.
- `wikidata_Q873384.json`: `wbgetentities` for that article's item. **Trimmed** to
  the claims used (P31, P434, P18, P1953) and four sitelinks; the full response
  is 109 KB.
- `commons_santana_1971.json`: `imageinfo` with `extmetadata` for its P18 file
  (public domain).
- `commons_synthetic_nc.json`: **synthetic**, the same response with the licence
  changed to CC BY-NC-SA 2.0, for the disallowed-licence rule.
- `musicbrainz_search_nirvana.json`: artist search for `artist:"Nirvana"`, an
  ambiguous name (several artists of that name).
- `musicbrainz_santana_url_rels.json`: artist lookup with `url-rels` for the
  MBID Wikidata gives. **Trimmed** to its Discogs, Wikidata, Bandcamp and
  AllMusic relations.
- `musicbrainz_busy_503.json`: the body MusicBrainz returned (HTTP 503) to a
  no-match search while recording; used for the retry path.

## Album matching (#1371)

Recorded on 2026-12-02 the same way, through `OpenDataHttp` (generic User-Agent,
no credentials). Five requests in all.

- `wikidata_santana_discography_search.json`: the discography search for Santana
  (`Q873384`): `haswbstatement:P175=Q873384` with the album kinds in P31
  (72 hits).
- `wikidata_santana_discography_entities.json`: `wbgetentities` for the first 50
  of those items (labels and aliases in en, mul, es, pt, fr, de, it; those
  languages' sitelinks). **Trimmed** to the claims used (P31, P175, P1954, P436),
  without qualifiers or references; the full response is 1.3 MB. The second
  batch (22 items) was not recorded, and tests answer it with no entities.
  Cases it holds: Abraxas lists Discogs master 31598 (P1954); the 1969 debut and
  Santana III are both labelled or aliased "Santana" (an ambiguous title); and
  Caravanserai is a single exact title.
- `wikipedia_abraxas.json`: REST page summary for `Abraxas_(album)`, the
  matched item's English article.
- `wikipedia_abraxas_disambiguation.json`: REST page summary for
  `Abraxas_(disambiguation)`, a disambiguation page.
