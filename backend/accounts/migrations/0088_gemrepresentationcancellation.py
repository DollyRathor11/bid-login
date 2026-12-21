from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0087_gembidassignment_representation_reason"),
    ]

    operations = [
        migrations.CreateModel(
            name="GemRepresentationCancellation",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("bid_no", models.CharField(db_index=True, max_length=100)),
                ("product_type", models.CharField(blank=True, default="", max_length=30)),
                ("item", models.CharField(blank=True, default="", max_length=500)),
                ("department", models.TextField(blank=True, default="")),
                ("bid_date", models.DateTimeField(blank=True, null=True)),
                ("end_date", models.DateTimeField(blank=True, null=True)),
                ("pdf_url", models.URLField(blank=True, default="", max_length=1000)),
                ("assigned_to", models.CharField(blank=True, default="", max_length=150)),
                ("representation_marked_at", models.DateTimeField(blank=True, null=True)),
                ("representation_reason", models.TextField(blank=True, default="")),
                ("reason", models.TextField()),
                ("cancelled_by", models.CharField(blank=True, default="", max_length=150)),
                ("cancelled_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "db_table": "gem_representation_cancellations",
                "ordering": ["-cancelled_at", "-id"],
            },
        ),
    ]
