"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Button, Checkbox, Link, Stack, Text } from "@chakra-ui/react";
import type {
  AlbumBandcamp,
  AlbumBandcampPackage,
  AlbumMarket,
  AlbumMarketPressing,
} from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { MetaTag, StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import {
  useAlbumMarketQuery,
  useDecideAlbumBandcamp,
  useRefreshAlbumBandcamp,
  useRefreshAlbumMarket,
} from "@/hooks/useAlbumMarket";
import { useWantOtherPressing } from "@/hooks/useWantlist";
import { useLibrariesQuery } from "@/hooks/useLibraries";
import { addToast, wantlistActionFor } from "@/components/album-detail/WantlistActions";
import { useHousehold } from "@/providers/HouseholdProvider";
import { useDisplayTimeZone } from "@/providers/DisplayTimeZoneProvider";
import { formatMarketPrice } from "@/lib/albumMarket";

/** The anchor for the section: `/albums/<id>?friend_id=<n>#where-to-buy`. */
export const WHERE_TO_BUY_ANCHOR = "where-to-buy";

const rowGrid = {
  display: "grid",
  gridTemplateColumns: { base: "1fr", md: "minmax(120px, 180px) 1fr" },
  columnGap: 4,
  rowGap: { base: 0.5, md: 0 },
  fontSize: "sm",
  lineHeight: "20px",
} as const;

/**
 * One place that sells the record. The panel is a list of these: Discogs is
 * the first, and another provider (Bandcamp, #1397) is one more
 * `<MarketProviderRow>` beside it, with its own lines, checked-at time and
 * refresh. Nothing else in the panel knows which providers exist.
 */
export function MarketProviderRow({
  name,
  meta,
  children,
  action,
}: {
  name: string;
  /** Right of the name: when it was last checked. */
  meta?: React.ReactNode;
  children: React.ReactNode;
  /** The provider's own refresh button. */
  action?: React.ReactNode;
}) {
  return (
    <Box
      px={{ base: 3, md: 4 }}
      py={3}
      borderTopWidth="rule"
      borderColor="border"
      _first={{ borderTopWidth: 0 }}
      data-testid="market-provider"
      data-provider={name}
    >
      <Box display="flex" alignItems="center" justifyContent="space-between" gap={3} mb={2}>
        <SectionLabel variant="overline" level={3}>
          {name}
        </SectionLabel>
        <Box display="flex" alignItems="center" gap={3} minW={0}>
          {meta ? (
            <Text fontSize="xs" color="fg.muted" fontFamily="mono">
              {meta}
            </Text>
          ) : null}
          {action}
        </Box>
      </Box>
      {children}
    </Box>
  );
}

const pressingName = (p: AlbumMarketPressing) =>
  [p.year, p.label, p.country].filter(Boolean).join(" · ") || `Release ${p.release_id}`;

function priceLine(p: AlbumMarketPressing): string {
  if (p.num_for_sale <= 0 || p.lowest_price == null) return "None for sale";
  return `${p.num_for_sale} for sale from ${formatMarketPrice(p.lowest_price, p.currency)}`;
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      color="fg"
      textDecoration="underline"
    >
      {children}
    </Link>
  );
}

function ThisPressing({ data, p }: { data: AlbumMarket; p: AlbumMarketPressing }) {
  return (
    <Box {...rowGrid} data-testid="market-this-pressing">
      <Text color="fg.muted">This pressing</Text>
      <Text>
        {priceLine(p)}
        {data.suggested_vg_plus != null && (
          <Text as="span" color="fg.muted">
            {" "}
            · VG+ usually {formatMarketPrice(data.suggested_vg_plus, data.suggested_currency)}
          </Text>
        )}{" "}
        {data.deal && (
          <StatusTag tone="success" size="sm">
            Deal
          </StatusTag>
        )}{" "}
        <ExternalLink href={p.sell_url}>On Discogs</ExternalLink>
      </Text>
    </Box>
  );
}

/** What "Want this pressing" does (#1416); present only where the owner can write the wantlist. */
export type WantPressing = {
  onWant: (pressing: AlbumMarketPressing, removeCurrent: boolean) => void;
  busy?: boolean;
};

