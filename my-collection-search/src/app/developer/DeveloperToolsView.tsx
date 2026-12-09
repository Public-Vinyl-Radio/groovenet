"use client";

import { SectionHeading } from "@/components/ui/SectionHeading";
import { Box, Button, Card, HStack, Icon, SimpleGrid, Text } from "@chakra-ui/react";
import NextLink from "next/link";
import { FiActivity, FiBookOpen, FiExternalLink, FiFileText, FiLayers } from "react-icons/fi";
import type { IconType } from "react-icons";
import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";

type Tool = {
  title: string;
  description: string;
  /** What the button opens: named by its target, so four of them side by side read apart. */
  action: string;
  href: string;
  icon: IconType;
  /** Opens in a new tab (and wears the external-link icon). */
  external?: boolean;
};

const tools: Tool[] = [
  {
    title: "API console",
    description: "Try any API endpoint from the browser, with example requests and responses.",
    action: "Open console",
    href: "/api/docs",
    icon: FiBookOpen,
    external: true,
  },
  {
    title: "OpenAPI spec",
    description:
      "The full API contract as JSON, for generating a client or importing into Postman or Insomnia.",
    action: "View JSON",
    href: "/api/openapi.json",
    icon: FiFileText,
    external: true,
  },
  {
    title: "Vinyl play tracking",
    description:
      "Watch automatic play tracking live: the fingerprint index, incoming audio and every detection as it arrives.",
    action: "Open tracking",
    href: "/vinyl",
    icon: FiActivity,
  },
];

const storybookTool = (href: string): Tool => ({
  title: "Storybook",
  description: "Every UI component in each of its states, with palette, mode and font switchers.",
  action: "Open Storybook",
  href,
  icon: FiLayers,
  external: true,
});

export default function DeveloperToolsView({ storybookUrl }: { storybookUrl: string | null }) {
  // Storybook is optional: only offered once STORYBOOK_URL is set.
  const cards = storybookUrl ? [...tools, storybookTool(storybookUrl)] : tools;

  return (
    <PageContainer>
      <PageHeader>
        <PageHeader.Title>Developer tools</PageHeader.Title>
        <PageHeader.Actions />
      </PageHeader>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap={4}>
        {cards.map((tool) => (
          <Card.Root key={tool.href} variant="outline">
            <Card.Body gap={4}>
              <HStack gap={3} align="flex-start">
                <Icon as={tool.icon} boxSize={5} color="accent.fg" mt={1} />
                <Box>
                  <SectionHeading>{tool.title}</SectionHeading>
                  <Text color="fg.muted" mt={1}>
                    {tool.description}
                  </Text>
                </Box>
              </HStack>
              {/* Outline, not solid: four primary buttons side by side is no primary at all. */}
              <Button asChild variant="outline" size="sm" alignSelf="flex-start">
                {tool.external ? (
                  <NextLink href={tool.href} target="_blank" rel="noreferrer">
                    {tool.action} <FiExternalLink aria-hidden="true" />
                  </NextLink>
                ) : (
                  <NextLink href={tool.href}>{tool.action}</NextLink>
                )}
              </Button>
            </Card.Body>
          </Card.Root>
        ))}
      </SimpleGrid>
    </PageContainer>
  );
}
