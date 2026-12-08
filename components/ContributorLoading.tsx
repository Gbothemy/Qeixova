type ContributorLoadingProps = {
  label?: string;
  detail?: string;
};

// Keep this fallback visually empty so route transitions never block on a
// full-screen loading page. Individual pages render their own content as data
// becomes available.
export default function ContributorLoading(_props: ContributorLoadingProps) {
  return null;
}