function CheapestOther({ data, want }: { data: AlbumMarket; want?: WantPressing }) {
  const [removeCurrent, setRemoveCurrent] = React.useState(false);
  const p = data.cheapest_other;
  if (!p) return null;
  return (
    <Box {...rowGrid} data-testid="market-cheapest-other">
      <Text color="fg.muted">Cheapest other pressing</Text>
      <Box>
        <Text>
          {pressingName(p)} · {priceLine(p)}{" "}
          {data.repress_available && (
            <MetaTag size="sm" whiteSpace="nowrap">
              Repress available
            </MetaTag>
          )}{" "}
          <ExternalLink href={p.sell_url}>On Discogs</ExternalLink>
        </Text>
        {want && (
          <Box display="flex" alignItems="center" flexWrap="wrap" gap={3} mt={2}>
            <Button
              size="xs"
              variant="outline"
              disabled={want.busy}
              onClick={() => want.onWant(p, removeCurrent)}
            >
              Want this pressing
            </Button>
            <Checkbox.Root
              size="sm"
              checked={removeCurrent}
              onCheckedChange={(e) => setRemoveCurrent(e.checked === true)}
            >
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label>Also remove the current want</Checkbox.Label>
            </Checkbox.Root>
          </Box>
        )}
      </Box>
    </Box>
  );
}

/** "Checked 12 Nov 2026", or why there is nothing yet. */
export function checkedLabel(data: AlbumMarket, timeZone: string): string {
  if (data.refreshing) return "Checking…";
  if (!data.checked_at) return "Not checked yet";
  return `Checked ${new Date(data.checked_at).toLocaleDateString([], { dateStyle: "medium", timeZone })}`;
}

/** Bandcamp says "only N left" for a few; a bigger number is not worth a line. */
export const LOW_STOCK = 10;

function packageLine(p: AlbumBandcampPackage): string {
  const price = p.price != null ? formatMarketPrice(p.price, p.currency) : "no price";
  const stock = p.sold_out
    ? "sold out"
    : p.quantity != null && p.quantity <= LOW_STOCK
      ? `in stock · ${p.quantity} left`
      : "in stock";
  return `${p.title}: ${price} · ${stock}`;
}

function digitalLine(b: AlbumBandcamp): string | null {
  if (!b.digital) return null;
  if (!b.digital.available) return "Digital not for sale";
  if (b.digital.free) return "Digital free";
  return b.digital.price != null
    ? `Digital ${formatMarketPrice(b.digital.price, b.digital.currency)}`
    : "Digital for sale";
}

/**
 * The Bandcamp provider row (#1397): an unofficial lookup, so it is the one
 * row allowed to say "unavailable" without anything else in the panel changing.
 * `matched` shows price and stock, `possible` only a link to check.
 */
