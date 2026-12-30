from django.urls import path
from .views.ComponentOptions import component_options
from .views.GemFinancialRanking import financial_rankings, delete_financial_ranking
from .views.GemProductSpecs import import_gem_product_specs, replace_from_gem_market, save_gem_category_excel
from . import views
from .views.PendingAtAdmin import pending_at_admin
from .views.ManualBidOpportunity import manual_bid_opportunities
from .views.BidDetailsSheet import bid_sheet_details
from .views.GemAssignments import admin_representation_bids, admin_representation_cancellations
from .views.generated_download import download_generated_pdf
from .views.special_document import (
    desktop_special_document,
    workstation_special_document,
    aio_special_document,
    toner_special_document,
)
from .views.Workstation import (
    create_workstation_bid,
    update_workstation_bid,
    list_workstation_bids,
    get_workstation_bid,
    review_workstation_bid,
    admin_review_workstation_bid,
    generate_workstation_certificates,
    update_workstation_docs,
    save_workstation_model_number,
    match_workstation_catalogue_models,
    list_workstation_catalogue_products,
    delete_workstation_bid,
    bulk_delete_workstation_bids,
)


from .views.Printer import (
    create_printer_bid,
    list_printer_bids,
    update_printer_bid,
    get_printer_bid,
    save_printer_model_number,
    match_printer_catalogue_models,
    list_printer_catalogue_products,
    review_printer_bid,
    admin_review_printer_bid,
    delete_printer_bid,
    update_printer_docs,
    generate_printer_certificates,
)
from .views import ProductDashboard as product_dashboard
from .views.AdminBidSearch import admin_bid_search, admin_bid_search_detail
from .views.DealerQuote import list_dealer_quotes, save_dealer_quote, view_dealer_quote
from .views import Ups
from .views.BunchBids import admin_bunch_dashboard, approved_bunch_price_paper, bunch_bids, delete_approved_bunch_bids, save_bunch_product_link
from .views.UpsDocuments import generate_ups_document
from .views.UserDashboard import user_dashboard
from .views.DailyActivity import daily_activity
from .views.AnalyserDashboard import analyser_dashboard
from .views.Aio import (
    create_aio_bid,
    update_aio_bid,
    list_aio_bids,
    get_aio_bid,
    review_aio_bid,
    admin_review_aio_bid,
    delete_aio_bid,
    generate_aio_documents,
    update_aio_docs,
    match_aio_catalogue_models,
    save_aio_model_number,
    list_aio_catalogue_products,
)
from .views.AioGem import (
    create_aio_gem_upload_job,
    aio_gem_jobs,
    aio_gem_job_detail,
    extension_aio_jobs,
    extension_aio_claim_job,
    extension_aio_report_job,
    retry_aio_gem_job,
    update_aio_gem_status,
)
from .views.Toner import (
    create_toner_bid,
    update_toner_bid,
    get_toner_bid,
    list_toner_bids,
    review_toner_bid,
    admin_review_toner_bid,
    delete_toner_bid,
    match_toner_catalogue_models,
    list_toner_catalogue_products,
    save_toner_model_number,
    generate_toner_documents,
    update_toner_docs,
)
from .views.toner_catalog import toner_catalog_toners, toner_catalog_printers, toner_catalog_printers_bulk
from .views.TonerGem import (
    create_toner_gem_upload_job,
    toner_gem_jobs,
    toner_gem_job_detail,
    extension_toner_jobs,
    extension_toner_claim_job,
    extension_toner_report_job,
    retry_toner_gem_job,
    update_toner_gem_status,
)



