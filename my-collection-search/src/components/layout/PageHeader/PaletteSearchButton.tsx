"use client";

import React from "react";
import { Box, IconButton, Kbd } from "@chakra-ui/react";
import { FiSearch } from "react-icons/fi";
import { headerTarget } from "@/app/houseStyle";
import { HeaderButton } from "@/components/layout/ListHeader";
import { useOptionalCommandPalette } from "@/providers/CommandPaletteProvider";
import { analytics } from "@/lib/analytics/client";

/**
 * The header's way into the command palette, opening with the page's scope.
 * `phone` (#1145): a 44px icon in every phone bar. `desktop` (#1419): the wide
 * "Search <scope> ⌘K" button first in a list page's actions, which replaced the
 * inline search fields. Without a palette provider it renders nothing.
 */
export default function PaletteSearchButton({
  variant = "phone",
}: {
  variant?: "phone" | "desktop";
}) {
  const palette = useOptionalCommandPalette();
  if (!palette) return null;
  const open = () => {
    analytics.track("command_palette_used", {
      command: "open_from_header",
      scope: palette.scope?.id ?? "global",
    });
    palette.setPaletteOpen(true);
  };

  if (variant === "desktop") {
    const label = palette.scope ? `Search ${palette.scope.label.toLowerCase()}` : "Search";
    return (
      <HeaderButton
        data-testid="header-search-button"
        onClick={open}
        minW="240px"
        justifyContent="flex-start"
        aria-keyshortcuts="Meta+K"
      >
        <FiSearch aria-hidden="true" />
        <Box as="span" flex="1" textAlign="start">
          {label}
        </Box>
        <Kbd aria-hidden="true" size="sm" textTransform="none">
          ⌘K
        </Kbd>
      </HeaderButton>
    );
  }

  return (
    <IconButton
      aria-label="Search"
      variant="ghost"
      boxSize={headerTarget}
      minW={headerTarget}
      onClick={open}
    >
      <FiSearch />
    </IconButton>
  );
}
