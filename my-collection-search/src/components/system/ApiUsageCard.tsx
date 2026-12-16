"use client";
import React from "react";
import { Box, Spinner, Table, Text } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useApiUsage } from "@/hooks/useSystemInfo";
import {
  buildApiUsageView,
  type AiGroup,
  type ProviderUsage,
  type UsageLine,
} from "./apiUsageSummary";

const outlined = {
  borderWidth: "outline",
  borderColor: "border.ink",
  boxShadow: "md",
  borderRadius: "md",
  overflow: "clip",
} as const;

const num = (n: number) => n.toLocaleString("en-US");
/** Two decimals from a cent up; two significant figures below, so $0.000019 does not round to nothing. */
export const formatCost = (usd: number) =>
  usd === 0
    ? "—"
    : usd >= 0.01
      ? `$${usd.toFixed(2)}`
      : `$${usd.toLocaleString("en-US", { maximumSignificantDigits: 2, maximumFractionDigits: 20 })}`;
export const formatTokensOut = (n: number) => (n === 0 ? "—" : num(n));
const pct = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)}%`;
const dash = "—";

// One column grid for every table in the card, so CALLS lines up from table to table.
const WIDTHS = ["28%", "14%", "14%", "14%", "14%", "16%"];
const MIN_WIDTH = "620px";

const cell = { px: 3, py: 2, fontFamily: "mono", fontSize: "xs", textAlign: "right" } as const;
const nameCell = { ...cell, textAlign: "left", overflowWrap: "anywhere" } as const;
const headCell = { ...cell, bg: "bg.subtle", fontWeight: "bold" } as const;

function Grid({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box overflowX="auto">
      <Table.Root size="sm" aria-label={label} tableLayout="fixed" minW={MIN_WIDTH}>
        <colgroup>
          {WIDTHS.map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
        {children}
      </Table.Root>
    </Box>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return (
    <Text fontFamily="mono" fontSize="sm" fontWeight="bold" px={3} pt={3} pb={1}>
      {children}
    </Text>
  );
}

function ProviderTable({ providers }: { providers: ProviderUsage[] }) {
  return (
    <Box>
      <Title>OUTSIDE CALLS</Title>
      <Grid label="Outside calls">
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeader {...headCell} textAlign="left" rowSpan={2} verticalAlign="bottom">
              PROVIDER
            </Table.ColumnHeader>
            <Table.ColumnHeader {...headCell} colSpan={2} textAlign="center">
              Last 24 hours
            </Table.ColumnHeader>
            <Table.ColumnHeader {...headCell} colSpan={3} textAlign="center">
              Last 30 days
            </Table.ColumnHeader>
          </Table.Row>
          <Table.Row>
            {["CALLS", "ERRORS", "CALLS", "ERRORS", "AVG"].map((h, i) => (
              <Table.ColumnHeader key={i} {...headCell}>
                {h}
              </Table.ColumnHeader>
            ))}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {providers.map(({ key, day, month }) => (
            <Table.Row key={key}>
              <Table.Cell {...nameCell}>{key}</Table.Cell>
              <Table.Cell {...cell}>{day ? num(day.count) : dash}</Table.Cell>
              <Table.Cell {...cell}>{day ? pct(day.errorPct) : dash}</Table.Cell>
              <Table.Cell {...cell}>{num(month.count)}</Table.Cell>
              <Table.Cell {...cell}>{pct(month.errorPct)}</Table.Cell>
              <Table.Cell {...cell}>{Math.round(month.avgMs)} ms</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Grid>
    </Box>
  );
}

function AiRow({ line, nested }: { line: UsageLine; nested?: boolean }) {
  return (
    <Table.Row>
      <Table.Cell {...nameCell} pl={nested ? 7 : 3}>
        {line.key}
      </Table.Cell>
      <Table.Cell {...cell}>{num(line.count)}</Table.Cell>
      <Table.Cell {...cell}>{num(line.tokensIn)}</Table.Cell>
      <Table.Cell {...cell}>{formatTokensOut(line.tokensOut)}</Table.Cell>
      <Table.Cell {...cell}>{formatCost(line.costUsd)}</Table.Cell>
      <Table.Cell {...cell}>{Math.round(line.avgMs)} ms</Table.Cell>
    </Table.Row>
  );
}

function AiTable({ groups }: { groups: AiGroup[] }) {
  return (
    <Box borderTopWidth="rule" borderColor="border">
      <Title>AI, LAST 30 DAYS</Title>
      <Grid label="AI, last 30 days">
        <Table.Header>
          <Table.Row>
            {["PROVIDER / FEATURE", "CALLS", "TOKENS IN", "TOKENS OUT", "COST", "AVG"].map(
              (h, i) => (
                <Table.ColumnHeader key={h} {...headCell} textAlign={i ? "right" : "left"}>
                  {h}
                </Table.ColumnHeader>
              ),
            )}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {groups.map((g) => (
            <React.Fragment key={g.provider.key}>
              <AiRow line={g.provider} />
              {g.features.map((f) => (
                <AiRow key={f.key} line={f} nested />
              ))}
            </React.Fragment>
          ))}
        </Table.Body>
      </Grid>
    </Box>
  );
}

/** System › API usage: outbound calls and AI spend from the Postgres rollup (#1521). */
export default function ApiUsageCard() {
  const usage = useApiUsage();
  const view = usage.data ? buildApiUsageView(usage.data) : null;
  return (
    <Box as="section" aria-label="API usage" mt={8}>
      <SectionLabel variant="strip" mb={4}>
        API USAGE
      </SectionLabel>
      <Box {...outlined}>
        {usage.isLoading ? (
          <Spinner m={4} aria-label="Loading API usage" />
        ) : usage.error ? (
          <Text p={4} color="fg.error" role="alert">
            {usage.error.message}
          </Text>
        ) : !view || view.empty ? (
          <Text p={4} fontSize="sm" color="fg.muted">
            No outside calls recorded yet. Calls to Discogs, Apple Music, OpenAI and the rest are
            counted here as they happen, and stay on this host.
          </Text>
        ) : (
          <>
            <ProviderTable providers={view.providers} />
            {view.discogsHeadroom !== null || view.youtube ? (
              <Box px={3} py={3} borderTopWidth="rule" borderColor="border">
                {view.discogsHeadroom !== null ? (
                  <Text fontSize="sm">
                    Discogs rate limit: lowest headroom in 24 hours{" "}
                    <b>{num(view.discogsHeadroom)} requests</b>
                  </Text>
                ) : null}
                {view.youtube ? (
                  <Text fontSize="sm">
                    YouTube quota today: <b>{num(view.youtube.used)}</b> of{" "}
                    {num(view.youtube.quota)} units
                  </Text>
                ) : null}
              </Box>
            ) : null}
            {view.ai.length > 0 ? <AiTable groups={view.ai} /> : null}
          </>
        )}
      </Box>
    </Box>
  );
}
