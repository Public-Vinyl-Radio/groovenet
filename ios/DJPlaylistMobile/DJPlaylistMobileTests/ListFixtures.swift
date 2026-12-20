import Foundation

// Recorded from this repo's worktree stack (`GET /api/albums?q=Marcos` and
// `GET /api/tracks/search?q=...`), reduced to the fields the app reads. The wanted/passed states
// and the market numbers were set on the throwaway worktree database; the seed has none.
enum ListFixtures {
    static let albums = #"""
{
  "hits": [
    {
      "release_id": "34127995",
      "friend_id": 6,
      "title": "Garra",
      "artist": "Marcos Valle",
      "year": "2025",
      "original_year": 1971,
      "genres": [
        "Jazz",
        "Latin",
        "Funk / Soul",
        "Folk, World, & Country"
      ],
      "styles": [
        "Bossa Nova",
        "MPB"
      ],
      "audio_file_album_art_url": "/uploads/album-covers/34127995-A1_6.jpg",
      "track_count": 11,
      "ownership": "owned",
      "label": "Odeon",
      "catalog_number": "VAMPI 317",
      "country": "Spain",
      "format": "Vinyl",
      "library_identifier": "LP-292"
    },
    {
      "release_id": "13608711",
      "friend_id": 6,
      "title": "Here Comes The Cowboy",
      "artist": "Mac Demarco",
      "year": "2019",
      "original_year": 2019,
      "genres": [
        "Rock"
      ],
      "styles": [
        "Indie Rock"
      ],
      "audio_file_album_art_url": "/uploads/album-covers/apple_13608711_6_cf04a9069911.jpg",
      "track_count": 13,
      "ownership": "wanted",
      "label": "Mac's Record Label",
      "catalog_number": "2812112621",
      "country": "UK, Europe & US",
      "format": "Vinyl",
      "library_identifier": "LP-164",
      "market": {
        "num_for_sale": 21,
        "lowest_price": 43.01,
        "currency": "USD",
        "repress_available": true,
        "deal": false,
        "checked_at": "2026-12-20T20:57:09.252Z"
      }
    },
    {
      "release_id": "5552990",
      "friend_id": 6,
      "title": "Salad Days",
      "artist": "Mac DeMarco",
      "year": "2014",
      "original_year": 2014,
      "genres": [
        "Rock"
      ],
      "styles": [
        "Indie Rock"
      ],
      "audio_file_album_art_url": "/uploads/album-covers/5552990-B51_6.jpg",
      "track_count": 12,
      "ownership": "passed",
      "label": "Captured Tracks",
      "catalog_number": "CT-193",
      "country": "US",
      "format": "Vinyl",
      "library_identifier": "LP-165"
    },
    {
      "release_id": "33735816",
      "friend_id": 6,
      "title": "Tercos",
      "artist": "Tercos",
      "year": "2025",
      "original_year": null,
      "genres": [
        "Latin"
      ],
      "styles": [
        "Cumbia"
      ],
      "audio_file_album_art_url": "/uploads/album-covers/33735816-A_6.jpg",
      "track_count": 2,
      "ownership": "wanted",
      "label": "Talacha",
      "catalog_number": "TLCH 013",
      "country": null,
      "format": "Vinyl",
      "library_identifier": "S-021"
    }
  ],
  "estimatedTotalHits": 4,
  "offset": 0,
  "limit": 10,
  "query": "Marcos"
}
"""#

    static let tracks = #"""
{
  "hits": [
    {
      "track_id": "34127995-B5",
      "friend_id": 6,
      "release_id": "34127995",
      "title": "O Cafona",
      "artist": "Marcos Valle",
      "album": "Garra",
      "year": "1971",
      "original_year": 1971,
      "album_ownership": "owned",
      "duration": "",
      "duration_seconds": 208,
      "position": "B5",
      "audio_file_album_art_url": "/uploads/album-covers/34127995-A1_6.jpg",
      "local_tags": "MPB, samba-soul, Brazilian funk-pop",
      "bpm": 178,
      "key": "F major",
      "key_confidence": null,
      "bpm_confidence": null,
      "library_identifier": "LP-292",
      "local_audio_url": "34127995-B5.m4a"
    },
    {
      "track_id": "13608711-A1",
      "friend_id": 6,
      "release_id": "13608711",
      "title": "Here Comes The Cowboy",
      "artist": "Mac Demarco",
      "album": "Here Comes The Cowboy",
      "year": "2019",
      "original_year": 2019,
      "album_ownership": "wanted",
      "duration": "",
      "duration_seconds": 180,
      "position": "A1",
      "audio_file_album_art_url": "/uploads/album-covers/apple_13608711_6_cf04a9069911.jpg",
      "local_tags": "Indie folk / Slowcore",
      "bpm": 114,
      "key": "G major",
      "key_confidence": null,
      "bpm_confidence": null,
      "library_identifier": "LP-164",
      "local_audio_url": "13608711-A1.m4a"
    },
    {
      "track_id": "34174441-D1",
      "friend_id": 6,
      "release_id": "34174441",
      "title": "Digital Cowboy",
      "artist": "Polyrhythmics",
      "album": "Live From The Get Down Volume One",
      "year": "2025",
      "original_year": 2025,
      "album_ownership": "owned",
      "duration": "",
      "duration_seconds": 371,
      "position": "D1",
      "audio_file_album_art_url": "/uploads/album-covers/apple_34174441_6_65660a8fe11c.jpg",
      "local_tags": null,
      "bpm": 163,
      "key": "Eb minor",
      "key_confidence": 0.596,
      "bpm_confidence": 0.144,
      "library_identifier": null,
      "local_audio_url": "34174441-D1.m4a"
    },
    {
      "track_id": "9012373-B2",
      "friend_id": 2,
      "release_id": "9012373",
      "title": "Destinazione Sud",
      "artist": "Narco Marco",
      "album": "Untitled",
      "year": "2016",
      "original_year": null,
      "album_ownership": "owned",
      "duration": "",
      "duration_seconds": 0,
      "position": "B2",
      "audio_file_album_art_url": null,
      "local_tags": null,
      "bpm": null,
      "key": null,
      "key_confidence": null,
      "bpm_confidence": null,
      "library_identifier": null,
      "local_audio_url": null
    }
  ]
}
"""#
}
