from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0085_gembidassignment_representation_marked_at'),
    ]

    operations = [
        migrations.AddField(
            model_name='gembidassignment',
            name='representation_replies',
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name='gembidassignment',
            name='representation_returned_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
