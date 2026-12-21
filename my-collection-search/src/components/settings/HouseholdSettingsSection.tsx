"use client";
import { useState } from "react";
import {
  Box,
  Button,
  Field,
  Flex,
  Input,
  NativeSelect,
  Text,
  VStack,
  VisuallyHidden,
} from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHousehold } from "@/providers/HouseholdProvider";
import { profilesApi } from "@/services/internalApi/profiles";
import { queryKeys } from "@/lib/queryKeys";
import type { User, TokenInfo, TokenScope } from "@/types/user";
import ConfirmDialog from "@/components/records/ConfirmDialog";
import FormDialog from "@/components/ui/FormDialog";
import { StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import { formatRelativeLong } from "@/lib/date";
import { pairingQrSvg } from "@/lib/pairingLink";
import { buttonLabel } from "./libraryStyles";

/** The bordered, rounded list both settings pages use, as Libraries does. */
function List({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box
      as="ul"
      aria-label={label}
      listStyleType="none"
      m={0}
      p={0}
      mr="6px"
      borderWidth="outline"
      borderRadius="md"
      borderColor="border.ink"
      boxShadow="md"
      bg="bg"
      overflow="clip"
    >
      {children}
    </Box>
  );
}

function Row({
  first,
  muted,
  children,
}: {
  first: boolean;
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Flex
      as="li"
      align="center"
      gap={3}
      minH="64px"
      px={{ base: 3, md: 4 }}
      py={2}
      borderTopWidth={first ? 0 : "outline"}
      borderColor="border.ink"
      opacity={muted ? 0.6 : 1}
    >
      {children}
    </Flex>
  );
}

/** The page already has its heading; the section's one action sits at the end. */
function SectionBar({ action }: { action: { label: string; onClick: () => void } }) {
  return (
    <Flex justify="flex-end" mr="6px">
      <Button variant="outline" h="44px" {...buttonLabel} onClick={action.onClick}>
        {action.label}
      </Button>
    </Flex>
  );
}

/** Add (no `user`) or edit one profile, in one dialog. */
function ProfileDialog({
  user,
  onClose,
  onSaved,
}: {
  user?: User;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(user?.name ?? "");
  const [login, setLogin] = useState(user?.tailscale_login ?? "");
  const mutation = useMutation({
    mutationFn: () =>
      user
        ? profilesApi.rename(user.id, name, login || null)
        : profilesApi.create(name, login || null),
    onSuccess: () => {
      toaster.create({ type: "success", title: user ? "Profile saved" : "Profile added" });
      onSaved();
      onClose();
    },
  });
  const submit = () => {
    if (name.trim() && !mutation.isPending) mutation.mutate();
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={user ? "Edit profile" : "Add profile"}
      busy={mutation.isPending}
      primary={{
        label: user ? "Save" : "Add profile",
        onClick: submit,
        disabled: !name.trim(),
      }}
    >
      <Box
        as="form"
        display="flex"
        flexDirection="column"
        gap={4}
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field.Root required>
          <Field.Label>Profile name</Field.Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
        </Field.Root>
        <Field.Root>
          <Field.Label>Tailscale login (optional)</Field.Label>
          <Input value={login} onChange={(e) => setLogin(e.target.value)} maxLength={320} />
          <Field.HelperText>
            Selects this profile automatically for that Tailscale user.
          </Field.HelperText>
        </Field.Root>
        <VisuallyHidden>
          <button type="submit" tabIndex={-1} aria-hidden="true">
            Submit
          </button>
        </VisuallyHidden>
        {mutation.error && (
          <Text role="alert" color="fg.error">
            {mutation.error.message}
          </Text>
        )}
      </Box>
    </FormDialog>
  );
}

function ProfilesList({
  users,
  currentId,
  onSaved,
}: {
  users: User[];
  currentId: string;
  onSaved: () => void;
}) {
  // `null` is closed, `"new"` adds, a user edits.
  const [dialog, setDialog] = useState<User | "new" | null>(null);
  return (
    <VStack align="stretch" gap={4}>
      <SectionBar action={{ label: "Add profile", onClick: () => setDialog("new") }} />
      <List label="Profiles">
        {users.map((user, i) => (
          <Row key={user.id} first={i === 0}>
            <Box flex={1} minW={0}>
              <Flex align="center" gap={2} wrap="wrap">
                <Text fontWeight="semibold" truncate>
                  {user.name}
                </Text>
                {user.is_owner && (
                  <StatusTag tone="neutral" size="xs">
                    Owner
                  </StatusTag>
                )}
                {user.id === currentId && (
                  <StatusTag tone="success" size="xs">
                    You
                  </StatusTag>
                )}
              </Flex>
              {user.tailscale_login && (
                <Text fontSize="sm" color="fg.muted" truncate>
                  {user.tailscale_login}
                </Text>
              )}
            </Box>
            <Button
              variant="outline"
              h="44px"
              {...buttonLabel}
              aria-label={`Edit ${user.name}`}
              onClick={() => setDialog(user)}
            >
              Edit
            </Button>
          </Row>
        ))}
      </List>
      {dialog && (
        <ProfileDialog
          user={dialog === "new" ? undefined : dialog}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
        />
      )}
    </VStack>
  );
}

const SCOPES: TokenScope[] = ["read", "write", "ingest"];

type Secret = { token: string; owner: string; scope: TokenScope };

/** Create a token; the same dialog then shows its one-time secret and pairing QR. */
function TokenDialog({
  users,
  currentId,
  onClose,
  onCreated,
}: {
  users: User[];
  currentId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [userId, setUserId] = useState(currentId);
  const [scope, setScope] = useState<TokenScope>("read");
  const [secret, setSecret] = useState<Secret | null>(null);
  const create = useMutation({
    mutationFn: () => profilesApi.createToken(name, userId, scope),
    onSuccess: (result) => {
      setSecret({
        token: result.token,
        owner: users.find((u) => u.id === userId)?.name ?? "this profile",
        scope,
      });
      onCreated();
    },
  });
  const submit = () => {
    if (name.trim() && !create.isPending) create.mutate();
  };

  if (secret) {
    return (
      <FormDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title="Token created"
        cancelLabel="Done"
      >
        <Text>Copy this token now. It is shown only once.</Text>
        <Flex gap={2}>
          <Input
            aria-label="New API token"
            readOnly
            value={secret.token}
            fontFamily="mono"
            onFocus={(e) => e.target.select()}
          />
          <Button
            variant="outline"
            h="44px"
            {...buttonLabel}
            onClick={() =>
              void navigator.clipboard
                ?.writeText(secret.token)
                .then(() => toaster.create({ type: "success", title: "Token copied" }))
                .catch(() => toaster.create({ type: "error", title: "Couldn't copy the token" }))
            }
          >
            Copy
          </Button>
        </Flex>
        <Box>
          <Text fontWeight="semibold">Pair the iPhone app</Text>
          <Text color="fg.muted">
            Scan with the Camera app. It pairs as {secret.owner} with {secret.scope} access. The
            code disappears with the token when you press Done.
          </Text>
          <Box
            role="img"
            aria-label="QR code that pairs the iPhone app"
            mt={2}
            w="220px"
            maxW="100%"
            dangerouslySetInnerHTML={{
              __html: pairingQrSvg(window.location.origin, secret.token),
            }}
          />
        </Box>
      </FormDialog>
    );
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New token"
      busy={create.isPending}
      primary={{ label: "Create token", onClick: submit, disabled: !name.trim() }}
    >
      <Box
        as="form"
        display="flex"
        flexDirection="column"
        gap={4}
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field.Root required>
          <Field.Label>Token name</Field.Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
        </Field.Root>
        <Field.Root>
          <Field.Label>Profile</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field value={userId} onChange={(e) => setUserId(e.target.value)}>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Field.Root>
        <Field.Root>
          <Field.Label>Scope</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field
              value={scope}
              onChange={(e) => setScope(e.target.value as TokenScope)}
            >
              {SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.HelperText>
            Read views the library. Write can change it and controls house players. Ingest reports
            audio and fingerprints. A token acts as the profile you pick here.
          </Field.HelperText>
        </Field.Root>
        <VisuallyHidden>
          <button type="submit" tabIndex={-1} aria-hidden="true">
            Submit
          </button>
        </VisuallyHidden>
        {create.error && (
          <Text role="alert" color="fg.error">
            {create.error.message}
          </Text>
        )}
      </Box>
    </FormDialog>
  );
}

function TokensList({
  users,
  tokens,
  currentId,
  onChanged,
}: {
  users: User[];
  tokens: TokenInfo[];
  currentId: string;
  onChanged: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);
  const [revoking, setRevoking] = useState<TokenInfo | null>(null);
  const revoke = useMutation({
    mutationFn: profilesApi.revoke,
    onSuccess: onChanged,
  });
  const active = tokens.filter((t) => !t.revoked_at);
  const revoked = tokens.filter((t) => t.revoked_at);
  const shown = showRevoked ? [...active, ...revoked] : active;
  const profileOf = (token: TokenInfo) => users.find((u) => u.id === token.user_id)?.name;

  return (
    <VStack align="stretch" gap={4}>
      <SectionBar action={{ label: "New token", onClick: () => setCreating(true) }} />
      {revoke.error && <Text role="alert">{revoke.error.message}</Text>}
      <List label="API tokens">
        {shown.length === 0 && (
          <Row first>
            <Text color="fg.muted">No active tokens.</Text>
          </Row>
        )}
        {shown.map((token, i) => (
          <Row key={token.id} first={i === 0} muted={!!token.revoked_at}>
            <Box flex={1} minW={0}>
              <Flex align="center" gap={2} wrap="wrap">
                <Text fontWeight="semibold" truncate>
                  {token.name}
                </Text>
                <StatusTag tone="neutral" size="xs">
                  {token.scope}
                </StatusTag>
                {token.revoked_at && (
                  <StatusTag tone="missing" size="xs">
                    Revoked
                  </StatusTag>
                )}
              </Flex>
              <Text fontSize="sm" color="fg.muted" truncate>
                {profileOf(token)} ·{" "}
                <span
                  title={
                    token.last_used_at ? new Date(token.last_used_at).toLocaleString() : undefined
                  }
                >
                  {token.last_used_at
                    ? `Last used ${formatRelativeLong(token.last_used_at)}`
                    : "Never used"}
                </span>
              </Text>
            </Box>
            {!token.revoked_at && (
              <Button
                variant="outline"
                h="44px"
                {...buttonLabel}
                aria-label={`Revoke ${token.name}`}
                disabled={revoke.isPending}
                onClick={() => setRevoking(token)}
              >
                Revoke
              </Button>
            )}
          </Row>
        ))}
      </List>
      {revoked.length > 0 && (
        <Button
          alignSelf="start"
          variant="ghost"
          size="sm"
          aria-expanded={showRevoked}
          onClick={() => setShowRevoked((v) => !v)}
        >
          {showRevoked ? "Hide revoked" : `Show revoked (${revoked.length})`}
        </Button>
      )}
      {creating && (
        <TokenDialog
          users={users}
          currentId={currentId}
          onClose={() => setCreating(false)}
          onCreated={onChanged}
        />
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke token?"
        confirmLabel="Revoke"
        pending={revoke.isPending}
        body={
          <Text fontSize="sm">
            {revoking ? `${revoking.name} (${profileOf(revoking) ?? "unknown profile"})` : ""} stops
            working at once. A phone or CLI using it will need a new token.
          </Text>
        }
        onConfirm={() => revoke.mutateAsync(revoking!.id).then(() => undefined)}
      />
    </VStack>
  );
}

export default function HouseholdSettingsSection({ tokens = false }: { tokens?: boolean }) {
  const { data } = useHousehold();
  const client = useQueryClient();
  const details = useQuery({
    queryKey: queryKeys.householdTokens(),
    queryFn: profilesApi.tokens,
    enabled: !!data?.current?.is_owner,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: queryKeys.household() });
    void client.invalidateQueries({ queryKey: queryKeys.householdTokens() });
  };
  if (!data?.current?.is_owner)
    return <Text>Only the owner profile can manage {tokens ? "API tokens" : "profiles"}.</Text>;
  if (!details.data)
    return (
      <Text role={details.error ? "alert" : "status"}>{details.error?.message ?? "Loading…"}</Text>
    );
  return tokens ? (
    <TokensList
      users={details.data.users}
      tokens={details.data.tokens}
      currentId={data.current.id}
      onChanged={refresh}
    />
  ) : (
    <ProfilesList users={details.data.users} currentId={data.current.id} onSaved={refresh} />
  );
}
