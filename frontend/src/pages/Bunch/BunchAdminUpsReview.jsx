import { useLocation, useNavigate, useParams } from "react-router-dom";
import { UpsReview } from "./BunchBids";
import { bidSearchReturnPath, isBidSearchPreview } from "../../utils/approvalDashboardLinks";

export default function BunchAdminUpsReview() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const searchPreview = isBidSearchPreview();
  const back = () => navigate(searchPreview ? bidSearchReturnPath() : location.state?.bunchReview?.returnTo || "/admin-dashboard/bunch-bid-approval");
  return <UpsReview bidId={id} role="admin" embedded searchPreview={searchPreview} onClose={back} onSaved={back} />;
}
