from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0086_gembidassignment_representation_replies"),
    ]

    operations = [
        migrations.AddField(
            model_name="gembidassignment",
            name="representation_reason",
            field=models.TextField(blank=True, default=""),
        ),
    ]
