import Sidebar from "@/components/Sidebar";
import MobileNavMenu from "@/components/MobileNavMenu";
import GuidedWelcomeMission from "@/components/GuidedWelcomeMission";
import ContributorRightRail from "@/components/ContributorRightRail";
import AmbassadorPrompt from "@/components/AmbassadorPrompt";
import AccountApiCacheProvider from "@/components/AccountApiCacheProvider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AccountApiCacheProvider><div className="app-shell">
      <MobileNavMenu />
      <GuidedWelcomeMission />
      <AmbassadorPrompt />
      <Sidebar />
      <div className="main-content">
        <div className="contributorWorkspace">
          <div className="contributorWorkspaceMain">{children}</div>
          <ContributorRightRail />
        </div>
      </div>
    </div></AccountApiCacheProvider>
  );
}
