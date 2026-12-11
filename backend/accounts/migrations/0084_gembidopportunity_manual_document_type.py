from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0083_merge_bunch_product_link"),
    ]

    operations = [
        migrations.AddField(
            model_name="gembidopportunity",
            name="manual_document_type",
            field=models.CharField(blank=True, default="", max_length=10),
        ),
    ]

