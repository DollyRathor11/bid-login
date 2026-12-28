import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import Login from "./components/auth/Login";
import BidTypeSelect from "./components/auth/BidTypeSelect";
import ManagementNavbar from "./components/Management/ManagementNavbar";
import Registration from "./Registration";
import ForgotPassword from "./components/auth/ForgotPassword";
import AddAnalyser from "./components/auth/AddAnalyser";
import AnalyserDocument from "./pages/Desktop/Analyser/Analyserdocument";
import DesktopBidApproval from "./pages/Desktop/Admin/DesktopBidApproval";

import UserNavbar from "./components/user/UserNavbar";
import UserDashboard from "./pages/User/UserDashboard";
import AllBidsApproval from "./pages/Admin/AllBidsApproval";
import MissedBids from "./pages/Admin/MissedBids";
import AdminBidSearch from "./components/Admin/AdminBidSearch";
import CreateDesktopBid from "./pages/Desktop/User/CreateDesktopBid";
import CreateUpsBid from "./pages/Ups/CreateUpsBid";
import BunchBids from "./pages/Bunch/BunchBids";
import ApprovedBunchDetails from "./pages/Bunch/ApprovedBunchDetails";
import ApprovedBunchDownloads from "./pages/Bunch/ApprovedBunchDownloads";
import DealerQuote from "./pages/Admin/DealerQuote";
import SavedDealerQuotes from "./pages/Admin/SavedDealerQuotes";
import BunchReviewHeader from "./pages/Bunch/BunchReviewHeader";
import BunchAdminUpsReview from "./pages/Bunch/BunchAdminUpsReview";
import BunchUpsReview from "./pages/Bunch/BunchUpsReview";
import UpsAnalyserDocuments from "./pages/Bunch/UpsAnalyserDocuments";
import CreateWorkstationBid from "./pages/Workstation/User/CreateWorkstationBid";
import WorkstationAnalyserDashboard from "./pages/Workstation/Analyser/WorkstationAnalyserDashboard";
import WorkstationBidDetailView from "./pages/Workstation/Analyser/WorkstationBidDetailView";
import WorkstationAnalyserDocument from "./pages/Workstation/Analyser/WorkstationAnalyserDocument";
import WorkstationApprovedBidDownloads from "./pages/Workstation/Analyser/WorkstationApprovedBidDownloads";
import WorkstationApprovedBiddingDetails from "./pages/Workstation/Analyser/WorkstationApprovedBiddingDetails";
import WorkstationBidApproval from "./pages/Workstation/Admin/WorkstationBidApproval";

import AnalyserNavbar from "./components/analyser/AnalyserNavbar";
import AdminPricingPending from "./components/analyser/AdminPricingPending";
import AnalyserDashboard from "./pages/Desktop/Analyser/AnalyserDashboard";
import BidDetailView from "./pages/Desktop/Analyser/BidDetailView";
import ApprovedBidDownloads from "./pages/Desktop/Analyser/ApprovedBidDownloads";
import ApprovedBiddingDetails from "./pages/Desktop/Analyser/ApprovedBiddingDetails";
import AnalyserProductsPage from "./pages/Desktop/Analyser/AnalyserProductsPage";
import AdminNavbar from "./components/Admin/AdminNavbar";

import CreatePrinterBid from "./pages/Printer/User/CreatePrinterBid";
import AnalyserPrinterDashboard from "./pages/Printer/Analyser/AnalyserPrinterDashboard";
import PrinterBidDetailView from "./pages/Printer/Analyser/PrinterBidDetailView";
import AnalyserPrinterDocument from "./pages/Printer/Analyser/AnalyserPrinterDocument";
import PrinterApprovedBidDownloads from "./pages/Printer/Analyser/PrinterApprovedBidDownloads";
import PrinterBidApproval from "./pages/Printer/Admin/PrinterBidApproval";

import CreateAioBid from "./pages/Aio/User/CreateAioBid";
import CreateTonerBid from "./pages/Toner/User/CreateTonerBid";
import AioAnalyserDashboard from "./pages/Aio/Anlyser/AioAnalyserDashboard";
import AioBidDetailView from "./pages/Aio/Anlyser/AioBidDetailView";
import AioApprovedBiddingDetails from "./pages/Aio/Anlyser/AioApprovedBiddingDetails";
import AioAnalyserDocument from "./pages/Aio/Anlyser/AioAnalyserDocument";
import AioApprovedBidDownloads from "./pages/Aio/Anlyser/AioApprovedBidDownloads";
import AioBidApproval from "./pages/Aio/Admin/AioBidApproval";
import TonerAnalyserDashboard from "./pages/Toner/Anlyser/TonerAnalyserDashboard";
import TonerBidDetailView from "./pages/Toner/Anlyser/TonerBidDetailView";
import TonerApprovedBiddingDetails from "./pages/Toner/Anlyser/TonerApprovedBiddingDetails";
import TonerAnalyserDocument from "./pages/Toner/Anlyser/TonerAnalyserDocument";
import TonerApprovedBidDownloads from "./pages/Toner/Anlyser/TonerApprovedBidDownloads";
import TonerBidApproval from "./pages/Toner/Admin/TonerBidApproval";

