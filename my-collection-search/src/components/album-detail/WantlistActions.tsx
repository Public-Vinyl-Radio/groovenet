"use client";

import React from "react";
import { Box, Button, Text } from "@chakra-ui/react";
import type { AlbumOwnership, WantlistAddResponse } from "@groovenet/contracts";
import ConfirmDialog from "@/components/records/ConfirmDialog";
import { toaster } from "@/components/ui/toaster";
import { useLibrariesQuery } from "@/hooks/useLibraries";
import { useAddToWantlist, useRemoveFromWantlist } from "@/hooks/useWantlist";
import { useHousehold } from "@/providers/HouseholdProvider";

export type WantlistAction = "add" | "remove";

/**
 * Which wantlist button an album page shows (#1416). Only the household owner,
 * and only for the library whose Discogs token the server holds: a friend's
 * album offers "Add to my wantlist" (it creates the owner's own row), the
 * owner's wanted album offers "Remove", a passed one "Add" again, an owned one
 * nothing. Unknown library data shows nothing rather than a guess.
 */
export function wantlistActionFor({
  isOwnerProfile,
  isAccountLibrary,
  ownership,
}: {
  isOwnerProfile: boolean;
  isAccountLibrary: boolean | null;
  ownership: AlbumOwnership | null | undefined;
}): WantlistAction | null {
  if (!isOwnerProfile || isAccountLibrary === null) return null;
  if (!isAccountLibrary) return "add";
  const state = ownership ?? "owned";
  if (state === "wanted") return "remove";
  return state === "passed" ? "add" : null;
}

/** The toast for an add: a good PUT whose import failed is a warning, never a success. */
export function addToast(result: WantlistAddResponse): {
  type: "success" | "warning";
  title: string;
  description?: string;
} {
  if (result.outcome === "not_imported") {
    return {
      type: "warning",
      title: "Added on Discogs, not imported yet",
      description: `${result.error ?? "Unknown error"}. The next import will pick it up.`,
    };
  }
  return {
    type: "success",
    title: result.outcome === "unchanged" ? "Already on your wantlist" : "Added to your wantlist",
  };
}

const failure = (title: string) => (error: unknown) =>
  toaster.create({
    type: "error",
    title,
    description: error instanceof Error ? error.message : "Unknown error",
  });

/** The wantlist action for the viewer, or null when none applies. */
function useWantlistAction(ownership: AlbumOwnership | null | undefined, friendId: number) {
  const { data: household } = useHousehold();
  const { data: libraries } = useLibrariesQuery();
  const library = libraries?.results.find((l) => l.id === friendId);
  return wantlistActionFor({
    isOwnerProfile: Boolean(household?.current?.is_owner),
    isAccountLibrary: library ? library.is_account : null,
    ownership,
  });
}

/**
 * "Remove from wantlist" for the album's ⋮ menu (#1446). It changes the owner's
 * real Discogs account, so the item asks first. The dialog is returned for the
 * page to render outside the menu, so it survives the menu closing.
 */
export function useWantlistRemove({
  releaseId,
  friendId,
  ownership,
}: {
  releaseId: string;
  friendId: number;
  ownership: AlbumOwnership | null | undefined;
}) {
  const action = useWantlistAction(ownership, friendId);
  const remove = useRemoveFromWantlist();
  const [confirming, setConfirming] = React.useState(false);
  if (action !== "remove") return { onRemoveFromWantlist: undefined, dialog: null };

  return {
    // The phone modal closes right after this runs; open the dialog once that
    // close has committed, or the modal library discards it.
    onRemoveFromWantlist: () => void window.setTimeout(() => setConfirming(true), 0),
    dialog: (
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove from wantlist?"
        confirmLabel="Remove"
        pending={remove.isPending}
        body={
          <Text fontSize="sm">
            This takes the record off your Discogs wantlist and marks it passed here. Your notes,
            ratings and audio are kept.
          </Text>
        }
        onConfirm={() =>
          remove.mutateAsync({ releaseId }).then(
            () => {
              toaster.create({ type: "success", title: "Removed from your wantlist" });
            },
            (error: unknown) => {
              failure("Couldn't remove from your wantlist")(error);
              throw error;
            },
          )
        }
      />
    ),
  };
}

/**
 * "Add to my wantlist" on an album page (#1416). It changes the owner's real
 * Discogs account. Removing lives in the ⋮ menu (`useWantlistRemove`).
 */
export default function WantlistActions({
  releaseId,
  friendId,
  ownership,
}: {
  releaseId: string;
  friendId: number;
  ownership: AlbumOwnership | null | undefined;
}) {
  const action = useWantlistAction(ownership, friendId);
  const add = useAddToWantlist();
  if (action !== "add") return null;

  return (
    <Box data-testid="wantlist-actions" display="flex" alignItems="center" gap={3}>
      <Button
        size="sm"
        variant="outline"
        loading={add.isPending}
        onClick={() =>
          add.mutate(
            { releaseId },
            {
              onSuccess: (result) => toaster.create(addToast(result)),
              onError: failure("Couldn't add to your wantlist"),
            },
          )
        }
      >
        Add to my wantlist
      </Button>
    </Box>
  );
}
