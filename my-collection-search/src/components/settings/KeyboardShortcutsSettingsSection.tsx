"use client";

import React from "react";
import { Box, Button, Flex, Text, VStack } from "@chakra-ui/react";
import SettingsRow from "./SettingsRow";
import {
  SHORTCUTS,
  comboFromEvent,
  comboKeys,
  resetShortcut,
  setShortcut,
  useIsMac,
  useShortcut,
  validateCombo,
  type ShortcutDef,
} from "@/lib/shortcuts";

export const KEYBOARD_SHORTCUTS_INTRO =
  "Every shortcut in the app. Fixed ones are listed so you know what's taken; the rest can be changed. Changes are saved in this browser only.";

function Keys({ combo, mac }: { combo: string; mac: boolean }) {
  return (
    <Flex gap={1} align="center">
      {comboKeys(combo, mac).map((key, index) => (
        <Text
          key={`${key}-${index}`}
          as="kbd"
          minW="24px"
          h="24px"
          px="6px"
          display="inline-flex"
          alignItems="center"
          justifyContent="center"
          borderWidth="rule"
          borderRadius="md"
          borderColor="border"
          fontFamily="mono"
          fontSize="12px"
        >
          {key}
        </Text>
      ))}
    </Flex>
  );
}

/**
 * Records the next combo for `id`. Esc cancels; a bare modifier keeps waiting; a refused combo
 * (a bare letter, one another shortcut or the browser holds) says why and keeps recording.
 * The listener captures on `window`, so the combo being recorded never also fires its action
 * (⌘K would open the palette, ⌘B would toggle the sidebar).
 */
function ShortcutRow({ shortcut, mac }: { shortcut: ShortcutDef; mac: boolean }) {
  const current = useShortcut(shortcut.id);
  const [recording, setRecording] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const changeRef = React.useRef<HTMLButtonElement>(null);
  const customised = current !== shortcut.defaultCombo;

  const stop = React.useCallback(() => {
    setRecording(false);
    setError(null);
    // The button that started recording is gone while it records; hand focus back.
    requestAnimationFrame(() => changeRef.current?.focus());
  }, []);

  React.useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") return stop();
      const combo = comboFromEvent(event, mac);
      if (combo === null) return;
      const refusal = validateCombo(shortcut.id, combo);
      if (refusal) return setError(refusal);
      setShortcut(shortcut.id, combo);
      stop();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recording, mac, shortcut.id, stop]);

  return (
    <SettingsRow label={shortcut.label} divider>
      <Flex gap={3} align="center" justify={{ base: "flex-start", md: "flex-end" }} wrap="wrap">
        {recording ? (
          <Box role="status" fontSize="sm" color="fg.muted">
            Press the new keys · Esc to cancel
          </Box>
        ) : (
          <Keys combo={current} mac={mac} />
        )}
        {shortcut.rebindable ? (
          <>
            <Button
              ref={changeRef}
              size="xs"
              variant="outline"
              minH="44px"
              aria-label={`Change shortcut for ${shortcut.label}`}
              aria-pressed={recording}
              onClick={() => {
                setError(null);
                setRecording((v) => !v);
              }}
            >
              {recording ? "Cancel" : "Change"}
            </Button>
            {customised && !recording && (
              <Button
                size="xs"
                variant="ghost"
                minH="44px"
                aria-label={`Reset ${shortcut.label} to default`}
                onClick={() => resetShortcut(shortcut.id)}
              >
                Reset to default
              </Button>
            )}
          </>
        ) : (
          <Text fontSize="sm" color="fg.muted">
            Fixed
          </Text>
        )}
      </Flex>
      {error && (
        <Text role="alert" fontSize="sm" color="fg.error" gridColumn="1 / -1">
          {error}
        </Text>
      )}
    </SettingsRow>
  );
}

/** Settings → Keyboard shortcuts (#1421), per browser. */
export default function KeyboardShortcutsSettingsSection(): React.JSX.Element {
  const mac = useIsMac();
  const groups = Array.from(new Set(SHORTCUTS.map((s) => s.group)));
  return (
    <VStack align="stretch" gap={4}>
      {groups.map((group) => (
        <Box key={group} as="section" aria-label={group}>
          <Text
            fontFamily="label"
            fontSize="11px"
            letterSpacing="0.06em"
            textTransform="uppercase"
            color="fg.muted"
          >
            {group}
          </Text>
          {SHORTCUTS.filter((s) => s.group === group).map((shortcut) => (
            <ShortcutRow key={shortcut.id} shortcut={shortcut} mac={mac} />
          ))}
        </Box>
      ))}
    </VStack>
  );
}
