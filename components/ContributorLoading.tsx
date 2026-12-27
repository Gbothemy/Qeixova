type ContributorLoadingProps = {
  label?: string;
  detail?: string;
};

export default function ContributorLoading({ label = "Loading your Creator space", detail = "Preparing your community and account." }: ContributorLoadingProps) {
  return <main className="accountLoadingPage contributorAccountLoading" role="status" aria-live="polite" aria-busy="true"><div className="accountLoadingBrand">Qeixova <span>CREATOR</span></div><div className="accountLoadingHeading"><i /><div><b>{label}</b><span>{detail}</span></div></div><div className="accountLoadingCards"><i /><i /><i /></div><div className="accountLoadingPanel"><i /><i /><i /><i /></div></main>;
}
