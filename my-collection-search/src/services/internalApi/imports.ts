import type { ImportOffer, ImportOffersList, ImportResolveBody } from "@groovenet/contracts";
import { http } from "@/services/http";

export type { ImportOffer, ImportOffersList };

export async function fetchImports(): Promise<ImportOffersList> {
  return await http<ImportOffersList>("/api/imports", { method: "GET", cache: "no-store" });
}

export async function resolveImport(id: number, body: ImportResolveBody): Promise<ImportOffer> {
  return await http<ImportOffer>(`/api/imports/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function scanImports(): Promise<{ requested: boolean }> {
  return await http<{ requested: boolean }>("/api/imports/scan", { method: "POST" });
}