import DocumentPrintView from "./pages/Documents/DocumentPrintView";
import DisqualifiedBidsPanel from "./pages/Desktop/Analyser/DisqualifiedBidsPanel";
import ClarificationBidsPanel from "./pages/Desktop/Analyser/ClarificationBidsPanel";
import MatchPricePanel from "./pages/Desktop/Analyser/MatchPricePanel";
import RepresentationBidsPanel from "./pages/Desktop/Analyser/RepresentationBidsPanel";
import FinancialRankingPanel from "./pages/Desktop/Analyser/FinancialRankingPanel";
import AdminBidToBeParticipated from "./pages/Admin/AdminBidToBeParticipated";
import AdminBidAssignments from "./pages/Admin/AdminBidAssignments";
import ComponentRates from "./pages/Admin/ComponentRates.jsx";
import AddComponent from "./pages/Admin/AddComponent.jsx";
import UserAssignedBids from "./pages/User/UserAssignedBids.jsx";
import UserDashboardBids from "./pages/User/UserDashboardBids.jsx";
import RepresentationBids from "./pages/Admin/RepresentationBids";
import RepresentationCancelledBids from "./pages/Admin/RepresentationCancelledBids";

const AdminWelcome = () => (
  <div className="flex flex-col items-center justify-center h-[60vh] gap-4">
    <div className="text-6xl">👈</div>
    <h2 className="text-2xl font-bold text-gray-600">Select an option from Sidebar</h2>
    <p className="text-gray-400 text-sm">Choose an option from the left sidebar.</p>
  </div>
);

