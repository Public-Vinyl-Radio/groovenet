"use client";
import React from "react";
import {
  Box,
  Button,
  Field,
  Flex,
  Image,
  Input,
  Link,
  RadioGroup,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@chakra-ui/react";
import type {
  ArtistAbout as About,
  ArtistImage,
  ArtistImageChoice,
  ArtistWikipedia,
} from "@groovenet/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { DiscogsNoteSegment } from "./DiscogsNoteSegment";
import RetroDialog from "./ui/RetroDialog";
import {
  chooseArtistImage,
  updateArtistBio,
  updateArtistWikipedia,
  uploadArtistImage,
} from "@/services/internalApi/artists";
import { queryKeys } from "@/lib/queryKeys";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;
const SOURCE_LABEL: Record<ArtistImage["source"], string> = {
  discogs: "Discogs",
  commons: "Wikimedia Commons",
  manual: "Uploaded",
};

function DiscogsSource({ url, image = false }: { url: string | null; image?: boolean }) {
  if (!url) return null;
  return (
    <Text fontSize="xs" color="fg.muted">
      <Link href={url} {...external} title="Data provided by Discogs">
        From Discogs
      </Link>
      {" · "}
      <Link
        href={
          image
            ? "https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use"
            : "https://creativecommons.org/publicdomain/zero/1.0/"
        }
        {...external}
      >
        {image ? "Image terms" : "CC0"}
      </Link>
    </Text>
  );
}

const Edited = () => (
  <Text fontSize="xs" color="fg.muted">
    Edited
  </Text>
);

/** Commons photos always show author, licence and file page (#1333). */
function CommonsCredit({ image }: { image: ArtistImage }) {
  return (
    <Text fontSize="xs" color="fg.muted" overflowWrap="anywhere">
      Photo{image.author ? `: ${image.author}` : ""}
      {" · "}
      {image.license_url ? (
        <Link href={image.license_url} {...external}>
          {image.license}
        </Link>
      ) : (
        image.license
      )}
      {" · "}
      {image.file_page_url ? (
        <Link href={image.file_page_url} {...external}>
          Wikimedia Commons
        </Link>
      ) : (
        "Wikimedia Commons"
      )}
    </Text>
  );
}

function ImageCredit({ image, discogsUrl }: { image: ArtistImage; discogsUrl: string | null }) {
  if (image.source === "manual") return <Edited />;
  if (image.source === "commons") return <CommonsCredit image={image} />;
  return <DiscogsSource image url={discogsUrl} />;
}

function Clamped({ text, children }: { text: string; children: React.ReactNode }) {
  const [expanded, setExpanded] = React.useState(false);
  const long = text.length > 500;
  return (
    <>
      <Text
        whiteSpace="pre-wrap"
        overflowWrap="anywhere"
        lineHeight="24px"
        lineClamp={long && !expanded ? 5 : undefined}
      >
        {children}
      </Text>
      {long && (
        <Button alignSelf="start" variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "More"}
        </Button>
      )}
    </>
  );
}

/** Wikipedia text is CC BY-SA: the article, its revision and the licence travel with it. */
function WikipediaSummary({ wikipedia }: { wikipedia: ArtistWikipedia }) {
  const revision = `https://${wikipedia.lang}.wikipedia.org/w/index.php?oldid=${wikipedia.revision_id}`;
  return (
    <Stack gap={2} data-testid="artist-wikipedia">
      <Clamped text={wikipedia.extract}>{wikipedia.extract}</Clamped>
      <Text fontSize="xs" color="fg.muted" overflowWrap="anywhere">
        From Wikipedia:{" "}
        <Link href={wikipedia.article_url} {...external}>
          {wikipedia.title}
        </Link>{" "}
        (
        <Link href={revision} {...external}>
          this revision
        </Link>
        ) ·{" "}
        <Link href={wikipedia.license_url} {...external}>
          {wikipedia.license}
        </Link>
      </Text>
    </Stack>
  );
}

