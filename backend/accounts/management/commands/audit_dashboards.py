"""Read-only audit of every role's dashboard numbers.

For each dashboard card it asks the same API the page asks, then asks the API
of the list that card opens, and compares the two counts. It also compares
what admin shows for one user or analyser with what that person's own
dashboard shows. Nothing is written: only GET requests are made.

    venv/bin/python manage.py audit_dashboards
"""
from django.core import signing
from django.core.management.base import BaseCommand
from django.test import Client

from accounts.dashboard_metrics import PRODUCTS
from accounts.models import User

STATUSES = (("pending", "pending"), ("approved", "approved"), ("reAnalyze", "re-analyze"), ("rejected", "rejected"))


def token_for(user):
    return signing.dumps({"user_id": user.pk, "role": user.role}, salt="gem-api-auth")


def count_of(data):
    """How many rows a list response holds, whatever its shape."""
    if isinstance(data, list):
        return len(data)
    if isinstance(data, dict):
        for key in ("results", "bids", "rows"):
            if isinstance(data.get(key), list):
                return len(data[key])
    return None


class Command(BaseCommand):
    help = "Compare every dashboard card with the list it opens, and admin's view of each person with their own dashboard."

    def add_arguments(self, parser):
        parser.add_argument("--all", action="store_true", help="Also print checks that match.")

    def handle(self, *args, **options):
        self.show_all = options["all"]
        self.client = Client(HTTP_HOST="127.0.0.1")
        self.checked = self.failed = self.errors = 0
        admin = User.objects.filter(role="admin").order_by("id").first()
        if not admin:
            self.stdout.write("No admin user found.")
            return
        self.admin_token = token_for(admin)
        users = list(User.objects.filter(role="user").order_by("username"))
        analysers = list(User.objects.filter(role="analyser").order_by("username"))

        self.section("ACCOUNTS: usernames shared by more than one account")
        self.shared_usernames()
        self.section("ADMIN: product cards vs the list each card opens")
        self.admin_product_cards()
        self.section("ADMIN: cards for one selected user / analyser vs their lists")
        for person in users:
            self.admin_product_cards(person=("user", person.username))
        for person in analysers:
            self.admin_product_cards(person=("analyser", person.username))
        self.section("ADMIN: post-bid cards vs their lists")
        self.admin_post_bid_cards(users)
        self.section("ADMIN: registered accounts")
        self.admin_account_cards()
        self.section("USER dashboard vs admin's view of that user")
        for person in users:
            self.user_dashboard(person)
        self.section("ANALYSER dashboard vs admin's view of that analyser")
        for person in analysers:
            self.analyser_dashboard(person)
        self.section("MANAGEMENT dashboard")
        self.management_dashboard()

        self.stdout.write("")
        self.stdout.write(
            f"SUMMARY: {self.checked} checks, {self.failed} MISMATCH, {self.errors} ERROR"
            + ("" if self.failed or self.errors else " - all numbers match")
        )

    # -- plumbing ---------------------------------------------------------
    def section(self, title):
        self.stdout.write("")
        self.stdout.write(f"== {title}")

    def get(self, path, params=None, token=None):
        headers = {"HTTP_AUTHORIZATION": f"Bearer {token or self.admin_token}"}
        try:
            response = self.client.get(f"/api/{path}", params or {}, **headers)
        except Exception as exc:  # a crashing view is itself a finding
            return None, f"{type(exc).__name__}: {exc}"
        if response.status_code != 200:
            return None, f"HTTP {response.status_code}"
        try:
            return response.json(), ""
        except ValueError:
            return None, "not JSON"

    def compare(self, label, card, listed):
        self.checked += 1
        if card is None or listed is None:
            self.errors += 1
            self.stdout.write(f"ERROR     {label}: card={card} list={listed}")
        elif card != listed:
            self.failed += 1
            self.stdout.write(f"MISMATCH  {label}: card={card} list={listed}")
        elif self.show_all:
            self.stdout.write(f"ok        {label}: {card}")

    def error(self, label, message):
        self.checked += 1
        self.errors += 1
        self.stdout.write(f"ERROR     {label}: {message}")

    def shared_usernames(self):
        """Admin picks a user or analyser by username, so two accounts with
        one username are counted together on every admin card."""
        groups = {}
        for person in User.objects.order_by("id"):
            groups.setdefault(str(person.username or "").strip().lower(), []).append(person)
        for name, people in groups.items():
            self.checked += 1
            if len(people) > 1:
                self.failed += 1
                accounts = ", ".join(f"id {p.pk} {p.role}" for p in people)
                self.stdout.write(f"MISMATCH  username '{name}' is used by {len(people)} accounts: {accounts}")

    # -- admin ------------------------------------------------------------
    def admin_stats(self, product, person=None):
        params = {}
        if person:
            params[person[0]] = person[1]
        if product == "all":
            data, problem = self.get("admin/dashboard/bunch/", {"scope": "all", **params})
            return (data or {}).get("stats"), problem
        if person:
            return self.get(f"admin/dashboard/{product}/person/stats/", params)
        return self.get(f"admin/{product}-bids/stats/")

    def admin_list(self, product, status, person=None):
        params = {"status": status}
        if person:
            params[person[0]] = person[1]
        if product == "all":
            data, problem = self.get("admin/dashboard/bunch/", {"scope": "all", "rows": "1", **params})
            return count_of(data), problem
        data, problem = self.get(f"admin/dashboard/{product}/bids/", {"detail": "1", **params})
        return count_of(data), problem

    def admin_product_cards(self, person=None):
        who = f" [{person[0]}={person[1]}]" if person else ""
        for product in ("all", *PRODUCTS):
            stats, problem = self.admin_stats(product, person)
            if problem or not isinstance(stats, dict):
                self.error(f"admin {product}{who} stats", problem or "no stats")
                continue
            for card_key, list_status in STATUSES:
                listed, problem = self.admin_list(product, list_status, person)
                if problem:
                    self.error(f"admin {product}{who} {card_key} list", problem)
                    continue
                self.compare(f"admin {product}{who} {card_key}", stats.get(card_key), listed)

    def admin_post_bid_cards(self, users):
        for product in ("all", *PRODUCTS, "bunch"):
            summary, problem = self.get("admin/dashboard/post-bid-summary/", {"product": product})
            if problem:
                self.error(f"admin post-bid summary {product}", problem)
                continue
            if product == "all":
                active, problem = self.get("gem/bid-assignments/", {"active": "1"})
                if problem:
                    self.error("admin Post-Bid Active list", problem)
                else:
                    self.compare("admin Total Post-Bid Assignments (Active)", summary.get("assigned_total"), count_of(active))
                    by_user = {}
                    for row in active.get("results", []):
                        name = (row.get("assigned_to") or {}).get("username")
                        by_user[name] = by_user.get(name, 0) + 1
                    for person in users:
                        self.compare(
                            f"admin Post-Bid Active [user={person.username}]",
                            summary.get("assigned_by_user", {}).get(person.username, 0), by_user.get(person.username, 0),
                        )
            missed, problem = self.get("admin/dashboard/missed-bids/", {"product": product})
            if problem:
                self.error(f"admin Bids Missed list {product}", problem)
            else:
                self.compare(f"admin Bids Missed {product}", summary.get("missed_total"), count_of(missed))
            reps, problem = self.get("gem/representation-bids/", {"product": product})
            if problem:
                self.error(f"admin Marked for Representation list {product}", problem)
            else:
                self.compare(
                    f"admin Marked for Representation {product}",
                    sum((summary.get("representation_by_user") or {}).values()), count_of(reps),
                )
            for person in users:
                missed, problem = self.get("admin/dashboard/missed-bids/", {"product": product, "user": person.username})
                if not problem:
                    self.compare(
                        f"admin Bids Missed {product} [user={person.username}]",
                        (summary.get("missed_by_user") or {}).get(person.username, 0), count_of(missed),
                    )
                reps, problem = self.get("gem/representation-bids/", {"product": product, "user": person.username})
                if not problem:
                    self.compare(
                        f"admin Marked for Representation {product} [user={person.username}]",
                        (summary.get("representation_by_user") or {}).get(person.username, 0), count_of(reps),
                    )

    def admin_account_cards(self):
        for role, path in (("user", "user-list/"), ("analyser", "analyser-list/")):
            data, problem = self.get(path)
            if problem:
                self.error(f"admin {role} list", problem)
                continue
            self.compare(f"admin Total {role}s Registered vs accounts", count_of(data), User.objects.filter(role=role).count())

    # -- user ------------------------------------------------------------
    def user_dashboard(self, person):
        token = token_for(person)
        for product in ("all", *PRODUCTS):
            own, problem = self.get("user/dashboard/", {"product": product}, token=token)
            if problem:
                self.error(f"user {person.username} {product} dashboard", problem)
                continue
            seen, problem = self.admin_stats(product, ("user", person.username))
            if problem or not isinstance(seen, dict):
                self.error(f"admin view of user {person.username} {product}", problem or "no stats")
            else:
                for card_key, _ in STATUSES:
                    self.compare(
                        f"user {person.username} {product} {card_key}: own vs admin",
                        own.get("stats", {}).get(card_key), seen.get(card_key),
                    )
            # Each card opens the list of the bids it counts (?rows=1).
            for card_key in ("total", "pending", "approved", "reAnalyze", "rejected"):
                listed, problem = self.get("user/dashboard/", {
                    "product": product, "rows": "1", "status": "all" if card_key == "total" else card_key,
                }, token=token)
                if problem:
                    self.error(f"user {person.username} {product} {card_key} list", problem)
                else:
                    self.compare(
                        f"user {person.username} {product} {card_key}: card vs list",
                        own.get("stats", {}).get(card_key), len((listed or {}).get("bids") or []),
                    )
            summary, problem = self.get("admin/dashboard/post-bid-summary/", {"product": product})
            if not problem:
                self.compare(
                    f"user {person.username} {product} Bids Assigned: own vs admin Active",
                    own.get("assigned"), (summary.get("assigned_by_user") or {}).get(person.username, 0),
                )

        own, problem = self.get("user/dashboard/", {"product": "bunch"}, token=token)
        summary, summary_problem = self.get("admin/dashboard/post-bid-summary/", {"product": "bunch"})
        if not (problem or summary_problem):
            self.compare(
                f"user {person.username} bunch Bids Assigned: own vs admin Active",
                own.get("assigned"), (summary.get("assigned_by_user") or {}).get(person.username, 0),
            )
        # The card "Bids Assigned to User" opens Bid To Be Participated.
        own, problem = self.get("user/dashboard/", {"product": "all"}, token=token)
        listed, list_problem = self.get("gem/bid-assignments/", token=token)
        if problem or list_problem:
            self.error(f"user {person.username} Bids Assigned list", problem or list_problem)
        else:
            self.compare(
                f"user {person.username} Bids Assigned to User card vs Bid To Be Participated list",
                own.get("assigned"), count_of(listed),
            )

    # -- analyser ---------------------------------------------------------
    def analyser_dashboard(self, person):
        token = token_for(person)
        for product in (*PRODUCTS, "bunch"):
            own, problem = self.get("analyser/dashboard/", {"product": product}, token=token)
            if problem or not isinstance((own or {}).get("stats"), dict):
                self.error(f"analyser {person.username} {product} dashboard", problem or "no stats")
                continue
            stats = own["stats"]
            for card_key, list_status in (("total", "all"), *STATUSES):
                if product == "bunch":
                    data, problem = self.get("bunch-bids/", {"q": "", "status": list_status, "page": "1", "dashboard": "1"}, token=token)
                    listed = (data or {}).get("count")
                else:
                    data, problem = self.get("analyser/dashboard/", {"product": product, "status": list_status, "rows": "1"}, token=token)
                    listed = count_of(data)
                if problem:
                    self.error(f"analyser {person.username} {product} {card_key} list", problem)
                    continue
                self.compare(f"analyser {person.username} {product} {card_key}: card vs list", stats.get(card_key), listed)
            if product == "bunch":
                continue
            seen, problem = self.admin_stats(product, ("analyser", person.username))
            if problem or not isinstance(seen, dict):
                self.error(f"admin view of analyser {person.username} {product}", problem or "no stats")
                continue
            for card_key, _ in STATUSES:
                self.compare(
                    f"analyser {person.username} {product} {card_key}: own vs admin",
                    stats.get(card_key), seen.get(card_key),
                )

    # -- management -------------------------------------------------------
    def management_dashboard(self):
        self.stdout.write("Management home has no number cards; nothing to compare.")
