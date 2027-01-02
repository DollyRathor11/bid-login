from django.db import migrations, models


class Migration(migrations.Migration):
    """Whether a marked bid was extended or cancelled on GeM, read by the
    extension's Representation Replies scan."""

    dependencies = [
        ("accounts", "0089_gembidassignment_my_representation_hidden_at"),
    ]

    operations = [
        migrations.AddField("gembidopportunity", "gem_missing_scans", models.PositiveSmallIntegerField(default=0)),
        migrations.AddField("gembidopportunity", "gem_missing_at", models.DateTimeField(blank=True, null=True)),
        migrations.AddField("gembidopportunity", "gem_cancelled_at", models.DateTimeField(blank=True, null=True)),
        migrations.AddField("gembidopportunity", "end_date_extended_at", models.DateTimeField(blank=True, null=True)),
        migrations.AddField("gembidopportunity", "previous_end_date", models.DateTimeField(blank=True, null=True)),
    ]
