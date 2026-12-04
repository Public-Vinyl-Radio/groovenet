"use client";

import React from "react";
import { Button, Menu } from "@chakra-ui/react";
import { FiCheck, FiMoreVertical, FiSkipForward } from "react-icons/fi";

export type StackItemActions = {
  /** "Already done": opens the form for this record. */
  onDone: (itemId: number) => void;
  /** "Skip for now": takes the record out of the stack, logging nothing. */
  onSkip: (itemId: number) => void;
  /** An action is in flight; the menu waits. */
  busy?: boolean;
};

/**
 * The ⋯ menu of a record in the pulled stack (#1010): Already done, or Skip
 * for now. Either takes it out of the stack and the next record in the queue
 * fills the slot. A 44px target that sits above the row's checkbox overlay.
 */
export default function StackItemMenu({
  itemId,
  title,
  actions,
}: {
  itemId: number;
  title: string;
  actions: StackItemActions;
}) {
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <Button
          variant="ghost"
          size="xs"
          boxSize="44px"
          minW="44px"
          position="relative"
          zIndex={1}
          pointerEvents="auto"
          disabled={actions.busy}
          aria-label={`Actions for ${title}`}
        >
          <FiMoreVertical size={16} />
        </Button>
      </Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content>
          <Menu.Item value="done" onSelect={() => actions.onDone(itemId)}>
            <FiCheck /> Already done…
          </Menu.Item>
          <Menu.Item value="skip" onSelect={() => actions.onSkip(itemId)}>
            <FiSkipForward /> Skip for now
          </Menu.Item>
        </Menu.Content>
      </Menu.Positioner>
    </Menu.Root>
  );
}
