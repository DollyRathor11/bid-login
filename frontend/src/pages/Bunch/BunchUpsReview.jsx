import { useLocation, useNavigate, useParams } from "react-router-dom";
import { UpsReview } from "./BunchBids";
import { bidSearchReturnPath, isBidSearchPreview } from "../../utils/approvalDashboardLinks";

export default function BunchUpsReview() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const searchPreview = isBidSearchPreview();
  return <UpsReview bidId={id} role="analyser" embedded searchPreview={searchPreview}
    onNext={bid => navigate(`/analyser-dashboard/bunch/ups/${id}/documents`, { state: {
      ...location.state,
      bidData: bid,
      ...(location.state?.bunchReview ? { bunchReview: { ...location.state.bunchReview, bidNo: bid.bid_no } } : {}),
    } })}
    onClose={() => navigate(searchPreview ? bidSearchReturnPath() : location.state?.bunchReview?.returnTo || "/analyser-dashboard/bunch")}
    onSaved={() => location.state?.bunchReview
      ? navigate(location.pathname, { replace: true, state: { ...location.state, bunchReview: { ...location.state.bunchReview, submitted: true } } })
      : navigate("/analyser-dashboard/bunch")} />;
}
