import { RATE_LIMIT_POLICIES, withRateLimit } from "@/server/security/rateLimit";
import { NextResponse } from "next/server";
import { outboundFetch } from "@/server/telemetry/outbound";
import { decodeHtmlEntities, parseIsoDuration, parseTopicAlbum } from "@/lib/youtubeVideo";

type YouTubeSearchItem = {
  id: { videoId: string };
  snippet: {
    title: string;
    description?: string;
    channelTitle: string;
    thumbnails?: {
      default?: { url: string };
    };
  };
};

/**
 * Durations for the search's ids, in one `videos.list` call. The duration is a
 * nicety, so any failure here yields no durations rather than a failed search.
 */
async function fetchDurations(
  ids: string[],
  apiKey: string,
  request: Request,
): Promise<Map<string, number>> {
  const durations = new Map<string, number>();
  if (ids.length === 0) return durations;
  try {
    // videos.list costs 1 quota unit.
    const res = await outboundFetch(
      { provider: "youtube", op: "videos.list", request, units: 1 },
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(
        ",",
      )}&key=${apiKey}`,
    );
    if (!res.ok) return durations;
    const data = await res.json();
    for (const item of data.items ?? []) {
      const seconds = parseIsoDuration(item?.contentDetails?.duration);
      if (item?.id && seconds) durations.set(item.id, seconds);
    }
  } catch (error) {
    console.error("Error fetching YouTube durations:", error);
  }
  return durations;
}

async function handlePost(req: Request) {
  try {
    const { title, artist } = await req.json();
    const query = [title, artist].filter(Boolean).join(" ");
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "Missing YOUTUBE_API_KEY env variable" }, { status: 500 });
    }
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${encodeURIComponent(
      query,
    )}&key=${apiKey}`;
    // search.list costs 100 quota units.
    const res = await outboundFetch(
      { provider: "youtube", op: "search.list", request: req, units: 100 },
      url,
    );
    const data = await res.json();

    const items: YouTubeSearchItem[] = data.items || [];
    const durations = await fetchDurations(
      items.map((item) => item.id.videoId),
      apiKey,
      req,
    );
    const videos = items.map((item) => ({
      id: item.id.videoId,
      album: parseTopicAlbum(item.snippet.description),
      duration: durations.get(item.id.videoId),
      title: decodeHtmlEntities(item.snippet.title),
      url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
      channel: decodeHtmlEntities(item.snippet.channelTitle),
      thumbnail: item.snippet.thumbnails?.default?.url,
    }));
    return NextResponse.json({ results: videos });
  } catch (error) {
    console.error("Error searching YouTube:", error);
    return NextResponse.json({ error: "YouTube search failed" }, { status: 500 });
  }
}

export const POST = withRateLimit(RATE_LIMIT_POLICIES.paidApi, handlePost);
