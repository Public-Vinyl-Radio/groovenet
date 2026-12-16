"use client";
import { Box, Spinner, Table, Text } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useApiUsage } from "@/hooks/useSystemInfo";
import { buildApiUsageView, type UsageLine } from "./apiUsageSummary";

const outlined = {
  borderWidth: "outline",
  borderColor: "border.ink",
  boxShadow: "md",
  borderRadius: "md",
  overflow: "clip",
} as const;

const num = (n: number) => n.toLocaleString("en-US");
export const formatCost = (usd: number) => (usd === 0 ? "—" : `$${usd.toFixed(usd < 1 ? 4 : 2)}`);
const pct = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)}%`;

function Head({ labels }: { labels: string[] }) {
  return (
    <Table.Header bg="bg.subtle">
      <Table.Row bg="bg.subtle">
        {labels.map((label, i) => (
          <Table.ColumnHeader
            key={label}
            px={4}
            py={2}
            fontFamily="mono"
            fontSize="xs"
            textAlign={i ? "right" : "left"}
          >
            {label}
          </Table.ColumnHeader>
        ))}
      </Table.Row>
    </Table.Header>
  );
}

const cell = { px: 4, py: 2, fontFamily: "mono", fontSize: "xs", textAlign: "right" } as const;

function ProviderTable({ title, lines }: { title: string; lines: UsageLine[] }) {
  return (
    <Box>
      <Text fontFamily="mono" fontSize="xs" color="fg.muted" px={4} pt={3}>
        {title}
      </Text>
      {lines.length === 0 ? (
        <Text px={4} py={3} fontSize="sm" color="fg.muted">
          No calls.
        </Text>
      ) : (
        <Table.Root size="sm" aria-label={title}>
          <Head labels={["PROVIDER", "CALLS", "ERRORS", "AVG"]} />
          <Table.Body>
            {lines.map((l) => (
              <Table.Row key={l.key}>
                <Table.Cell px={4} py={2} fontWeight="bold">
                  {l.key}
                </Table.Cell>
                <Table.Cell {...cell}>{num(l.count)}</Table.Cell>
                <Table.Cell {...cell}>{pct(l.errorPct)}</Table.Cell>
                <Table.Cell {...cell}>{Math.round(l.avgMs)} ms</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      )}
    </Box>
  );
}

function AiTable({ title, first, lines }: { title: string; first: string; lines: UsageLine[] }) {
  return (
    <Box>
      <Text fontFamily="mono" fontSize="xs" color="fg.muted" px={4} pt={3}>
        {title}
      </Text>
      <Table.Root size="sm" aria-label={title}>
        <Head labels={[first, "CALLS", "TOKENS IN", "TOKENS OUT", "COST"]} />
        <Table.Body>
          {lines.map((l) => (
            <Table.Row key={l.key}>
              <Table.Cell px={4} py={2} fontWeight="bold">
                {l.key}
              </Table.Cell>
              <Table.Cell {...cell}>{num(l.count)}</Table.Cell>
              <Table.Cell {...cell}>{num(l.tokensIn)}</Table.Cell>
              <Table.Cell {...cell}>{num(l.tokensOut)}</Table.Cell>
              <Table.Cell {...cell}>{formatCost(l.costUsd)}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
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
            <ProviderTable title="LAST 24 HOURS" lines={view.day} />
            <ProviderTable title="LAST 30 DAYS" lines={view.month} />
            <Box px={4} py={3} borderTopWidth="rule" borderColor="border">
              {view.discogsHeadroom !== null ? (
                <Text fontSize="sm">
                  Discogs rate limit: lowest headroom in 24 hours{" "}
                  <b>{num(view.discogsHeadroom)} requests</b>
                </Text>
              ) : null}
              {view.youtube ? (
                <Text fontSize="sm">
                  YouTube quota today: <b>{num(view.youtube.used)}</b> of {num(view.youtube.quota)}{" "}
                  units
                </Text>
              ) : null}
            </Box>
            {view.aiByProvider.length > 0 ? (
              <Box borderTopWidth="rule" borderColor="border">
                <AiTable title="AI, LAST 30 DAYS" first="PROVIDER" lines={view.aiByProvider} />
                <AiTable title="AI BY FEATURE" first="FEATURE" lines={view.aiByFeature} />
              </Box>
            ) : null}
          </>
        )}
      </Box>
    </Box>
  );
}
