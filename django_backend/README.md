# RHYDON — manuscript stack implementation

This is the Python/Django + MySQL implementation described in the revised Chapters 1–3. HTML/CSS/JavaScript templates provide separate customer and team login and role-specific browser workflows. The older TypeScript/D1 application at the repository root is retained as a previous prototype; it is **not** the Django deployment.

## Run locally

Create a Python environment, then install `pip install -r requirements.txt`. Set `DJANGO_SECRET_KEY`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_HOST` and `MYSQL_PORT`. Create the MySQL database with `utf8mb4`, run `python manage.py migrate`, then `python manage.py runserver`. For isolated local tests only, set `RYDON_TEST_SQLITE=1` and run `python manage.py test clinic`. The SQLite switch is never a production configuration. Set `RYDON_DEBUG=1` for local diagnostics only. In deployment configure `RYDON_HTTPS=1`, valid `DJANGO_ALLOWED_HOSTS`, HTTPS proxy settings, secure cookies and protected MySQL credentials.

Create the initial owner with `python manage.py createsuperuser`, then from `python manage.py shell` create `Profile.objects.create(user=User.objects.get(username='YOUR_OWNER_USERNAME'),role='owner')`. The superuser can create team accounts and assign `Profile` roles through Django admin. Each staff and optometrist must have a unique login and an assigned role. There is no default production password. Public registration creates only customer accounts.

The owner must configure future schedule slots and product thresholds. Until client-validated historical sales and stockout coverage exist, inventory recommendations intentionally withhold quantities. Optional `GEMINI_API_KEY` enables only an aggregate inventory explanation; deterministic Python rules remain authoritative. No patient data are sent to Gemini. Free-tier availability depends on the Google account and current quota.

The initial browser dashboard is functional but minimal. Before a clinic pilot, complete client acceptance and usability tests, privacy notice and lawful-basis review, backup/restore drills, receipt/refund policies, performance and concurrency tests against the actual MySQL deployment, and accessibility review. No real patient records or public deployment have been performed here.
