"""Fix corrupted Jinja delimiters in templates/library_3d.html.

Repairs the `{ { ... } }` (spaces inside braces) back to `{{ ... }}`.
This makes the inline bootstrap <script> valid JS again (fixes the
"Unexpected token '{'" page error seen at line 255).
"""
import io
import sys

PATH = "templates/library_3d.html"

REPS = {
    "{ { user['id'] | tojson } }": "{{ user['id'] | tojson }}",
    "{ { user['name'] | tojson } }": "{{ user['name'] | tojson }}",
    "{ { user['role'] | tojson } }": "{{ user['role'] | tojson }}",
    "{ { user['username'] | tojson } }": "{{ user['username'] | tojson }}",
    "{ { url_for('api_3d_books') | tojson } }": "{{ url_for('api_3d_books') | tojson }}",
    "{ { url_for('api_3d_borrow') | tojson } }": "{{ url_for('api_3d_borrow') | tojson }}",
}


def main() -> int:
    with io.open(PATH, encoding="utf-8") as fh:
        text = fh.read()

    total = 0
    for bad, good in REPS.items():
        count = text.count(bad)
        total += count
        text = text.replace(bad, good)

    with io.open(PATH, "w", encoding="utf-8", newline="") as fh:
        fh.write(text)

    print(f"replaced {total} corrupted Jinja delimiters in {PATH}")
    return 0 if total == len(REPS) else 1


if __name__ == "__main__":
    sys.exit(main())
