type BusinessLoadingProps = {
  title?: string;
  detail?: string;
};

// Keep this fallback visually empty so business route transitions do not
// replace the page with a full-screen loading screen.
export default function BusinessLoading(_props: BusinessLoadingProps) {
  return null;
}
