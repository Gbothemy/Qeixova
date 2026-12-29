type PostEngagementIconName = "reply" | "repost" | "like" | "views" | "bookmark" | "share";

export default function PostEngagementIcon({ name, active = false }: { name: PostEngagementIconName; active?: boolean }) {
  const common = {
    className: `postEngagementIcon postEngagementIcon-${name}`,
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "data-active": active ? "true" : "false",
    "aria-hidden": true as const,
  };

  if (name === "reply") return <svg {...common}><path d="M20.2 11.7a7.6 7.6 0 0 1-8.1 7.1 9 9 0 0 1-3.3-.6L4 19.5l1.2-3.6a7 7 0 0 1-1.4-4.2 7.6 7.6 0 0 1 8.1-7.1 7.6 7.6 0 0 1 8.3 7.1Z" /></svg>;
  if (name === "repost") return <svg {...common}><path d="m17 3 4 4-4 4" /><path d="M3 11V9a2 2 0 0 1 2-2h16" /><path d="m7 21-4-4 4-4" /><path d="M21 13v2a2 2 0 0 1-2 2H3" /></svg>;
  if (name === "like") return <svg {...common} fill={active ? "currentColor" : "none"}><path d="M20.8 8.8c0 5-8.8 11-8.8 11s-8.8-6-8.8-11A4.7 4.7 0 0 1 12 6.3a4.7 4.7 0 0 1 8.8 2.5Z" /></svg>;
  if (name === "views") return <svg {...common}><path d="M2.2 12s3.5-6.2 9.8-6.2 9.8 6.2 9.8 6.2-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z" /><circle cx="12" cy="12" r="2.7" /></svg>;
  if (name === "bookmark") return <svg {...common} fill={active ? "currentColor" : "none"}><path d="M6.5 4.8A1.8 1.8 0 0 1 8.3 3h7.4a1.8 1.8 0 0 1 1.8 1.8V21L12 17.2 6.5 21V4.8Z" /></svg>;
  return <svg {...common}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.7 10.6 6.6-4.2M8.7 13.4l6.6 4.2" /></svg>;
}
