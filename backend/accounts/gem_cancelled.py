"""A bid GeM cancelled (GemBidOpportunity.gem_cancelled_at, set by the
Representation Replies scan) shows nowhere in Acxxel, to no role. Nothing is
deleted: if GeM shows the bid again, it is back everywhere."""
from django.db import models
from django.db.models import Value
from django.db.models.functions import Coalesce, Lower, Trim


def without_gem_cancelled(queryset, field="bid_no"):
    """The rows whose bid number (`field`) GeM did not cancel."""
    from .models import GemBidOpportunity

    # Read first instead of a subquery: the AIO and Toner tables are created
    # on their own and can have another collation.
    numbers = [str(number).strip().lower() for number in
               GemBidOpportunity.objects.filter(gem_cancelled_at__isnull=False).values_list("bid_no", flat=True)]
    if not numbers:
        return queryset
    name = f"gem_{field}".replace("__", "_")
    return (queryset.alias(**{name: Coalesce(Lower(Trim(field)), Value(""))})
            .exclude(**{f"{name}__in": numbers}))


class NotGemCancelledManager(models.Manager):
    """`objects` of every pricing form model, so each list, card, search and
    form leaves the cancelled bids out."""

    def get_queryset(self):
        return without_gem_cancelled(super().get_queryset())
