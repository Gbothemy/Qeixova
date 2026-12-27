export default function CreatorPageLoading({ accountType = "contributor" }: { accountType?: "contributor" | "business" }) {
  return (
    <main className={`creatorLoadingPage${accountType === "business" ? " isBusiness" : ""}`} aria-label="Loading Creator space" aria-busy="true">
      <header className="creatorLoadingHeader"><span className="creatorLoadingBrand">Q</span><span className="creatorLoadingSearch"/><span className="creatorLoadingAction">Messages</span></header>
      <div className="creatorLoadingTabs"><span/><span/><span/><span/></div>
      <section className="creatorLoadingComposer"><span className="creatorLoadingAvatar"/><div><b/><i/><small/></div></section>
      <div className="creatorLoadingFeed" aria-hidden="true">
        {[0, 1, 2].map((item) => <article className="creatorLoadingPost" key={item}><span className="creatorLoadingAvatar"/><div><header><b/><i/><em/></header><span/><span/><span className="creatorLoadingMedia"/><footer><i/><i/><i/></footer></div></article>)}
      </div>
      <p className="creatorLoadingMessage">Opening your Creator space…</p>
    </main>
  );
}
