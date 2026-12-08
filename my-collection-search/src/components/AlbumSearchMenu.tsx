"use client";

import React from "react";
import { IconButton, Menu } from "@chakra-ui/react";
import { CountTag } from "@/components/ui/RoleTags";
import { FiMoreVertical } from "react-icons/fi";
import { LuImage, LuSlidersHorizontal } from "react-icons/lu";

type Props = {
  /** Filters on; rides the kebab's corner and the *Sort & filter* entry. */
  activeCount: number;
  onOpenFilters: () => void;
  onOpenArtwork: () => void;
};

/**
 * The Albums page's header kebab on phones (#751): what the toolbar no longer
 * carries. Borderless like the Tracks and playlist pages'.
 */
export default function AlbumSearchMenu({ activeCount, onOpenFilters, onOpenArtwork }: Props) {
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          boxSize="44px"
          minW="44px"
          position="relative"
          aria-label={
            activeCount > 0 ? `Albums actions, ${activeCount} filters on` : "Albums actions"
          }
        >
          <FiMoreVertical />
          {activeCount > 0 && (
            <CountTag variant="dot" size="xs" position="absolute" top="2px" right="2px">
              {activeCount}
            </CountTag>
          )}
        </IconButton>
      </Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content minW="200px">
          <Menu.Item value="filters" minH="44px" onClick={onOpenFilters}>
            <LuSlidersHorizontal />
            {activeCount > 0 ? `Sort & filter (${activeCount})` : "Sort & filter"}
          </Menu.Item>
          <Menu.Item value="artwork" minH="44px" onClick={onOpenArtwork}>
            <LuImage />
            Album artwork review
          </Menu.Item>
        </Menu.Content>
      </Menu.Positioner>
    </Menu.Root>
  );
}
