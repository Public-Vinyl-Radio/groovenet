"use client";

import { Suspense } from "react";
import PlaylistsProvider from "@/providers/PlaylistsProvider";
import PlaylistManager from "@/components/PlaylistManager";
import PageContainer from "@/components/layout/PageContainer";

const PlaylistsPage = () => {
  return (
    <PageContainer>
      <Suspense fallback={null}>
        <PlaylistManager />
      </Suspense>
    </PageContainer>
  );
};

const SearchPageWrapper = () => {
  return (
    <PlaylistsProvider>
      <PlaylistsPage />
    </PlaylistsProvider>
  );
};
export default SearchPageWrapper;
