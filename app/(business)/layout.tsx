import AccountApiCacheProvider from "@/components/AccountApiCacheProvider";

export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  return <AccountApiCacheProvider>{children}</AccountApiCacheProvider>;
}
