"use client";
import { Button, HStack, Icon, Text } from "@chakra-ui/react";
import { FiUser } from "react-icons/fi";
import { useHousehold } from "@/providers/HouseholdProvider";

/**
 * The sidebar's profile button (#1421). With two or more profiles one click opens the
 * profile picker, with no one-item menu in between; with fewer it renders nothing.
 * The picker is a dialog, which gives focus back to this button when it closes.
 * Renamed from `ProfileMenu`: no further profile menu items (sign out, settings) are planned.
 */
export default function ProfileSwitchButton({ compact = false }: { compact?: boolean }) {
  const { data, switchProfile } = useHousehold();
  if (!data || data.users.length < 2) return null;
  const name = data.current?.name ?? "Profile";
  return (
    <Button
      variant="ghost"
      aria-label={`Switch profile, current: ${name}`}
      aria-haspopup="dialog"
      title={name}
      onClick={switchProfile}
      w="100%"
      minW={0}
      h="auto"
      px={compact ? 2 : 3}
      py={2}
      borderWidth="outline"
      borderRadius="md"
      borderColor="transparent"
      justifyContent={compact ? "center" : "flex-start"}
      _hover={{ bg: "bg.subtle" }}
    >
      <HStack gap={compact ? 0 : 3} w="100%" justify={compact ? "center" : "flex-start"}>
        <Icon as={FiUser} boxSize={5} color="fg.muted" />
        {!compact && (
          <Text
            truncate
            fontFamily="label"
            fontWeight="normal"
            fontSize="xs"
            letterSpacing="0.06em"
            textTransform="uppercase"
          >
            {name}
          </Text>
        )}
      </HStack>
    </Button>
  );
}