export function BandcampRow({
  data,
  timeZone,
  isOwner,
  onRefresh,
  onDecide,
  busy,
}: {
  data: AlbumBandcamp;
  timeZone: string;
  isOwner: boolean;
  onRefresh: () => void;
  onDecide: (decision: "confirm" | "reject") => void;
  busy?: boolean;
}) {
  const meta = data.refreshing
    ? "Checking…"
    : data.checked_at
      ? `Checked ${new Date(data.checked_at).toLocaleDateString([], { dateStyle: "medium", timeZone })}`
      : "Not checked yet";
  const digital = digitalLine(data);
  return (
    <MarketProviderRow
      name="Bandcamp"
      meta={meta}
      action={
        <Button size="xs" variant="outline" onClick={onRefresh} disabled={busy || data.refreshing}>
          Refresh
        </Button>
      }
    >
      <Stack gap={1} data-testid="bandcamp-row" data-state={data.state}>
        {data.state === "unavailable" && (
          <Text fontSize="sm" color="fg.muted">
            Bandcamp lookup unavailable. It reads Bandcamp&apos;s own pages, which can change; the
            Discogs prices above are not affected.
          </Text>
        )}
        {data.state === "not_checked" && (
          <Text fontSize="sm" color="fg.muted">
            {data.refreshing
              ? "Looking on Bandcamp…"
              : "Not looked up yet. It is checked weekly, or press Refresh."}
          </Text>
        )}
        {data.state === "none" && (
          <Text fontSize="sm" color="fg.muted">
            Not found on Bandcamp.
          </Text>
        )}
        {data.state === "possible" && data.url && (
          <Text fontSize="sm">
            Possible match on Bandcamp, check:{" "}
            <ExternalLink href={data.url}>
              {data.title} · {data.artist}
            </ExternalLink>
          </Text>
        )}
        {data.state === "matched" && (
          <>
            {data.vinyl.map((p, i) => (
              <Box {...rowGrid} key={`${p.title}-${i}`} data-testid="bandcamp-package">
                <Text color="fg.muted">{i === 0 ? "Vinyl" : ""}</Text>
                <Text>{packageLine(p)}</Text>
              </Box>
            ))}
            {data.vinyl.length === 0 && (
              <Box {...rowGrid}>
                <Text color="fg.muted">Vinyl</Text>
                <Text>
                  {data.packages_known ? "No vinyl listed" : "Package details not available"}
                </Text>
              </Box>
            )}
            {digital && (
              <Box {...rowGrid}>
                <Text color="fg.muted">Digital</Text>
                <Text>{digital.replace(/^Digital /, "")}</Text>
              </Box>
            )}
            <Text fontSize="sm">
              {data.vinyl_in_stock && (
                <>
                  <MetaTag size="sm" whiteSpace="nowrap" data-testid="bandcamp-badge">
                    On Bandcamp
                  </MetaTag>{" "}
                </>
              )}
              {data.url && <ExternalLink href={data.url}>On Bandcamp</ExternalLink>}
              {data.label && (
                <Text as="span" color="fg.muted">
                  {" "}
                  · {data.label}
                </Text>
              )}
            </Text>
          </>
        )}
        {isOwner && (data.state === "possible" || data.state === "matched") && (
          <Box display="flex" gap={2} mt={1}>
            {!data.confirmed && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => onDecide("confirm")}
              >
                Confirm match
              </Button>
            )}
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onDecide("reject")}>
              Not this album
            </Button>
          </Box>
        )}
        <Text fontSize="xs" color="fg.muted">
          Unofficial: read from Bandcamp&apos;s own pages.
        </Text>
      </Stack>
    </MarketProviderRow>
  );
}

/** The panel from loaded data. Only a wanted album has one. */
export function WhereToBuyView({
  data,
  timeZone,
  onRefresh,
  refreshDisabled,
  isOwner = false,
  onRefreshBandcamp = () => {},
  onDecideBandcamp = () => {},
  bandcampBusy,
  wantPressing,
}: {
  data: AlbumMarket | null | undefined;
  timeZone: string;
  onRefresh: () => void;
  refreshDisabled?: boolean;
  isOwner?: boolean;
  onRefreshBandcamp?: () => void;
  onDecideBandcamp?: (decision: "confirm" | "reject") => void;
  bandcampBusy?: boolean;
  /** "Want this pressing" on the other pressing's row; omitted when the viewer can't write the wantlist. */
  wantPressing?: WantPressing;
}) {
  if (!data || !data.wanted) return null;
  // The panel is for whichever providers the library switched on.
  if (!data.enabled && !data.bandcamp.enabled) {
    return (
      <Stack
        as="section"
        gap={3}
        id={WHERE_TO_BUY_ANCHOR}
        scrollMarginTop="calc(var(--header-h, 52px) + 16px)"
        aria-labelledby="where-to-buy-heading"
      >
        <SectionHeading id="where-to-buy-heading" minH="36px">
          Where to buy
        </SectionHeading>
        <Box
          borderWidth="outline"
          borderColor="border.ink"
          boxShadow="md"
          borderRadius="md"
          overflow="clip"
        >
          <Box px={{ base: 3, md: 4 }} py={3} fontSize="sm" color="fg.muted">
            Price tracking is off for this library. Turn on Track Discogs prices (or the unofficial
            Bandcamp lookup) in{" "}
            <Link asChild color="fg" textDecoration="underline">
              <NextLink href="/settings/libraries">Settings → Libraries</NextLink>
            </Link>
            .
          </Box>
        </Box>
      </Stack>
    );
  }
  const lead = data.cheapest_other_first;
  return (
    <Stack
      as="section"
      gap={3}
      id={WHERE_TO_BUY_ANCHOR}
      scrollMarginTop="calc(var(--header-h, 52px) + 16px)"
      aria-labelledby="where-to-buy-heading"
    >
      <SectionHeading id="where-to-buy-heading" minH="36px">
        Where to buy
      </SectionHeading>
      <Box
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
      >
        {data.enabled && (
          <MarketProviderRow
            name="Discogs"
            meta={checkedLabel(data, timeZone)}
            action={
              <Button
                size="xs"
                variant="outline"
                onClick={onRefresh}
                disabled={refreshDisabled || data.refreshing}
              >
                Refresh
              </Button>
            }
          >
            {data.this_pressing ? (
              <Stack gap={{ base: 2, md: 1 }}>
                {lead ? (
                  <CheapestOther data={data} want={wantPressing} />
                ) : (
                  <ThisPressing data={data} p={data.this_pressing} />
                )}
                {lead ? (
                  <ThisPressing data={data} p={data.this_pressing} />
                ) : (
                  <CheapestOther data={data} want={wantPressing} />
                )}
                {data.master_sell_url && (
                  <Box {...rowGrid}>
                    <Text color="fg.muted">All vinyl pressings</Text>
                    <Text>
                      <ExternalLink href={data.master_sell_url}>
                        Browse {data.pressings_checked} on Discogs
                      </ExternalLink>
                    </Text>
                  </Box>
                )}
                <Text fontSize="xs" color="fg.muted">
                  Lowest price ignores condition and shipping.
                </Text>
              </Stack>
            ) : (
              <Text fontSize="sm" color="fg.muted">
                {data.refreshing
                  ? "Looking up prices on Discogs…"
                  : "No prices yet. They are checked weekly, or press Refresh."}
              </Text>
            )}
          </MarketProviderRow>
        )}
        {data.bandcamp.enabled && (
          <BandcampRow
            data={data.bandcamp}
            timeZone={timeZone}
            isOwner={isOwner}
            onRefresh={onRefreshBandcamp}
            onDecide={onDecideBandcamp}
            busy={bandcampBusy}
          />
        )}
      </Box>
    </Stack>
  );
}

