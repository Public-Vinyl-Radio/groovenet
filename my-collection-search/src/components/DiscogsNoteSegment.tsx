import NextLink from "next/link";
import { Link } from "@chakra-ui/react";
import type { AlbumNoteSegment } from "@groovenet/contracts";

export function DiscogsNoteSegment({ segment }: { segment: AlbumNoteSegment }) {
  if (!segment.href) return <>{segment.text}</>;
  if (segment.internal) {
    return (
      <Link asChild color="fg" textDecoration="underline">
        <NextLink href={segment.href}>{segment.text}</NextLink>
      </Link>
    );
  }
  return (
    <Link
      href={segment.href}
      target="_blank"
      rel="noopener noreferrer"
      color="fg"
      textDecoration="underline"
    >
      {segment.text}
    </Link>
  );
}
