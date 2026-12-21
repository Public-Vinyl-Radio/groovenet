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
  VisuallyHidden,
} from "@chakra-ui/react";
import type { ArtistAbout as About, ArtistImage, ArtistImageChoice } from "@groovenet/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { DiscogsNoteSegment } from "./DiscogsNoteSegment";
import WikipediaSummary, { Clamped } from "./WikipediaSummary";
import FormDialog from "./ui/FormDialog";
import { buttonLabel } from "./settings/libraryStyles";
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
  manual: "Your upload",
};

/** A selectable image choice: the picture on top, the radio and its label under it. */
function ImageCard({
  value,
  label,
  children,
}: {
  value: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <RadioGroup.Item
      value={value}
      display="flex"
      flexDirection="column"
      alignItems="stretch"
      gap={2}
      p={2}
      cursor="pointer"
      borderWidth="outline"
      borderColor="border"
      borderRadius="md"
      bg="bg"
      _checked={{
        borderColor: "border.ink",
        boxShadow: "0 0 0 1px var(--chakra-colors-border-ink)",
      }}
      _disabled={{ opacity: 0.5, cursor: "not-allowed" }}
    >
      <Box aspectRatio={1} overflow="hidden" borderRadius="sm" bg="bg.muted">
        {children}
      </Box>
      <Flex align="center" gap={2} minW={0}>
        <RadioGroup.ItemHiddenInput />
        <RadioGroup.ItemIndicator />
        <RadioGroup.ItemText fontSize="sm" lineHeight="18px" minW={0}>
          {label}
        </RadioGroup.ItemText>
      </Flex>
    </RadioGroup.Item>
  );
}

/** The tile for a choice that has no picture (Automatic, No image). */
function PlaceholderTile({ glyph }: { glyph: string }) {
  return (
    <Flex
      w="full"
      h="full"
      align="center"
      justify="center"
      fontFamily="label"
      fontSize="2xl"
      color="fg.muted"
      aria-hidden="true"
    >
      {glyph}
    </Flex>
  );
}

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
  const bioRef = React.useRef<HTMLTextAreaElement>(null);
  // A small preview of the chosen upload, released when it changes or the form closes.
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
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
  const uploadLabel = images.some((i) => i.source === "manual") ? "Replace upload" : "Upload image";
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
          {wikipedia && !wikipedia.hidden && (
            <WikipediaSummary wikipedia={wikipedia} testId="artist-wikipedia" />
          )}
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
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit artist"
        maxW="xl"
        busy={busy}
        primary={{ label: "Save", onClick: () => void save() }}
        initialFocusEl={() => bioRef.current}
      >
        <Field.Root>
          <Field.Label htmlFor="artist-bio">Bio</Field.Label>
          <Textarea
            ref={bioRef}
            id="artist-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={20000}
            fontFamily="body"
            fontSize="md"
            lineHeight="24px"
            h="192px"
            resize="none"
            overflowY="auto"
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
              <Box
                display="grid"
                gap={3}
                gridTemplateColumns={{
                  base: "repeat(2, minmax(0, 1fr))",
                  md: "repeat(auto-fill, minmax(120px, 1fr))",
                }}
              >
                {images.map((option) => (
                  <ImageCard
                    key={option.source}
                    value={option.source}
                    label={SOURCE_LABEL[option.source]}
                  >
                    <Image src={option.url} alt="" w="full" h="full" objectFit="cover" />
                  </ImageCard>
                ))}
                <ImageCard value="auto" label="Automatic">
                  <PlaceholderTile glyph="A" />
                </ImageCard>
                <ImageCard value="none" label="No image">
                  <PlaceholderTile glyph="∅" />
                </ImageCard>
              </Box>
            </RadioGroup.Root>
            <Text fontSize="xs" color="fg.muted" mt={2}>
              Automatic shows your upload, then Discogs, then Wikimedia Commons.
            </Text>
          </Box>
        )}
        <Field.Root>
          <Field.Label>{uploadLabel}</Field.Label>
          <Flex align="center" gap={3} w="full" minW={0}>
            <Button asChild variant="outline" h="44px" {...buttonLabel} cursor="pointer">
              <label htmlFor="artist-image">{file ? "Choose another" : "Choose image"}</label>
            </Button>
            <VisuallyHidden>
              <input
                id="artist-image"
                aria-label={uploadLabel}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </VisuallyHidden>
            {file && previewUrl && (
              <Image
                src={previewUrl}
                alt=""
                boxSize="44px"
                objectFit="cover"
                borderWidth="rule"
                borderColor="border"
                borderRadius="sm"
                flexShrink={0}
              />
            )}
            <Text fontSize="sm" color={file ? "fg" : "fg.muted"} truncate minW={0}>
              {file ? file.name : "No file chosen"}
            </Text>
          </Flex>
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
      </FormDialog>
    </>
  );
}
