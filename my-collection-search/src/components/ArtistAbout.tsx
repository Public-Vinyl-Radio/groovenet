"use client";
import React from "react";
import { Button, Field, Flex, Image, Input, Link, Stack, Text, Textarea } from "@chakra-ui/react";
import type { ArtistAbout as About } from "@groovenet/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { DiscogsNoteSegment } from "./DiscogsNoteSegment";
import RetroDialog from "./ui/RetroDialog";
import { updateArtistBio, uploadArtistImage } from "@/services/internalApi/artists";
import { queryKeys } from "@/lib/queryKeys";

function Source({
  source,
  url,
  image = false,
}: {
  source: About["bio_source"];
  url: string | null;
  image?: boolean;
}) {
  if (source === "manual")
    return (
      <Text fontSize="xs" color="fg.muted">
        Edited
      </Text>
    );
  if (source !== "discogs" || !url) return null;
  return (
    <Text fontSize="xs" color="fg.muted">
      <Link href={url} target="_blank" rel="noopener noreferrer" title="Data provided by Discogs">
        From Discogs
      </Link>
      {" · "}
      <Link
        href={
          image
            ? "https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use"
            : "https://creativecommons.org/publicdomain/zero/1.0/"
        }
        target="_blank"
        rel="noopener noreferrer"
      >
        {image ? "Image terms" : "CC0"}
      </Link>
    </Text>
  );
}
export default function ArtistAbout({
  about,
  name,
  slug,
  friendId,
}: {
  about?: About | null;
  name: string;
  slug: string;
  friendId?: number;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [bio, setBio] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const cache = useQueryClient();
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (file) await uploadArtistImage(slug, file);
      if (bio !== (about?.bio ?? "")) await updateArtistBio(slug, bio);
      await cache.invalidateQueries({ queryKey: queryKeys.artistPage(slug, friendId) });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save artist");
    } finally {
      setBusy(false);
    }
  };
  const long = (about?.bio?.length ?? 0) > 500;
  return (
    <>
      <Flex direction={{ base: "column", md: "row" }} gap={5} align="start">
        {about?.image_url && (
          <Stack gap={1} flexShrink={0} w={{ base: "full", md: "220px" }} maxW="320px">
            <Image
              src={about.image_url}
              alt={name}
              w="full"
              maxH="320px"
              objectFit="contain"
              objectPosition="left"
              borderWidth="outline"
              borderColor="border.ink"
              borderRadius="md"
            />
            <Source image source={about.image_source} url={about.discogs_url} />
          </Stack>
        )}
        <Stack gap={2} flex={1} minW={0}>
          {about?.bio && (
            <>
              <Text
                whiteSpace="pre-wrap"
                overflowWrap="anywhere"
                lineHeight="24px"
                lineClamp={long && !expanded ? 5 : undefined}
              >
                {about.bio_segments.map((segment, i) => (
                  <DiscogsNoteSegment key={i} segment={segment} />
                ))}
              </Text>
              {long && (
                <Button
                  alignSelf="start"
                  variant="ghost"
                  size="sm"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? "Show less" : "More"}
                </Button>
              )}
              <Source source={about.bio_source} url={about.discogs_url} />
            </>
          )}
          <Button
            alignSelf="start"
            variant="ghost"
            size="sm"
            onClick={() => {
              setBio(about?.bio ?? "");
              setFile(null);
              setError(null);
              setEditing(true);
            }}
          >
            Edit artist
          </Button>
        </Stack>
      </Flex>
      <RetroDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit artist"
        maxW="xl"
        dismissible={!busy}
        footer={
          <Button loading={busy} onClick={() => void save()}>
            Save
          </Button>
        }
      >
        <Stack gap={4}>
          <Field.Root>
            <Field.Label htmlFor="artist-bio">Bio</Field.Label>
            <Textarea
              id="artist-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={20000}
              rows={8}
              fontSize="md"
            />
          </Field.Root>
          <Field.Root>
            <Field.Label htmlFor="artist-image">
              {about?.image_url ? "Replace image" : "Upload image"}
            </Field.Label>
            <Input
              id="artist-image"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <Text fontSize="xs" color="fg.muted">
              JPEG, PNG or WebP, up to 5MB.
            </Text>
          </Field.Root>
          {error && (
            <Text role="alert" color="fg.error">
              {error}
            </Text>
          )}
        </Stack>
      </RetroDialog>
    </>
  );
}
