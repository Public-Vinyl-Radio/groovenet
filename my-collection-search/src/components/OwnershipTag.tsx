"use client";

import React from "react";
import { MetaTag, StatusTag, type TagSize } from "@/components/ui/RoleTags";
import { OWNERSHIP_LABELS, type AlbumOwnership } from "@/lib/albumOwnership";

/**
 * An album's ownership (#1384): "Wanted" (on the Discogs wantlist, not in the
 * collection) as a plain meta tag, "Passed" (taken off the wantlist) as the
 * muted neutral status tag. Owned albums, and anything unknown, show nothing:
 * owning a record is the normal case and needs no badge.
 */
export function OwnershipTag({
  ownership,
  size = "sm",
}: {
  ownership: AlbumOwnership | null | undefined;
  size?: TagSize;
}) {
  if (ownership === "wanted") {
    return (
      <MetaTag size={size} whiteSpace="nowrap" data-testid="ownership-tag" title="On your wantlist">
        {OWNERSHIP_LABELS.wanted}
      </MetaTag>
    );
  }
  if (ownership === "passed") {
    return (
      <StatusTag
        tone="neutral"
        size={size}
        whiteSpace="nowrap"
        data-testid="ownership-tag"
        title="Taken off your wantlist"
      >
        {OWNERSHIP_LABELS.passed}
      </StatusTag>
    );
  }
  return null;
}
