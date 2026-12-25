"use client";

import React from "react";
import { Box, Button, Field, Grid, Input, Stack, Text } from "@chakra-ui/react";
import RetroDialog from "@/components/ui/RetroDialog";
import { parseStackSize, STACK_SIZE_MAX } from "./stackSize";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "CUSTOM STACK SIZE", "RESET STACK". */
  title: string;
  /** What the size is for. */
  description?: string;
  /** The size the field starts at each time the dialog opens. */
  initialSize: number;
  confirmLabel: string;
  /** Rejecting keeps the dialog open and shows the message. */
  onConfirm: (size: number) => Promise<void> | void;
};

/** Asks for a stack size, 1 to 100: the pull menu's Custom size and Reset stack. */
export default function StackSizeDialog({
  open,
  onOpenChange,
  title,
  description,
  initialSize,
  confirmLabel,
  onConfirm,
}: Props) {
  const [value, setValue] = React.useState(String(initialSize));
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValue(String(initialSize));
      setError(null);
    }
  }

  const submit = async () => {
    const size = parseStackSize(value);
    if (size === null) {
      setError(`Enter a whole number from 1 to ${STACK_SIZE_MAX}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(size);
      onOpenChange(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <Grid templateColumns="1fr 2fr" gap="10px" px={{ base: "12px", md: 4 }} pt="12px" pb="14px">
      <Button variant="outline" h="48px" onClick={() => onOpenChange(false)} disabled={saving}>
        CANCEL
      </Button>
      <Button variant="solid" h="48px" onClick={() => void submit()} loading={saving}>
        {confirmLabel}
      </Button>
    </Grid>
  );

  return (
    <RetroDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      dismissible={!saving}
      fullScreenOnMobile
      footer={footer}
    >
      <Stack gap={3} p={{ base: "14px", md: 4 }}>
        {description && (
          <Text fontSize="13px" lineHeight="18px" color="fg.muted">
            {description}
          </Text>
        )}
        <Field.Root invalid={error !== null}>
          <Field.Label>Records in the stack</Field.Label>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={STACK_SIZE_MAX}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
            fontSize="16px"
            h="44px"
          />
          <Box role="alert" minH="18px">
            {error && <Field.ErrorText>{error}</Field.ErrorText>}
          </Box>
        </Field.Root>
      </Stack>
    </RetroDialog>
  );
}