urlpatterns = [
    path("gem/financial-rankings/", financial_rankings, name="gem_financial_rankings"),
    path("gem/financial-rankings/<int:result_id>/", delete_financial_ranking, name="delete_financial_ranking"),

    path('register/', views.register),
    path("user-list/", views.user_list),
    path("delete-user/<int:id>/", views.delete_user),
    path("analyser-list/", views.analyser_list),
    path("register-analyser/", views.register_analyser),
    path("delete-analyser/<int:id>/", views.delete_analyser),
    path("admin-list/", views.admin_list),
    path("register-admin/", views.register_admin),
    path("delete-admin/<int:id>/", views.delete_admin),
    path("management-list/", views.management_list),
    path("user/dashboard/", user_dashboard),
    path("analyser/dashboard/", analyser_dashboard),
    path("dashboard/daily-activity/", daily_activity),
    path("register-management/", views.register_management),
    path("delete-management/<int:id>/", views.delete_management),
    path('login/', views.login),
    path("forgot-password/", views.forgot_password),
    path("component-options/", component_options, name="component_options"),
    path("component-rates/", views.component_rates, name="component_rates"),
    path("component-rates/pdf/", views.component_rates_pdf, name="component_rates_pdf"),


    path("catalogue/", views.list_catalogue_products, name="list_catalogue_products"),
    path("catalogue/create/", views.create_catalogue_product, name="create_catalogue_product"),
    path("catalogue/extract-pdf/", views.extract_catalogue_pdf, name="extract_catalogue_pdf"),
    path("catalogue/import-gem-specs/", import_gem_product_specs, name="import_gem_product_specs"),
    path("catalogue/replace-from-gem-market/", replace_from_gem_market, name="replace_from_gem_market"),
    path("catalogue/gem-category-excel/", save_gem_category_excel, name="save_gem_category_excel"),
    path("catalogue/delete-all/", views.delete_all_catalogue_products, name="delete_all_catalogue_products"),
    path("catalogue/<int:product_id>/", views.get_catalogue_product, name="get_catalogue_product"),
    path("catalogue/<int:product_id>/update/", views.update_catalogue_product, name="update_catalogue_product"),
    path("catalogue/<int:product_id>/delete/", views.delete_catalogue_product, name="delete_catalogue_product"),


    path("check_processor/", views.check_processor, name="check_processor"),
    path("check_ram/", views.check_ram, name="check_ram"),
    path("check_hdd/", views.check_hdd, name="check_hdd"),
    path("check_ssd/", views.check_ssd, name="check_ssd"),
    path("check_os/", views.check_os, name="check_os"),
    path("check_dvd/", views.check_dvd, name="check_dvd"),
    path("check_wifi/", views.check_wifi, name="check_wifi"),
    path("check_motherboard/", views.check_motherboard, name="check_motherboard"),
    path("check_monitor_size/", views.check_monitor_size, name="check_monitor_size"),
    path("check_cabinet_type/", views.check_cabinet_type, name="check_cabinet_type"),
    path("check_keyboard/", views.check_keyboard, name="check_keyboard"),
    path("check_warranty/", views.check_warranty, name="check_warranty"),
    path("desktop-bids/<int:bid_id>/match-catalogue/", views.match_catalogue_models),


    path("desktop-bids/create/", views.create_desktop_bid, name="create_desktop_bid"),


    path("desktop-bids/list/", views.list_desktop_bids, name="list_desktop_bids"),
    path("desktop-bids/bulk-delete/", views.bulk_delete_desktop_bids, name="bulk_delete_desktop_bids"),


    path("desktop-bids/<int:bid_id>/update/", views.update_desktop_bid, name="update_desktop_bid"),
    path("desktop-bids/<int:bid_id>/save-model-number/", views.save_model_number, name="save_model_number"),
    path("desktop-bids/<int:bid_id>/", views.get_desktop_bid, name="get_desktop_bid"),
    path("desktop-bids/<int:bid_id>/review/", views.review_desktop_bid, name="review_desktop_bid"),
    path("desktop-bids/<int:bid_id>/admin-review/", views.admin_review_desktop_bid, name="admin_review_desktop_bid"),
    # gem/accounts/ routes removed with the GemAccount model
    # (migration 0053_remove_gemaccount) — no view functions for them exist
    # anymore, this repo's own urls.py (post-refactor) never re-added them.
    path("gem/jobs/", views.gem_jobs, name="gem_jobs"),
    path("gem/jobs/<int:job_id>/", views.gem_job_detail, name="gem_job_detail"),
    path("gem/extension/jobs/", views.extension_jobs, name="extension_jobs"),
    path("gem/extension/jobs/<int:job_id>/claim/", views.extension_claim_job, name="extension_claim_job"),
    path("gem/extension/jobs/<int:job_id>/mrp-document/", views.extension_mrp_document, name="extension_mrp_document"),
    path("gem/extension/jobs/<int:job_id>/bis-document/", views.extension_bis_document, name="extension_bis_document"),
    path("gem/extension/jobs/<int:job_id>/product-images/", views.extension_product_images, name="extension_product_images"),
    path("gem/extension/jobs/<int:job_id>/report/", views.extension_report_job, name="extension_report_job"),
    path("gem/jobs/<int:job_id>/retry/", views.retry_gem_job, name="retry_gem_job"),
    path("gem/bid-results/", views.gem_bid_results, name="gem_bid_results"),
    path("gem/bid-results/<int:result_id>/", views.delete_gem_bid_result, name="delete_gem_bid_result"),
    path("gem/bid-results/pending/", views.gem_pending_bid_results, name="gem_pending_bid_results"),
    path("gem/clarification-results/", views.gem_clarification_results, name="gem_clarification_results"),
    path("gem/clarification-results/<int:result_id>/", views.delete_gem_clarification_result, name="delete_gem_clarification_result"),
    path("gem/counter-offers/", views.gem_counter_offers, name="gem_counter_offers"),
    path("gem/counter-offers/<int:result_id>/", views.delete_gem_counter_offer, name="delete_gem_counter_offer"),
    path("gem/representation-results/", views.gem_representation_results, name="gem_representation_results"),
    path("gem/representation-bids/", admin_representation_bids, name="admin_representation_bids"),
    path("gem/representation-cancelled-bids/", admin_representation_cancellations, name="admin_representation_cancellations"),
    path("gem/bid-opportunities/", views.gem_bid_opportunities, name="gem_bid_opportunities"),
    path("gem/bid-opportunities/parse-pdf/", views.parse_gem_bid_pdf, name="parse_gem_bid_pdf"),
    path("gem/bid-opportunities/manual/", manual_bid_opportunities),
    path("gem/bid-links/", views.gem_bid_links, name="gem_bid_links"),
    path("analyser/pending-at-admin/", pending_at_admin, name="pending_at_admin"),
    path("gem/bid-assignments/", views.gem_bid_assignments, name="gem_bid_assignments"),
    path("gem/bid-sheet-details/", bid_sheet_details, name="bid_sheet_details"),
    path("desktop-bids/<int:bid_id>/gem-jobs/", views.create_gem_upload_job, name="create_gem_upload_job"),
    path("printer-bids/<int:bid_id>/gem-jobs/", views.create_printer_gem_upload_job, name="create_printer_gem_upload_job"),
    path("workstation-bids/<int:bid_id>/gem-jobs/", views.create_workstation_gem_upload_job, name="create_workstation_gem_upload_job"),
    path("desktop-bids/<int:bid_id>/delete/", views.delete_desktop_bid, name="delete_desktop_bid"),


    path("desktop-bids/<int:bid_id>/generate-docs/", views.generate_certificates, name="generate-certificates"),
    path("desktop-bids/<int:bid_id>/special-document/", desktop_special_document, name="desktop_special_document"),
    path("desktop-bids/<int:bid_id>/update-docs/", views.update_desktop_docs, name="update_desktop_docs"),


    path("desktop-bids/dashboard-years/", views.desktop_dashboard_years, name="desktop_dashboard_years"),
    path("desktop-bids/monthly-performance/", views.desktop_monthly_performance, name="desktop_monthly_performance"),
    path("desktop-bids/daily-activity/", views.desktop_daily_activity, name="desktop_daily_activity"),
    path("desktop-bids/re-analyze-count/", views.desktop_re_analyze_count, name="desktop_re_analyze_count"),


    path("admin/desktop-bids/dashboard-years/", views.admin_desktop_dashboard_years, name="admin_desktop_dashboard_years"),
    path("admin/desktop-bids/monthly-performance/", views.admin_desktop_monthly_performance, name="admin_desktop_monthly_performance"),
    path("admin/desktop-bids/daily-activity/", views.admin_desktop_daily_activity, name="admin_desktop_daily_activity"),
    path("admin/desktop-bids/stats/", views.admin_desktop_stats, name="admin_desktop_stats"),


    path("aio-bids/create/", create_aio_bid, name="create_aio_bid"),
    path("aio-bids/list/", list_aio_bids, name="list_aio_bids"),
    path("aio-bids/<int:bid_id>/update/", update_aio_bid, name="update_aio_bid"),
    path("aio-bids/<int:bid_id>/review/", review_aio_bid, name="review_aio_bid"),
    path("aio-bids/<int:bid_id>/admin-review/", admin_review_aio_bid, name="admin_review_aio_bid"),
    path("aio-bids/<int:bid_id>/delete/", delete_aio_bid, name="delete_aio_bid"),
    path("aio-bids/<int:bid_id>/match-catalogue/", match_aio_catalogue_models, name="match_aio_catalogue_models"),
    path("aio-catalogue/", list_aio_catalogue_products, name="list_aio_catalogue_products"),
    path("aio-bids/<int:bid_id>/save-model-number/", save_aio_model_number, name="save_aio_model_number"),
    path("aio-bids/<int:bid_id>/generate-docs/", generate_aio_documents, name="generate_aio_documents"),
    path("aio-bids/<int:bid_id>/special-document/", aio_special_document, name="aio_special_document"),
    path("aio-bids/<int:bid_id>/update-docs/", update_aio_docs, name="update_aio_docs"),
    path("aio-bids/<int:bid_id>/gem-jobs/", create_aio_gem_upload_job, name="create_aio_gem_upload_job"),
    path("aio-bids/<int:bid_id>/gem-status/", update_aio_gem_status, name="update_aio_gem_status"),
    path("gem/aio-jobs/", aio_gem_jobs, name="aio_gem_jobs"),
    path("gem/aio-jobs/<int:job_id>/", aio_gem_job_detail, name="aio_gem_job_detail"),
    path("gem/extension/aio-jobs/", extension_aio_jobs, name="extension_aio_jobs"),
    path("gem/extension/aio-jobs/<int:job_id>/claim/", extension_aio_claim_job, name="extension_aio_claim_job"),
    path("gem/extension/aio-jobs/<int:job_id>/report/", extension_aio_report_job, name="extension_aio_report_job"),
    path("gem/aio-jobs/<int:job_id>/retry/", retry_aio_gem_job, name="retry_aio_gem_job"),
    path("aio-bids/<int:bid_id>/", get_aio_bid, name="get_aio_bid"),

    # Toner: full lifecycle now (Toner.py + TonerGem.py), same shape as AIO's
    # block above.
    path("toner-bids/create/", create_toner_bid, name="create_toner_bid"),
    path("toner-bids/list/", list_toner_bids, name="list_toner_bids"),
    path("toner-bids/<int:bid_id>/update/", update_toner_bid, name="update_toner_bid"),
    path("toner-bids/<int:bid_id>/review/", review_toner_bid, name="review_toner_bid"),
    path("toner-bids/<int:bid_id>/admin-review/", admin_review_toner_bid, name="admin_review_toner_bid"),
    path("toner-bids/<int:bid_id>/delete/", delete_toner_bid, name="delete_toner_bid"),
    path("toner-bids/<int:bid_id>/match-catalogue/", match_toner_catalogue_models, name="match_toner_catalogue_models"),
    path("toner-catalogue/", list_toner_catalogue_products, name="list_toner_catalogue_products"),
    path("toner-bids/<int:bid_id>/save-model-number/", save_toner_model_number, name="save_toner_model_number"),
    path("toner-bids/<int:bid_id>/generate-docs/", generate_toner_documents, name="generate_toner_documents"),
    path("toner-bids/<int:bid_id>/special-document/", toner_special_document, name="toner_special_document"),
    path("toner-bids/<int:bid_id>/update-docs/", update_toner_docs, name="update_toner_docs"),
    path("toner-bids/<int:bid_id>/gem-jobs/", create_toner_gem_upload_job, name="create_toner_gem_upload_job"),
    path("toner-bids/<int:bid_id>/gem-status/", update_toner_gem_status, name="update_toner_gem_status"),
    path("gem/toner-jobs/", toner_gem_jobs, name="toner_gem_jobs"),
    path("gem/toner-jobs/<int:job_id>/", toner_gem_job_detail, name="toner_gem_job_detail"),
    path("gem/extension/toner-jobs/", extension_toner_jobs, name="extension_toner_jobs"),
    path("gem/extension/toner-jobs/<int:job_id>/claim/", extension_toner_claim_job, name="extension_toner_claim_job"),
    path("gem/extension/toner-jobs/<int:job_id>/report/", extension_toner_report_job, name="extension_toner_report_job"),
    path("gem/toner-jobs/<int:job_id>/retry/", retry_toner_gem_job, name="retry_toner_gem_job"),
    path("toner-bids/<int:bid_id>/", get_toner_bid, name="get_toner_bid"),
    path("toner-catalog/toners/", toner_catalog_toners, name="toner_catalog_toners"),
    path("toner-catalog/printers/", toner_catalog_printers, name="toner_catalog_printers"),
    path("toner-catalog/printers/bulk/", toner_catalog_printers_bulk, name="toner_catalog_printers_bulk"),


    path("workstation-bids/create/", create_workstation_bid, name="create_workstation_bid"),
    path("workstation-bids/<int:bid_id>/update/", update_workstation_bid, name="update_workstation_bid"),
    path("workstation-bids/<int:bid_id>/match-catalogue/", match_workstation_catalogue_models, name="match_workstation_catalogue_models"),
    path("workstation-bids/<int:bid_id>/save-model-number/", save_workstation_model_number, name="save_workstation_model_number"),
    path("workstation-bids/list/", list_workstation_bids, name="list_workstation_bids"),
    path("workstation-bids/bulk-delete/", bulk_delete_workstation_bids, name="bulk_delete_workstation_bids"),
    path("workstation-bids/<int:bid_id>/delete/", delete_workstation_bid, name="delete_workstation_bid"),
    path("workstation-bids/<int:bid_id>/", get_workstation_bid, name="get_workstation_bid"),
    path("workstation-bids/<int:bid_id>/review/", review_workstation_bid, name="review_workstation_bid"),
    path("workstation-bids/<int:bid_id>/admin-review/", admin_review_workstation_bid, name="admin_review_workstation_bid"),
    path("workstation-bids/<int:bid_id>/generate-docs/", generate_workstation_certificates, name="generate_workstation_certificates"),
    path("workstation-bids/<int:bid_id>/special-document/", workstation_special_document, name="workstation_special_document"),
    path("workstation-bids/<int:bid_id>/update-docs/", update_workstation_docs, name="update_workstation_docs"),
    path("workstation-catalogue/", list_workstation_catalogue_products, name="list_workstation_catalogue_products"),




    path("printer-bids/create/", create_printer_bid, name="create_printer_bid"),
    path("printer-bids/list/", list_printer_bids, name="list_printer_bids"),
    path("printer-bids/<int:bid_id>/update/", update_printer_bid, name="update_printer_bid"),
    path("printer-bids/<int:bid_id>/save-model-number/", save_printer_model_number, name="save_printer_model_number"),
    path("printer-bids/<int:bid_id>/match-catalogue/", match_printer_catalogue_models, name="match_printer_catalogue_models"),
    path("printer-bids/<int:bid_id>/", get_printer_bid, name="get_printer_bid"),
    path("printer-bids/<int:bid_id>/review/", review_printer_bid, name="review_printer_bid"),
    path("printer-bids/<int:bid_id>/admin-review/", admin_review_printer_bid, name="admin_review_printer_bid"),
    path("printer-bids/<int:bid_id>/delete/", delete_printer_bid, name="delete_printer_bid"),
    path("printer-bids/<int:bid_id>/generate-docs/", generate_printer_certificates, name="generate_printer_certificates"),
    path("printer-bids/<int:bid_id>/update-docs/", update_printer_docs, name="update_printer_docs"),
    path("printer-catalogue/", list_printer_catalogue_products, name="list_printer_catalogue_products"),
    path("workstation-bids/dashboard-years/", product_dashboard.workstation_dashboard_years),
    path("workstation-bids/monthly-performance/", product_dashboard.workstation_monthly_performance),
    path("workstation-bids/daily-activity/", product_dashboard.workstation_daily_activity),
    path("admin/workstation-bids/dashboard-years/", product_dashboard.admin_workstation_dashboard_years),
    path("admin/workstation-bids/monthly-performance/", product_dashboard.admin_workstation_monthly_performance),
    path("admin/workstation-bids/daily-activity/", product_dashboard.admin_workstation_daily_activity),
    path("admin/workstation-bids/stats/", product_dashboard.admin_workstation_stats),
    path("printer-bids/dashboard-years/", product_dashboard.printer_dashboard_years),
    path("printer-bids/monthly-performance/", product_dashboard.printer_monthly_performance),
    path("printer-bids/daily-activity/", product_dashboard.printer_daily_activity),
    path("admin/printer-bids/dashboard-years/", product_dashboard.admin_printer_dashboard_years),
    path("admin/printer-bids/monthly-performance/", product_dashboard.admin_printer_monthly_performance),
    path("admin/printer-bids/daily-activity/", product_dashboard.admin_printer_daily_activity),
    path("admin/printer-bids/stats/", product_dashboard.admin_printer_stats),
    path("admin/aio-bids/dashboard-years/", product_dashboard.admin_aio_dashboard_years),
    path("admin/aio-bids/monthly-performance/", product_dashboard.admin_aio_monthly_performance),
    path("admin/aio-bids/daily-activity/", product_dashboard.admin_aio_daily_activity),
    path("admin/aio-bids/stats/", product_dashboard.admin_aio_stats),
    path("admin/dashboard/<str:product>/participants/", product_dashboard.admin_dashboard_participants),
    path("admin/dashboard/post-bid-summary/", product_dashboard.admin_post_bid_summary),
    path("admin/dashboard/missed-bids/", product_dashboard.admin_missed_bids),
    path("admin/dashboard/bid-search/", admin_bid_search),
    path("admin/dashboard/bid-search/<str:product>/<int:bid_id>/", admin_bid_search_detail),
    path("admin/dealer-quotes/", save_dealer_quote),
    path("admin/dealer-quotes/saved/", list_dealer_quotes),
    path("admin/dealer-quotes/saved/<uuid:quote_id>/", view_dealer_quote),
    path("ups-bids/schema/", Ups.ups_schema),
    path("ups-bids/create/", Ups.save_ups),
    path("ups-bids/<int:bid_id>/", Ups.ups_detail),
    path("ups-bids/<int:bid_id>/save/", Ups.save_ups),
    path("ups-bids/<int:bid_id>/documents/", Ups.submit_ups_documents),
    path("ups-bids/<int:bid_id>/generate-docs/", generate_ups_document),
    path("ups-bids/<int:bid_id>/review/", Ups.review_ups),
    path("ups-bids/<int:bid_id>/delete-approved/", Ups.delete_approved_ups),
    path("ups-bids/bulk-delete-approved/", Ups.delete_approved_ups),
    path("bunch-bids/", bunch_bids),
    path("bunch-bids/<str:product>/<int:bid_id>/product-link/", save_bunch_product_link),
    path("bunch-bids/delete-approved/", delete_approved_bunch_bids),
    path("bunch-bids/approved-price-paper/", approved_bunch_price_paper),
    path("admin/dashboard/bunch/", admin_bunch_dashboard),
    path("admin/dashboard/<str:product>/person/<str:endpoint>/", product_dashboard.admin_person_dashboard),
    path("admin/dashboard/<str:product>/bids/<int:bid_id>/revive/", product_dashboard.admin_revive_rejected_bid),
    path("admin/dashboard/<str:product>/bids/", product_dashboard.admin_dashboard_bids),
    path("admin/toner-bids/dashboard-years/", product_dashboard.admin_toner_dashboard_years),
    path("admin/toner-bids/monthly-performance/", product_dashboard.admin_toner_monthly_performance),
    path("admin/toner-bids/daily-activity/", product_dashboard.admin_toner_daily_activity),
    path("admin/toner-bids/stats/", product_dashboard.admin_toner_stats),
    path("toner-bids/dashboard-years/", product_dashboard.toner_dashboard_years),
    path("toner-bids/monthly-performance/", product_dashboard.toner_monthly_performance),
    path("toner-bids/daily-activity/", product_dashboard.toner_daily_activity),
    path("generated-docs/download/", download_generated_pdf, name="download_generated_pdf"),
]