/** Bandcamp is a link only: nothing is fetched from it. IDs show only when confident. */
function ArtistLinks({ about }: { about: About }) {
  const ids = (about.external_ids ?? []).filter(
    (id) => id.confident && id.url && id.source !== "wikipedia",
  );
  const links = [
    ...(about.bandcamp_url ? [{ label: "Bandcamp", href: about.bandcamp_url }] : []),
    ...ids.map((id) => ({
      label: id.source === "wikidata" ? "Wikidata" : "MusicBrainz",
      href: id.url!,
    })),
  ];
  if (!links.length) return null;
  return (
    <Flex gap={3} wrap="wrap" fontSize="sm" data-testid="artist-links">
      {links.map((link) => (
        <Link key={link.label} href={link.href} {...external}>
          {link.label}
        </Link>
      ))}
    </Flex>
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
  const [editing, setEditing] = React.useState(false);
  const [bio, setBio] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [choice, setChoice] = React.useState<ArtistImageChoice | "auto">("auto");
  const [wikiShown, setWikiShown] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const cache = useQueryClient();
  const images = about?.images ?? [];
  const image: ArtistImage | null =
    about?.image ??
    (about?.image_url && about.image_source
      ? {
          source: about.image_source,
          url: about.image_url,
          author: null,
          license: null,
          license_url: null,
          file_page_url: null,
        }
      : null);
  const wikipedia = about?.wikipedia ?? null;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (file) await uploadArtistImage(slug, file);
      else if (choice !== (about?.image_choice ?? "auto"))
        await chooseArtistImage(slug, choice === "auto" ? null : choice);
      if (bio !== (about?.bio ?? "")) await updateArtistBio(slug, bio);
      if (wikipedia && wikiShown === wikipedia.hidden)
        await updateArtistWikipedia(slug, !wikiShown);
      await cache.invalidateQueries({ queryKey: queryKeys.artistPage(slug, friendId) });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save artist");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Flex direction={{ base: "column", md: "row" }} gap={5} align="start">
        {image && (
          <Stack gap={1} flexShrink={0} w={{ base: "full", md: "220px" }} maxW="320px">
            <Image
              src={image.url}
              alt={name}
              w="full"
              maxH="320px"
              objectFit="contain"
              objectPosition="left"
              borderWidth="outline"
              borderColor="border.ink"
              borderRadius="md"
            />
            <ImageCredit image={image} discogsUrl={about?.discogs_url ?? null} />
          </Stack>
        )}
        <Stack gap={4} flex={1} minW={0}>
          {about?.bio && (
            <Stack gap={2}>
              <Clamped text={about.bio}>
                {about.bio_segments.map((segment, i) => (
                  <DiscogsNoteSegment key={i} segment={segment} />
                ))}
              </Clamped>
              {about.bio_source === "manual" ? (
                <Edited />
              ) : (
                <DiscogsSource url={about.discogs_url} />
              )}
            </Stack>
          )}
          {wikipedia && !wikipedia.hidden && <WikipediaSummary wikipedia={wikipedia} />}
          {about && <ArtistLinks about={about} />}
          <Button
            alignSelf="start"
            variant="ghost"
            size="sm"
            onClick={() => {
              setBio(about?.bio ?? "");
              setFile(null);
              setChoice(about?.image_choice ?? "auto");
              setWikiShown(!wikipedia?.hidden);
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
          {images.length > 0 && (
            <Box role="group" aria-labelledby="artist-image-choice-label">
              <Text id="artist-image-choice-label" fontWeight="semibold" mb={2}>
                Image
              </Text>
              <RadioGroup.Root
                value={choice}
                onValueChange={(details) =>
                  setChoice((details.value ?? "auto") as ArtistImageChoice | "auto")
                }
                disabled={!!file}
              >
                <Flex gap={3} wrap="wrap">
                  {images.map((option) => (
                    <RadioGroup.Item key={option.source} value={option.source} alignItems="start">
                      <RadioGroup.ItemHiddenInput />
                      <RadioGroup.ItemIndicator />
                      <Stack gap={1}>
                        <Image
                          src={option.url}
                          alt=""
                          boxSize="72px"
                          objectFit="cover"
                          borderWidth="rule"
                          borderColor="border"
                        />
                        <RadioGroup.ItemText fontSize="sm">
                          {SOURCE_LABEL[option.source]}
                        </RadioGroup.ItemText>
                      </Stack>
                    </RadioGroup.Item>
                  ))}
                  <RadioGroup.Item value="auto">
                    <RadioGroup.ItemHiddenInput />
                    <RadioGroup.ItemIndicator />
                    <RadioGroup.ItemText fontSize="sm">Automatic</RadioGroup.ItemText>
                  </RadioGroup.Item>
                  <RadioGroup.Item value="none">
                    <RadioGroup.ItemHiddenInput />
                    <RadioGroup.ItemIndicator />
                    <RadioGroup.ItemText fontSize="sm">No image</RadioGroup.ItemText>
                  </RadioGroup.Item>
                </Flex>
              </RadioGroup.Root>
              <Text fontSize="xs" color="fg.muted" mt={1}>
                Automatic shows your upload, then Discogs, then Wikimedia Commons.
              </Text>
            </Box>
          )}
          <Field.Root>
            <Field.Label htmlFor="artist-image">
              {images.some((i) => i.source === "manual") ? "Replace upload" : "Upload image"}
            </Field.Label>
            <Input
              id="artist-image"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <Text fontSize="xs" color="fg.muted">
              JPEG, PNG or WebP, up to 5MB. An upload becomes the shown image.
            </Text>
          </Field.Root>
          {wikipedia && (
            <Switch.Root
              size="sm"
              checked={wikiShown}
              onCheckedChange={(details) => setWikiShown(details.checked)}
            >
              <Switch.HiddenInput />
              <Switch.Control />
              <Switch.Label fontSize="sm">Show the Wikipedia summary</Switch.Label>
            </Switch.Root>
          )}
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
