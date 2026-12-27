type BusinessLoadingProps = {
  title?: string;
  detail?: string;
};

export default function BusinessLoading({ title = "Loading your business space", detail = "Preparing your workspace." }: BusinessLoadingProps) {
  return <main className="accountLoadingPage businessAccountLoading" role="status" aria-live="polite" aria-busy="true"><div className="accountLoadingBrand">Qeixova <span>BUSINESS</span></div><div className="accountLoadingHeading"><i /><div><b>{title}</b><span>{detail}</span></div></div><div className="accountLoadingCards"><i /><i /><i /></div><div className="accountLoadingPanel"><i /><i /><i /><i /></div></main>;
}
