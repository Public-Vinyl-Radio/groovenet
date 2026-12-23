"use client";

import React from "react";
import NextLink from "next/link";
import { Link, Text } from "@chakra-ui/react";
import { noticeText, SETTINGS_NOTIFICATIONS_HREF, type PicksNotice } from "./picksScreen";

/** One quiet row saying why there are no cards; the off state links to the notification settings. */
export default function PicksNoticeRow({ notice }: { notice: PicksNotice }) {
  return (
    <Text role="status" px="14px" py="12px" fontSize="sm" color="fg.muted">
      {noticeText(notice)}
      {notice.kind === "category_off" ? (
        <>
          {" "}
          <Link asChild color="fg" fontWeight="semibold">
            <NextLink href={SETTINGS_NOTIFICATIONS_HREF}>Notification settings →</NextLink>
          </Link>
        </>
      ) : null}
    </Text>
  );
}
