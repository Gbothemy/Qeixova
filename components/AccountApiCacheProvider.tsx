"use client";

import { installAccountApiCache } from "@/lib/accountApiCache";

installAccountApiCache();

export default function AccountApiCacheProvider({ children }: { children: React.ReactNode }) {
  installAccountApiCache();
  return children;
}
