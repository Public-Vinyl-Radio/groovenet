"use client";

import React from "react";
import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { FiMoreHorizontal, FiMoreVertical } from "react-icons/fi";
import { HeaderButton } from "@/components/layout/ListHeader";

/** A plain action ("Import playlist…"). `accent` marks the page's primary action. */
export type HeaderMenuAction = {
  type: "action";
  value: string;
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  accent?: boolean;
  disabled?: boolean;
  /** Why a disabled action is disabled; shown as its tooltip. */
  reason?: string;
};

/** A labelled choice of one (View: List / Grid, Sort by, Show: All / Mine). */
export type HeaderMenuRadioGroup = {
  type: "radio";
  /** The group's label, also its accessible name ("View", "Sort by"). */
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
};

/** An on/off item ("Select tracks"). */
export type HeaderMenuToggle = {
  type: "toggle";
  value: string;
  label: string;
  icon?: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

export type HeaderMenuEntry = HeaderMenuAction | HeaderMenuRadioGroup | HeaderMenuToggle;

const groupLabel = {
  fontFamily: "label",
  fontSize: "11px",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "fg.muted",
} as const;

function Entry({ entry, itemH }: { entry: HeaderMenuEntry; itemH: string }) {
  if (entry.type === "radio") {
    return (
      <Menu.RadioItemGroup
        value={entry.value}
        aria-label={entry.label}
        onValueChange={(details) => entry.onChange(details.value)}
      >
        <Menu.ItemGroupLabel {...groupLabel}>{entry.label}</Menu.ItemGroupLabel>
        {entry.options.map((option) => (
          <Menu.RadioItem key={option.value} value={option.value} minH={itemH}>
            {option.label}
            <Menu.ItemIndicator />
          </Menu.RadioItem>
        ))}
      </Menu.RadioItemGroup>
    );
  }
  if (entry.type === "toggle") {
    return (
      <Menu.CheckboxItem
        value={entry.value}
        checked={entry.checked}
        onCheckedChange={entry.onChange}
        minH={itemH}
      >
        {entry.icon}
        {entry.label}
        <Menu.ItemIndicator />
      </Menu.CheckboxItem>
    );
  }
  return (
    <Menu.Item
      value={entry.value}
      onClick={entry.onSelect}
      disabled={entry.disabled}
      title={entry.disabled ? entry.reason : undefined}
      minH={itemH}
      data-accent={entry.accent ? "" : undefined}
      color={entry.accent ? "accent.fg" : undefined}
      fontWeight={entry.accent ? "semibold" : undefined}
    >
      {entry.icon}
      {entry.label}
    </Menu.Item>
  );
}

export type HeaderMenuProps = {
  /** The trigger's accessible name ("Albums actions", "Playlist actions"). */
  label: string;
  /** Top to bottom; a separator falls between neighbours of different kinds. */
  entries: HeaderMenuEntry[];
  /**
   * `desktop`: the 40px outlined ⋯ in the page row, beside FILTERS. `phone`: the
   * 44px borderless kebab in the 52px bar.
   */
  placement?: "desktop" | "phone";
  /** Rides the phone kebab's corner (the active filter count). */
  badge?: React.ReactNode;
};

/**
 * The page header's ⋯ menu (#1419): page actions, then labelled radio groups
 * (View, Sort by, Show), in one place. List pages put every control that isn't
 * search or FILTERS here, so the page row stays at three controls. Batch 12's
 * genre page and batch 13's Downloads and Home headers share it.
 */
export default function HeaderMenu({
  label,
  entries,
  placement = "desktop",
  badge,
}: HeaderMenuProps) {
  const itemH = placement === "phone" ? "44px" : "36px";
  const trigger =
    placement === "phone" ? (
      <IconButton variant="ghost" boxSize="44px" minW="44px" position="relative" aria-label={label}>
        <FiMoreVertical />
        {badge}
      </IconButton>
    ) : (
      <HeaderButton aria-label={label} px={0} w="40px">
        <FiMoreHorizontal aria-hidden="true" />
      </HeaderButton>
    );

  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      {/* Portalled, so the open menu never inherits the header group's breakpoint display. */}
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="220px" data-testid="header-menu">
            {entries.map((entry, index) => {
              const previous = entries[index - 1];
              const separate =
                previous !== undefined && (previous.type !== entry.type || entry.type === "radio");
              const key = entry.type === "radio" ? `radio:${entry.label}` : entry.value;
              return (
                <React.Fragment key={key}>
                  {separate && <Menu.Separator />}
                  <Entry entry={entry} itemH={itemH} />
                </React.Fragment>
              );
            })}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

/** The View group every list page shares: List / Grid. */
export function viewModeEntry<T extends string>(
  value: T,
  onChange: (value: T) => void,
  options: { list: T; grid: T },
): HeaderMenuRadioGroup {
  return {
    type: "radio",
    label: "View",
    value,
    options: [
      { value: options.list, label: "List" },
      { value: options.grid, label: "Grid" },
    ],
    onChange: (next) => onChange(next as T),
  };
}
