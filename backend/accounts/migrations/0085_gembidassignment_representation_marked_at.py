from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0084_gembidopportunity_manual_document_type"),
    ]

    operations = [
        migrations.AddField(
            model_name="gembidassignment",
            name="representation_marked_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
