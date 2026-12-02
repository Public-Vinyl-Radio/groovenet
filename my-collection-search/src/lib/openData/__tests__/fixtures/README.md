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
