from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0088_gemrepresentationcancellation"),
    ]

    operations = [
        migrations.AddField(
            model_name="gembidassignment",
            name="my_representation_hidden_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
