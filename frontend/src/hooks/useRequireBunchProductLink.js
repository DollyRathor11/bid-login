import { useLocation } from "react-router-dom";

export default function useRequireBunchProductLink() {
  const { state } = useLocation();
  const review = state?.bunchReview;

  return () => {
    if (!review || review.role === "admin" || review.product !== "ups") return true;
    const field = document.getElementById("bunch-product-link");
    const productKey = `${review.product}-${review.id}`;
    if (field?.dataset.productKey === productKey && field.dataset.linkReady === "true") return true;
    window.alert("Enter a Product Link and click Save Link before continuing.");
    field?.focus();
    return false;
  };
}
