import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { resolveBunchNavigation } from "../utils/bunchNavigation";
import { bidSearchReturnPath, isBidSearchPreview } from "../utils/approvalDashboardLinks";

export default function useBunchNavigate() {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback((to, options) => {
    if (typeof to === "number" && isBidSearchPreview()) return navigate(bidSearchReturnPath(), { replace: true });
    const target = resolveBunchNavigation(location.pathname, location.state?.bunchReview, to, options);
    return navigate(target.to, target.options);
  }, [navigate, location.pathname, location.state]);
}
