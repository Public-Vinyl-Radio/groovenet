import Foundation

// Recorded from this repo's worktree stack: `GET /api/tracks/10213279-A2/audio-metadata?friend_id=6`
// (an Apple Music m4a) and an ffprobe of a FLAC from the same seed wrapped in the route's envelope
// (the seed's database rows point at m4a files, so the route itself cannot serve the FLAC).
// Reduced to the fields the app reads; the container tags (artist, title, copyright) are dropped.
enum AudioFileFixtures {
    static let m4a = #"""
{
  "track_id": "10213279-A2",
  "friend_id": 6,
  "local_audio_url": "10213279-A2.m4a",
  "has_embedded_cover": true,
  "probe": {
    "streams": [
      {
        "index": 0,
        "codec_name": "aac",
        "codec_long_name": "AAC (Advanced Audio Coding)",
        "profile": "LC",
        "codec_type": "audio",
        "sample_fmt": "fltp",
        "sample_rate": "44100",
        "channels": 2,
        "channel_layout": "stereo",
        "bits_per_sample": 0,
        "bit_rate": "259125",
        "duration": "493.758209"
      },
      {
        "index": 1,
        "codec_name": "mjpeg",
        "codec_long_name": "Motion JPEG",
        "codec_type": "video",
        "bits_per_raw_sample": "8",
        "duration": "493.758211"
      }
    ],
    "format": {
      "filename": "/app/audio/10213279-A2.m4a",
      "format_name": "mov,mp4,m4a,3gp,3g2,mj2",
      "format_long_name": "QuickTime / MOV",
      "duration": "493.758209",
      "size": "16553780",
      "bit_rate": "268208"
    }
  }
}
"""#

    static let flac = #"""
{
  "track_id": "6696223-D4",
  "friend_id": 6,
  "local_audio_url": "6696223-D4.flac",
  "has_embedded_cover": false,
  "probe": {
    "streams": [
      {
        "index": 0,
        "codec_name": "flac",
        "codec_long_name": "FLAC (Free Lossless Audio Codec)",
        "codec_type": "audio",
        "sample_fmt": "s32",
        "sample_rate": "96000",
        "channels": 2,
        "channel_layout": "stereo",
        "bits_per_sample": 0,
        "bits_per_raw_sample": "24",
        "duration": "264.630083"
      },
      {
        "index": 1,
        "codec_name": "mjpeg",
        "codec_long_name": "Motion JPEG",
        "profile": "Baseline",
        "codec_type": "video",
        "bits_per_raw_sample": "8",
        "duration": "264.630078"
      }
    ],
    "format": {
      "filename": "/app/audio/6696223-D4.flac",
      "format_name": "flac",
      "format_long_name": "raw FLAC",
      "duration": "264.630083",
      "size": "107018290",
      "bit_rate": "3235256"
    }
  }
}
"""#
}