/** "Where to buy" on a wanted album's page (#1396). */
export default function WhereToBuy({
  releaseId,
  friendId,
  wanted,
}: {
  releaseId: string;
  friendId: number;
  wanted: boolean;
}) {
  const { data } = useAlbumMarketQuery(releaseId, friendId, wanted);
  const refresh = useRefreshAlbumMarket(releaseId, friendId);
  const refreshBandcamp = useRefreshAlbumBandcamp(releaseId, friendId);
  const decide = useDecideAlbumBandcamp(releaseId, friendId);
  const { data: household } = useHousehold();
  const { data: libraries } = useLibrariesQuery();
  const wantOther = useWantOtherPressing();
  const library = libraries?.results.find((l) => l.id === friendId);
  const canWrite =
    wantlistActionFor({
      isOwnerProfile: Boolean(household?.current?.is_owner),
      isAccountLibrary: library ? library.is_account : null,
      ownership: "wanted",
    }) === "remove";
  const timeZone = useDisplayTimeZone();
  const fail = (title: string) => ({
    onError: (error: unknown) =>
      toaster.create({
        type: "error",
        title,
        description: error instanceof Error ? error.message : "Unknown error",
      }),
  });
  return (
    <WhereToBuyView
      data={data}
      timeZone={timeZone}
      isOwner={Boolean(household?.current?.is_owner)}
      bandcampBusy={refreshBandcamp.isPending || decide.isPending}
      wantPressing={
        canWrite
          ? {
              busy: wantOther.isPending,
              onWant: (pressing, removeCurrent) =>
                wantOther.mutate(
                  { releaseId: pressing.release_id, currentReleaseId: releaseId, removeCurrent },
                  {
                    onSuccess: (result) => toaster.create(addToast(result)),
                    onError: (error) =>
                      toaster.create({
                        type: "error",
                        title: "Couldn't update your wantlist",
                        description: error instanceof Error ? error.message : "Unknown error",
                      }),
                  },
                ),
            }
          : undefined
      }
      onRefreshBandcamp={() => refreshBandcamp.mutate(undefined, fail("Couldn't look on Bandcamp"))}
      onDecideBandcamp={(decision) =>
        decide.mutate(decision, fail("Couldn't save the Bandcamp decision"))
      }
      refreshDisabled={refresh.isPending}
      onRefresh={() =>
        refresh.mutate(undefined, {
          onError: (error) =>
            toaster.create({
              type: "error",
              title: "Couldn't refresh prices",
              description: error instanceof Error ? error.message : "Unknown error",
            }),
        })
      }
    />
  );
}
