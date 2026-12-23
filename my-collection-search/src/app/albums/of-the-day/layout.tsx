import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Today’s picks",
};

export default function AlbumOfTheDayLayout({ children }: { children: ReactNode }) {
  return children;
}
