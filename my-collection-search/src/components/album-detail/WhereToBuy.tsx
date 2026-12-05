"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Button, Link, Stack, Text } from "@chakra-ui/react";
import type { AlbumMarket, AlbumMarketPressing } from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { MetaTag, StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import { useAlbumMarketQuery, useRefreshAlbumMarket } from "@/hooks/useAlbumMarket";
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

function CheapestOther({ data }: { data: AlbumMarket }) {
  const p = data.cheapest_other;
  if (!p) return null;
  return (
    <Box {...rowGrid} data-testid="market-cheapest-other">
      <Text color="fg.muted">Cheapest other pressing</Text>
      <Text>
        {pressingName(p)} · {priceLine(p)}{" "}
        {data.repress_available && (
          <MetaTag size="sm" whiteSpace="nowrap">
            Repress available
          </MetaTag>
        )}{" "}
        <ExternalLink href={p.sell_url}>On Discogs</ExternalLink>
      </Text>
    </Box>
  );
}

/** "Checked 12 Nov 2026", or why there is nothing yet. */
export function checkedLabel(data: AlbumMarket, timeZone: string): string {
  if (data.refreshing) return "Checking…";
  if (!data.checked_at) return "Not checked yet";
  return `Checked ${new Date(data.checked_at).toLocaleDateString([], { dateStyle: "medium", timeZone })}`;
}

/** The panel from loaded data. Only a wanted album has one. */
export function WhereToBuyView({
  data,
  timeZone,
  onRefresh,
  refreshDisabled,
}: {
  data: AlbumMarket | null | undefined;
  timeZone: string;
  onRefresh: () => void;
  refreshDisabled?: boolean;
}) {
  if (!data || !data.wanted) return null;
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
        {!data.enabled ? (
          <Box px={{ base: 3, md: 4 }} py={3} fontSize="sm" color="fg.muted">
            Price tracking is off for this library. Turn on Track Discogs prices in{" "}
            <Link asChild color="fg" textDecoration="underline">
              <NextLink href="/settings/libraries">Settings → Libraries</NextLink>
            </Link>
            .
          </Box>
        ) : (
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
                  <CheapestOther data={data} />
                ) : (
                  <ThisPressing data={data} p={data.this_pressing} />
                )}
                {lead ? (
                  <ThisPressing data={data} p={data.this_pressing} />
                ) : (
                  <CheapestOther data={data} />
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
  const timeZone = useDisplayTimeZone();
  return (
    <WhereToBuyView
      data={data}
      timeZone={timeZone}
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
