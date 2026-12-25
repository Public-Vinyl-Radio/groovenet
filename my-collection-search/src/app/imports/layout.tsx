import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Imports",
};

export default function ImportsLayout({ children }: { children: ReactNode }) {
  return children;
}
