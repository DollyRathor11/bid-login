from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0078_ups_admin_pricing"),
    ]

    operations = [
        migrations.CreateModel(
            name="BunchProductLink",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("product", models.CharField(max_length=30)),
                ("bid_id", models.PositiveBigIntegerField()),
                ("url", models.URLField(max_length=2000)),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(fields=("product", "bid_id"), name="unique_bunch_product_link"),
                ],
            },
        ),
    ]
