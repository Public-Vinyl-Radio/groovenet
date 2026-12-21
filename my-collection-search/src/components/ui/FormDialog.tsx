"use client";

import React from "react";
import { Box, Button, Flex } from "@chakra-ui/react";
import RetroDialog from "@/components/ui/RetroDialog";
import { buttonLabel } from "@/components/settings/libraryStyles";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  maxW?: string;
  /** A save is in flight: the dialog won't close and Cancel is disabled. */
  busy?: boolean;
  /** The solid primary action; omit it for a dialog with only a Close button. */
  primary?: { label: string; onClick: () => void; disabled?: boolean };
  /** Cancel's label; "Done" or "Close" once there's nothing left to cancel. */
  cancelLabel?: string;
  initialFocusEl?: () => HTMLElement | null;
  children: React.ReactNode;
};

/**
 * A `RetroDialog` with the padded body and footer `AddLibraryDialog` set (#1446):
 * a `bg.subtle` footer with an outline Cancel and a solid primary action, right
 * aligned, two equal columns on a phone. Edit artist, Settings → Profiles and
 * API tokens share it so their dialogs look the same.
 */
export default function FormDialog({
  open,
  onOpenChange,
  title,
  maxW = "520px",
  busy = false,
  primary,
  cancelLabel = "Cancel",
  initialFocusEl,
  children,
}: Props) {
  return (
    <RetroDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      maxW={maxW}
      dismissible={!busy}
      initialFocusEl={initialFocusEl}
      footer={
        <Box
          display={{ base: "grid", md: "flex" }}
          gridTemplateColumns={`repeat(${primary ? 2 : 1}, minmax(0, 1fr))`}
          justifyContent="flex-end"
          gap={2}
          px={{ base: 4, md: 5 }}
          py={3}
          bg="bg.subtle"
        >
          <Button
            variant="outline"
            h="44px"
            {...buttonLabel}
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {cancelLabel}
          </Button>
          {primary && (
            <Button
              variant="solid"
              h="44px"
              {...buttonLabel}
              onClick={primary.onClick}
              disabled={primary.disabled}
              loading={busy}
            >
              {primary.label}
            </Button>
          )}
        </Box>
      }
    >
      <Flex direction="column" gap={4} px={{ base: 4, md: 5 }} py={4} minW={0}>
        {children}
      </Flex>
    </RetroDialog>
  );
}