function App() {
  const location = useLocation();
  return (
    <div className="app-content">
      <BunchReviewHeader />
      <div className={location.state?.bunchReview?.role === "admin" ? "bunch-admin-workspace" : undefined}>
      <Routes key={location.state?.bunchReview ? location.key : "routes"}>
        <Route path="/" element={<BidTypeSelect />} />
        <Route path="/login/pre-bid" element={<Login />} />
        <Route path="/login/post-bid" element={<Login showRoleSelector={false} fixedRole="management" />} />
        <Route path="/management-dashboard" element={<ManagementNavbar />}>
          <Route index element={null} />
          <Route path="my-representation" element={<RepresentationBidsPanel />} />
          <Route path="match-price" element={<MatchPricePanel />} />
          <Route path="disqualified-bids" element={<DisqualifiedBidsPanel showProductFilter />} />
          <Route path="clarification-bids" element={<ClarificationBidsPanel />} />
          <Route path="bid-to-be-participated" element={<AdminBidToBeParticipated />} />
          <Route path="financial-rankings" element={<FinancialRankingPanel />} />
        </Route>
        <Route path="/register" element={<Registration />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        <Route path="/user" element={<UserNavbar />}>
          <Route index element={<UserDashboard />} />
          <Route path="dashboard" element={<UserDashboard />} />
          <Route path="dashboard-bids" element={<UserDashboardBids />} />
          <Route path="bid-to-be-participated" element={<UserAssignedBids key="participate" />} />
          <Route path="representation" element={<UserAssignedBids key="representation" mode="representation" />} />
        </Route>

        <Route path="/user/desktop" element={<CreateDesktopBid />} />
        <Route path="/user/aio" element={<CreateAioBid />} />
        <Route path="/user/toner" element={<CreateTonerBid />} />
        <Route path="/user/ups" element={<CreateUpsBid />} />
        <Route path="/user/workstation" element={<CreateWorkstationBid />} />
        <Route path="/user/printer" element={<CreatePrinterBid productMode="printer" />} /> {}
        <Route path="/user/multifunction-printer" element={<CreatePrinterBid productMode="multifunction" />} />

        <Route path="/analyser-dashboard" element={<AnalyserNavbar />}>
          <Route index element={null} />
          <Route path="pricing-pending" element={<AdminPricingPending />} />
          <Route path="bunch" element={<BunchBids />} />
          <Route path="desktop" element={<AnalyserDashboard product="desktop" />} />
          <Route path="desktop/bid/:id/downloads" element={<ApprovedBidDownloads />} />
          <Route path="desktop/bid/:id/approved-details" element={<ApprovedBiddingDetails />} />
          <Route path="aio" element={<AioAnalyserDashboard />} />
          <Route path="aio/bid/:id/downloads" element={<AioApprovedBidDownloads />} />
          <Route path="aio/bid/:id/approved-details" element={<AioApprovedBiddingDetails />} />
          <Route path="toner" element={<TonerAnalyserDashboard />} />
          <Route path="toner/bid/:id/downloads" element={<TonerApprovedBidDownloads />} />
          <Route path="toner/bid/:id/approved-details" element={<TonerApprovedBiddingDetails />} />
          <Route path="workstation" element={<WorkstationAnalyserDashboard />} />
          <Route path="workstation/bid/:id/downloads" element={<WorkstationApprovedBidDownloads />} />
          <Route path="workstation/bid/:id/approved-details" element={<WorkstationApprovedBiddingDetails />} />
          <Route path="printer" element={<AnalyserPrinterDashboard />} />
          <Route path="printer/bid/:id/downloads" element={<PrinterApprovedBidDownloads />} />
          <Route path="printer/bid/:id/approved-details" element={<ApprovedBiddingDetails />} />
        </Route>

        <Route path="/analyser-dashboard/bunch/approved-details" element={<ApprovedBunchDetails />} />
        <Route path="/analyser-dashboard/bunch/downloads" element={<ApprovedBunchDownloads />} />
        <Route path="/analyser-dashboard/product" element={<AnalyserProductsPage />} />
        <Route path="/analyser-dashboard/workstation/product" element={<AnalyserProductsPage />} />
        <Route path="/analyser-dashboard/desktop/bid/:id" element={<BidDetailView product="desktop" />} />
        <Route path="/analyser-dashboard/aio/bid/:id" element={<AioBidDetailView />} />
        <Route path="/analyser-dashboard/aio/document" element={<AioAnalyserDocument />} />
        <Route path="/analyser-dashboard/toner/bid/:id" element={<TonerBidDetailView />} />
        <Route path="/analyser-dashboard/toner/document" element={<TonerAnalyserDocument />} />
        <Route path="/analyser-dashboard/workstation/bid/:id" element={<WorkstationBidDetailView />} />
        <Route path="/analyser-dashboard/workstation/bid/:id/documents" element={<WorkstationAnalyserDocument />} />
        <Route path="/analyser-dashboard/printer/bid/:id" element={<PrinterBidDetailView />} />
        <Route path="/analyser-dashboard/printer/document" element={<AnalyserPrinterDocument />} />

        <Route path="/analyser-document" element={<AnalyserDocument />} />
        <Route path="/analyser-dashboard/bunch/ups/:id" element={<BunchUpsReview />} />
        <Route path="/analyser-dashboard/bunch/ups/:id/documents" element={<UpsAnalyserDocuments />} />

        <Route path="/admin-dashboard" element={<AdminNavbar />}>
          <Route index element={<AdminWelcome />} />
          <Route path="add-user" element={<Registration />} />
          <Route path="add-analyser" element={<AddAnalyser />} />
          <Route path="add-admin" element={<AddAnalyser accountType="admin" />} />
          <Route path="add-management" element={<AddAnalyser accountType="management" />} />
          <Route path="dealer-quotes" element={<DealerQuote />} />
          <Route path="dealer-quotes/saved" element={<SavedDealerQuotes />} />
          <Route path="component-rates/:product" element={<ComponentRates />} />
          <Route path="add-component/:product?" element={<AddComponent />} />
          <Route path="missed-bids" element={<MissedBids />} />
          <Route path="representation-bids" element={<RepresentationBids />} />
          <Route path="representation-cancelled-bids" element={<RepresentationCancelledBids />} />
          <Route path="bid-assignments" element={<AdminBidAssignments />} />
          <Route
            path="add-product"
            element={
              <div className="text-2xl font-bold text-gray-700">
                Add Product Coming Soon 🚀
              </div>
            }
          />
        </Route>

        <Route path="/admin-dashboard/dealer-quotes/:product" element={<DealerQuote />} />
        <Route path="/admin-dashboard/all-bids-approval" element={<AllBidsApproval />} />
        <Route path="/admin-dashboard/bunch/ups/:id" element={<BunchAdminUpsReview />} />
        <Route path="/admin-dashboard/bunch-bid-approval" element={<BunchBids role="admin" />} />
        <Route path="/admin-dashboard/bid-search" element={<AdminBidSearch />} />
        <Route path="/admin-dashboard/desktop-bid-approval" element={<DesktopBidApproval />} />
        <Route path="/admin-dashboard/aio-bid-approval" element={<AioBidApproval />} />
        <Route path="/admin-dashboard/toner-bid-approval" element={<TonerBidApproval />} />
        <Route path="/admin-dashboard/workstation-bid-approval" element={<WorkstationBidApproval />} />
        <Route path="/admin-dashboard/printer-bid-approval" element={<PrinterBidApproval />} />
        <Route path="/desktop-bid-approval" element={<Navigate to="/admin-dashboard/desktop-bid-approval" replace />} />
        <Route path="/aio-bid-approval" element={<Navigate to="/admin-dashboard/aio-bid-approval" replace />} />
        <Route path="/toner-bid-approval" element={<Navigate to="/admin-dashboard/toner-bid-approval" replace />} />
        <Route path="/workstation-bid-approval" element={<Navigate to="/admin-dashboard/workstation-bid-approval" replace />} />
        <Route path="/printer-bid-approval" element={<Navigate to="/admin-dashboard/printer-bid-approval" replace />} />
        <Route path="/print-doc/:product/:bidId/:docType" element={<DocumentPrintView />} />

        <Route
          path="*"
          element={
            <div className="h-screen flex items-center justify-center text-3xl font-bold text-red-500">
              404 Page Not Found
            </div>
          }
        />
      </Routes>
      </div>
    </div>
  );
}

export default App;
